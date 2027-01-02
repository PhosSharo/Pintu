-- =============================================================================
-- NERO · Modular Package Presets & Granular Entitlements Architecture
-- =============================================================================
-- Idempotent migration implementing:
--   1. Adds `package_preset` (CHECK-constrained enum) and `entitlements` (jsonb)
--      to `public.events` with safe `full_suite` backfill for all existing & demo events.
--   2. Canonical SQL helpers (`preset_entitlements_json`, `resolve_event_entitlements_json`,
--      `theme_tier_rank`, `invitation_template_tier`, `can_access_theme_tier`,
--      `allowed_templates_for_theme_tier`, `count_invitation_config_assets`).
--   3. Protects `package_preset` and `entitlements` strictly to Superadmin / `service_role`
--      in both `sync_event_retention_expires_at()` (INSERT) and `guard_event_update()` (UPDATE).
--   4. Adds Superadmin RPC `console_update_event_entitlements(...)` with audit logging
--      to `console_audit_logs` and optional automatic retention cycle sync (120 / 365 days).
--   5. Adds `console_list_all_events()` & `console_create_event(...)`, and extends
--      `console_list_events()` & `console_list_tenants()` with `package_preset` & `entitlements`.
--   6. Exposes non-sensitive `package_preset` & `entitlements` in public/couple RPCs
--      (`fetch_public_invitation`, `fetch_couple_portal_public_info`, `fetch_layar_sapa_config`,
--      `fetch_layar_sapa_recent_arrivals`, `fetch_public_album`, `join_public_album`,
--      `register_album_photo`, `couple_update_invitation_studio`, `resolve_event_invitation_entitlements`).
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. ADD `package_preset` & `entitlements` TO `public.events` + BACKFILL
-- ---------------------------------------------------------------------------
alter table public.events
  add column if not exists package_preset text not null default 'full_suite',
  add column if not exists entitlements jsonb not null default '{}'::jsonb;

do $$
begin
  alter table public.events
    add constraint events_package_preset_check
    check (
      package_preset in (
        'invitation_lite',
        'invitation_signature',
        'invitation_exclusive',
        'guestbook_only',
        'full_suite',
        'custom'
      )
    );
exception when duplicate_object then null;
end $$;

create index if not exists events_package_preset_idx
  on public.events (package_preset);

-- Backfill existing & demo events safely to complete `full_suite` entitlements JSON
update public.events
set
  package_preset = 'full_suite',
  entitlements = jsonb_build_object(
    'invitation', true,
    'guestbook', true,
    'album', true,
    'theme_tier', 'exclusive',
    'max_assets', null,
    'digital_gift', true,
    'seating', true,
    'welcome_screen', true
  )
where entitlements = '{}'::jsonb
   or not (entitlements ? 'invitation')
   or not (entitlements ? 'guestbook')
   or not (entitlements ? 'album');

-- ---------------------------------------------------------------------------
-- 2. CANONICAL ENTITLEMENTS & THEME TIER HELPERS
-- ---------------------------------------------------------------------------
create or replace function public.preset_entitlements_json(p_preset text)
returns jsonb
language sql
immutable
set search_path = public, pg_temp
as $$
  select case lower(btrim(coalesce(p_preset, '')))
    when 'invitation_lite' then jsonb_build_object(
      'invitation', true,
      'guestbook', false,
      'album', false,
      'theme_tier', 'standard',
      'max_assets', 75,
      'digital_gift', false,
      'seating', false,
      'welcome_screen', false
    )
    when 'invitation_signature' then jsonb_build_object(
      'invitation', true,
      'guestbook', false,
      'album', false,
      'theme_tier', 'signature',
      'max_assets', 75,
      'digital_gift', true,
      'seating', false,
      'welcome_screen', false
    )
    when 'invitation_exclusive' then jsonb_build_object(
      'invitation', true,
      'guestbook', false,
      'album', true,
      'theme_tier', 'exclusive',
      'max_assets', null,
      'digital_gift', true,
      'seating', false,
      'welcome_screen', false
    )
    when 'guestbook_only' then jsonb_build_object(
      'invitation', false,
      'guestbook', true,
      'album', false,
      'theme_tier', 'standard',
      'max_assets', 0,
      'digital_gift', false,
      'seating', true,
      'welcome_screen', true
    )
    else jsonb_build_object(
      'invitation', true,
      'guestbook', true,
      'album', true,
      'theme_tier', 'exclusive',
      'max_assets', null,
      'digital_gift', true,
      'seating', true,
      'welcome_screen', true
    )
  end
$$;

create or replace function public.preset_suggested_retention_days(
  p_preset text,
  p_entitlements jsonb default null
)
returns integer
language sql
immutable
set search_path = public, pg_temp
as $$
  select case lower(btrim(coalesce(p_preset, '')))
    when 'invitation_lite' then 120
    when 'invitation_signature' then 120
    when 'guestbook_only' then 120
    when 'invitation_exclusive' then 365
    when 'full_suite' then 365
    else case
      when coalesce((p_entitlements->>'album')::boolean, false)
        or (
          coalesce((p_entitlements->>'invitation')::boolean, false)
          and (
            coalesce(p_entitlements->>'theme_tier', '') = 'exclusive'
            or (p_entitlements ? 'max_assets' and p_entitlements->'max_assets' = 'null'::jsonb)
          )
        )
        then 365
      else 120
    end
  end
$$;

create or replace function public.theme_tier_rank(p_tier text)
returns integer
language sql
immutable
set search_path = public, pg_temp
as $$
  select case lower(btrim(coalesce(p_tier, 'standard')))
    when 'exclusive' then 3
    when 'signature' then 2
    else 1
  end
$$;

create or replace function public.invitation_template_tier(p_template text)
returns text
language sql
immutable
set search_path = public, pg_temp
as $$
  select case lower(btrim(coalesce(p_template, '')))
    when 'palembang-papercut' then 'exclusive'
    when 'keraton-noir-25d' then 'signature'
    else 'standard'
  end
$$;

create or replace function public.can_access_theme_tier(
  p_allowed_tier text,
  p_template text
)
returns boolean
language sql
immutable
set search_path = public, pg_temp
as $$
  select public.theme_tier_rank(p_allowed_tier) >= public.theme_tier_rank(public.invitation_template_tier(p_template))
$$;

create or replace function public.allowed_templates_for_theme_tier(p_tier text)
returns text[]
language sql
immutable
set search_path = public, pg_temp
as $$
  select case lower(btrim(coalesce(p_tier, 'standard')))
    when 'exclusive' then array['ivory-editorial', 'keraton-noir-25d', 'palembang-papercut']::text[]
    when 'signature' then array['ivory-editorial', 'keraton-noir-25d']::text[]
    else array['ivory-editorial']::text[]
  end
$$;

create or replace function public.resolve_event_entitlements_json(
  p_preset text,
  p_entitlements jsonb
)
returns jsonb
language plpgsql
immutable
set search_path = public, pg_temp
as $$
declare
  v_preset text := lower(btrim(coalesce(p_preset, 'full_suite')));
  v_fallback_preset text := case
    when v_preset in ('invitation_lite', 'invitation_signature', 'invitation_exclusive', 'guestbook_only', 'full_suite')
      then v_preset
    else 'full_suite'
  end;
  v_base jsonb := public.preset_entitlements_json(v_fallback_preset);
  v_src jsonb := case
    when p_entitlements is not null and jsonb_typeof(p_entitlements) = 'object'
      then p_entitlements
    else '{}'::jsonb
  end;
  v_inv boolean;
  v_gb boolean;
  v_alb boolean;
  v_tier text;
  v_max_assets jsonb;
  v_max_num integer;
  v_gift boolean;
  v_seating boolean;
  v_welcome boolean;
begin
  if not (
    v_src ? 'invitation'
    or v_src ? 'guestbook'
    or v_src ? 'album'
    or v_src ? 'theme_tier'
    or v_src ? 'max_assets'
    or v_src ? 'digital_gift'
    or v_src ? 'seating'
    or v_src ? 'welcome_screen'
  ) then
    return v_base;
  end if;

  v_inv := case when jsonb_typeof(v_src->'invitation') = 'boolean'
    then (v_src->>'invitation')::boolean
    else (v_base->>'invitation')::boolean end;
  v_gb := case when jsonb_typeof(v_src->'guestbook') = 'boolean'
    then (v_src->>'guestbook')::boolean
    else (v_base->>'guestbook')::boolean end;
  v_alb := case when jsonb_typeof(v_src->'album') = 'boolean'
    then (v_src->>'album')::boolean
    else (v_base->>'album')::boolean end;

  v_tier := lower(btrim(coalesce(v_src->>'theme_tier', v_base->>'theme_tier', 'exclusive')));
  if v_tier not in ('standard', 'signature', 'exclusive') then
    v_tier := coalesce(v_base->>'theme_tier', 'exclusive');
  end if;

  if not v_inv then
    v_tier := 'standard';
    v_max_assets := '0'::jsonb;
    v_gift := false;
  else
    if v_src ? 'max_assets' then
      if v_src->'max_assets' = 'null'::jsonb then
        v_max_assets := 'null'::jsonb;
      elsif jsonb_typeof(v_src->'max_assets') = 'number' then
        v_max_num := greatest(0, least(100000, round((v_src->>'max_assets')::numeric)::integer));
        v_max_assets := to_jsonb(v_max_num);
      else
        v_max_assets := v_base->'max_assets';
      end if;
    else
      v_max_assets := v_base->'max_assets';
    end if;

    v_gift := case when jsonb_typeof(v_src->'digital_gift') = 'boolean'
      then (v_src->>'digital_gift')::boolean
      else (v_base->>'digital_gift')::boolean end;
  end if;

  if not v_gb then
    v_seating := false;
    v_welcome := false;
  else
    v_seating := case when jsonb_typeof(v_src->'seating') = 'boolean'
      then (v_src->>'seating')::boolean
      else (v_base->>'seating')::boolean end;
    v_welcome := case when jsonb_typeof(v_src->'welcome_screen') = 'boolean'
      then (v_src->>'welcome_screen')::boolean
      else (v_base->>'welcome_screen')::boolean end;
  end if;

  return jsonb_build_object(
    'invitation', v_inv,
    'guestbook', v_gb,
    'album', v_alb,
    'theme_tier', v_tier,
    'max_assets', v_max_assets,
    'digital_gift', v_gift,
    'seating', v_seating,
    'welcome_screen', v_welcome
  );
end;
$$;

create or replace function public.count_invitation_config_assets(p_config jsonb)
returns integer
language sql
immutable
set search_path = public, pg_temp
as $$
  with raw_urls as (
    select nullif(btrim(coalesce(p_config->>'desktopBackdropUrl', '')), '') as u
    union all select nullif(btrim(coalesce(p_config->>'waShareThumbnailUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'cover'->>'heroPhotoUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'cover'->>'heroVideoUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'couple'->'bride'->>'photoUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'couple'->'groom'->>'photoUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'video'->>'uploadedUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'video'->>'posterUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'gift'->>'qrisImageUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'music'->>'audioUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'customAssets'->>'bgTextureUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'customAssets'->>'topArchUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'customAssets'->>'sideLeftUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'customAssets'->>'sideRightUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'customAssets'->>'bottomOrnamentUrl', '')), '')
    union all select nullif(btrim(coalesce(p_config->'customAssets'->>'motionOverlayUrl', '')), '')
    union all
    select nullif(btrim(coalesce(elem->>'photoUrl', '')), '')
    from jsonb_array_elements(
      case
        when jsonb_typeof(p_config->'story'->'items') = 'array' then p_config->'story'->'items'
        else '[]'::jsonb
      end
    ) as elem
    union all
    select nullif(btrim(coalesce(elem->>'url', '')), '')
    from jsonb_array_elements(
      case
        when jsonb_typeof(p_config->'gallery'->'photos') = 'array' then p_config->'gallery'->'photos'
        else '[]'::jsonb
      end
    ) as elem
  )
  select count(distinct u)::integer
  from raw_urls
  where u is not null
    and left(u, 25) <> '/placeholder-bride-photo/'
$$;

-- ---------------------------------------------------------------------------
-- 3. LOCK `package_preset` & `entitlements` ON INSERT & UPDATE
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
      new.package_preset := 'full_suite';
      new.entitlements := public.preset_entitlements_json('full_suite');
    else
      new.package_preset := coalesce(nullif(btrim(new.package_preset), ''), 'full_suite');
      new.entitlements := public.resolve_event_entitlements_json(new.package_preset, new.entitlements);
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
  v_ent jsonb;
  v_max_assets integer;
  v_asset_count integer;
  v_template text;
begin
  if public.is_superadmin() or current_user in ('postgres', 'supabase_admin', 'service_role') then
    return new;
  end if;

  if public.is_tenant_admin() then
    -- Strictly lock package_preset and entitlements to Superadmin / service_role
    if (
      new.package_preset,
      new.entitlements
    ) is distinct from (
      old.package_preset,
      old.entitlements
    ) then
      raise exception 'Paket dan hak akses modul acara hanya dapat diatur oleh Superadmin.' using errcode = 'P0001';
    end if;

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

    v_ent := public.resolve_event_entitlements_json(old.package_preset, old.entitlements);

    -- Prevent WO Admin from enabling disabled modules via legacy `module_flags`
    if new.module_flags is distinct from old.module_flags then
      if coalesce((new.module_flags->>'invitation')::boolean, false)
         and not coalesce((v_ent->>'invitation')::boolean, false) then
        raise exception 'Modul Undangan Digital belum termasuk dalam paket acara ini.' using errcode = 'P0001';
      end if;
      if coalesce((new.module_flags->>'album')::boolean, false)
         and not coalesce((v_ent->>'album')::boolean, false) then
        raise exception 'Modul Live Wedding Album belum termasuk dalam paket acara ini.' using errcode = 'P0001';
      end if;
    end if;

    -- Validate invitation template tier & asset cap against entitlements
    if (new.invitation_template, new.invitation_config)
       is distinct from (old.invitation_template, old.invitation_config) then
      if not coalesce((v_ent->>'invitation')::boolean, false) then
        raise exception 'Modul Undangan Digital belum aktif pada paket acara ini.' using errcode = 'P0001';
      end if;

      v_template := case
        when new.invitation_template = 'sage-botanika' then 'ivory-editorial'
        else new.invitation_template
      end;

      if new.invitation_template is distinct from old.invitation_template
         and not public.can_access_theme_tier(v_ent->>'theme_tier', v_template) then
        raise exception 'Tema undangan yang dipilih membutuhkan paket yang lebih tinggi.' using errcode = 'P0001';
      end if;

      if (v_ent ? 'max_assets') and v_ent->'max_assets' <> 'null'::jsonb then
        v_max_assets := (v_ent->>'max_assets')::integer;
        v_asset_count := public.count_invitation_config_assets(new.invitation_config);
        if v_asset_count > v_max_assets then
          raise exception 'Jumlah aset undangan (% aset) melebihi batas paket (% aset).', v_asset_count, v_max_assets
            using errcode = 'P0001';
        end if;
      end if;
    end if;

    return new;
  end if;

  if (
    new.name,
    new.date,
    new.type,
    new.status,
    new.package_preset,
    new.entitlements,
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
    old.package_preset,
    old.entitlements,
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
-- 4. SUPERADMIN RPC: `console_update_event_entitlements` + CONSOLE EVENT RPCs
-- ---------------------------------------------------------------------------
create or replace function public.console_update_event_entitlements(
  p_event_id uuid,
  p_package_preset text,
  p_entitlements jsonb,
  p_sync_retention boolean default false
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_preset text := lower(btrim(coalesce(p_package_preset, 'custom')));
  v_ent jsonb;
  v_inv boolean;
  v_alb boolean;
  v_tier text;
  v_allowed text[];
  v_next_retention_days integer;
  v_suggested_days integer;
  v_next_module_flags jsonb;
begin
  perform public.require_superadmin();

  if p_event_id is null then
    raise exception 'ID acara tidak valid.' using errcode = 'P0001';
  end if;

  if v_preset not in (
    'invitation_lite',
    'invitation_signature',
    'invitation_exclusive',
    'guestbook_only',
    'full_suite',
    'custom'
  ) then
    raise exception 'Preset paket tidak dikenali.' using errcode = 'P0001';
  end if;

  select * into v_event
  from public.events
  where id = p_event_id
  for update;

  if not found then
    raise exception 'Acara tidak ditemukan.' using errcode = 'P0001';
  end if;

  v_ent := public.resolve_event_entitlements_json(v_preset, p_entitlements);
  v_inv := coalesce((v_ent->>'invitation')::boolean, false);
  v_alb := coalesce((v_ent->>'album')::boolean, false);
  v_tier := coalesce(v_ent->>'theme_tier', 'standard');
  v_allowed := public.allowed_templates_for_theme_tier(v_tier);

  v_next_module_flags := jsonb_set(
    jsonb_set(
      coalesce(v_event.module_flags, '{"invitation":true,"album":true,"tips":false}'::jsonb),
      '{invitation}',
      to_jsonb(v_inv),
      true
    ),
    '{album}',
    to_jsonb(v_alb),
    true
  );

  v_next_retention_days := v_event.retention_days;
  if coalesce(p_sync_retention, false) and not coalesce(v_event.expires_at_manual, false) then
    v_suggested_days := public.preset_suggested_retention_days(v_preset, v_ent);
    v_next_retention_days := v_suggested_days;
  end if;

  update public.events
  set
    package_preset = v_preset,
    entitlements = v_ent,
    module_flags = v_next_module_flags,
    allowed_invitation_templates = v_allowed,
    invitation_video_mode = case when v_inv then 'embed_and_upload' else 'none' end,
    retention_days = v_next_retention_days,
    updated_at = now()
  where id = p_event_id
  returning * into v_event;

  insert into public.audit_logs
    (tenant_id, event_id, action, target_type, target_id, summary)
  values (
    v_event.tenant_id,
    v_event.id,
    'update_event_entitlements',
    'event',
    v_event.id,
    format('Memperbarui paket & modul acara (%s)', v_event.package_preset)
  );

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, event_id, summary, detail)
  values (
    auth.uid(),
    public.superadmin_email(),
    'update_event_entitlements',
    'event',
    v_event.id,
    v_event.tenant_id,
    v_event.id,
    format('Mengatur paket "%s" pada acara %s', v_event.package_preset, v_event.name),
    jsonb_build_object(
      'package_preset', v_event.package_preset,
      'entitlements', v_event.entitlements,
      'sync_retention', coalesce(p_sync_retention, false),
      'retention_days', v_event.retention_days,
      'expires_at', v_event.expires_at
    )
  );

  return jsonb_build_object(
    'ok', true,
    'event_id', v_event.id,
    'package_preset', v_event.package_preset,
    'entitlements', v_event.entitlements,
    'module_flags', v_event.module_flags,
    'allowed_invitation_templates', to_jsonb(v_event.allowed_invitation_templates),
    'invitation_video_mode', v_event.invitation_video_mode,
    'retention_days', v_event.retention_days,
    'expires_at', v_event.expires_at,
    'expires_at_manual', v_event.expires_at_manual,
    'updated_at', v_event.updated_at
  );
end;
$$;

-- Superadmin RPC: create a new event for a tenant with Package Preset + Entitlements
create or replace function public.console_create_event(
  p_tenant_id uuid,
  p_name text,
  p_date date default null,
  p_type text default 'pernikahan',
  p_package_preset text default 'full_suite',
  p_entitlements jsonb default null,
  p_sync_retention boolean default true
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant public.tenants%rowtype;
  v_name text := btrim(coalesce(p_name, ''));
  v_type text := case when lower(btrim(coalesce(p_type, ''))) = 'acara_umum' then 'acara_umum' else 'pernikahan' end;
  v_preset text := lower(btrim(coalesce(p_package_preset, 'full_suite')));
  v_ent jsonb;
  v_inv boolean;
  v_alb boolean;
  v_tier text;
  v_allowed text[];
  v_ret_days integer := null;
  v_event public.events%rowtype;
begin
  perform public.require_superadmin();

  if p_tenant_id is null then
    raise exception 'Instansi wajib dipilih.' using errcode = 'P0001';
  end if;
  if length(v_name) < 2 or length(v_name) > 120 then
    raise exception 'Nama acara wajib diisi (2–120 karakter).' using errcode = 'P0001';
  end if;
  if v_preset not in (
    'invitation_lite',
    'invitation_signature',
    'invitation_exclusive',
    'guestbook_only',
    'full_suite',
    'custom'
  ) then
    raise exception 'Preset paket tidak dikenali.' using errcode = 'P0001';
  end if;

  select * into v_tenant from public.tenants where id = p_tenant_id;
  if not found then
    raise exception 'Instansi tidak ditemukan.' using errcode = 'P0001';
  end if;

  v_ent := public.resolve_event_entitlements_json(v_preset, p_entitlements);
  v_inv := coalesce((v_ent->>'invitation')::boolean, false);
  v_alb := coalesce((v_ent->>'album')::boolean, false);
  v_tier := coalesce(v_ent->>'theme_tier', 'standard');
  v_allowed := public.allowed_templates_for_theme_tier(v_tier);

  if coalesce(p_sync_retention, true) then
    v_ret_days := public.preset_suggested_retention_days(v_preset, v_ent);
  end if;

  insert into public.events (
    tenant_id,
    name,
    date,
    type,
    status,
    package_preset,
    entitlements,
    module_flags,
    allowed_invitation_templates,
    invitation_video_mode,
    retention_days
  ) values (
    p_tenant_id,
    v_name,
    p_date,
    v_type,
    'aktif',
    v_preset,
    v_ent,
    jsonb_build_object('invitation', v_inv, 'album', v_alb, 'tips', false),
    v_allowed,
    case when v_inv then 'embed_and_upload' else 'none' end,
    v_ret_days
  )
  returning * into v_event;

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, event_id, summary, detail)
  values (
    auth.uid(),
    public.superadmin_email(),
    'create_event',
    'event',
    v_event.id,
    v_event.tenant_id,
    v_event.id,
    format('Membuat acara "%s" (%s) di %s', v_event.name, v_event.package_preset, v_tenant.name),
    jsonb_build_object(
      'package_preset', v_event.package_preset,
      'entitlements', v_event.entitlements,
      'retention_days', v_event.retention_days,
      'expires_at', v_event.expires_at
    )
  );

  return jsonb_build_object(
    'id', v_event.id,
    'tenant_id', v_event.tenant_id,
    'tenant_name', v_tenant.name,
    'name', v_event.name,
    'date', v_event.date,
    'slug', v_event.slug,
    'portal_slug', v_event.portal_slug,
    'type', v_event.type,
    'status', v_event.status,
    'event_code', v_event.event_code,
    'package_preset', v_event.package_preset,
    'entitlements', v_event.entitlements,
    'module_flags', v_event.module_flags,
    'wa_blast_quota', v_event.wa_blast_quota,
    'wa_blast_used', v_event.wa_blast_used,
    'invitation_template', v_event.invitation_template,
    'allowed_invitation_templates', to_jsonb(v_event.allowed_invitation_templates),
    'max_invitation_photos', v_event.max_invitation_photos,
    'max_album_photos', v_event.max_album_photos,
    'invitation_video_mode', v_event.invitation_video_mode,
    'retention_days', v_event.retention_days,
    'expires_at', v_event.expires_at,
    'expires_at_manual', v_event.expires_at_manual,
    'is_demo', v_event.is_demo,
    'updated_at', v_event.updated_at,
    'guest_count', 0,
    'arrived_count', 0
  );
end;
$$;

-- Extend `console_list_events` with `package_preset`, `entitlements`, and retention fields
create or replace function public.console_list_events(p_tenant_id uuid)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_superadmin();
  return query
    select jsonb_build_object(
      'id', e.id,
      'tenant_id', e.tenant_id,
      'tenant_name', t.name,
      'name', e.name,
      'date', e.date,
      'slug', e.slug,
      'portal_slug', e.portal_slug,
      'type', e.type,
      'status', e.status,
      'event_code', e.event_code,
      'package_preset', e.package_preset,
      'entitlements', public.resolve_event_entitlements_json(e.package_preset, e.entitlements),
      'module_flags', e.module_flags,
      'wa_blast_quota', e.wa_blast_quota,
      'wa_blast_used', e.wa_blast_used,
      'invitation_template', e.invitation_template,
      'allowed_invitation_templates', to_jsonb(e.allowed_invitation_templates),
      'max_invitation_photos', e.max_invitation_photos,
      'max_album_photos', e.max_album_photos,
      'invitation_video_mode', e.invitation_video_mode,
      'effective_allowed_invitation_templates', to_jsonb(coalesce(e.allowed_invitation_templates, t.allowed_invitation_templates)),
      'effective_max_invitation_photos', coalesce(e.max_invitation_photos, t.max_invitation_photos),
      'effective_max_album_photos', coalesce(e.max_album_photos, t.max_album_photos),
      'effective_invitation_video_mode', coalesce(e.invitation_video_mode, t.invitation_video_mode),
      'retention_days', e.retention_days,
      'expires_at', e.expires_at,
      'expires_at_manual', e.expires_at_manual,
      'is_demo', e.is_demo,
      'updated_at', e.updated_at,
      'guest_count', (select count(*) from public.guests g where g.event_id = e.id),
      'arrived_count', (
        select count(*) from public.guests g
        where g.event_id = e.id and g.attendance_status = 'hadir'
      )
    )
    from public.events e
    join public.tenants t on t.id = e.tenant_id
    where e.tenant_id = p_tenant_id
    order by e.created_at desc;
end;
$$;

-- New Superadmin RPC: list all events across all tenants for the "Paket & Modul" Control Center
create or replace function public.console_list_all_events()
returns setof jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_superadmin();
  return query
    select jsonb_build_object(
      'id', e.id,
      'tenant_id', e.tenant_id,
      'tenant_name', t.name,
      'name', e.name,
      'date', e.date,
      'slug', e.slug,
      'portal_slug', e.portal_slug,
      'type', e.type,
      'status', e.status,
      'event_code', e.event_code,
      'package_preset', e.package_preset,
      'entitlements', public.resolve_event_entitlements_json(e.package_preset, e.entitlements),
      'module_flags', e.module_flags,
      'wa_blast_quota', e.wa_blast_quota,
      'wa_blast_used', e.wa_blast_used,
      'invitation_template', e.invitation_template,
      'allowed_invitation_templates', to_jsonb(e.allowed_invitation_templates),
      'max_invitation_photos', e.max_invitation_photos,
      'max_album_photos', e.max_album_photos,
      'invitation_video_mode', e.invitation_video_mode,
      'retention_days', e.retention_days,
      'expires_at', e.expires_at,
      'expires_at_manual', e.expires_at_manual,
      'is_demo', e.is_demo,
      'updated_at', e.updated_at,
      'guest_count', (select count(*) from public.guests g where g.event_id = e.id),
      'arrived_count', (
        select count(*) from public.guests g
        where g.event_id = e.id and g.attendance_status = 'hadir'
      )
    )
    from public.events e
    join public.tenants t on t.id = e.tenant_id
    order by e.status asc, e.created_at desc;
end;
$$;

-- Extend `console_list_tenants` so `event_codes` carries `package_preset` & `entitlements`
create or replace function public.console_list_tenants()
returns setof jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_superadmin();
  return query
    select jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'status', t.status,
      'max_events', t.max_events,
      'valid_until', t.valid_until,
      'created_at', t.created_at,
      'allowed_invitation_templates', to_jsonb(t.allowed_invitation_templates),
      'max_invitation_photos', t.max_invitation_photos,
      'max_album_photos', t.max_album_photos,
      'invitation_video_mode', t.invitation_video_mode,
      'used_events', (select count(*) from public.events e where e.tenant_id = t.id),
      'total_guests', (select count(*) from public.guests g where g.tenant_id = t.id),
      'total_staff', (select count(*) from public.staff_members s where s.tenant_id = t.id),
      'pending_codes', (
        select count(*) from public.activation_codes c
        where c.tenant_id = t.id
          and c.redemption_count = 0
          and (c.expires_at is null or c.expires_at > now())
      ),
      'redeemed_codes', (
        select count(*) from public.activation_codes c
        where c.tenant_id = t.id
          and c.redemption_count > 0
      ),
      'activation_codes', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'code_display', c.code_display,
            'expires_at', c.expires_at,
            'label', c.label,
            'created_at', c.created_at
          )
          order by c.created_at desc
        ), '[]'::jsonb)
        from public.activation_codes c
        where c.tenant_id = t.id
          and c.redemption_count = 0
          and (c.expires_at is null or c.expires_at > now())
      ),
      'event_codes', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'id', e.id,
            'name', e.name,
            'date', e.date,
            'status', e.status,
            'event_code', e.event_code,
            'package_preset', e.package_preset,
            'entitlements', public.resolve_event_entitlements_json(e.package_preset, e.entitlements)
          )
          order by e.status asc, e.created_at desc
        ), '[]'::jsonb)
        from public.events e
        where e.tenant_id = t.id
      ),
      'last_activity_at', coalesce(
        (select max(a.created_at) from public.audit_logs a where a.tenant_id = t.id),
        (select max(e.updated_at) from public.events e where e.tenant_id = t.id),
        t.created_at
      )
    )
    from public.tenants t
    order by t.created_at desc;
end;
$$;

-- ---------------------------------------------------------------------------
-- 5. STUDIO & COUPLE / PUBLIC LOOKUP RPCs WITH ENTITLEMENTS EXPOSURE
-- ---------------------------------------------------------------------------
create or replace function public.resolve_event_invitation_entitlements(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_ent jsonb;
  v_allowed text[];
  v_max_inv integer;
  v_max_alb integer;
  v_video text;
  v_effective_template text;
begin
  select * into v_event from public.events where id = p_event_id;
  if not found then
    return null;
  end if;

  select * into v_tenant from public.tenants where id = v_event.tenant_id;
  v_ent := public.resolve_event_entitlements_json(v_event.package_preset, v_event.entitlements);

  v_allowed := public.allowed_templates_for_theme_tier(v_ent->>'theme_tier');
  v_max_inv := case
    when (v_ent ? 'max_assets') and v_ent->'max_assets' <> 'null'::jsonb
      then (v_ent->>'max_assets')::integer
    else 9999
  end;
  v_max_alb := coalesce(v_event.max_album_photos, v_tenant.max_album_photos, 150);
  v_video := case
    when coalesce((v_ent->>'invitation')::boolean, false) then 'embed_and_upload'
    else 'none'
  end;
  v_effective_template := case
    when public.is_valid_invitation_template(v_event.invitation_template) then v_event.invitation_template
    else 'ivory-editorial'
  end;

  return jsonb_build_object(
    'event_id', v_event.id,
    'package_preset', v_event.package_preset,
    'event_entitlements', v_ent,
    'invitation_template', v_effective_template,
    'allowed_invitation_templates', to_jsonb(v_allowed),
    'max_invitation_photos', v_max_inv,
    'max_album_photos', v_max_alb,
    'invitation_video_mode', v_video,
    'overrides', jsonb_build_object(
      'allowed_invitation_templates', to_jsonb(v_event.allowed_invitation_templates),
      'max_invitation_photos', v_event.max_invitation_photos,
      'max_album_photos', v_event.max_album_photos,
      'invitation_video_mode', v_event.invitation_video_mode
    ),
    'tenant_defaults', jsonb_build_object(
      'allowed_invitation_templates', to_jsonb(coalesce(v_tenant.allowed_invitation_templates, array['ivory-editorial', 'keraton-noir-25d']::text[])),
      'max_invitation_photos', coalesce(v_tenant.max_invitation_photos, 75),
      'max_album_photos', coalesce(v_tenant.max_album_photos, 150),
      'invitation_video_mode', 'embed_and_upload'
    )
  );
end;
$$;

create or replace function public.couple_update_invitation_studio(
  p_event_id uuid,
  p_invitation_template text,
  p_invitation_config jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_ent jsonb;
  v_template text := btrim(coalesce(p_invitation_template, ''));
  v_config jsonb := coalesce(p_invitation_config, '{}'::jsonb);
  v_max_assets integer;
  v_asset_count integer;
begin
  if p_event_id is null then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan', 'message', 'Acara tidak ditemukan.');
  end if;

  if not (
    public.is_superadmin()
    or public.is_event_couple(p_event_id)
    or (public.is_tenant_admin() and public.can_access_event(p_event_id))
  ) then
    return jsonb_build_object('ok', false, 'error', 'forbidden', 'message', 'Anda tidak memiliki izin mengubah undangan acara ini.');
  end if;

  if jsonb_typeof(v_config) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'invalid_config', 'message', 'Format konfigurasi undangan tidak valid.');
  end if;

  select * into v_event from public.events where id = p_event_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan', 'message', 'Acara tidak ditemukan.');
  end if;

  v_ent := public.resolve_event_entitlements_json(v_event.package_preset, v_event.entitlements);

  if not coalesce((v_ent->>'invitation')::boolean, false) then
    return jsonb_build_object(
      'ok', false,
      'error', 'module_disabled',
      'message', 'Modul Undangan Digital belum aktif pada paket acara ini.'
    );
  end if;

  if v_template = '' then
    v_template := v_event.invitation_template;
  end if;
  if v_template = 'sage-botanika' then
    v_template := 'ivory-editorial';
  end if;

  if not public.is_valid_invitation_template(v_template) then
    return jsonb_build_object('ok', false, 'error', 'template_tidak_valid', 'message', 'Tema undangan tidak dikenali.');
  end if;

  if not public.can_access_theme_tier(v_ent->>'theme_tier', v_template) then
    return jsonb_build_object(
      'ok', false,
      'error', 'template_terkunci',
      'message', format(
        'Tema ini tersedia di paket %s — hubungi admin NERO untuk upgrade.',
        initcap(public.invitation_template_tier(v_template))
      )
    );
  end if;

  if (v_ent ? 'max_assets') and v_ent->'max_assets' <> 'null'::jsonb then
    v_max_assets := (v_ent->>'max_assets')::integer;
    v_asset_count := public.count_invitation_config_assets(v_config);
    if v_asset_count > v_max_assets then
      return jsonb_build_object(
        'ok', false,
        'error', 'kuota_aset_penuh',
        'message', format('Jumlah aset undangan (%s aset) melebihi batas paket (%s aset).', v_asset_count, v_max_assets),
        'max_assets', v_max_assets
      );
    end if;
  end if;

  update public.events
  set
    invitation_template = v_template,
    invitation_config = v_config,
    updated_at = now()
  where id = p_event_id
  returning * into v_event;

  return jsonb_build_object(
    'ok', true,
    'invitation_template', v_event.invitation_template,
    'invitation_config', v_event.invitation_config,
    'updated_at', v_event.updated_at
  );
end;
$$;

-- Expose `package_preset` & `entitlements` in `fetch_public_invitation`
create or replace function public.fetch_public_invitation(
  p_token text,
  p_event_slug text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := btrim(coalesce(p_token, ''));
  v_expected_slug text := lower(btrim(coalesce(p_event_slug, '')));
  v_guest public.guests%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_ent jsonb;
  v_table_name text := null;
  v_album_slug text := null;
  v_allowed text[];
  v_requested_template text;
  v_effective_template text;
  v_max_assets integer;
begin
  if v_token = '' or v_expected_slug = '' then
    return null;
  end if;

  select * into v_guest
  from public.guests g
  where g.invite_token = v_token
  limit 1;
  if not found then
    return null;
  end if;

  select * into v_event from public.events e where e.id = v_guest.event_id;
  if not found or v_event.status <> 'aktif' then
    return null;
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return null;
  end if;

  if lower(coalesce(nullif(btrim(v_event.slug), ''), '')) <> v_expected_slug
     and lower(coalesce(nullif(btrim(v_event.portal_slug), ''), '')) <> v_expected_slug then
    return null;
  end if;

  v_ent := public.resolve_event_entitlements_json(v_event.package_preset, v_event.entitlements);

  if not coalesce((v_ent->>'invitation')::boolean, false)
     or not coalesce((v_event.module_flags->>'invitation')::boolean, false) then
    return jsonb_build_object(
      'error', 'module_disabled',
      'event', jsonb_build_object(
        'id', v_event.id,
        'name', v_event.name,
        'package_preset', v_event.package_preset,
        'entitlements', v_ent
      )
    );
  end if;

  v_allowed := public.allowed_templates_for_theme_tier(v_ent->>'theme_tier');
  v_max_assets := case
    when (v_ent ? 'max_assets') and v_ent->'max_assets' <> 'null'::jsonb
      then (v_ent->>'max_assets')::integer
    else 9999
  end;

  v_requested_template := case
    when v_event.invitation_template = 'sage-botanika' then 'ivory-editorial'
    else v_event.invitation_template
  end;

  if public.is_valid_invitation_template(v_requested_template)
     and (v_requested_template = any(v_allowed)) then
    v_effective_template := v_requested_template;
  elsif coalesce(array_length(v_allowed, 1), 0) > 0 then
    v_effective_template := v_allowed[1];
  else
    v_effective_template := 'ivory-editorial';
  end if;

  -- Only expose table assignment when Guestbook + Seating are enabled
  if v_guest.table_id is not null
     and coalesce((v_ent->>'guestbook')::boolean, false)
     and coalesce((v_ent->>'seating')::boolean, false) then
    select t.name into v_table_name from public.seat_tables t where t.id = v_guest.table_id;
  end if;

  -- Only expose Live Album link when Album is enabled
  if coalesce((v_ent->>'album')::boolean, false)
     and coalesce((v_event.module_flags->>'album')::boolean, false) then
    select nullif(btrim(c.slug), '') into v_album_slug
    from public.album_configs c
    where c.event_id = v_event.id
    limit 1;
  end if;

  return jsonb_build_object(
    'guest', jsonb_build_object(
      'id', v_guest.id,
      'title', v_guest.title,
      'name', v_guest.name,
      'people_invited', v_guest.people_invited,
      'invite_token', v_guest.invite_token,
      'session_scope', coalesce(v_guest.session_scope, 'keduanya'),
      'rsvp_status', v_guest.rsvp_status,
      'rsvp_pax', v_guest.rsvp_pax,
      'rsvp_note', v_guest.rsvp_note,
      'rsvp_at', v_guest.rsvp_at,
      'table_name', v_table_name
    ),
    'event', jsonb_build_object(
      'id', v_event.id,
      'name', v_event.name,
      'date', v_event.date,
      'slug', v_event.slug,
      'portal_slug', v_event.portal_slug,
      'package_preset', v_event.package_preset,
      'entitlements', v_ent,
      'invitation_template', v_effective_template,
      'invitation_config', coalesce(v_event.invitation_config, '{}'::jsonb),
      'invitation_video_mode', 'embed_and_upload',
      'max_invitation_photos', v_max_assets,
      'welcome_backdrop_urls', coalesce(to_jsonb(v_event.welcome_backdrop_urls), '[]'::jsonb),
      'album_slug', v_album_slug
    )
  );
end;
$$;

-- Expose `package_preset` & `entitlements` in `fetch_couple_portal_public_info`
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
  v_ent jsonb;
  v_has_account_row boolean := false;
  v_has_access boolean := false;
  v_is_active boolean := false;
  v_album_slug text := null;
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

  v_ent := public.resolve_event_entitlements_json(v_event.package_preset, v_event.entitlements);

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

  if coalesce((v_ent->>'album')::boolean, false)
     and coalesce((v_event.module_flags->>'album')::boolean, false) then
    select nullif(btrim(c.slug), '') into v_album_slug
    from public.album_configs c
    where c.event_id = v_event.id
    limit 1;
  end if;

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
    'couple_active', v_is_active,
    'package_preset', v_event.package_preset,
    'entitlements', v_ent,
    'album_slug', v_album_slug
  );
end;
$$;

-- Gate Layar Sapa strictly by `guestbook && welcome_screen` (works for `guestbook_only` too!)
create or replace function public.fetch_layar_sapa_config(
  p_event_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_ent jsonb;
  v_cover_path text := null;
  v_album_slug text := null;
begin
  if p_event_id is null then
    return null;
  end if;

  select * into v_event
  from public.events e
  where e.id = p_event_id;

  if not found or v_event.status <> 'aktif' then
    return null;
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return null;
  end if;

  v_ent := public.resolve_event_entitlements_json(v_event.package_preset, v_event.entitlements);

  if not coalesce((v_ent->>'guestbook')::boolean, false)
     or not coalesce((v_ent->>'welcome_screen')::boolean, false) then
    return jsonb_build_object(
      'ok', false,
      'error', 'module_disabled',
      'package_preset', v_event.package_preset,
      'entitlements', v_ent
    );
  end if;

  select
    nullif(btrim(c.cover_path), ''),
    case
      when coalesce((v_ent->>'album')::boolean, false)
           and coalesce((v_event.module_flags->>'album')::boolean, false)
        then nullif(btrim(c.slug), '')
      else null
    end
  into v_cover_path, v_album_slug
  from public.album_configs c
  where c.event_id = v_event.id
  limit 1;

  return jsonb_build_object(
    'ok', true,
    'id', v_event.id,
    'name', v_event.name,
    'date', v_event.date,
    'package_preset', v_event.package_preset,
    'entitlements', v_ent,
    'invitation_config', coalesce(v_event.invitation_config, '{}'::jsonb),
    'welcome_backdrop_urls', coalesce(to_jsonb(v_event.welcome_backdrop_urls), '[]'::jsonb),
    'welcome_slideshow_seconds', coalesce(v_event.welcome_slideshow_seconds, 8),
    'album_cover_path', v_cover_path,
    'album_slug', v_album_slug
  );
end;
$$;

create or replace function public.fetch_layar_sapa_recent_arrivals(
  p_event_id uuid,
  p_since timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_ent jsonb;
  v_since timestamptz := greatest(
    coalesce(p_since, now() - interval '2 minutes'),
    now() - interval '5 minutes'
  );
  v_items jsonb := '[]'::jsonb;
  v_seating boolean := false;
begin
  if p_event_id is null then
    return jsonb_build_object('ok', false, 'items', '[]'::jsonb);
  end if;

  select * into v_event from public.events e where e.id = p_event_id;
  if not found or v_event.status <> 'aktif' then
    return jsonb_build_object('ok', false, 'items', '[]'::jsonb);
  end if;

  v_ent := public.resolve_event_entitlements_json(v_event.package_preset, v_event.entitlements);
  if not coalesce((v_ent->>'guestbook')::boolean, false)
     or not coalesce((v_ent->>'welcome_screen')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'module_disabled', 'items', '[]'::jsonb);
  end if;

  v_seating := coalesce((v_ent->>'seating')::boolean, false);

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object('ok', false, 'items', '[]'::jsonb);
  end if;

  select coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'arrival_id', s.arrival_id,
          'guest_id', s.guest_id,
          'title', s.title,
          'name', s.name,
          'table_name', case when v_seating then s.table_name else null end,
          'is_vip', s.is_vip,
          'arrived_at', s.arrived_at
        )
        order by s.arrived_at asc, s.arrival_id asc
      )
      from (
        select
          a.id as arrival_id,
          g.id as guest_id,
          g.title,
          g.name,
          st.name as table_name,
          coalesce(gt.is_priority, false) as is_vip,
          a.arrived_at
        from public.arrivals a
        join public.guests g on g.id = a.guest_id
        left join public.seat_tables st on st.id = g.table_id
        left join public.guest_tiers gt on gt.id = g.tier_id
        where a.event_id = v_event.id
          and a.arrived_at > v_since
        order by a.arrived_at desc, a.id desc
        limit 15
      ) s
    ),
    '[]'::jsonb
  ) into v_items;

  return jsonb_build_object('ok', true, 'items', v_items, 'server_time', now());
end;
$$;

-- Gate `fetch_public_album` by `entitlements.album` (with subdomain/event slug lookup fallback)
create or replace function public.fetch_public_album(
  p_slug text,
  p_device_token text default null,
  p_invite_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_device text := nullif(btrim(coalesce(p_device_token, '')), '');
  v_invite text := nullif(btrim(coalesce(p_invite_token, '')), '');
  v_config public.album_configs%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_ent jsonb;
  v_is_revealed boolean;
  v_total_photos int := 0;
  v_participant_count int := 0;
  v_participant public.album_participants%rowtype;
  v_has_participant boolean := false;
  v_participant_photo_count int := 0;
  v_prefill_name text := null;
  v_guest_id uuid := null;
begin
  if v_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_config from public.album_configs c where c.slug = v_slug limit 1;
  if found then
    select * into v_event from public.events e where e.id = v_config.event_id;
  else
    -- Fallback: lookup by event vanity slug / portal_slug (e.g. `{slug}.neromoments.com/album`)
    select * into v_event
    from public.events e
    where lower(btrim(e.slug)) = v_slug or lower(btrim(e.portal_slug)) = v_slug
    limit 1;
    if not found then
      return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
    end if;
    select * into v_config from public.album_configs c where c.event_id = v_event.id limit 1;
  end if;

  if v_event.id is null or v_event.status <> 'aktif' then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  v_ent := public.resolve_event_entitlements_json(v_event.package_preset, v_event.entitlements);

  if not coalesce((v_ent->>'album')::boolean, false)
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object(
      'ok', false,
      'error', 'module_disabled',
      'package_preset', v_event.package_preset,
      'entitlements', v_ent
    );
  end if;

  if v_config.event_id is null then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  v_is_revealed := public.album_is_revealed(v_config.reveal_mode, v_config.reveal_at);

  select count(*)::int into v_total_photos
  from public.album_photos p
  where p.event_id = v_event.id
    and p.is_hidden = false
    and p.moderation_status = 'approved';

  select count(*)::int into v_participant_count
  from public.album_participants part
  where part.event_id = v_event.id;

  if v_invite is not null then
    select g.id, nullif(btrim(g.name), '') into v_guest_id, v_prefill_name
    from public.guests g
    where g.event_id = v_event.id and g.invite_token = v_invite
    limit 1;
  end if;

  if v_guest_id is not null then
    select * into v_participant
    from public.album_participants part
    where part.event_id = v_event.id and part.guest_id = v_guest_id
    order by part.created_at asc
    limit 1;

    if found then
      if v_device is not null
         and v_participant.device_token <> v_device
         and not exists (
           select 1 from public.album_participants other
           where other.event_id = v_event.id
             and other.device_token = v_device
             and other.id <> v_participant.id
         ) then
        update public.album_participants
        set device_token = v_device
        where id = v_participant.id
        returning * into v_participant;
      end if;

      v_has_participant := true;
      select count(*)::int into v_participant_photo_count
      from public.album_photos p
      where p.participant_id = v_participant.id
        and p.moderation_status <> 'rejected';
    end if;
  elsif v_device is not null then
    select * into v_participant
    from public.album_participants part
    where part.event_id = v_event.id
      and part.device_token = v_device
      and part.guest_id is null
    limit 1;

    if found then
      v_has_participant := true;
      select count(*)::int into v_participant_photo_count
      from public.album_photos p
      where p.participant_id = v_participant.id
        and p.moderation_status <> 'rejected';
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'config', jsonb_build_object(
      'event_id', v_config.event_id,
      'slug', v_config.slug,
      'cover_path', v_config.cover_path,
      'reveal_mode', v_config.reveal_mode,
      'reveal_at', v_config.reveal_at,
      'max_photos_per_guest', v_config.max_photos_per_guest,
      'default_filter', v_config.default_filter,
      'guest_can_view_all', v_config.guest_can_view_all,
      'created_at', v_config.created_at,
      'updated_at', v_config.updated_at
    ),
    'event', jsonb_build_object(
      'id', v_event.id,
      'name', v_event.name,
      'date', v_event.date,
      'slug', v_event.slug,
      'portal_slug', v_event.portal_slug,
      'couple_names', nullif(btrim(coalesce(v_event.invitation_config->>'coupleNames', '')), ''),
      'package_preset', v_event.package_preset,
      'entitlements', v_ent
    ),
    'is_revealed', v_is_revealed,
    'total_photos', v_total_photos,
    'participant_count', v_participant_count,
    'participant', case
      when v_has_participant then jsonb_build_object(
        'id', v_participant.id,
        'event_id', v_participant.event_id,
        'display_name', v_participant.display_name,
        'guest_id', v_participant.guest_id,
        'photo_count', v_participant_photo_count,
        'created_at', v_participant.created_at
      )
      else null
    end,
    'prefill_guest_name', v_prefill_name
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 6. LEAST-PRIVILEGE GRANTS
-- ---------------------------------------------------------------------------
-- Pure IMMUTABLE helper functions (no table access) must be executable by
-- `authenticated` because `guard_event_update()` runs as SECURITY INVOKER.
revoke all on function public.preset_entitlements_json(text) from public, anon;
revoke all on function public.preset_suggested_retention_days(text, jsonb) from public, anon;
revoke all on function public.theme_tier_rank(text) from public, anon;
revoke all on function public.invitation_template_tier(text) from public, anon;
revoke all on function public.can_access_theme_tier(text, text) from public, anon;
revoke all on function public.allowed_templates_for_theme_tier(text) from public, anon;
revoke all on function public.resolve_event_entitlements_json(text, jsonb) from public, anon;
revoke all on function public.count_invitation_config_assets(jsonb) from public, anon;

grant execute on function public.preset_entitlements_json(text) to authenticated;
grant execute on function public.preset_suggested_retention_days(text, jsonb) to authenticated;
grant execute on function public.theme_tier_rank(text) to authenticated;
grant execute on function public.invitation_template_tier(text) to authenticated;
grant execute on function public.can_access_theme_tier(text, text) to authenticated;
grant execute on function public.allowed_templates_for_theme_tier(text) to authenticated;
grant execute on function public.resolve_event_entitlements_json(text, jsonb) to authenticated;
grant execute on function public.count_invitation_config_assets(jsonb) to authenticated;

revoke all on function public.console_update_event_entitlements(uuid, text, jsonb, boolean) from public, anon;
revoke all on function public.console_create_event(uuid, text, date, text, text, jsonb, boolean) from public, anon;
revoke all on function public.console_list_events(uuid) from public, anon;
revoke all on function public.console_list_all_events() from public, anon;
revoke all on function public.console_list_tenants() from public, anon;

grant execute on function public.console_update_event_entitlements(uuid, text, jsonb, boolean) to authenticated;
grant execute on function public.console_create_event(uuid, text, date, text, text, jsonb, boolean) to authenticated;
grant execute on function public.console_list_events(uuid) to authenticated;
grant execute on function public.console_list_all_events() to authenticated;
grant execute on function public.console_list_tenants() to authenticated;

revoke all on function public.couple_update_invitation_studio(uuid, text, jsonb) from public, anon;
grant execute on function public.couple_update_invitation_studio(uuid, text, jsonb) to authenticated;

revoke all on function public.fetch_public_invitation(text, text) from public;
grant execute on function public.fetch_public_invitation(text, text) to anon, authenticated;

revoke all on function public.fetch_couple_portal_public_info(text) from public;
grant execute on function public.fetch_couple_portal_public_info(text) to anon, authenticated;

revoke all on function public.fetch_layar_sapa_config(uuid) from public;
grant execute on function public.fetch_layar_sapa_config(uuid) to anon, authenticated;

revoke all on function public.fetch_layar_sapa_recent_arrivals(uuid, timestamptz) from public;
grant execute on function public.fetch_layar_sapa_recent_arrivals(uuid, timestamptz) to anon, authenticated;

revoke all on function public.fetch_public_album(text, text, text) from public;
grant execute on function public.fetch_public_album(text, text, text) to anon, authenticated;
