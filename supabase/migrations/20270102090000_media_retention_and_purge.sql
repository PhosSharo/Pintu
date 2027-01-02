-- =============================================================================
-- NERO · Configurable Event-Date-Driven Media Retention Lifecycle & Purge Prep
-- =============================================================================
-- Idempotent migration implementing:
--   1. `public.platform_settings` retention policy columns + CHECK constraints:
--      - `default_retention_days` (default 120, 7..3650)
--      - `retention_warning_days` (default 15, 1..90)
--      - Strict RLS: Superadmin-only write; authenticated read of `'media_retention'`
--        for grace-period banner calculation (anon revoked).
--   2. `public.events` media retention lifecycle columns:
--      - `retention_days` (nullable integer, 7..3650; NULL inherits platform default)
--      - `expires_at` (timestamptz)
--      - `expires_at_manual` (boolean not null default false)
--      - `is_demo` (boolean not null default false)
--      - `media_purged_at` (timestamptz)
--   3. Backfill `expires_at` for existing rows using `coalesce(date::timestamptz, created_at) + 120 days`.
--   4. Trigger `events_zz_sync_retention_expires_at` (fires AFTER `events_guard_update`
--      so admin edits to `date` pass column guards cleanly while automatically
--      recomputing `expires_at` whenever `expires_at_manual = false`).
--   5. Updated `guard_event_update()` locking retention columns strictly to Superadmin
--      / service roles while preserving all existing quota & template rules.
--   6. Composite index on `public.events (is_demo, media_purged_at, expires_at)`.
--   7. `SECURITY DEFINER` RPCs for authenticated banner reads and Superadmin Console
--      retention management (`get_media_retention_policy`,
--      `console_update_retention_policy`, `console_list_retention_events`,
--      `console_update_event_retention`).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. EXTEND `public.platform_settings` FOR GLOBAL MEDIA RETENTION POLICY
-- ---------------------------------------------------------------------------
create table if not exists public.platform_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.platform_settings
  add column if not exists default_retention_days integer not null default 120,
  add column if not exists retention_warning_days integer not null default 15;

do $$
begin
  alter table public.platform_settings
    add constraint platform_settings_default_retention_days_check
    check (default_retention_days >= 7 and default_retention_days <= 3650);
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.platform_settings
    add constraint platform_settings_retention_warning_days_check
    check (retention_warning_days >= 1 and retention_warning_days <= 90);
exception when duplicate_object then null;
end $$;

insert into public.platform_settings (key, value, default_retention_days, retention_warning_days)
values ('media_retention', 'active', 120, 15)
on conflict (key) do nothing;

alter table public.platform_settings enable row level security;

revoke all on public.platform_settings from public, anon;
grant select, insert, update, delete on public.platform_settings to authenticated;

drop policy if exists platform_settings_retention_authenticated_select on public.platform_settings;
create policy platform_settings_retention_authenticated_select
  on public.platform_settings
  for select
  to authenticated
  using (
    key = 'media_retention'
    or (select public.is_superadmin())
  );

drop policy if exists platform_settings_superadmin_insert on public.platform_settings;
create policy platform_settings_superadmin_insert
  on public.platform_settings
  for insert
  to authenticated
  with check ((select public.is_superadmin()));

drop policy if exists platform_settings_superadmin_update on public.platform_settings;
create policy platform_settings_superadmin_update
  on public.platform_settings
  for update
  to authenticated
  using ((select public.is_superadmin()))
  with check ((select public.is_superadmin()));

drop policy if exists platform_settings_superadmin_delete on public.platform_settings;
create policy platform_settings_superadmin_delete
  on public.platform_settings
  for delete
  to authenticated
  using ((select public.is_superadmin()));

-- ---------------------------------------------------------------------------
-- 2. EXTEND `public.events` WITH RETENTION LIFECYCLE COLUMNS & INDEX
-- ---------------------------------------------------------------------------
alter table public.events
  add column if not exists retention_days integer null,
  add column if not exists expires_at timestamptz null,
  add column if not exists expires_at_manual boolean not null default false,
  add column if not exists is_demo boolean not null default false,
  add column if not exists media_purged_at timestamptz null;

do $$
begin
  alter table public.events
    add constraint events_retention_days_check
    check (retention_days is null or (retention_days >= 7 and retention_days <= 3650));
exception when duplicate_object then null;
end $$;

-- Backfill existing events with default 120-day retention window from event date (fallback: created_at)
update public.events
set expires_at = coalesce(date::timestamptz, created_at) + make_interval(days => coalesce(retention_days, 120))
where expires_at is null;

create index if not exists events_retention_lifecycle_idx
  on public.events (is_demo, media_purged_at, expires_at);

-- ---------------------------------------------------------------------------
-- 3. HELPER & TRIGGER: COMPUTE `expires_at` ON INSERT & `date` UPDATES
-- ---------------------------------------------------------------------------
create or replace function public.get_default_retention_days()
returns integer
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (
      select ps.default_retention_days
      from public.platform_settings ps
      where ps.key = 'media_retention'
      limit 1
    ),
    120
  )
$$;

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
  -- On INSERT, non-privileged callers cannot spoof demo flags, overrides, or purge timestamps.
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
    end if;

    v_effective_days := coalesce(new.retention_days, public.get_default_retention_days());
    v_base_ts := coalesce(new.date::timestamptz, new.created_at, now());

    if not coalesce(new.expires_at_manual, false) or new.expires_at is null then
      new.expires_at := v_base_ts + make_interval(days => v_effective_days);
    end if;

    return new;
  end if;

  -- On UPDATE, never overwrite `expires_at` when `expires_at_manual = true` (unless missing).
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

-- Trigger name intentionally starts with `events_zz_` so it runs AFTER
-- `events_guard_update` on BEFORE UPDATE (preventing false guard errors when
-- customer_admin updates `events.date` and this trigger recomputes `expires_at`).
drop trigger if exists events_zz_sync_retention_expires_at on public.events;
create trigger events_zz_sync_retention_expires_at
  before insert or update on public.events
  for each row execute function public.sync_event_retention_expires_at();

-- ---------------------------------------------------------------------------
-- 4. UPDATE `guard_event_update()` TO PROTECT RETENTION COLUMNS
-- ---------------------------------------------------------------------------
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

    -- Validasi template & kuota media ketika admin mengubah studio undangan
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
    new.media_purged_at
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
    old.media_purged_at
  ) then
    raise exception 'Hanya admin yang dapat mengubah konfigurasi acara.' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. RPCs: RETENTION POLICY READ + SUPERADMIN CONSOLE CONTROLS
-- ---------------------------------------------------------------------------
create or replace function public.get_media_retention_policy()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'ok', true,
    'default_retention_days', coalesce(
      (select ps.default_retention_days from public.platform_settings ps where ps.key = 'media_retention' limit 1),
      120
    ),
    'retention_warning_days', coalesce(
      (select ps.retention_warning_days from public.platform_settings ps where ps.key = 'media_retention' limit 1),
      15
    ),
    'updated_at', (
      select ps.updated_at from public.platform_settings ps where ps.key = 'media_retention' limit 1
    )
  )
$$;

create or replace function public.console_update_retention_policy(
  p_default_retention_days integer,
  p_retention_warning_days integer,
  p_recalculate_existing boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_row public.platform_settings%rowtype;
  v_recalculated integer := 0;
begin
  perform public.require_superadmin();

  if p_default_retention_days is null
     or p_default_retention_days < 7
     or p_default_retention_days > 3650 then
    raise exception 'Default siklus retensi harus antara 7 hingga 3.650 hari.' using errcode = 'P0001';
  end if;

  if p_retention_warning_days is null
     or p_retention_warning_days < 1
     or p_retention_warning_days > 90 then
    raise exception 'Peringatan sebelum hapus harus antara 1 hingga 90 hari.' using errcode = 'P0001';
  end if;

  insert into public.platform_settings (
    key,
    value,
    default_retention_days,
    retention_warning_days,
    updated_at
  ) values (
    'media_retention',
    'active',
    p_default_retention_days,
    p_retention_warning_days,
    now()
  )
  on conflict (key) do update
  set
    default_retention_days = excluded.default_retention_days,
    retention_warning_days = excluded.retention_warning_days,
    updated_at = now()
  returning * into v_row;

  if coalesce(p_recalculate_existing, false) then
    update public.events
    set expires_at = coalesce(date::timestamptz, created_at) + make_interval(days => p_default_retention_days)
    where expires_at_manual = false
      and retention_days is null
      and media_purged_at is null;
    get diagnostics v_recalculated = row_count;
  end if;

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, summary, detail)
  values (
    auth.uid(),
    public.superadmin_email(),
    'update_retention_policy',
    'platform_settings',
    null,
    format(
      'Memperbarui kebijakan retensi media: default %s hari, peringatan %s hari%s',
      v_row.default_retention_days,
      v_row.retention_warning_days,
      case
        when v_recalculated > 0 then format(' (%s acara dihitung ulang)', v_recalculated)
        else ''
      end
    ),
    jsonb_build_object(
      'default_retention_days', v_row.default_retention_days,
      'retention_warning_days', v_row.retention_warning_days,
      'recalculated_events', v_recalculated
    )
  );

  return jsonb_build_object(
    'ok', true,
    'default_retention_days', v_row.default_retention_days,
    'retention_warning_days', v_row.retention_warning_days,
    'recalculated_events', v_recalculated,
    'updated_at', v_row.updated_at
  );
end;
$$;

create or replace function public.console_list_retention_events()
returns setof jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_default_days integer := public.get_default_retention_days();
begin
  perform public.require_superadmin();

  return query
    select jsonb_build_object(
      'id', e.id,
      'tenant_id', e.tenant_id,
      'tenant_name', t.name,
      'name', e.name,
      'slug', e.slug,
      'portal_slug', e.portal_slug,
      'date', e.date,
      'status', e.status,
      'retention_days', e.retention_days,
      'effective_retention_days', coalesce(e.retention_days, v_default_days),
      'expires_at', e.expires_at,
      'expires_at_manual', e.expires_at_manual,
      'is_demo', e.is_demo,
      'media_purged_at', e.media_purged_at,
      'created_at', e.created_at,
      'album_photo_count', (select count(*) from public.album_photos p where p.event_id = e.id),
      'welcome_backdrop_count', coalesce(array_length(e.welcome_backdrop_urls, 1), 0)
    )
    from public.events e
    join public.tenants t on t.id = e.tenant_id
    order by
      e.is_demo asc,
      (e.media_purged_at is not null) asc,
      e.expires_at asc nulls last,
      e.created_at desc;
end;
$$;

create or replace function public.console_update_event_retention(
  p_event_id uuid,
  p_expires_at timestamptz default null,
  p_extend_days integer default null,
  p_is_demo boolean default null,
  p_retention_days integer default null,
  p_reset_auto boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_next_expires timestamptz;
  v_next_manual boolean;
  v_next_is_demo boolean;
  v_next_retention_days integer;
  v_summary text;
begin
  perform public.require_superadmin();

  select * into v_event
  from public.events
  where id = p_event_id
  for update;

  if not found then
    raise exception 'Acara tidak ditemukan.' using errcode = 'P0001';
  end if;

  v_next_expires := v_event.expires_at;
  v_next_manual := v_event.expires_at_manual;
  v_next_is_demo := coalesce(p_is_demo, v_event.is_demo);
  v_next_retention_days := v_event.retention_days;

  if p_retention_days is not null then
    if p_retention_days = 0 then
      v_next_retention_days := null;
    elsif p_retention_days < 7 or p_retention_days > 3650 then
      raise exception 'Siklus retensi acara harus antara 7 hingga 3.650 hari.' using errcode = 'P0001';
    else
      v_next_retention_days := p_retention_days;
    end if;
  end if;

  if coalesce(p_reset_auto, false) then
    v_next_manual := false;
    v_next_expires := coalesce(v_event.date::timestamptz, v_event.created_at, now())
      + make_interval(days => coalesce(v_next_retention_days, public.get_default_retention_days()));
  elsif p_extend_days is not null then
    if p_extend_days < 1 or p_extend_days > 3650 then
      raise exception 'Durasi perpanjangan harus antara 1 hingga 3.650 hari.' using errcode = 'P0001';
    end if;
    v_next_expires := greatest(coalesce(v_event.expires_at, now()), now())
      + make_interval(days => p_extend_days);
    v_next_manual := true;
  elsif p_expires_at is not null then
    v_next_expires := p_expires_at;
    v_next_manual := true;
  end if;

  update public.events
  set
    retention_days = v_next_retention_days,
    expires_at = v_next_expires,
    expires_at_manual = v_next_manual,
    is_demo = v_next_is_demo,
    updated_at = now()
  where id = p_event_id
  returning * into v_event;

  v_summary := case
    when p_is_demo is not null and p_expires_at is null and p_extend_days is null and not coalesce(p_reset_auto, false) then
      format(
        '%s status Demo pada acara %s',
        case when v_event.is_demo then 'Mengaktifkan' else 'Menonaktifkan' end,
        v_event.name
      )
    when coalesce(p_reset_auto, false) then
      format('Mengembalikan batas retensi otomatis acara %s', v_event.name)
    when p_extend_days is not null then
      format('Memperpanjang masa aktif media acara %s (+%s hari)', v_event.name, p_extend_days)
    else
      format('Memperbarui pengaturan retensi media acara %s', v_event.name)
  end;

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, event_id, summary, detail)
  values (
    auth.uid(),
    public.superadmin_email(),
    'update_event_retention',
    'event',
    v_event.id,
    v_event.tenant_id,
    v_event.id,
    v_summary,
    jsonb_build_object(
      'retention_days', v_event.retention_days,
      'expires_at', v_event.expires_at,
      'expires_at_manual', v_event.expires_at_manual,
      'is_demo', v_event.is_demo
    )
  );

  return jsonb_build_object(
    'ok', true,
    'id', v_event.id,
    'retention_days', v_event.retention_days,
    'effective_retention_days', coalesce(v_event.retention_days, public.get_default_retention_days()),
    'expires_at', v_event.expires_at,
    'expires_at_manual', v_event.expires_at_manual,
    'is_demo', v_event.is_demo,
    'media_purged_at', v_event.media_purged_at
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. LEAST-PRIVILEGE EXECUTION GRANTS
-- ---------------------------------------------------------------------------
revoke all on function public.get_default_retention_days() from public, anon, authenticated;
revoke all on function public.get_media_retention_policy() from public, anon;
revoke all on function public.console_update_retention_policy(integer, integer, boolean) from public, anon;
revoke all on function public.console_list_retention_events() from public, anon;
revoke all on function public.console_update_event_retention(uuid, timestamptz, integer, boolean, integer, boolean) from public, anon;

grant execute on function public.get_media_retention_policy() to authenticated;
grant execute on function public.console_update_retention_policy(integer, integer, boolean) to authenticated;
grant execute on function public.console_list_retention_events() to authenticated;
grant execute on function public.console_update_event_retention(uuid, timestamptz, integer, boolean, integer, boolean) to authenticated;
