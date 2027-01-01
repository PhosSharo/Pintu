-- =============================================================================
-- NERO · Pre-Launch Production Security, RLS Isolation & Indexing Hardening
-- =============================================================================
-- Idempotent migration consolidating verified pre-launch hardening:
--   1. Explicitly enable RLS on every table in `public` & revoke direct `anon`
--      access to operational/PII tables (dropping unsafe `*_sapa_select` policies).
--   2. Add `guests.session_scope` ('akad' | 'resepsi' | 'keduanya') idempotently.
--   3. Harden multi-tenant & couple portal RLS (`events_select`, `is_event_couple`,
--      `update_couple_event_photos`, `event_wishes_public_approved_select`).
--   4. Lock down privileged `SECURITY DEFINER` RPCs (`verify_staff_pin`,
--      `tenant_usage`, `seed_guest_tiers`, `ensure_event_album_config`, etc.).
--   5. Replace overloaded `fetch_public_invitation`, `submit_public_rsvp`, and
--      `submit_event_wish` with single canonical `SECURITY DEFINER` RPCs
--      requiring BOTH `(event_slug, token)`, checking active tenant, returning
--      minimal public fields (including `session_scope`), validating lengths,
--      and enforcing lightweight spam throttling.
--   6. Add `fetch_layar_sapa_recent_arrivals` RPC so Layar Sapa TV works in
--      real time with ZERO direct `anon` table SELECT on `guests`/`arrivals`.
--   7. Harden `album-photos` bucket MIME/size limits + storage flood cap &
--      enforce `tenants.status = 'active'` across all public RPCs.
--   8. Add missing foreign-key, RLS filter, and lookup indexes.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. ENSURE RLS ENABLED ON EVERY PUBLIC TABLE & REVOKE DIRECT ANON ACCESS
-- ---------------------------------------------------------------------------
alter table if exists public.tenants enable row level security;
alter table if exists public.events enable row level security;
alter table if exists public.guest_categories enable row level security;
alter table if exists public.guest_tiers enable row level security;
alter table if exists public.rooms enable row level security;
alter table if exists public.seat_tables enable row level security;
alter table if exists public.chairs enable row level security;
alter table if exists public.floor_blocks enable row level security;
alter table if exists public.guests enable row level security;
alter table if exists public.chair_occupancy enable row level security;
alter table if exists public.arrivals enable row level security;
alter table if exists public.rundown_items enable row level security;
alter table if exists public.staff_members enable row level security;
alter table if exists public.audit_logs enable row level security;
alter table if exists public.activation_codes enable row level security;
alter table if exists public.activation_attempts enable row level security;
alter table if exists public.superadmins enable row level security;
alter table if exists public.support_sessions enable row level security;
alter table if exists public.console_audit_logs enable row level security;
alter table if exists public.admin_pins enable row level security;
alter table if exists public.album_configs enable row level security;
alter table if exists public.album_participants enable row level security;
alter table if exists public.album_photos enable row level security;
alter table if exists public.event_code_attempts enable row level security;
alter table if exists public.admin_profiles enable row level security;
alter table if exists public.admin_login_attempts enable row level security;
alter table if exists public.event_wishes enable row level security;
alter table if exists public.event_couple_accounts enable row level security;
alter table if exists public.guest_merge_requests enable row level security;
alter table if exists public.invitation_template_catalog enable row level security;
alter table if exists public.platform_settings enable row level security;
alter table if exists public.invitation_template_requests enable row level security;

-- Drop unsafe anonymous full-table read policies (previously used by Layar Sapa)
drop policy if exists guests_sapa_select on public.guests;
drop policy if exists arrivals_sapa_select on public.arrivals;
drop policy if exists events_sapa_select on public.events;
drop policy if exists seat_tables_sapa_select on public.seat_tables;
drop policy if exists guest_tiers_sapa_select on public.guest_tiers;

-- Revoke ALL direct table privileges from `anon` on sensitive/operational tables
revoke all on public.tenants from anon;
revoke all on public.events from anon;
revoke all on public.guest_categories from anon;
revoke all on public.guest_tiers from anon;
revoke all on public.rooms from anon;
revoke all on public.seat_tables from anon;
revoke all on public.chairs from anon;
revoke all on public.floor_blocks from anon;
revoke all on public.guests from anon;
revoke all on public.chair_occupancy from anon;
revoke all on public.arrivals from anon;
revoke all on public.rundown_items from anon;
revoke all on public.staff_members from anon;
revoke all on public.audit_logs from anon;
revoke all on public.activation_codes from anon;
revoke all on public.activation_attempts from anon;
revoke all on public.superadmins from anon;
revoke all on public.support_sessions from anon;
revoke all on public.console_audit_logs from anon;
revoke all on public.admin_pins from anon;
revoke all on public.album_configs from anon;
revoke all on public.album_participants from anon;
revoke all on public.album_photos from anon;
revoke all on public.event_code_attempts from anon;
revoke all on public.admin_profiles from anon;
revoke all on public.admin_login_attempts from anon;
revoke all on public.event_couple_accounts from anon;
revoke all on public.guest_merge_requests from anon;
revoke all on public.invitation_template_catalog from anon;
revoke all on public.platform_settings from anon, authenticated;
revoke all on public.invitation_template_requests from anon;

-- `event_wishes` allows anon SELECT ONLY for approved wishes on active events of active tenants
revoke all on public.event_wishes from anon;
grant select on public.event_wishes to anon;

drop policy if exists event_wishes_public_approved_select on public.event_wishes;
create policy event_wishes_public_approved_select on public.event_wishes
  for select to anon
  using (
    moderation_status = 'approved'
    and exists (
      select 1
      from public.events e
      join public.tenants t on t.id = e.tenant_id
      where e.id = event_id
        and e.status = 'aktif'
        and t.status = 'active'
        and (
          coalesce((e.module_flags->>'invitation')::boolean, false)
          or coalesce((e.module_flags->>'album')::boolean, false)
        )
    )
  );

-- ---------------------------------------------------------------------------
-- 2. GUEST SESSION SCOPE (`akad` | `resepsi` | `keduanya`)
-- ---------------------------------------------------------------------------
alter table public.guests
  add column if not exists session_scope text not null default 'keduanya';

do $$
begin
  alter table public.guests
    add constraint guests_session_scope_allowed
    check (session_scope in ('akad', 'resepsi', 'keduanya'));
exception when duplicate_object then null;
end $$;

-- ---------------------------------------------------------------------------
-- 3. MULTI-TENANT & COUPLE PORTAL RLS HARDENING
-- ---------------------------------------------------------------------------

-- Ensure suspended tenants cannot read `events` (except open Superadmin Support Sessions),
-- while preserving `INSERT ... RETURNING` visibility for active customer_admin.
drop policy if exists events_select on public.events;
create policy events_select on public.events
  for select to authenticated
  using (
    (
      public.is_tenant_admin()
      and tenant_id = public.jwt_tenant_id()
      and (
        exists (
          select 1 from public.tenants t
          where t.id = tenant_id and t.status = 'active'
        )
        or (
          public.jwt_support_session_id() is not null
          and exists (
            select 1 from public.support_sessions s
            where s.id = public.jwt_support_session_id()
              and s.tenant_id = tenant_id
              and s.ended_at is null
          )
        )
      )
    )
    or public.can_access_event(id)
  );

-- Couple RLS gate MUST verify `event_couple_accounts.active = true` on every query so
-- disabling a couple account revokes data access immediately even before JWT expiry.
create or replace function public.is_event_couple(p_event_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.jwt_role() = 'couple'
     and public.jwt_event_id() is not null
     and public.jwt_event_id() = p_event_id
     and public.can_access_event(p_event_id)
     and exists (
       select 1
       from public.event_couple_accounts a
       where a.event_id = p_event_id
         and a.auth_user_id = (select auth.uid())
         and a.active = true
     )
$$;

-- Tighten `update_couple_event_photos`: reject unsafe URL schemes (`javascript:`, `data:`, `http:`)
-- and path traversal in `p_backdrop_urls`.
create or replace function public.update_couple_event_photos(
  p_event_id uuid,
  p_backdrop_urls text[] default null,
  p_slideshow_seconds int default null,
  p_album_cover_path text default null,
  p_clear_cover boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_clean_urls text[];
  v_sec int;
  v_cover text;
  v_prefix text;
begin
  if p_event_id is null then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan');
  end if;

  if not (
    public.is_event_couple(p_event_id)
    or (public.is_tenant_admin() and public.can_access_event(p_event_id))
  ) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select * into v_event
  from public.events e
  where e.id = p_event_id;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan');
  end if;

  v_prefix := p_event_id::text || '/';
  v_clean_urls := v_event.welcome_backdrop_urls;
  if p_backdrop_urls is not null then
    select coalesce(array_agg(u), '{}'::text[])
    into v_clean_urls
    from (
      select btrim(x) as u
      from unnest(p_backdrop_urls) as x
      where btrim(coalesce(x, '')) <> ''
        and length(btrim(x)) <= 512
        and position('..' in btrim(x)) = 0
        and (
          btrim(x) ~* '^https://[^[:space:]]+$'
          or (
            left(btrim(x), length(v_prefix)) = v_prefix
            and btrim(x) ~* '^[0-9a-f-]+/[A-Za-z0-9_/-]+\.(webp|jpg|jpeg|png)$'
          )
        )
      limit 8
    ) s;
  end if;

  v_sec := v_event.welcome_slideshow_seconds;
  if p_slideshow_seconds is not null then
    v_sec := greatest(3, least(60, p_slideshow_seconds));
  end if;

  update public.events
  set
    welcome_backdrop_urls = v_clean_urls,
    welcome_slideshow_seconds = v_sec,
    updated_at = now()
  where id = p_event_id
  returning * into v_event;

  if p_clear_cover then
    update public.album_configs
    set cover_path = null, updated_at = now()
    where event_id = p_event_id;
  elsif p_album_cover_path is not null then
    v_cover := btrim(p_album_cover_path);
    if v_cover <> ''
       and length(v_cover) <= 256
       and left(v_cover, length(v_prefix)) = v_prefix
       and position('..' in v_cover) = 0
       and v_cover !~* '^https?://'
       and v_cover ~* '^[0-9a-f-]+/[A-Za-z0-9_/-]+\.(webp|jpg|jpeg|png)$' then
      update public.album_configs
      set cover_path = v_cover, updated_at = now()
      where event_id = p_event_id;
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'welcome_backdrop_urls', coalesce(to_jsonb(v_event.welcome_backdrop_urls), '[]'::jsonb),
    'welcome_slideshow_seconds', v_event.welcome_slideshow_seconds
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 4. LOCK DOWN PRIVILEGED SECURITY DEFINER RPCs (LEAST PRIVILEGE)
-- ---------------------------------------------------------------------------

-- `verify_staff_pin` MUST only be executable by `service_role` (Edge Function `staff-login`).
revoke all on function public.verify_staff_pin(uuid, public.staff_role, text) from public, anon, authenticated;
grant execute on function public.verify_staff_pin(uuid, public.staff_role, text) to service_role;

-- Internal seeding helpers MUST NOT be callable by `anon` or `authenticated`.
revoke all on function public.seed_guest_tiers(uuid, uuid) from public, anon, authenticated;
revoke all on function public.ensure_event_album_config(uuid, text) from public, anon, authenticated;

-- Prevent cross-tenant IDOR on `tenant_usage(p_tenant_id)`.
create or replace function public.tenant_usage(p_tenant_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant public.tenants%rowtype;
  v_used integer;
begin
  if p_tenant_id is null then
    return jsonb_build_object('found', false);
  end if;

  if current_user not in ('postgres', 'supabase_admin', 'service_role')
     and not public.is_superadmin()
     and p_tenant_id is distinct from public.jwt_tenant_id() then
    return jsonb_build_object('found', false);
  end if;

  select * into v_tenant from public.tenants where id = p_tenant_id;
  if not found then
    return jsonb_build_object('found', false);
  end if;

  select count(*) into v_used from public.events where tenant_id = p_tenant_id;
  return jsonb_build_object(
    'found', true,
    'name', v_tenant.name,
    'status', v_tenant.status,
    'max_events', v_tenant.max_events,
    'used_events', v_used,
    'valid_until', v_tenant.valid_until,
    'expired', (v_tenant.valid_until is not null and now() > v_tenant.valid_until),
    'can_create_event', (
      v_tenant.status = 'active'
      and (v_tenant.valid_until is null or now() <= v_tenant.valid_until)
      and v_used < v_tenant.max_events
    )
  );
end;
$$;

revoke all on function public.tenant_usage(uuid) from public, anon;
grant execute on function public.tenant_usage(uuid) to authenticated, service_role;

-- Revoke `PUBLIC` / `anon` on authenticated-only operational RPCs.
revoke all on function public.my_tenant_usage() from public, anon;
grant execute on function public.my_tenant_usage() to authenticated;

revoke all on function public.list_tenant_events() from public, anon;
grant execute on function public.list_tenant_events() to authenticated;

revoke all on function public.admin_pin_is_set() from public, anon;
grant execute on function public.admin_pin_is_set() to authenticated;

revoke all on function public.set_admin_pin(text) from public, anon;
grant execute on function public.set_admin_pin(text) to authenticated;

revoke all on function public.check_in_guest(uuid, integer, boolean) from public, anon;
grant execute on function public.check_in_guest(uuid, integer, boolean) to authenticated;

revoke all on function public.undo_arrival(uuid) from public, anon;
grant execute on function public.undo_arrival(uuid) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. PUBLIC INVITATION, RSVP & WISHES RPCs (STRICT `(event_slug, token)` ISOLATION)
-- ---------------------------------------------------------------------------

-- Remove ALL legacy overloads of `fetch_public_invitation` to eliminate PostgREST
-- ambiguity and prevent bypassing `event_slug` subdomain isolation.
drop function if exists public.fetch_public_invitation(text);
drop function if exists public.fetch_public_invitation(text, text);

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
  v_table_name text;
  v_album_slug text := null;
  v_allowed text[];
  v_requested_template text;
  v_effective_template text;
  v_video_mode text;
  v_max_photos integer;
begin
  -- Both `event_slug` AND `token` are strictly required.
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

  if not coalesce((v_event.module_flags->>'invitation')::boolean, false) then
    return null;
  end if;

  -- Tenant MUST be active.
  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return null;
  end if;

  -- Strict subdomain/event slug match.
  if lower(coalesce(nullif(btrim(v_event.slug), ''), '')) <> v_expected_slug
     and lower(coalesce(nullif(btrim(v_event.portal_slug), ''), '')) <> v_expected_slug then
    return null;
  end if;

  v_allowed := coalesce(
    v_event.allowed_invitation_templates,
    v_tenant.allowed_invitation_templates,
    array['ivory-editorial', 'keraton-noir-25d']::text[]
  );
  v_video_mode := coalesce(v_event.invitation_video_mode, v_tenant.invitation_video_mode, 'embed');
  v_max_photos := coalesce(v_event.max_invitation_photos, v_tenant.max_invitation_photos, 8);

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

  if v_guest.table_id is not null then
    select t.name into v_table_name from public.seat_tables t where t.id = v_guest.table_id;
  end if;

  if coalesce((v_event.module_flags->>'album')::boolean, false) then
    select nullif(btrim(c.slug), '') into v_album_slug
    from public.album_configs c
    where c.event_id = v_event.id
    limit 1;
  end if;

  -- Return ONLY single guest's public fields (never phone_wa, private note, or gift_note).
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
      'invitation_template', v_effective_template,
      'invitation_config', coalesce(v_event.invitation_config, '{}'::jsonb),
      'invitation_video_mode', v_video_mode,
      'max_invitation_photos', v_max_photos,
      'welcome_backdrop_urls', coalesce(to_jsonb(v_event.welcome_backdrop_urls), '[]'::jsonb),
      'album_slug', v_album_slug
    )
  );
end;
$$;

revoke all on function public.fetch_public_invitation(text, text) from public;
grant execute on function public.fetch_public_invitation(text, text) to anon, authenticated;

-- Remove old overload & recreate canonical `submit_public_rsvp` with `(event_slug, token)`,
-- active tenant check, max note length (300 chars), and lightweight cooldown throttle.
drop function if exists public.submit_public_rsvp(text, text, integer, text);
drop function if exists public.submit_public_rsvp(text, text, integer, text, text);

create or replace function public.submit_public_rsvp(
  p_token text,
  p_status text,
  p_pax integer,
  p_note text default null,
  p_event_slug text default null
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
  v_pax int;
  v_note text;
begin
  if p_status not in ('attending', 'declined') then
    return jsonb_build_object('ok', false, 'error', 'status_tidak_valid');
  end if;

  if v_token = '' or v_expected_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'undangan_tidak_ditemukan');
  end if;

  v_note := nullif(btrim(coalesce(p_note, '')), '');
  if v_note is not null and length(v_note) > 300 then
    return jsonb_build_object('ok', false, 'error', 'catatan_terlalu_panjang');
  end if;

  select * into v_guest
  from public.guests g
  where g.invite_token = v_token
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'undangan_tidak_ditemukan');
  end if;

  select * into v_event from public.events e where e.id = v_guest.event_id;
  if not found or v_event.status <> 'aktif' then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_aktif');
  end if;

  if not coalesce((v_event.module_flags->>'invitation')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'undangan_nonaktif');
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_aktif');
  end if;

  if lower(coalesce(nullif(btrim(v_event.slug), ''), '')) <> v_expected_slug
     and lower(coalesce(nullif(btrim(v_event.portal_slug), ''), '')) <> v_expected_slug then
    return jsonb_build_object('ok', false, 'error', 'undangan_tidak_ditemukan');
  end if;

  -- Lightweight anti-spam cooldown (3 seconds between writes per token).
  if v_guest.rsvp_at is not null and v_guest.rsvp_at > now() - interval '3 seconds' then
    return jsonb_build_object('ok', false, 'error', 'terlalu_cepat');
  end if;

  v_pax := case
    when p_status = 'attending' then greatest(1, least(coalesce(p_pax, 1), v_guest.people_invited))
    else null
  end;

  update public.guests
  set
    rsvp_status = p_status,
    rsvp_pax = v_pax,
    rsvp_note = v_note,
    rsvp_at = now(),
    updated_at = now()
  where id = v_guest.id;

  return jsonb_build_object(
    'ok', true,
    'rsvp_status', p_status,
    'rsvp_pax', v_pax,
    'rsvp_note', v_note,
    'rsvp_at', now()
  );
end;
$$;

revoke all on function public.submit_public_rsvp(text, text, integer, text, text) from public;
grant execute on function public.submit_public_rsvp(text, text, integer, text, text) to anon, authenticated;

-- Remove old overload & recreate canonical `submit_event_wish` with `(event_slug, token)`,
-- active tenant check, strict length validation, and per-guest spam throttling.
drop function if exists public.submit_event_wish(text, text, text);
drop function if exists public.submit_event_wish(text, text, text, text);

create or replace function public.submit_event_wish(
  p_invite_token text,
  p_author_name text,
  p_message text,
  p_event_slug text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := btrim(coalesce(p_invite_token, ''));
  v_expected_slug text := lower(btrim(coalesce(p_event_slug, '')));
  v_author text := btrim(coalesce(p_author_name, ''));
  v_message text := btrim(coalesce(p_message, ''));
  v_guest public.guests%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_recent_burst int := 0;
  v_recent_window int := 0;
  v_wish public.event_wishes%rowtype;
begin
  if v_token = '' or v_expected_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'undangan_tidak_ditemukan');
  end if;

  if length(v_author) < 1 or length(v_author) > 80 then
    return jsonb_build_object('ok', false, 'error', 'nama_tidak_valid');
  end if;

  if length(v_message) < 1 or length(v_message) > 280 then
    return jsonb_build_object('ok', false, 'error', 'ucapan_tidak_valid');
  end if;

  select * into v_guest
  from public.guests g
  where g.invite_token = v_token
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'undangan_tidak_ditemukan');
  end if;

  select * into v_event
  from public.events e
  where e.id = v_guest.event_id;

  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'invitation')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'undangan_nonaktif');
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'undangan_nonaktif');
  end if;

  if lower(coalesce(nullif(btrim(v_event.slug), ''), '')) <> v_expected_slug
     and lower(coalesce(nullif(btrim(v_event.portal_slug), ''), '')) <> v_expected_slug then
    return jsonb_build_object('ok', false, 'error', 'undangan_tidak_ditemukan');
  end if;

  -- Lightweight spam throttling: max 1 wish / 15s and max 5 wishes / 10m per guest token.
  select
    count(*) filter (where ew.created_at > now() - interval '15 seconds')::int,
    count(*)::int
  into v_recent_burst, v_recent_window
  from public.event_wishes ew
  where ew.guest_id = v_guest.id
    and ew.created_at > now() - interval '10 minutes';

  if v_recent_burst >= 1 or v_recent_window >= 5 then
    return jsonb_build_object('ok', false, 'error', 'terlalu_cepat');
  end if;

  insert into public.event_wishes (
    event_id,
    guest_id,
    author_name,
    message,
    moderation_status
  ) values (
    v_event.id,
    v_guest.id,
    v_author,
    v_message,
    'pending'
  )
  returning * into v_wish;

  return jsonb_build_object(
    'ok', true,
    'wish', jsonb_build_object(
      'id', v_wish.id,
      'event_id', v_wish.event_id,
      'guest_id', v_wish.guest_id,
      'author_name', v_wish.author_name,
      'message', v_wish.message,
      'moderation_status', v_wish.moderation_status,
      'created_at', v_wish.created_at
    )
  );
end;
$$;

revoke all on function public.submit_event_wish(text, text, text, text) from public;
grant execute on function public.submit_event_wish(text, text, text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 6. LAYAR SAPA TV SAFE RPCs (ZERO ANON TABLE SELECT ON GUESTS / ARRIVALS)
-- ---------------------------------------------------------------------------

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
  v_cover_path text := null;
  v_album_slug text := null;
begin
  if p_event_id is null then
    return null;
  end if;

  select * into v_event
  from public.events e
  where e.id = p_event_id;

  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'invitation')::boolean, false) then
    return null;
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return null;
  end if;

  select
    nullif(btrim(c.cover_path), ''),
    case
      when coalesce((v_event.module_flags->>'album')::boolean, false)
        then nullif(btrim(c.slug), '')
      else null
    end
  into v_cover_path, v_album_slug
  from public.album_configs c
  where c.event_id = v_event.id
  limit 1;

  return jsonb_build_object(
    'id', v_event.id,
    'name', v_event.name,
    'date', v_event.date,
    'invitation_config', coalesce(v_event.invitation_config, '{}'::jsonb),
    'welcome_backdrop_urls', coalesce(to_jsonb(v_event.welcome_backdrop_urls), '[]'::jsonb),
    'welcome_slideshow_seconds', coalesce(v_event.welcome_slideshow_seconds, 8),
    'album_cover_path', v_cover_path,
    'album_slug', v_album_slug
  );
end;
$$;

revoke all on function public.fetch_layar_sapa_config(uuid) from public;
grant execute on function public.fetch_layar_sapa_config(uuid) to anon, authenticated;

-- Tightly scoped arrival feed for Layar Sapa TV: returns ONLY public greeting fields
-- (never phone numbers, invite tokens, or private notes) for recent check-ins on ONE active event.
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
  v_since timestamptz := greatest(
    coalesce(p_since, now() - interval '2 minutes'),
    now() - interval '5 minutes'
  );
  v_items jsonb := '[]'::jsonb;
begin
  if p_event_id is null then
    return jsonb_build_object('ok', false, 'items', '[]'::jsonb);
  end if;

  select * into v_event from public.events e where e.id = p_event_id;
  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'invitation')::boolean, false) then
    return jsonb_build_object('ok', false, 'items', '[]'::jsonb);
  end if;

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
          'table_name', s.table_name,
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

revoke all on function public.fetch_layar_sapa_recent_arrivals(uuid, timestamptz) from public;
grant execute on function public.fetch_layar_sapa_recent_arrivals(uuid, timestamptz) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. HARDEN ALBUM STORAGE, MIME/SIZE LIMITS & ACTIVE TENANT CHECKS ON PUBLIC RPCs
-- ---------------------------------------------------------------------------

-- Align `album-photos` bucket MIME allowlist to strict image types (`jpeg`, `png`, `webp`) & 5 MB max.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'album-photos',
  'album-photos',
  true,
  5242880,
  array['image/jpeg', 'image/png', 'image/webp']::text[]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

-- Harden `is_active_album_storage_path`: require active tenant, active event/album,
-- at least 1 joined participant, and event-level object cap to prevent anonymous storage flooding.
create or replace function public.is_active_album_storage_path(p_object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_id_text text;
  v_event_id uuid;
  v_max_album_photos int;
  v_object_count int;
begin
  if p_object_name is null
     or left(p_object_name, 1) = '/'
     or position('..' in p_object_name) > 0 then
    return false;
  end if;

  if p_object_name !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(thumbs/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg|png)$' then
    return false;
  end if;

  v_event_id_text := split_part(p_object_name, '/', 1);
  begin
    v_event_id := v_event_id_text::uuid;
  exception when invalid_text_representation then
    return false;
  end;

  select coalesce(e.max_album_photos, t.max_album_photos, 150)
  into v_max_album_photos
  from public.events e
  join public.tenants t on t.id = e.tenant_id
  join public.album_configs c on c.event_id = e.id
  where e.id = v_event_id
    and e.status = 'aktif'
    and t.status = 'active'
    and coalesce((e.module_flags->>'album')::boolean, false) = true;

  if not found then
    return false;
  end if;

  -- Require at least one registered participant before allowing guest uploads.
  if not exists (
    select 1 from public.album_participants part where part.event_id = v_event_id
  ) then
    return false;
  end if;

  -- Bound total stored objects per event folder (display + thumb pairs + small buffer).
  select count(*)::int into v_object_count
  from storage.objects o
  where o.bucket_id = 'album-photos'
    and o.name like v_event_id_text || '/%';

  if v_object_count >= (greatest(v_max_album_photos, 1) * 2) + 24 then
    return false;
  end if;

  return true;
end;
$$;

-- Enforce `tenants.status = 'active'` on `fetch_public_wishes`.
create or replace function public.fetch_public_wishes(
  p_event_id uuid default null,
  p_album_slug text default null,
  p_invite_token text default null,
  p_limit int default 50
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_id uuid := p_event_id;
  v_slug text := lower(btrim(coalesce(p_album_slug, '')));
  v_token text := btrim(coalesce(p_invite_token, ''));
  v_limit int := greatest(1, least(coalesce(p_limit, 50), 100));
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_items jsonb := '[]'::jsonb;
begin
  if v_event_id is null and v_slug <> '' then
    select c.event_id into v_event_id
    from public.album_configs c
    where c.slug = v_slug
    limit 1;
  end if;

  if v_event_id is null and v_token <> '' then
    select g.event_id into v_event_id
    from public.guests g
    where g.invite_token = v_token
    limit 1;
  end if;

  if v_event_id is null then
    return jsonb_build_object('ok', true, 'items', '[]'::jsonb);
  end if;

  select * into v_event from public.events e where e.id = v_event_id;
  if not found
     or v_event.status <> 'aktif'
     or not (
       coalesce((v_event.module_flags->>'invitation')::boolean, false)
       or coalesce((v_event.module_flags->>'album')::boolean, false)
     ) then
    return jsonb_build_object('ok', true, 'items', '[]'::jsonb);
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object('ok', true, 'items', '[]'::jsonb);
  end if;

  select coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', w.id,
          'event_id', w.event_id,
          'guest_id', w.guest_id,
          'author_name', w.author_name,
          'message', w.message,
          'moderation_status', w.moderation_status,
          'created_at', w.created_at,
          'moderated_at', w.moderated_at,
          'couple_reply', w.couple_reply,
          'couple_replied_at', w.couple_replied_at
        )
        order by w.created_at desc, w.id desc
      )
      from (
        select *
        from public.event_wishes ew
        where ew.event_id = v_event_id
          and ew.moderation_status = 'approved'
        order by ew.created_at desc, ew.id desc
        limit v_limit
      ) w
    ),
    '[]'::jsonb
  ) into v_items;

  return jsonb_build_object('ok', true, 'items', v_items);
end;
$$;

-- Enforce `tenants.status = 'active'` on `fetch_couple_portal_public_info` (also matching `slug` fallback).
create or replace function public.fetch_couple_portal_public_info(p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_account public.event_couple_accounts%rowtype;
  v_has_account boolean := false;
begin
  if v_slug = '' or v_slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' then
    return jsonb_build_object('ok', false, 'error', 'portal_tidak_ditemukan');
  end if;

  select * into v_event
  from public.events e
  where lower(btrim(e.portal_slug)) = v_slug
     or lower(btrim(e.slug)) = v_slug
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'portal_tidak_ditemukan');
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'portal_tidak_ditemukan');
  end if;

  select * into v_account
  from public.event_couple_accounts a
  where a.event_id = v_event.id
  limit 1;
  v_has_account := found;

  return jsonb_build_object(
    'ok', true,
    'event_id', v_event.id,
    'event_name', v_event.name,
    'couple_names', nullif(btrim(coalesce(v_event.invitation_config->>'coupleNames', '')), ''),
    'event_date', v_event.date,
    'portal_slug', coalesce(nullif(btrim(v_event.portal_slug), ''), v_event.slug),
    'event_status', v_event.status,
    'has_couple_account', v_has_account,
    'couple_active', case when v_has_account then v_account.active else false end
  );
end;
$$;

-- Enforce `tenants.status = 'active'` on `fetch_public_album`, `join_public_album`,
-- `register_album_photo` (plus `.png` support), `fetch_public_album_photos`, & `delete_own_album_photo`.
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
  if not found then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_event from public.events e where e.id = v_config.event_id;
  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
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
      'couple_names', nullif(btrim(coalesce(v_event.invitation_config->>'coupleNames', '')), '')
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

create or replace function public.join_public_album(
  p_slug text,
  p_display_name text,
  p_device_token text,
  p_invite_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_name text := btrim(coalesce(p_display_name, ''));
  v_device text := btrim(coalesce(p_device_token, ''));
  v_invite text := nullif(btrim(coalesce(p_invite_token, '')), '');
  v_config public.album_configs%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_guest_id uuid := null;
  v_participant public.album_participants%rowtype;
  v_photo_count int := 0;
  v_device_owner_id uuid := null;
begin
  if v_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  if length(v_name) < 1 or length(v_name) > 60 then
    return jsonb_build_object('ok', false, 'error', 'nama_tidak_valid');
  end if;

  if length(v_device) < 1 or length(v_device) > 128 then
    return jsonb_build_object('ok', false, 'error', 'perangkat_tidak_valid');
  end if;

  select * into v_config from public.album_configs c where c.slug = v_slug limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_event from public.events e where e.id = v_config.event_id;
  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  if v_invite is not null then
    select g.id into v_guest_id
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
      select part.id into v_device_owner_id
      from public.album_participants part
      where part.event_id = v_event.id
        and part.device_token = v_device
        and part.id <> v_participant.id
      limit 1;

      update public.album_participants
      set device_token = case when v_device_owner_id is null then v_device else device_token end,
          display_name = v_name
      where id = v_participant.id
      returning * into v_participant;
    else
      select part.id into v_device_owner_id
      from public.album_participants part
      where part.event_id = v_event.id and part.device_token = v_device
      limit 1;

      if v_device_owner_id is not null then
        return jsonb_build_object('ok', false, 'error', 'perangkat_tidak_valid');
      end if;

      insert into public.album_participants (event_id, device_token, display_name, guest_id)
      values (v_event.id, v_device, v_name, v_guest_id)
      returning * into v_participant;
    end if;
  else
    select * into v_participant
    from public.album_participants part
    where part.event_id = v_event.id
      and part.device_token = v_device
      and part.guest_id is null
    limit 1;

    if found then
      update public.album_participants
      set display_name = v_name
      where id = v_participant.id
      returning * into v_participant;
    else
      if exists (
        select 1 from public.album_participants part
        where part.event_id = v_event.id and part.device_token = v_device
      ) then
        return jsonb_build_object('ok', false, 'error', 'perangkat_tidak_valid');
      end if;

      insert into public.album_participants (event_id, device_token, display_name, guest_id)
      values (v_event.id, v_device, v_name, null)
      returning * into v_participant;
    end if;
  end if;

  select count(*)::int into v_photo_count
  from public.album_photos p
  where p.participant_id = v_participant.id
    and p.moderation_status <> 'rejected';

  return jsonb_build_object(
    'ok', true,
    'participant', jsonb_build_object(
      'id', v_participant.id,
      'event_id', v_participant.event_id,
      'display_name', v_participant.display_name,
      'guest_id', v_participant.guest_id,
      'photo_count', v_photo_count,
      'created_at', v_participant.created_at
    ),
    'photo_count', v_photo_count
  );
end;
$$;

create or replace function public.register_album_photo(
  p_slug text,
  p_device_token text,
  p_photo_id uuid,
  p_storage_path text,
  p_thumb_path text,
  p_filter_used text,
  p_width int,
  p_height int,
  p_size_bytes int
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_device text := btrim(coalesce(p_device_token, ''));
  v_storage_path text := btrim(coalesce(p_storage_path, ''));
  v_thumb_path text := btrim(coalesce(p_thumb_path, ''));
  v_filter text := lower(btrim(coalesce(p_filter_used, 'original')));
  v_config public.album_configs%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_participant public.album_participants%rowtype;
  v_current_count int := 0;
  v_event_total int := 0;
  v_max_album_photos int := 150;
  v_photo public.album_photos%rowtype;
  v_expected_prefix text;
  v_photo_pattern text;
  v_thumb_pattern text;
begin
  if v_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  if p_photo_id is null then
    return jsonb_build_object('ok', false, 'error', 'id_foto_tidak_valid');
  end if;

  if v_filter not in ('original', 'warm', 'mono', 'night') then
    return jsonb_build_object('ok', false, 'error', 'filter_tidak_valid');
  end if;

  if coalesce(p_width, 0) <= 0 or coalesce(p_height, 0) <= 0 then
    return jsonb_build_object('ok', false, 'error', 'dimensi_tidak_valid');
  end if;

  if coalesce(p_size_bytes, 0) <= 0 or p_size_bytes > 5242880 then
    return jsonb_build_object('ok', false, 'error', 'ukuran_terlalu_besar');
  end if;

  select * into v_config from public.album_configs c where c.slug = v_slug limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_event from public.events e where e.id = v_config.event_id for share;
  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  v_max_album_photos := coalesce(v_event.max_album_photos, v_tenant.max_album_photos, 150);

  select * into v_participant
  from public.album_participants part
  where part.event_id = v_event.id and part.device_token = v_device
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'peserta_tidak_ditemukan');
  end if;

  v_expected_prefix := v_event.id::text || '/';
  v_photo_pattern := '^' || v_event.id::text || '/' || p_photo_id::text || '\.(webp|jpg|jpeg|png)$';
  v_thumb_pattern := '^' || v_event.id::text || '/thumbs/' || p_photo_id::text || '\.(webp|jpg|jpeg|png)$';

  if left(v_storage_path, length(v_expected_prefix)) <> v_expected_prefix
     or left(v_thumb_path, length(v_expected_prefix)) <> v_expected_prefix
     or position('..' in v_storage_path) > 0
     or position('..' in v_thumb_path) > 0
     or v_storage_path !~* v_photo_pattern
     or v_thumb_path !~* v_thumb_pattern then
    return jsonb_build_object('ok', false, 'error', 'path_tidak_valid');
  end if;

  select count(*)::int into v_event_total
  from public.album_photos p
  where p.event_id = v_event.id
    and p.moderation_status <> 'rejected';

  if v_event_total >= v_max_album_photos then
    return jsonb_build_object(
      'ok', false,
      'error', 'kuota_album_acara_penuh',
      'max_album_photos', v_max_album_photos,
      'total_photos', v_event_total
    );
  end if;

  select count(*)::int into v_current_count
  from public.album_photos p
  where p.participant_id = v_participant.id
    and p.moderation_status <> 'rejected';

  if v_current_count >= v_config.max_photos_per_guest then
    return jsonb_build_object(
      'ok', false,
      'error', 'kuota_penuh',
      'max_photos_per_guest', v_config.max_photos_per_guest,
      'photo_count', v_current_count
    );
  end if;

  begin
    insert into public.album_photos (
      id,
      event_id,
      participant_id,
      storage_path,
      thumb_path,
      filter_used,
      width,
      height,
      size_bytes,
      moderation_status
    ) values (
      p_photo_id,
      v_event.id,
      v_participant.id,
      v_storage_path,
      v_thumb_path,
      v_filter,
      p_width,
      p_height,
      p_size_bytes,
      'pending'
    )
    returning * into v_photo;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'foto_sudah_ada');
  end;

  return jsonb_build_object(
    'ok', true,
    'photo', jsonb_build_object(
      'id', v_photo.id,
      'event_id', v_photo.event_id,
      'participant_id', v_photo.participant_id,
      'participant_name', v_participant.display_name,
      'storage_path', v_photo.storage_path,
      'thumb_path', v_photo.thumb_path,
      'filter_used', v_photo.filter_used,
      'width', v_photo.width,
      'height', v_photo.height,
      'size_bytes', v_photo.size_bytes,
      'is_hidden', v_photo.is_hidden,
      'moderation_status', v_photo.moderation_status,
      'moderated_at', v_photo.moderated_at,
      'is_mine', true,
      'created_at', v_photo.created_at
    ),
    'photo_count', v_current_count + 1
  );
end;
$$;

create or replace function public.fetch_public_album_photos(
  p_slug text,
  p_device_token text default null,
  p_scope text default 'all',
  p_cursor timestamptz default null,
  p_limit int default 24
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_device text := nullif(btrim(coalesce(p_device_token, '')), '');
  v_scope text := case when lower(btrim(coalesce(p_scope, 'all'))) = 'mine' then 'mine' else 'all' end;
  v_limit int := greatest(1, least(coalesce(p_limit, 24), 48));
  v_config public.album_configs%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_is_revealed boolean;
  v_participant_id uuid := null;
  v_items jsonb := '[]'::jsonb;
  v_has_more boolean := false;
  v_next_cursor timestamptz := null;
  v_count int := 0;
begin
  if v_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_config from public.album_configs c where c.slug = v_slug limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_event from public.events e where e.id = v_config.event_id;
  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  v_is_revealed := public.album_is_revealed(v_config.reveal_mode, v_config.reveal_at);

  if v_device is not null then
    select part.id into v_participant_id
    from public.album_participants part
    where part.event_id = v_event.id and part.device_token = v_device
    limit 1;
  end if;

  if v_scope = 'mine' then
    if v_participant_id is null then
      return jsonb_build_object(
        'ok', true,
        'items', '[]'::jsonb,
        'next_cursor', null,
        'has_more', false,
        'is_revealed', v_is_revealed
      );
    end if;

    with fetched as (
      select
        p.id,
        p.event_id,
        p.participant_id,
        part.display_name as participant_name,
        p.storage_path,
        p.thumb_path,
        p.filter_used,
        p.width,
        p.height,
        p.size_bytes,
        p.is_hidden,
        p.moderation_status,
        p.moderated_at,
        p.created_at
      from public.album_photos p
      join public.album_participants part on part.id = p.participant_id
      where p.event_id = v_event.id
        and p.participant_id = v_participant_id
        and p.is_hidden = false
        and p.moderation_status in ('pending', 'approved')
        and (p_cursor is null or p.created_at < p_cursor)
      order by p.created_at desc, p.id desc
      limit v_limit + 1
    ),
    sliced as (
      select * from fetched limit v_limit
    )
    select
      coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'id', s.id,
              'event_id', s.event_id,
              'participant_id', s.participant_id,
              'participant_name', s.participant_name,
              'storage_path', s.storage_path,
              'thumb_path', s.thumb_path,
              'filter_used', s.filter_used,
              'width', s.width,
              'height', s.height,
              'size_bytes', s.size_bytes,
              'is_hidden', s.is_hidden,
              'moderation_status', s.moderation_status,
              'moderated_at', s.moderated_at,
              'is_mine', true,
              'created_at', s.created_at
            )
            order by s.created_at desc, s.id desc
          )
          from sliced s
        ),
        '[]'::jsonb
      ),
      (select count(*)::int from fetched),
      (select s.created_at from sliced s order by s.created_at asc, s.id asc limit 1)
    into v_items, v_count, v_next_cursor;
  else
    if not (v_is_revealed and v_config.guest_can_view_all) then
      return jsonb_build_object(
        'ok', true,
        'items', '[]'::jsonb,
        'next_cursor', null,
        'has_more', false,
        'is_revealed', v_is_revealed
      );
    end if;

    with fetched as (
      select
        p.id,
        p.event_id,
        p.participant_id,
        part.display_name as participant_name,
        p.storage_path,
        p.thumb_path,
        p.filter_used,
        p.width,
        p.height,
        p.size_bytes,
        p.is_hidden,
        p.moderation_status,
        p.moderated_at,
        p.created_at
      from public.album_photos p
      join public.album_participants part on part.id = p.participant_id
      where p.event_id = v_event.id
        and p.is_hidden = false
        and p.moderation_status = 'approved'
        and (p_cursor is null or p.created_at < p_cursor)
      order by p.created_at desc, p.id desc
      limit v_limit + 1
    ),
    sliced as (
      select * from fetched limit v_limit
    )
    select
      coalesce(
        (
          select jsonb_agg(
            jsonb_build_object(
              'id', s.id,
              'event_id', s.event_id,
              'participant_id', s.participant_id,
              'participant_name', s.participant_name,
              'storage_path', s.storage_path,
              'thumb_path', s.thumb_path,
              'filter_used', s.filter_used,
              'width', s.width,
              'height', s.height,
              'size_bytes', s.size_bytes,
              'is_hidden', s.is_hidden,
              'moderation_status', s.moderation_status,
              'moderated_at', s.moderated_at,
              'is_mine', (v_participant_id is not null and s.participant_id = v_participant_id),
              'created_at', s.created_at
            )
            order by s.created_at desc, s.id desc
          )
          from sliced s
        ),
        '[]'::jsonb
      ),
      (select count(*)::int from fetched),
      (select s.created_at from sliced s order by s.created_at asc, s.id asc limit 1)
    into v_items, v_count, v_next_cursor;
  end if;

  v_has_more := v_count > v_limit;

  return jsonb_build_object(
    'ok', true,
    'items', v_items,
    'next_cursor', case when v_has_more then v_next_cursor else null end,
    'has_more', v_has_more,
    'is_revealed', v_is_revealed
  );
end;
$$;

create or replace function public.delete_own_album_photo(
  p_slug text,
  p_device_token text,
  p_photo_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_device text := btrim(coalesce(p_device_token, ''));
  v_config public.album_configs%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_participant public.album_participants%rowtype;
  v_storage_path text;
  v_thumb_path text;
  v_remaining int := 0;
begin
  if v_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  if p_photo_id is null then
    return jsonb_build_object('ok', false, 'error', 'foto_tidak_ditemukan');
  end if;

  select * into v_config from public.album_configs c where c.slug = v_slug limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_event from public.events e where e.id = v_config.event_id;
  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  select * into v_participant
  from public.album_participants part
  where part.event_id = v_event.id and part.device_token = v_device
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'peserta_tidak_ditemukan');
  end if;

  delete from public.album_photos p
  where p.id = p_photo_id
    and p.event_id = v_event.id
    and p.participant_id = v_participant.id
  returning p.storage_path, p.thumb_path into v_storage_path, v_thumb_path;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'foto_tidak_ditemukan');
  end if;

  select count(*)::int into v_remaining
  from public.album_photos p
  where p.participant_id = v_participant.id
    and p.moderation_status <> 'rejected';

  return jsonb_build_object(
    'ok', true,
    'photo_id', p_photo_id,
    'storage_path', v_storage_path,
    'thumb_path', v_thumb_path,
    'photo_count', v_remaining
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- 8. MISSING FOREIGN-KEY, RLS FILTER & HIGH-TRAFFIC LOOKUP INDEXES
-- ---------------------------------------------------------------------------

-- Guests: foreign keys, attendance stats, tenant isolation
create index if not exists guests_table_idx
  on public.guests (table_id)
  where table_id is not null;

create index if not exists guests_area_idx
  on public.guests (area_id)
  where area_id is not null;

create index if not exists guests_event_attendance_idx
  on public.guests (event_id, attendance_status);

create index if not exists guests_tenant_idx
  on public.guests (tenant_id);

-- Wishes: per-guest FK + powers spam-throttle lookup in O(log n)
create index if not exists event_wishes_guest_created_idx
  on public.event_wishes (guest_id, created_at desc)
  where guest_id is not null;

-- Album participants: guest FK
create index if not exists album_participants_guest_idx
  on public.album_participants (guest_id)
  where guest_id is not null;

-- Audit & console logs: tenant & event lookup
create index if not exists audit_logs_tenant_created_idx
  on public.audit_logs (tenant_id, created_at desc);

create index if not exists console_audit_logs_tenant_idx
  on public.console_audit_logs (tenant_id)
  where tenant_id is not null;

create index if not exists console_audit_logs_event_idx
  on public.console_audit_logs (event_id)
  where event_id is not null;

-- Support sessions: event FK & active session RLS check
create index if not exists support_sessions_event_idx
  on public.support_sessions (event_id);

create index if not exists support_sessions_open_idx
  on public.support_sessions (id, tenant_id)
  where ended_at is null;

-- Operational tables: tenant & room FK indexes for RLS & cascade deletes
create index if not exists seat_tables_tenant_idx on public.seat_tables (tenant_id);
create index if not exists seat_tables_room_idx on public.seat_tables (room_id) where room_id is not null;

create index if not exists chairs_tenant_idx on public.chairs (tenant_id);
create index if not exists chairs_room_idx on public.chairs (room_id) where room_id is not null;

create index if not exists floor_blocks_tenant_idx on public.floor_blocks (tenant_id);
create index if not exists floor_blocks_room_idx on public.floor_blocks (room_id) where room_id is not null;

create index if not exists rooms_tenant_idx on public.rooms (tenant_id);
create index if not exists guest_categories_tenant_idx on public.guest_categories (tenant_id);
create index if not exists guest_tiers_tenant_idx on public.guest_tiers (tenant_id);
create index if not exists chair_occupancy_tenant_idx on public.chair_occupancy (tenant_id);
create index if not exists arrivals_tenant_idx on public.arrivals (tenant_id);
create index if not exists arrivals_event_arrived_idx on public.arrivals (event_id, arrived_at desc);
create index if not exists rundown_items_tenant_idx on public.rundown_items (tenant_id);

create index if not exists staff_members_tenant_idx on public.staff_members (tenant_id);
create index if not exists staff_members_auth_user_idx
  on public.staff_members (auth_user_id)
  where auth_user_id is not null;

create index if not exists guest_merge_requests_tenant_idx on public.guest_merge_requests (tenant_id);
create index if not exists invitation_template_requests_tenant_idx on public.invitation_template_requests (tenant_id);
