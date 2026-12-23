-- =============================================================================
-- Album Acara (V1) — Milestone 1: Tabel, RLS, Bucket Storage, & RPC Publik
-- =============================================================================
-- Prinsip keamanan:
--   1. Seluruh path media disimpan sebagai path relatif (`<event_id>/...`),
--      tidak pernah berupa URL penuh, agar backend storage mudah ditukar.
--   2. Tabel mentah (`album_configs`, `album_participants`, `album_photos`)
--      TIDAK dapat dibaca/ditulis langsung oleh `anon`. Akses tamu publik
--      sepenuhnya melewati RPC `SECURITY DEFINER` yang memverifikasi status
--      acara (`aktif`) dan flag modul (`events.module_flags->>'album' = 'true'`).
--   3. Pemilik/admin acara terautentikasi (`can_access_event` + `is_tenant_admin`)
--      memiliki akses penuh untuk konfigurasi dan moderasi.
-- =============================================================================

-- ------------------------------------------------------------------ TABEL
create table if not exists public.album_configs (
  event_id uuid primary key references public.events(id) on delete cascade,
  slug text unique not null,
  cover_path text,
  reveal_mode text not null default 'scheduled',
  reveal_at timestamptz,
  max_photos_per_guest int not null default 20,
  default_filter text not null default 'warm',
  guest_can_view_all boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint album_configs_slug_format
    check (slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$' and length(slug) between 1 and 80),
  constraint album_configs_cover_path_relative
    check (
      cover_path is null
      or (
        cover_path !~* '^https?://'
        and left(cover_path, 1) <> '/'
        and position('..' in cover_path) = 0
      )
    ),
  constraint album_configs_reveal_mode_allowed
    check (reveal_mode in ('live', 'scheduled')),
  constraint album_configs_max_photos_range
    check (max_photos_per_guest >= 1 and max_photos_per_guest <= 200),
  constraint album_configs_default_filter_allowed
    check (default_filter in ('original', 'warm', 'mono', 'night'))
);

create table if not exists public.album_participants (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  device_token text not null,
  display_name text not null,
  guest_id uuid references public.guests(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint album_participants_device_token_len
    check (length(btrim(device_token)) between 1 and 128),
  constraint album_participants_display_name_len
    check (length(btrim(display_name)) between 1 and 60),
  constraint album_participants_event_device_unique
    unique (event_id, device_token)
);

create table if not exists public.album_photos (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  participant_id uuid not null references public.album_participants(id) on delete cascade,
  storage_path text not null,
  thumb_path text not null,
  filter_used text not null default 'original',
  width int not null,
  height int not null,
  size_bytes int not null,
  is_hidden boolean not null default false,
  created_at timestamptz not null default now(),
  constraint album_photos_storage_path_relative
    check (
      storage_path !~* '^https?://'
      and left(storage_path, 1) <> '/'
      and position('..' in storage_path) = 0
    ),
  constraint album_photos_thumb_path_relative
    check (
      thumb_path !~* '^https?://'
      and left(thumb_path, 1) <> '/'
      and position('..' in thumb_path) = 0
    ),
  constraint album_photos_filter_allowed
    check (filter_used in ('original', 'warm', 'mono', 'night')),
  constraint album_photos_width_positive check (width > 0),
  constraint album_photos_height_positive check (height > 0),
  constraint album_photos_size_positive check (size_bytes > 0)
);

create index if not exists album_photos_event_visible_created_idx
  on public.album_photos (event_id, is_hidden, created_at desc);

create index if not exists album_photos_participant_created_idx
  on public.album_photos (participant_id, created_at desc);

-- Trigger updated_at untuk album_configs (menggunakan helper repo yang ada)
drop trigger if exists album_configs_touch on public.album_configs;
create trigger album_configs_touch
  before update on public.album_configs
  for each row execute function public.touch_updated_at();

-- ------------------------------------------------------- HELPER INTERNAL
create or replace function public.album_is_revealed(
  p_reveal_mode text,
  p_reveal_at timestamptz
)
returns boolean
language sql
stable
as $$
  select case
    when p_reveal_mode = 'live' then true
    when p_reveal_mode = 'scheduled' and p_reveal_at is not null then now() >= p_reveal_at
    else false
  end
$$;

-- Memverifikasi apakah path objek storage mengarah ke berkas foto/thumbnail
-- di dalam folder acara dengan modul album aktif.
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
begin
  if p_object_name is null
     or left(p_object_name, 1) = '/'
     or position('..' in p_object_name) > 0 then
    return false;
  end if;

  -- Hanya izinkan pola: <event_uuid>/<photo_uuid>.(webp|jpg|jpeg)
  -- atau <event_uuid>/thumbs/<photo_uuid>.(webp|jpg|jpeg)
  if p_object_name !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(thumbs/)?[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\.(webp|jpg|jpeg)$' then
    return false;
  end if;

  v_event_id_text := split_part(p_object_name, '/', 1);
  begin
    v_event_id := v_event_id_text::uuid;
  exception when invalid_text_representation then
    return false;
  end;

  return exists (
    select 1
    from public.events e
    join public.album_configs c on c.event_id = e.id
    where e.id = v_event_id
      and e.status = 'aktif'
      and coalesce((e.module_flags->>'album')::boolean, false) = true
  );
end;
$$;

-- Mengizinkan klien publik menghapus blob foto/thumbnail yatim (setelah baris DB
-- dihapus lewat delete_own_album_photo atau rollback unggahan gagal) tanpa
-- pernah mengizinkan enumerasi atau penghapusan foto aktif milik peserta lain.
create or replace function public.can_anon_delete_album_object(p_object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_id uuid;
begin
  if not public.is_active_album_storage_path(p_object_name) then
    return false;
  end if;

  v_event_id := split_part(p_object_name, '/', 1)::uuid;

  if exists (
    select 1
    from public.album_photos p
    where p.event_id = v_event_id
      and (p.storage_path = p_object_name or p.thumb_path = p_object_name)
  ) then
    return false;
  end if;

  if exists (
    select 1
    from public.album_configs c
    where c.event_id = v_event_id
      and c.cover_path = p_object_name
  ) then
    return false;
  end if;

  return true;
end;
$$;

-- Memverifikasi akses admin acara terautentikasi ke folder <event_id>/...
create or replace function public.can_admin_album_storage_path(p_object_name text)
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
  if not public.is_tenant_admin() then
    return false;
  end if;

  if p_object_name is null
     or left(p_object_name, 1) = '/'
     or position('..' in p_object_name) > 0 then
    return false;
  end if;

  v_event_id_text := split_part(p_object_name, '/', 1);
  if v_event_id_text !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    return false;
  end if;

  v_event_id := v_event_id_text::uuid;
  return public.can_access_event(v_event_id);
end;
$$;

-- ---------------------------------------------------------- RLS & HAK AKSES
alter table public.album_configs enable row level security;
alter table public.album_participants enable row level security;
alter table public.album_photos enable row level security;

revoke all on public.album_configs from anon;
revoke all on public.album_participants from anon;
revoke all on public.album_photos from anon;

grant select, insert, update, delete on public.album_configs to authenticated;
grant select, insert, update, delete on public.album_participants to authenticated;
grant select, insert, update, delete on public.album_photos to authenticated;

-- Policy album_configs (admin acara saja)
drop policy if exists album_configs_admin_select on public.album_configs;
drop policy if exists album_configs_admin_insert on public.album_configs;
drop policy if exists album_configs_admin_update on public.album_configs;
drop policy if exists album_configs_admin_delete on public.album_configs;

create policy album_configs_admin_select on public.album_configs
  for select to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

create policy album_configs_admin_insert on public.album_configs
  for insert to authenticated
  with check (public.can_access_event(event_id) and public.is_tenant_admin());

create policy album_configs_admin_update on public.album_configs
  for update to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin())
  with check (public.can_access_event(event_id) and public.is_tenant_admin());

create policy album_configs_admin_delete on public.album_configs
  for delete to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

-- Policy album_participants (admin acara saja)
drop policy if exists album_participants_admin_select on public.album_participants;
drop policy if exists album_participants_admin_insert on public.album_participants;
drop policy if exists album_participants_admin_update on public.album_participants;
drop policy if exists album_participants_admin_delete on public.album_participants;

create policy album_participants_admin_select on public.album_participants
  for select to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

create policy album_participants_admin_insert on public.album_participants
  for insert to authenticated
  with check (public.can_access_event(event_id) and public.is_tenant_admin());

create policy album_participants_admin_update on public.album_participants
  for update to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin())
  with check (public.can_access_event(event_id) and public.is_tenant_admin());

create policy album_participants_admin_delete on public.album_participants
  for delete to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

-- Policy album_photos (admin acara saja)
drop policy if exists album_photos_admin_select on public.album_photos;
drop policy if exists album_photos_admin_insert on public.album_photos;
drop policy if exists album_photos_admin_update on public.album_photos;
drop policy if exists album_photos_admin_delete on public.album_photos;

create policy album_photos_admin_select on public.album_photos
  for select to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

create policy album_photos_admin_insert on public.album_photos
  for insert to authenticated
  with check (public.can_access_event(event_id) and public.is_tenant_admin());

create policy album_photos_admin_update on public.album_photos
  for update to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin())
  with check (public.can_access_event(event_id) and public.is_tenant_admin());

create policy album_photos_admin_delete on public.album_photos
  for delete to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

-- ---------------------------------------------------- STORAGE BUCKET & RLS
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'album-photos',
  'album-photos',
  true,
  5242880,
  array['image/webp', 'image/jpeg']::text[]
)
on conflict (id) do update
set
  public = excluded.public,
  file_size_limit = excluded.file_size_limit,
  allowed_mime_types = excluded.allowed_mime_types;

drop policy if exists album_photos_storage_guest_insert on storage.objects;
drop policy if exists album_photos_storage_guest_orphan_select on storage.objects;
drop policy if exists album_photos_storage_guest_orphan_delete on storage.objects;
drop policy if exists album_photos_storage_admin_select on storage.objects;
drop policy if exists album_photos_storage_admin_insert on storage.objects;
drop policy if exists album_photos_storage_admin_update on storage.objects;
drop policy if exists album_photos_storage_admin_delete on storage.objects;

-- Tamu (anon atau sesi staf non-admin yang ikut membuka halaman album)
-- hanya boleh mengunggah ke folder acara dengan modul album aktif.
create policy album_photos_storage_guest_insert on storage.objects
  for insert to anon, authenticated
  with check (
    bucket_id = 'album-photos'
    and public.is_active_album_storage_path(name)
  );

-- Pembersihan blob yatim oleh klien publik (hanya untuk objek yang sudah
-- tidak dirujuk tabel album_photos maupun cover album_configs).
create policy album_photos_storage_guest_orphan_select on storage.objects
  for select to anon, authenticated
  using (
    bucket_id = 'album-photos'
    and public.can_anon_delete_album_object(name)
  );

create policy album_photos_storage_guest_orphan_delete on storage.objects
  for delete to anon, authenticated
  using (
    bucket_id = 'album-photos'
    and public.can_anon_delete_album_object(name)
  );

-- Admin acara terautentikasi mendapat akses penuh pada folder acaranya.
create policy album_photos_storage_admin_select on storage.objects
  for select to authenticated
  using (
    bucket_id = 'album-photos'
    and public.can_admin_album_storage_path(name)
  );

create policy album_photos_storage_admin_insert on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'album-photos'
    and public.can_admin_album_storage_path(name)
  );

create policy album_photos_storage_admin_update on storage.objects
  for update to authenticated
  using (
    bucket_id = 'album-photos'
    and public.can_admin_album_storage_path(name)
  )
  with check (
    bucket_id = 'album-photos'
    and public.can_admin_album_storage_path(name)
  );

create policy album_photos_storage_admin_delete on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'album-photos'
    and public.can_admin_album_storage_path(name)
  );

-- =============================================================================
--  RPC PUBLIK (SECURITY DEFINER, gerbang events.module_flags->>'album' = 'true')
-- =============================================================================

-- 1. fetch_public_album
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
  v_is_revealed boolean;
  v_total_photos int := 0;
  v_participant_count int := 0;
  v_participant public.album_participants%rowtype;
  v_has_participant boolean := false;
  v_participant_photo_count int := 0;
  v_prefill_name text := null;
begin
  if v_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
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
  where e.id = v_config.event_id;

  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  v_is_revealed := public.album_is_revealed(v_config.reveal_mode, v_config.reveal_at);

  select count(*)::int into v_total_photos
  from public.album_photos p
  where p.event_id = v_event.id and p.is_hidden = false;

  select count(*)::int into v_participant_count
  from public.album_participants part
  where part.event_id = v_event.id;

  if v_device is not null then
    select * into v_participant
    from public.album_participants part
    where part.event_id = v_event.id and part.device_token = v_device
    limit 1;
    if found then
      v_has_participant := true;
      select count(*)::int into v_participant_photo_count
      from public.album_photos p
      where p.participant_id = v_participant.id;
    end if;
  end if;

  if v_invite is not null then
    select nullif(btrim(g.name), '') into v_prefill_name
    from public.guests g
    where g.event_id = v_event.id and g.invite_token = v_invite
    limit 1;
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

-- 2. join_public_album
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
  v_guest_id uuid := null;
  v_participant public.album_participants%rowtype;
  v_photo_count int := 0;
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

  select * into v_config
  from public.album_configs c
  where c.slug = v_slug
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_event
  from public.events e
  where e.id = v_config.event_id;

  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  if v_invite is not null then
    select g.id into v_guest_id
    from public.guests g
    where g.event_id = v_event.id and g.invite_token = v_invite
    limit 1;
  end if;

  insert into public.album_participants (event_id, device_token, display_name, guest_id)
  values (v_event.id, v_device, v_name, v_guest_id)
  on conflict (event_id, device_token) do update
  set
    display_name = excluded.display_name,
    guest_id = coalesce(public.album_participants.guest_id, excluded.guest_id)
  returning * into v_participant;

  select count(*)::int into v_photo_count
  from public.album_photos p
  where p.participant_id = v_participant.id;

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

-- 3. register_album_photo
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
  v_participant public.album_participants%rowtype;
  v_current_count int := 0;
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
  where e.id = v_config.event_id;

  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  -- Kunci baris peserta (FOR UPDATE) agar pengecekan kuota bersifat atomik.
  select * into v_participant
  from public.album_participants part
  where part.event_id = v_event.id and part.device_token = v_device
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'peserta_tidak_ditemukan');
  end if;

  -- Pastikan path relatif berada di bawah <event_id>/ dan cocok dengan photo_id.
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

  select count(*)::int into v_current_count
  from public.album_photos p
  where p.participant_id = v_participant.id;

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
      size_bytes
    ) values (
      p_photo_id,
      v_event.id,
      v_participant.id,
      v_storage_path,
      v_thumb_path,
      v_filter,
      p_width,
      p_height,
      p_size_bytes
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
      'is_mine', true,
      'created_at', v_photo.created_at
    ),
    'photo_count', v_current_count + 1
  );
end;
$$;

-- 4. fetch_public_album_photos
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

  select * into v_config
  from public.album_configs c
  where c.slug = v_slug
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_event
  from public.events e
  where e.id = v_config.event_id;

  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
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
        p.created_at
      from public.album_photos p
      join public.album_participants part on part.id = p.participant_id
      where p.event_id = v_event.id
        and p.participant_id = v_participant_id
        and p.is_hidden = false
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
    -- Scope 'all': hanya dapat dilihat bila sudah terbuka DAN guest_can_view_all aktif.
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
        p.created_at
      from public.album_photos p
      join public.album_participants part on part.id = p.participant_id
      where p.event_id = v_event.id
        and p.is_hidden = false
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

-- 5. delete_own_album_photo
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

  select * into v_config
  from public.album_configs c
  where c.slug = v_slug
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_event
  from public.events e
  where e.id = v_config.event_id;

  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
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
  where p.participant_id = v_participant.id;

  return jsonb_build_object(
    'ok', true,
    'photo_id', p_photo_id,
    'storage_path', v_storage_path,
    'thumb_path', v_thumb_path,
    'photo_count', v_remaining
  );
end;
$$;

-- --------------------------------------------------- HAK EKSEKUSI FUNGSI
revoke all on function public.album_is_revealed(text, timestamptz) from public;
revoke all on function public.is_active_album_storage_path(text) from public;
revoke all on function public.can_anon_delete_album_object(text) from public;
revoke all on function public.can_admin_album_storage_path(text) from public;

revoke all on function public.fetch_public_album(text, text, text) from public;
revoke all on function public.join_public_album(text, text, text, text) from public;
revoke all on function public.register_album_photo(text, text, uuid, text, text, text, int, int, int) from public;
revoke all on function public.fetch_public_album_photos(text, text, text, timestamptz, int) from public;
revoke all on function public.delete_own_album_photo(text, text, uuid) from public;

grant execute on function public.album_is_revealed(text, timestamptz) to anon, authenticated;
grant execute on function public.is_active_album_storage_path(text) to anon, authenticated;
grant execute on function public.can_anon_delete_album_object(text) to anon, authenticated;
grant execute on function public.can_admin_album_storage_path(text) to authenticated;

grant execute on function public.fetch_public_album(text, text, text) to anon, authenticated;
grant execute on function public.join_public_album(text, text, text, text) to anon, authenticated;
grant execute on function public.register_album_photo(text, text, uuid, text, text, text, int, int, int) to anon, authenticated;
grant execute on function public.fetch_public_album_photos(text, text, text, timestamptz, int) to anon, authenticated;
grant execute on function public.delete_own_album_photo(text, text, uuid) to anon, authenticated;
