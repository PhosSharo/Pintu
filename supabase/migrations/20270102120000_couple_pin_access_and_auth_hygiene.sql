-- =============================================================================
-- NERO · WO-Provisioned Couple PIN Access (Phone + PIN) & Auth Hygiene
-- =============================================================================
-- Idempotent migration extending existing couple access infrastructure:
--   1. Adds `couple_phone` (normalized `62...`, 10-15 digits) and `couple_user_id`
--      (nullable FK -> `auth.users(id) on delete set null`) directly to `public.events`,
--      with a unique partial index on `couple_user_id` guaranteeing at most 1 couple
--      auth user per `event_id` (alongside existing `event_couple_accounts.event_id`
--      and `event_couple_accounts.auth_user_id` UNIQUE constraints).
--   2. Backfills `events.couple_phone` and `events.couple_user_id` from existing
--      `public.event_couple_accounts` rows.
--   3. Protects `couple_phone` & `couple_user_id` in `guard_event_update()` and
--      `sync_event_retention_expires_at()` so only `service_role` (Edge Function
--      `provision-couple-access`) or Superadmin can mutate them.
--   4. Updates `fetch_couple_portal_public_info(p_slug)` to resolve either
--      `portal_slug` or `slug`, report `is_purged`, and detect provisioned couple
--      access from both `events` and `event_couple_accounts`.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. ADD `couple_phone` & `couple_user_id` ON `public.events`
-- ---------------------------------------------------------------------------
alter table public.events
  add column if not exists couple_phone text null,
  add column if not exists couple_user_id uuid null references auth.users(id) on delete set null;

do $$
begin
  alter table public.events
    add constraint events_couple_phone_format
    check (couple_phone is null or couple_phone ~ '^62[0-9]{8,13}$');
exception when duplicate_object then null;
end $$;

create unique index if not exists events_couple_user_id_unique
  on public.events (couple_user_id)
  where couple_user_id is not null;

create index if not exists events_couple_phone_idx
  on public.events (couple_phone)
  where couple_phone is not null;

-- Backfill from existing `public.event_couple_accounts` rows (idempotent)
update public.events e
set
  couple_user_id = coalesce(e.couple_user_id, a.auth_user_id),
  couple_phone = coalesce(e.couple_phone, a.phone)
from public.event_couple_accounts a
where a.event_id = e.id
  and (
    e.couple_user_id is null
    or (e.couple_phone is null and a.phone is not null)
  );

-- ---------------------------------------------------------------------------
-- 2. SANITIZE COUPLE AUTH COLUMNS ON INSERT & PROTECT IN `guard_event_update()`
-- ---------------------------------------------------------------------------
create or replace function public.sync_event_retention_expires_at()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_effective_days integer;
  v_base_ts timestamptz;
begin
  if tg_op = 'INSERT' then
    if not (
      public.is_superadmin()
      or current_user in ('postgres', 'supabase_admin', 'service_role')
    ) then
      new.retention_days := null;
      new.expires_at_manual := false;
      new.is_demo := false;
      new.media_purged_at := null;
      new.expires_at := null;
      new.couple_phone := null;
      new.couple_user_id := null;
    end if;

    v_effective_days := coalesce(new.retention_days, public.get_default_retention_days());
    v_base_ts := coalesce(new.date::timestamptz, new.created_at, now());

    if not coalesce(new.expires_at_manual, false) or new.expires_at is null then
      new.expires_at := v_base_ts + make_interval(days => v_effective_days);
    end if;

    return new;
  end if;

  if coalesce(new.expires_at_manual, false) then
    if new.expires_at is null then
      v_effective_days := coalesce(new.retention_days, public.get_default_retention_days());
      v_base_ts := coalesce(new.date::timestamptz, new.created_at, now());
      new.expires_at := v_base_ts + make_interval(days => v_effective_days);
    end if;
    return new;
  end if;

  if new.date is distinct from old.date
     or new.retention_days is distinct from old.retention_days
     or new.expires_at is null
     or (coalesce(old.expires_at_manual, false) = true and coalesce(new.expires_at_manual, false) = false) then
    v_effective_days := coalesce(new.retention_days, public.get_default_retention_days());
    v_base_ts := coalesce(new.date::timestamptz, new.created_at, now());
    new.expires_at := v_base_ts + make_interval(days => v_effective_days);
  end if;

  return new;
end;
$$;

create or replace function public.guard_event_update()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_tenant public.tenants%rowtype;
  v_allowed text[];
  v_max_photos integer;
  v_video_mode text;
  v_photo_count integer;
  v_new_video_uploaded text;
  v_old_video_uploaded text;
  v_new_video_embed text;
  v_old_video_embed text;
begin
  if public.is_superadmin() or current_user in ('postgres', 'supabase_admin', 'service_role') then
    return new;
  end if;

  if public.is_tenant_admin() then
    if (
      new.couple_phone,
      new.couple_user_id
    ) is distinct from (
      old.couple_phone,
      old.couple_user_id
    ) then
      raise exception 'Akses akun pengantin harus diperbarui melalui layanan provisioning resmi.' using errcode = 'P0001';
    end if;

    if (
      new.retention_days,
      new.expires_at,
      new.expires_at_manual,
      new.is_demo,
      new.media_purged_at
    ) is distinct from (
      old.retention_days,
      old.expires_at,
      old.expires_at_manual,
      old.is_demo,
      old.media_purged_at
    ) then
      raise exception 'Masa retensi dan status penghapusan media hanya dapat diatur oleh Superadmin.' using errcode = 'P0001';
    end if;

    if (new.wa_blast_quota, new.wa_blast_used)
       is distinct from (old.wa_blast_quota, old.wa_blast_used) then
      raise exception 'Kuota Blast WA hanya dapat diatur oleh Superadmin.' using errcode = 'P0001';
    end if;

    if (
      new.allowed_invitation_templates,
      new.max_invitation_photos,
      new.max_album_photos,
      new.invitation_video_mode
    ) is distinct from (
      old.allowed_invitation_templates,
      old.max_invitation_photos,
      old.max_album_photos,
      old.invitation_video_mode
    ) then
      raise exception 'Paket template undangan dan kuota media hanya dapat diubah oleh Superadmin.' using errcode = 'P0001';
    end if;

    if (new.invitation_template, new.invitation_config)
       is distinct from (old.invitation_template, old.invitation_config) then
      select * into v_tenant from public.tenants where id = new.tenant_id;

      v_allowed := coalesce(
        new.allowed_invitation_templates,
        v_tenant.allowed_invitation_templates,
        array['ivory-editorial', 'keraton-noir-25d']::text[]
      );
      v_max_photos := coalesce(new.max_invitation_photos, v_tenant.max_invitation_photos, 8);
      v_video_mode := coalesce(new.invitation_video_mode, v_tenant.invitation_video_mode, 'embed');

      if new.invitation_template is distinct from old.invitation_template
         and not (new.invitation_template = any(v_allowed)) then
        raise exception 'Tema undangan yang dipilih belum dibuka untuk acara ini.' using errcode = 'P0001';
      end if;

      v_photo_count := public.count_invitation_config_photos(new.invitation_config);
      if v_photo_count > v_max_photos then
        raise exception 'Jumlah foto galeri undangan (% foto) melebihi kuota acara (% foto).', v_photo_count, v_max_photos
          using errcode = 'P0001';
      end if;

      v_new_video_uploaded := nullif(btrim(coalesce(new.invitation_config->'video'->>'uploadedUrl', '')), '');
      v_old_video_uploaded := nullif(btrim(coalesce(old.invitation_config->'video'->>'uploadedUrl', '')), '');
      if v_new_video_uploaded is not null
         and v_new_video_uploaded is distinct from v_old_video_uploaded
         and v_video_mode <> 'embed_and_upload' then
        raise exception 'Unggah video langsung belum diaktifkan untuk acara ini.' using errcode = 'P0001';
      end if;

      v_new_video_embed := nullif(btrim(coalesce(new.invitation_config->'video'->>'embedUrl', '')), '');
      v_old_video_embed := nullif(btrim(coalesce(old.invitation_config->'video'->>'embedUrl', '')), '');
      if v_new_video_embed is not null
         and v_new_video_embed is distinct from v_old_video_embed
         and v_video_mode = 'none' then
        raise exception 'Fitur video undangan sedang dinonaktifkan untuk acara ini.' using errcode = 'P0001';
      end if;
    end if;

    return new;
  end if;

  if (
    new.name,
    new.date,
    new.type,
    new.status,
    new.module_flags,
    new.event_code,
    new.slug,
    new.portal_slug,
    new.invitation_template,
    new.allowed_invitation_templates,
    new.max_invitation_photos,
    new.max_album_photos,
    new.invitation_video_mode,
    new.invitation_config,
    new.wa_invite_template,
    new.wa_blast_quota,
    new.wa_blast_used,
    new.welcome_backdrop_urls,
    new.welcome_slideshow_seconds,
    new.retention_days,
    new.expires_at,
    new.expires_at_manual,
    new.is_demo,
    new.media_purged_at,
    new.couple_phone,
    new.couple_user_id
  ) is distinct from (
    old.name,
    old.date,
    old.type,
    old.status,
    old.module_flags,
    old.event_code,
    old.slug,
    old.portal_slug,
    old.invitation_template,
    old.allowed_invitation_templates,
    old.max_invitation_photos,
    old.max_album_photos,
    old.invitation_video_mode,
    old.invitation_config,
    old.wa_invite_template,
    old.wa_blast_quota,
    old.wa_blast_used,
    old.welcome_backdrop_urls,
    old.welcome_slideshow_seconds,
    old.retention_days,
    old.expires_at,
    old.expires_at_manual,
    old.is_demo,
    old.media_purged_at,
    old.couple_phone,
    old.couple_user_id
  ) then
    raise exception 'Hanya admin yang dapat mengubah konfigurasi acara.' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 3. UPDATE `fetch_couple_portal_public_info(p_slug)` (NON-SENSITIVE)
-- ---------------------------------------------------------------------------
create or replace function public.fetch_couple_portal_public_info(p_slug text)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_event public.events%rowtype;
  v_account public.event_couple_accounts%rowtype;
  v_has_account_row boolean := false;
  v_has_access boolean := false;
  v_is_active boolean := false;
begin
  if v_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'portal_tidak_ditemukan');
  end if;

  select * into v_event
  from public.events e
  where lower(btrim(e.portal_slug)) = v_slug
  limit 1;

  if not found then
    select * into v_event
    from public.events e
    where lower(btrim(e.slug)) = v_slug
    limit 1;
  end if;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'portal_tidak_ditemukan');
  end if;

  select * into v_account
  from public.event_couple_accounts a
  where a.event_id = v_event.id
  limit 1;
  v_has_account_row := found;

  v_has_access := (
    (v_event.couple_user_id is not null and v_event.couple_phone is not null)
    or (v_has_account_row and v_account.phone is not null)
    or v_has_account_row
  );

  v_is_active := case
    when v_event.status <> 'aktif' or v_event.media_purged_at is not null then false
    when v_has_account_row then v_account.active
    when v_event.couple_user_id is not null then true
    else false
  end;

  return jsonb_build_object(
    'ok', true,
    'event_id', v_event.id,
    'event_name', v_event.name,
    'couple_names', nullif(btrim(coalesce(v_event.invitation_config->>'coupleNames', '')), ''),
    'event_date', v_event.date,
    'portal_slug', coalesce(nullif(btrim(v_event.portal_slug), ''), nullif(btrim(v_event.slug), ''), v_slug),
    'event_status', v_event.status,
    'is_purged', (v_event.media_purged_at is not null),
    'has_couple_account', v_has_access,
    'couple_active', v_is_active
  );
end;
$$;
