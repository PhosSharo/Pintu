-- =============================================================================
-- Phase 4: Digital Invitation Studio, Template Entitlements, Plan-Based Media
-- Quotas, S3/R2-Ready Storage Bucket Fallback, & Superadmin Licensing Controls
-- =============================================================================
-- 1. `public.tenants` (Instansi defaults):
--    - `allowed_invitation_templates text[]` (default 2 Basic templates)
--    - `max_invitation_photos integer` (default 8, 0..100)
--    - `max_album_photos integer` (default 150, 0..5000)
--    - `invitation_video_mode text` ('none' | 'embed' | 'embed_and_upload')
-- 2. `public.events` (Per-wedding config & optional overrides):
--    - `invitation_template text` (default 'ivory-editorial')
--    - `allowed_invitation_templates text[]` (NULL = warisi dari Instansi)
--    - `max_invitation_photos integer` (NULL = warisi dari Instansi)
--    - `max_album_photos integer` (NULL = warisi dari Instansi)
--    - `invitation_video_mode text` (NULL = warisi dari Instansi)
--    - `invitation_config jsonb` (dijamin ada, default '{}'::jsonb)
-- 3. `guard_event_update()` & `couple_update_invitation_studio`:
--    - Hanya `superadmin` yang boleh mengubah kolom paket/kuota.
--    - `customer_admin` dan `couple` (via RPC) boleh mengubah `invitation_template`
--      dan `invitation_config`, divalidasi di server terhadap daftar template aktif,
--      batas `max_invitation_photos`, dan aturan `invitation_video_mode`.
-- 4. Enforcement `max_album_photos` di `register_album_photo` + error Bahasa Indonesia.
-- 5. RPC Publik `fetch_public_invitation`, RPC `get_event_invitation_entitlements`,
--    serta RPC Konsol Superadmin (`console_list_tenants`, `console_list_events`,
--    `console_set_tenant_invitation_plan`, `console_set_event_invitation_plan`).
-- 6. Bucket fallback Supabase Storage `invitation-media` (gambar, video, audio).
-- =============================================================================

-- ------------------------------------------------ 1. HELPER VALIDASI TEMPLATE
create or replace function public.is_valid_invitation_template(p_id text)
returns boolean
language sql
immutable
as $$
  select p_id in ('ivory-editorial', 'sage-botanika', 'keraton-noir-25d')
$$;

create or replace function public.is_valid_invitation_template_list(p_list text[])
returns boolean
language sql
immutable
as $$
  select p_list is not null
     and coalesce(array_length(p_list, 1), 0) between 1 and 10
     and not exists (
       select 1
       from unnest(p_list) as item
       where item is null or not public.is_valid_invitation_template(item)
     )
$$;

create or replace function public.count_invitation_config_photos(p_config jsonb)
returns integer
language plpgsql
immutable
as $$
declare
  v_photos jsonb;
begin
  if p_config is null or jsonb_typeof(p_config) <> 'object' then
    return 0;
  end if;
  v_photos := p_config->'gallery'->'photos';
  if v_photos is null or jsonb_typeof(v_photos) <> 'array' then
    return 0;
  end if;
  return jsonb_array_length(v_photos);
end;
$$;

-- ------------------------------------------------ 2. KOLOM PUBLIC.TENANTS
alter table public.tenants
  add column if not exists allowed_invitation_templates text[] not null default array['ivory-editorial', 'sage-botanika']::text[],
  add column if not exists max_invitation_photos integer not null default 8,
  add column if not exists max_album_photos integer not null default 150,
  add column if not exists invitation_video_mode text not null default 'embed';

do $$
begin
  alter table public.tenants
    add constraint tenants_allowed_invitation_templates_valid
    check (public.is_valid_invitation_template_list(allowed_invitation_templates));
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.tenants
    add constraint tenants_max_invitation_photos_range
    check (max_invitation_photos between 0 and 100);
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.tenants
    add constraint tenants_max_album_photos_range
    check (max_album_photos between 0 and 5000);
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.tenants
    add constraint tenants_invitation_video_mode_allowed
    check (invitation_video_mode in ('none', 'embed', 'embed_and_upload'));
exception when duplicate_object then null;
end $$;

-- ------------------------------------------------ 3. KOLOM PUBLIC.EVENTS
alter table public.events
  add column if not exists invitation_template text not null default 'ivory-editorial',
  add column if not exists allowed_invitation_templates text[] null,
  add column if not exists max_invitation_photos integer null,
  add column if not exists max_album_photos integer null,
  add column if not exists invitation_video_mode text null,
  add column if not exists invitation_config jsonb not null default '{}'::jsonb;

do $$
begin
  alter table public.events
    add constraint events_invitation_template_valid
    check (public.is_valid_invitation_template(invitation_template));
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.events
    add constraint events_allowed_invitation_templates_valid
    check (
      allowed_invitation_templates is null
      or public.is_valid_invitation_template_list(allowed_invitation_templates)
    );
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.events
    add constraint events_max_invitation_photos_range
    check (max_invitation_photos is null or max_invitation_photos between 0 and 100);
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.events
    add constraint events_max_album_photos_range
    check (max_album_photos is null or max_album_photos between 0 and 5000);
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.events
    add constraint events_invitation_video_mode_allowed
    check (
      invitation_video_mode is null
      or invitation_video_mode in ('none', 'embed', 'embed_and_upload')
    );
exception when duplicate_object then null;
end $$;

-- ------------------------------------------------ 4. RESOLVER ENTITLEMENT EFEKTIF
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
  v_allowed text[];
  v_max_inv integer;
  v_max_alb integer;
  v_video text;
begin
  select * into v_event from public.events where id = p_event_id;
  if not found then
    return null;
  end if;

  select * into v_tenant from public.tenants where id = v_event.tenant_id;

  v_allowed := coalesce(
    v_event.allowed_invitation_templates,
    v_tenant.allowed_invitation_templates,
    array['ivory-editorial', 'sage-botanika']::text[]
  );
  v_max_inv := coalesce(v_event.max_invitation_photos, v_tenant.max_invitation_photos, 8);
  v_max_alb := coalesce(v_event.max_album_photos, v_tenant.max_album_photos, 150);
  v_video := coalesce(v_event.invitation_video_mode, v_tenant.invitation_video_mode, 'embed');

  return jsonb_build_object(
    'event_id', v_event.id,
    'invitation_template', v_event.invitation_template,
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
      'allowed_invitation_templates', to_jsonb(coalesce(v_tenant.allowed_invitation_templates, array['ivory-editorial', 'sage-botanika']::text[])),
      'max_invitation_photos', coalesce(v_tenant.max_invitation_photos, 8),
      'max_album_photos', coalesce(v_tenant.max_album_photos, 150),
      'invitation_video_mode', coalesce(v_tenant.invitation_video_mode, 'embed')
    )
  );
end;
$$;

-- RPC terautentikasi untuk Admin & Pengantin membaca kuota & paket undangan efektif acara
create or replace function public.get_event_invitation_entitlements(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_result jsonb;
begin
  if p_event_id is null then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan');
  end if;

  if not (
    public.is_superadmin()
    or public.is_event_couple(p_event_id)
    or public.can_access_event(p_event_id)
  ) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  v_result := public.resolve_event_invitation_entitlements(p_event_id);
  if v_result is null then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan');
  end if;

  return jsonb_build_object('ok', true, 'entitlements', v_result);
end;
$$;

-- ------------------------------------------------ 5. PERBARUI GUARD_EVENT_UPDATE()
create or replace function public.guard_event_update()
returns trigger
language plpgsql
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
  if public.is_superadmin() or current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  if public.is_tenant_admin() then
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
        array['ivory-editorial', 'sage-botanika']::text[]
      );
      v_max_photos := coalesce(new.max_invitation_photos, v_tenant.max_invitation_photos, 8);
      v_video_mode := coalesce(new.invitation_video_mode, v_tenant.invitation_video_mode, 'embed');

      if new.invitation_template is distinct from old.invitation_template
         and not (new.invitation_template = any(v_allowed)) then
        raise exception 'Template undangan yang dipilih belum termasuk dalam paket aktif acara ini.' using errcode = 'P0001';
      end if;

      v_photo_count := public.count_invitation_config_photos(new.invitation_config);
      if v_photo_count > v_max_photos then
        raise exception 'Jumlah foto galeri undangan (% foto) melebihi batas paket (% foto).', v_photo_count, v_max_photos
          using errcode = 'P0001';
      end if;

      v_new_video_uploaded := nullif(btrim(coalesce(new.invitation_config->'video'->>'uploadedUrl', '')), '');
      v_old_video_uploaded := nullif(btrim(coalesce(old.invitation_config->'video'->>'uploadedUrl', '')), '');
      if v_new_video_uploaded is not null
         and v_new_video_uploaded is distinct from v_old_video_uploaded
         and v_video_mode <> 'embed_and_upload' then
        raise exception 'Unggah video langsung belum diaktifkan pada paket acara ini.' using errcode = 'P0001';
      end if;

      v_new_video_embed := nullif(btrim(coalesce(new.invitation_config->'video'->>'embedUrl', '')), '');
      v_old_video_embed := nullif(btrim(coalesce(old.invitation_config->'video'->>'embedUrl', '')), '');
      if v_new_video_embed is not null
         and v_new_video_embed is distinct from v_old_video_embed
         and v_video_mode = 'none' then
        raise exception 'Fitur video undangan sedang dinonaktifkan pada paket acara ini.' using errcode = 'P0001';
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
    new.welcome_slideshow_seconds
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
    old.welcome_slideshow_seconds
  ) then
    raise exception 'Hanya admin yang dapat mengubah konfigurasi acara.' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

-- ------------------------------------------------ 6. RPC COUPLE & ADMIN STUDIO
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
  v_tenant public.tenants%rowtype;
  v_template text := btrim(coalesce(p_invitation_template, ''));
  v_config jsonb := coalesce(p_invitation_config, '{}'::jsonb);
  v_allowed text[];
  v_max_photos integer;
  v_video_mode text;
  v_photo_count integer;
  v_new_video_uploaded text;
  v_old_video_uploaded text;
  v_new_video_embed text;
  v_old_video_embed text;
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

  select * into v_tenant from public.tenants where id = v_event.tenant_id;

  v_allowed := coalesce(
    v_event.allowed_invitation_templates,
    v_tenant.allowed_invitation_templates,
    array['ivory-editorial', 'sage-botanika']::text[]
  );
  v_max_photos := coalesce(v_event.max_invitation_photos, v_tenant.max_invitation_photos, 8);
  v_video_mode := coalesce(v_event.invitation_video_mode, v_tenant.invitation_video_mode, 'embed');

  if v_template = '' then
    v_template := v_event.invitation_template;
  end if;

  if not public.is_valid_invitation_template(v_template) then
    return jsonb_build_object('ok', false, 'error', 'template_tidak_valid', 'message', 'Template undangan tidak dikenali.');
  end if;

  if not (v_template = any(v_allowed)) then
    return jsonb_build_object(
      'ok', false,
      'error', 'template_terkunci',
      'message', 'Template undangan ini belum termasuk dalam paket aktif acara Anda. Hubungi WO atau tingkatkan paket.'
    );
  end if;

  v_photo_count := public.count_invitation_config_photos(v_config);
  if v_photo_count > v_max_photos then
    return jsonb_build_object(
      'ok', false,
      'error', 'kuota_foto_penuh',
      'message', format('Jumlah foto galeri (%s foto) melebihi batas paket (%s foto).', v_photo_count, v_max_photos),
      'max_invitation_photos', v_max_photos
    );
  end if;

  v_new_video_uploaded := nullif(btrim(coalesce(v_config->'video'->>'uploadedUrl', '')), '');
  v_old_video_uploaded := nullif(btrim(coalesce(v_event.invitation_config->'video'->>'uploadedUrl', '')), '');
  if v_new_video_uploaded is not null
     and v_new_video_uploaded is distinct from v_old_video_uploaded
     and v_video_mode <> 'embed_and_upload' then
    return jsonb_build_object(
      'ok', false,
      'error', 'video_upload_terkunci',
      'message', 'Unggah video langsung belum diaktifkan pada paket acara ini.'
    );
  end if;

  v_new_video_embed := nullif(btrim(coalesce(v_config->'video'->>'embedUrl', '')), '');
  v_old_video_embed := nullif(btrim(coalesce(v_event.invitation_config->'video'->>'embedUrl', '')), '');
  if v_new_video_embed is not null
     and v_new_video_embed is distinct from v_old_video_embed
     and v_video_mode = 'none' then
    return jsonb_build_object(
      'ok', false,
      'error', 'video_nonaktif',
      'message', 'Fitur video undangan sedang dinonaktifkan pada paket acara ini.'
    );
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

-- ------------------------------------------------ 7. PERBARUI FETCH_PUBLIC_INVITATION
create or replace function public.fetch_public_invitation(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_guest public.guests%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_table_name text;
  v_album_slug text := null;
  v_allowed text[];
  v_effective_template text;
  v_video_mode text;
  v_max_photos integer;
begin
  select * into v_guest
  from public.guests g
  where g.invite_token = btrim(p_token)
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

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;

  v_allowed := coalesce(
    v_event.allowed_invitation_templates,
    v_tenant.allowed_invitation_templates,
    array['ivory-editorial', 'sage-botanika']::text[]
  );
  v_video_mode := coalesce(v_event.invitation_video_mode, v_tenant.invitation_video_mode, 'embed');
  v_max_photos := coalesce(v_event.max_invitation_photos, v_tenant.max_invitation_photos, 8);

  if public.is_valid_invitation_template(v_event.invitation_template)
     and (v_event.invitation_template = any(v_allowed)) then
    v_effective_template := v_event.invitation_template;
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

  return jsonb_build_object(
    'guest', jsonb_build_object(
      'id', v_guest.id,
      'title', v_guest.title,
      'name', v_guest.name,
      'people_invited', v_guest.people_invited,
      'invite_token', v_guest.invite_token,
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

-- ------------------------------------------------ 8. TEGAKKAN MAX_ALBUM_PHOTOS DI ALBUM ACARA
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

  select * into v_config
  from public.album_configs c
  where c.slug = v_slug
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_event
  from public.events e
  where e.id = v_config.event_id
  for share;

  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  v_max_album_photos := coalesce(v_event.max_album_photos, v_tenant.max_album_photos, 150);

  select * into v_participant
  from public.album_participants part
  where part.event_id = v_event.id and part.device_token = v_device
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'peserta_tidak_ditemukan');
  end if;

  v_expected_prefix := v_event.id::text || '/';
  v_photo_pattern := '^' || v_event.id::text || '/' || p_photo_id::text || '\.(webp|jpg|jpeg)$';
  v_thumb_pattern := '^' || v_event.id::text || '/thumbs/' || p_photo_id::text || '\.(webp|jpg|jpeg)$';

  if left(v_storage_path, length(v_expected_prefix)) <> v_expected_prefix
     or left(v_thumb_path, length(v_expected_prefix)) <> v_expected_prefix
     or position('..' in v_storage_path) > 0
     or position('..' in v_thumb_path) > 0
     or v_storage_path !~* v_photo_pattern
     or v_thumb_path !~* v_thumb_pattern then
    return jsonb_build_object('ok', false, 'error', 'path_tidak_valid');
  end if;

  -- Batas total foto album per acara (paket Instansi atau override acara)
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

  -- Batas foto per peserta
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

-- ------------------------------------------------ 9. RPC KONSOL SUPERADMIN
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
            'event_code', e.event_code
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
      'name', e.name,
      'date', e.date,
      'type', e.type,
      'status', e.status,
      'event_code', e.event_code,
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

create or replace function public.console_set_tenant_invitation_plan(
  p_tenant_id uuid,
  p_allowed_templates text[],
  p_max_invitation_photos integer,
  p_max_album_photos integer,
  p_video_mode text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant public.tenants%rowtype;
  v_clean_templates text[];
  v_video text := lower(btrim(coalesce(p_video_mode, 'embed')));
begin
  perform public.require_superadmin();

  select * into v_tenant from public.tenants where id = p_tenant_id;
  if not found then
    raise exception 'Instansi tidak ditemukan.' using errcode = 'P0001';
  end if;

  select array_agg(distinct item order by item)
  into v_clean_templates
  from unnest(coalesce(p_allowed_templates, '{}'::text[])) as item
  where public.is_valid_invitation_template(item);

  if not public.is_valid_invitation_template_list(v_clean_templates) then
    raise exception 'Pilih minimal satu template undangan yang valid.' using errcode = 'P0001';
  end if;

  if p_max_invitation_photos is null or p_max_invitation_photos < 0 or p_max_invitation_photos > 100 then
    raise exception 'Maksimal foto undangan harus antara 0 hingga 100.' using errcode = 'P0001';
  end if;

  if p_max_album_photos is null or p_max_album_photos < 0 or p_max_album_photos > 5000 then
    raise exception 'Maksimal foto album harus antara 0 hingga 5.000.' using errcode = 'P0001';
  end if;

  if v_video not in ('none', 'embed', 'embed_and_upload') then
    raise exception 'Mode video tidak valid.' using errcode = 'P0001';
  end if;

  update public.tenants
  set
    allowed_invitation_templates = v_clean_templates,
    max_invitation_photos = p_max_invitation_photos,
    max_album_photos = p_max_album_photos,
    invitation_video_mode = v_video
  where id = p_tenant_id
  returning * into v_tenant;

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, summary, detail)
  values (
    auth.uid(),
    public.superadmin_email(),
    'update_tenant_invitation_plan',
    'tenant',
    p_tenant_id,
    p_tenant_id,
    format(
      'Mengatur paket undangan %s (%s template, maks %s foto undangan, maks %s foto album, video: %s)',
      v_tenant.name,
      array_length(v_clean_templates, 1),
      p_max_invitation_photos,
      p_max_album_photos,
      v_video
    ),
    jsonb_build_object(
      'allowed_invitation_templates', to_jsonb(v_clean_templates),
      'max_invitation_photos', p_max_invitation_photos,
      'max_album_photos', p_max_album_photos,
      'invitation_video_mode', v_video
    )
  );

  return jsonb_build_object(
    'tenant_id', v_tenant.id,
    'allowed_invitation_templates', to_jsonb(v_tenant.allowed_invitation_templates),
    'max_invitation_photos', v_tenant.max_invitation_photos,
    'max_album_photos', v_tenant.max_album_photos,
    'invitation_video_mode', v_tenant.invitation_video_mode
  );
end;
$$;

create or replace function public.console_set_event_invitation_plan(
  p_event_id uuid,
  p_allowed_templates text[] default null,
  p_max_invitation_photos integer default null,
  p_max_album_photos integer default null,
  p_video_mode text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_clean_templates text[] := null;
  v_video text := null;
begin
  perform public.require_superadmin();

  select * into v_event from public.events where id = p_event_id;
  if not found then
    raise exception 'Acara tidak ditemukan.' using errcode = 'P0001';
  end if;

  select * into v_tenant from public.tenants where id = v_event.tenant_id;

  if p_allowed_templates is not null then
    select array_agg(distinct item order by item)
    into v_clean_templates
    from unnest(p_allowed_templates) as item
    where public.is_valid_invitation_template(item);

    if not public.is_valid_invitation_template_list(v_clean_templates) then
      raise exception 'Pilih minimal satu template undangan yang valid (atau kosongkan untuk mengikuti Instansi).' using errcode = 'P0001';
    end if;
  end if;

  if p_max_invitation_photos is not null and (p_max_invitation_photos < 0 or p_max_invitation_photos > 100) then
    raise exception 'Maksimal foto undangan harus antara 0 hingga 100.' using errcode = 'P0001';
  end if;

  if p_max_album_photos is not null and (p_max_album_photos < 0 or p_max_album_photos > 5000) then
    raise exception 'Maksimal foto album harus antara 0 hingga 5.000.' using errcode = 'P0001';
  end if;

  if p_video_mode is not null then
    v_video := lower(btrim(p_video_mode));
    if v_video = '' then
      v_video := null;
    elsif v_video not in ('none', 'embed', 'embed_and_upload') then
      raise exception 'Mode video tidak valid.' using errcode = 'P0001';
    end if;
  end if;

  update public.events
  set
    allowed_invitation_templates = v_clean_templates,
    max_invitation_photos = p_max_invitation_photos,
    max_album_photos = p_max_album_photos,
    invitation_video_mode = v_video
  where id = p_event_id
  returning * into v_event;

  insert into public.audit_logs
    (tenant_id, event_id, action, target_type, target_id, summary)
  values (
    v_event.tenant_id,
    p_event_id,
    'update_invitation_plan',
    'event',
    p_event_id,
    'Memperbarui paket template undangan & kuota media acara'
  );

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, event_id, summary, detail)
  values (
    auth.uid(),
    public.superadmin_email(),
    'update_event_invitation_plan',
    'event',
    p_event_id,
    v_event.tenant_id,
    p_event_id,
    format('Memperbarui override paket undangan untuk acara %s', v_event.name),
    jsonb_build_object(
      'allowed_invitation_templates', to_jsonb(v_event.allowed_invitation_templates),
      'max_invitation_photos', v_event.max_invitation_photos,
      'max_album_photos', v_event.max_album_photos,
      'invitation_video_mode', v_event.invitation_video_mode
    )
  );

  return jsonb_build_object(
    'event_id', v_event.id,
    'allowed_invitation_templates', to_jsonb(v_event.allowed_invitation_templates),
    'max_invitation_photos', v_event.max_invitation_photos,
    'max_album_photos', v_event.max_album_photos,
    'invitation_video_mode', v_event.invitation_video_mode,
    'effective_allowed_invitation_templates', to_jsonb(coalesce(v_event.allowed_invitation_templates, v_tenant.allowed_invitation_templates)),
    'effective_max_invitation_photos', coalesce(v_event.max_invitation_photos, v_tenant.max_invitation_photos),
    'effective_max_album_photos', coalesce(v_event.max_album_photos, v_tenant.max_album_photos),
    'effective_invitation_video_mode', coalesce(v_event.invitation_video_mode, v_tenant.invitation_video_mode)
  );
end;
$$;

-- ------------------------------------------------ 10. STORAGE BUCKET FALLBACK `invitation-media`
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'invitation-media',
  'invitation-media',
  true,
  31457280,
  array[
    'image/webp',
    'image/jpeg',
    'image/png',
    'video/mp4',
    'video/webm',
    'audio/mpeg'
  ]::text[]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.can_access_invitation_media_path(p_object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_id_text text;
  v_event_id uuid;
begin
  if p_object_name is null
     or left(p_object_name, 1) = '/'
     or position('..' in p_object_name) > 0 then
    return false;
  end if;

  if p_object_name !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/[A-Za-z0-9_/-]+\.(webp|jpg|jpeg|png|mp4|webm|mp3)$' then
    return false;
  end if;

  v_event_id_text := split_part(p_object_name, '/', 1);
  begin
    v_event_id := v_event_id_text::uuid;
  exception when invalid_text_representation then
    return false;
  end;

  return public.is_superadmin()
      or public.is_event_couple(v_event_id)
      or (public.is_tenant_admin() and public.can_access_event(v_event_id));
end;
$$;

drop policy if exists invitation_media_storage_select on storage.objects;
drop policy if exists invitation_media_storage_insert on storage.objects;
drop policy if exists invitation_media_storage_update on storage.objects;
drop policy if exists invitation_media_storage_delete on storage.objects;

create policy invitation_media_storage_select on storage.objects
  for select to authenticated
  using (bucket_id = 'invitation-media' and public.can_access_invitation_media_path(name));

create policy invitation_media_storage_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'invitation-media' and public.can_access_invitation_media_path(name));

create policy invitation_media_storage_update on storage.objects
  for update to authenticated
  using (bucket_id = 'invitation-media' and public.can_access_invitation_media_path(name))
  with check (bucket_id = 'invitation-media' and public.can_access_invitation_media_path(name));

create policy invitation_media_storage_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'invitation-media' and public.can_access_invitation_media_path(name));

-- ------------------------------------------------ 11. HAK EKSEKUSI RPC
revoke all on function public.resolve_event_invitation_entitlements(uuid) from public, anon, authenticated;
revoke all on function public.get_event_invitation_entitlements(uuid) from public, anon;
revoke all on function public.couple_update_invitation_studio(uuid, text, jsonb) from public, anon;
revoke all on function public.fetch_public_invitation(text) from public;
revoke all on function public.console_list_tenants() from public, anon;
revoke all on function public.console_list_events(uuid) from public, anon;
revoke all on function public.console_set_tenant_invitation_plan(uuid, text[], integer, integer, text) from public, anon;
revoke all on function public.console_set_event_invitation_plan(uuid, text[], integer, integer, text) from public, anon;

grant execute on function public.get_event_invitation_entitlements(uuid) to authenticated;
grant execute on function public.couple_update_invitation_studio(uuid, text, jsonb) to authenticated;
grant execute on function public.fetch_public_invitation(text) to anon, authenticated;
grant execute on function public.console_list_tenants() to authenticated;
grant execute on function public.console_list_events(uuid) to authenticated;
grant execute on function public.console_set_tenant_invitation_plan(uuid, text[], integer, integer, text) to authenticated;
grant execute on function public.console_set_event_invitation_plan(uuid, text[], integer, integer, text) to authenticated;
