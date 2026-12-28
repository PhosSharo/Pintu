-- =============================================================================
-- Phase 2: 2-Step Moderation (Album Photos & Event Wishes) + Layar Sapa TV
-- =============================================================================
-- 1. `public.album_photos`:
--    - Tambah `moderation_status` ('pending' | 'approved' | 'rejected', default 'pending'),
--      `moderated_at`, dan `moderated_by`.
--    - Kompatibilitas mundur: seluruh foto yang SUDAH ADA sebelum migrasi ini
--      di-backfill menjadi `'approved'` agar galeri lama tetap utuh.
--    - Foto baru yang diunggah tamu otomatis berstatus `'pending'`.
--    - Perbarui `fetch_public_album`, `register_album_photo`, & `fetch_public_album_photos`:
--      * Publik (`scope = 'all'` & proyektor) HANYA melihat `'approved'`.
--      * Pemilik (`scope = 'mine'`) tetap melihat foto `'pending'` & `'approved'`
--        miliknya sendiri agar tahu unggahan berhasil.
--    - Tambah RPC Admin: `moderate_album_photo` & `bulk_approve_album_photos`.
-- 2. `public.event_wishes`:
--    - Tabel ucapan & doa tamu dengan moderasi 2-langkah (`pending` -> `approved`/`rejected`).
--    - RLS + publikasi Supabase Realtime (`event_wishes` & `album_photos`).
--    - RPC Publik: `submit_event_wish`, `fetch_public_wishes`.
--    - RPC Admin: `list_event_wishes_for_admin`, `moderate_event_wish`, `delete_event_wish`.
-- 3. `public.events` & `public.guests` untuk Layar Sapa TV:
--    - `events.welcome_backdrop_urls text[] not null default '{}'`
--    - `events.welcome_slideshow_seconds integer not null default 8` (3..60)
--    - Perbarui `guard_event_update()` agar `customer_admin` boleh memperbarui kolom
--      latar Layar Sapa TV, sementara staf non-admin tetap diblokir.
--    - `guests.checked_in_at timestamptz null` (diisi oleh `check_in_guest`,
--      dikosongkan saat seluruh kedatangan dibatalkan di `undo_arrival`).
--    - RPC Publik `fetch_layar_sapa_config(p_event_id uuid)` (termasuk fallback
--      foto sampul album untuk latar Layar Sapa TV).
-- =============================================================================

-- ------------------------------------------ 1. MODERASI FOTO ALBUM
do $$
declare
  v_had_col boolean;
begin
  select exists (
    select 1
    from information_schema.columns
    where table_schema = 'public'
      and table_name = 'album_photos'
      and column_name = 'moderation_status'
  ) into v_had_col;

  if not v_had_col then
    alter table public.album_photos
      add column moderation_status text not null default 'pending',
      add column moderated_at timestamptz null,
      add column moderated_by uuid null;

    -- Backfill foto lama agar galeri yang sudah ada tetap tampil utuh.
    update public.album_photos
    set moderation_status = 'approved',
        moderated_at = created_at;
  else
    alter table public.album_photos
      add column if not exists moderated_at timestamptz null,
      add column if not exists moderated_by uuid null;
  end if;
end $$;

do $$
begin
  alter table public.album_photos
    add constraint album_photos_moderation_status_allowed
    check (moderation_status in ('pending', 'approved', 'rejected'));
exception when duplicate_object then null;
end $$;

create index if not exists album_photos_event_moderation_created_idx
  on public.album_photos (event_id, moderation_status, created_at desc);

alter table public.album_photos replica identity full;

do $$
begin
  alter publication supabase_realtime add table public.album_photos;
exception when duplicate_object then null;
end $$;

-- Perbarui `fetch_public_album` agar `total_photos` hanya menghitung foto disetujui.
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
  v_guest_id uuid := null;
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

-- Perbarui `register_album_photo` agar mengembalikan `moderation_status` ('pending').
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

-- Perbarui `fetch_public_album_photos`:
-- - `scope = 'all'`: HANYA foto `moderation_status = 'approved'` & `is_hidden = false`.
-- - `scope = 'mine'`: foto milik pengunggah sendiri berstatus `'pending'` atau `'approved'`.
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

-- RPC Admin: moderasi satu foto album
create or replace function public.moderate_album_photo(
  p_photo_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_photo public.album_photos%rowtype;
begin
  if not public.is_tenant_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if v_status not in ('pending', 'approved', 'rejected') then
    return jsonb_build_object('ok', false, 'error', 'status_tidak_valid');
  end if;

  select * into v_photo
  from public.album_photos p
  where p.id = p_photo_id;

  if not found or not public.can_access_event(v_photo.event_id) then
    return jsonb_build_object('ok', false, 'error', 'foto_tidak_ditemukan');
  end if;

  update public.album_photos
  set
    moderation_status = v_status,
    is_hidden = case when v_status = 'approved' then false else is_hidden end,
    moderated_at = case when v_status = 'pending' then null else now() end,
    moderated_by = case when v_status = 'pending' then null else auth.uid() end
  where id = p_photo_id
  returning * into v_photo;

  return jsonb_build_object(
    'ok', true,
    'id', v_photo.id,
    'event_id', v_photo.event_id,
    'moderation_status', v_photo.moderation_status,
    'moderated_at', v_photo.moderated_at
  );
end;
$$;

-- RPC Admin: setujui semua foto pending dalam satu acara
create or replace function public.bulk_approve_album_photos(
  p_event_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_count int := 0;
begin
  if not public.is_tenant_admin() or not public.can_access_event(p_event_id) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  update public.album_photos
  set
    moderation_status = 'approved',
    is_hidden = false,
    moderated_at = now(),
    moderated_by = auth.uid()
  where event_id = p_event_id
    and moderation_status = 'pending';

  get diagnostics v_count = row_count;

  return jsonb_build_object(
    'ok', true,
    'approved_count', v_count
  );
end;
$$;

-- Perbarui `delete_own_album_photo` agar sisa kuota konsisten mengecualikan foto ditolak.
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

-- ------------------------------------------ 2. UCAPAN & DOA (EVENT WISHES)
create table if not exists public.event_wishes (
  id uuid primary key default gen_random_uuid(),
  event_id uuid not null references public.events(id) on delete cascade,
  guest_id uuid null references public.guests(id) on delete set null,
  author_name text not null,
  message text not null,
  moderation_status text not null default 'pending',
  created_at timestamptz not null default now(),
  moderated_at timestamptz null,
  constraint event_wishes_author_name_len
    check (length(btrim(author_name)) between 1 and 80),
  constraint event_wishes_message_len
    check (length(btrim(message)) between 1 and 280),
  constraint event_wishes_moderation_status_allowed
    check (moderation_status in ('pending', 'approved', 'rejected'))
);

create index if not exists event_wishes_event_status_created_idx
  on public.event_wishes (event_id, moderation_status, created_at desc);

alter table public.event_wishes enable row level security;
alter table public.event_wishes replica identity full;

revoke all on public.event_wishes from anon;
grant select on public.event_wishes to anon;
grant select, insert, update, delete on public.event_wishes to authenticated;

drop policy if exists event_wishes_admin_select on public.event_wishes;
drop policy if exists event_wishes_admin_insert on public.event_wishes;
drop policy if exists event_wishes_admin_update on public.event_wishes;
drop policy if exists event_wishes_admin_delete on public.event_wishes;
drop policy if exists event_wishes_public_approved_select on public.event_wishes;

-- Admin acara memiliki akses penuh terhadap seluruh ucapan acaranya.
create policy event_wishes_admin_select on public.event_wishes
  for select to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

create policy event_wishes_admin_insert on public.event_wishes
  for insert to authenticated
  with check (public.can_access_event(event_id) and public.is_tenant_admin());

create policy event_wishes_admin_update on public.event_wishes
  for update to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin())
  with check (public.can_access_event(event_id) and public.is_tenant_admin());

create policy event_wishes_admin_delete on public.event_wishes
  for delete to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

-- Layar publik (proyektor & TV) hanya boleh membaca/mendengar ucapan berstatus 'approved'
-- untuk acara aktif; ucapan 'pending' & 'rejected' tidak pernah bocor ke publik.
create policy event_wishes_public_approved_select on public.event_wishes
  for select to anon
  using (
    moderation_status = 'approved'
    and exists (
      select 1 from public.events e
      where e.id = event_id
        and e.status = 'aktif'
        and (
          coalesce((e.module_flags->>'invitation')::boolean, false)
          or coalesce((e.module_flags->>'album')::boolean, false)
        )
    )
  );

do $$
begin
  alter publication supabase_realtime add table public.event_wishes;
exception when duplicate_object then null;
end $$;

-- RPC Publik: kirim ucapan dari undangan digital (/i/:token)
create or replace function public.submit_event_wish(
  p_invite_token text,
  p_author_name text,
  p_message text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := btrim(coalesce(p_invite_token, ''));
  v_author text := btrim(coalesce(p_author_name, ''));
  v_message text := btrim(coalesce(p_message, ''));
  v_guest public.guests%rowtype;
  v_event public.events%rowtype;
  v_wish public.event_wishes%rowtype;
begin
  if v_token = '' then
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

-- RPC Publik: ambil ucapan disetujui (bisa via event_id, album_slug, atau invite_token)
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

  select * into v_event
  from public.events e
  where e.id = v_event_id;

  if not found
     or v_event.status <> 'aktif'
     or not (
       coalesce((v_event.module_flags->>'invitation')::boolean, false)
       or coalesce((v_event.module_flags->>'album')::boolean, false)
     ) then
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
          'moderated_at', w.moderated_at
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

-- RPC Admin: daftar seluruh ucapan acara
create or replace function public.list_event_wishes_for_admin(
  p_event_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_items jsonb := '[]'::jsonb;
begin
  if not public.is_tenant_admin() or not public.can_access_event(p_event_id) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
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
          'moderated_at', w.moderated_at
        )
        order by w.created_at desc, w.id desc
      )
      from public.event_wishes w
      where w.event_id = p_event_id
    ),
    '[]'::jsonb
  ) into v_items;

  return jsonb_build_object('ok', true, 'items', v_items);
end;
$$;

-- RPC Admin: ubah status moderasi ucapan
create or replace function public.moderate_event_wish(
  p_wish_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_wish public.event_wishes%rowtype;
begin
  if not public.is_tenant_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if v_status not in ('pending', 'approved', 'rejected') then
    return jsonb_build_object('ok', false, 'error', 'status_tidak_valid');
  end if;

  select * into v_wish
  from public.event_wishes w
  where w.id = p_wish_id;

  if not found or not public.can_access_event(v_wish.event_id) then
    return jsonb_build_object('ok', false, 'error', 'ucapan_tidak_ditemukan');
  end if;

  update public.event_wishes
  set
    moderation_status = v_status,
    moderated_at = case when v_status = 'pending' then null else now() end
  where id = p_wish_id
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
      'created_at', v_wish.created_at,
      'moderated_at', v_wish.moderated_at
    )
  );
end;
$$;

-- RPC Admin: hapus ucapan permanen
create or replace function public.delete_event_wish(
  p_wish_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_wish public.event_wishes%rowtype;
begin
  if not public.is_tenant_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select * into v_wish
  from public.event_wishes w
  where w.id = p_wish_id;

  if not found or not public.can_access_event(v_wish.event_id) then
    return jsonb_build_object('ok', false, 'error', 'ucapan_tidak_ditemukan');
  end if;

  delete from public.event_wishes where id = p_wish_id;

  return jsonb_build_object(
    'ok', true,
    'id', p_wish_id,
    'event_id', v_wish.event_id
  );
end;
$$;

-- ------------------------------------------ 3. LATAR LAYAR SAPA TV & CHECKED_IN_AT
alter table public.events
  add column if not exists welcome_backdrop_urls text[] not null default '{}',
  add column if not exists welcome_slideshow_seconds integer not null default 8;

do $$
begin
  alter table public.events
    add constraint events_welcome_slideshow_seconds_range
    check (welcome_slideshow_seconds between 3 and 60);
exception when duplicate_object then null;
end $$;

-- Perbarui `guard_event_update()` agar `customer_admin` boleh memperbarui latar
-- Layar Sapa TV (`welcome_backdrop_urls`, `welcome_slideshow_seconds`), sementara
-- staf non-admin tetap tidak boleh mengubah konfigurasi acara.
create or replace function public.guard_event_update()
returns trigger
language plpgsql
as $$
begin
  if public.is_superadmin() or current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  if public.is_tenant_admin() then
    if (new.wa_blast_quota, new.wa_blast_used)
       is distinct from (old.wa_blast_quota, old.wa_blast_used) then
      raise exception 'Kuota Blast WA hanya dapat diatur oleh Superadmin.' using errcode = 'P0001';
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

-- Tambah `guests.checked_in_at` agar Layar Sapa TV dapat mendengar transisi
-- `checked_in_at` dari `null` -> non-null secara langsung pada tabel `guests`.
alter table public.guests
  add column if not exists checked_in_at timestamptz null;

update public.guests g
set checked_in_at = sub.first_arrived
from (
  select guest_id, min(arrived_at) as first_arrived
  from public.arrivals
  group by guest_id
) sub
where g.id = sub.guest_id
  and g.attendance_status = 'hadir'
  and g.checked_in_at is null;

create or replace function public.check_in_guest(
  p_guest_id uuid,
  p_people integer,
  p_add boolean default false
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_guest public.guests%rowtype;
  v_people integer := greatest(1, coalesce(p_people, 1));
  v_arrival public.arrivals%rowtype;
  v_first public.arrivals%rowtype;
  v_actor_name text;
begin
  if not public.has_role_at_least('registration') then
    raise exception 'Peran Anda tidak diizinkan mencatat kehadiran.' using errcode = 'P0001';
  end if;

  select * into v_guest from public.guests where id = p_guest_id for update;
  if not found or not public.can_access_event(v_guest.event_id) then
    raise exception 'Tamu tidak ditemukan.' using errcode = 'P0001';
  end if;

  if v_guest.attendance_status = 'hadir' and not p_add then
    select * into v_first
    from public.arrivals
    where guest_id = p_guest_id
    order by arrived_at asc
    limit 1;
    return jsonb_build_object(
      'status', 'already_checked_in',
      'guest_name', v_guest.name,
      'confirmed_at', v_first.arrived_at,
      'confirmed_by', v_first.created_by_name,
      'people', v_first.people_arrived
    );
  end if;

  v_actor_name := coalesce(
    (select s.name from public.staff_members s where s.id = public.jwt_staff_id()),
    'Admin'
  );

  insert into public.arrivals (tenant_id, event_id, guest_id, people_arrived, created_by, created_by_name)
  values (v_guest.tenant_id, v_guest.event_id, v_guest.id, v_people, auth.uid(), v_actor_name)
  returning * into v_arrival;

  update public.guests
  set
    attendance_status = 'hadir',
    checked_in_at = coalesce(checked_in_at, v_arrival.arrived_at)
  where id = v_guest.id;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_name, actor_role, action, target_type, target_id, summary)
  values (v_guest.tenant_id, v_guest.event_id, auth.uid(), v_actor_name, public.jwt_role(),
          'check_in', 'arrival', v_arrival.id,
          format('Check-in %s (%s orang)', v_guest.name, v_people));

  return jsonb_build_object(
    'status', 'checked_in',
    'arrival_id', v_arrival.id,
    'guest_name', v_guest.name,
    'confirmed_at', v_arrival.arrived_at,
    'confirmed_by', v_actor_name,
    'people', v_people
  );
end;
$$;

create or replace function public.undo_arrival(p_arrival_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_arr public.arrivals%rowtype;
  v_remaining integer;
  v_guest public.guests%rowtype;
begin
  if not public.has_role_at_least('registration') then
    raise exception 'Peran Anda tidak diizinkan membatalkan kehadiran.' using errcode = 'P0001';
  end if;

  select * into v_arr from public.arrivals where id = p_arrival_id for update;
  if not found or not public.can_access_event(v_arr.event_id) then
    raise exception 'Catatan kehadiran tidak ditemukan.' using errcode = 'P0001';
  end if;

  select * into v_guest from public.guests where id = v_arr.guest_id;

  delete from public.arrivals where id = p_arrival_id;

  select count(*) into v_remaining from public.arrivals where guest_id = v_arr.guest_id;
  if v_remaining = 0 and v_guest.attendance_status = 'hadir' then
    update public.guests
    set attendance_status = 'belum_hadir',
        checked_in_at = null
    where id = v_guest.id;
  end if;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_role, action, target_type, target_id, summary)
  values (v_arr.tenant_id, v_arr.event_id, auth.uid(), public.jwt_role(),
          'undo_checkin', 'arrival', p_arrival_id,
          format('Membatalkan check-in %s', v_guest.name));

  return jsonb_build_object('status', 'undone');
end;
$$;

-- RPC Publik: muat konfigurasi Layar Sapa TV termasuk fallback sampul album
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

-- ------------------------------------------ 4. HAK EKSEKUSI RPC
revoke all on function public.fetch_public_album(text, text, text) from public;
revoke all on function public.register_album_photo(text, text, uuid, text, text, text, int, int, int) from public;
revoke all on function public.fetch_public_album_photos(text, text, text, timestamptz, int) from public;
revoke all on function public.moderate_album_photo(uuid, text) from public, anon;
revoke all on function public.bulk_approve_album_photos(uuid) from public, anon;

revoke all on function public.submit_event_wish(text, text, text) from public;
revoke all on function public.fetch_public_wishes(uuid, text, text, int) from public;
revoke all on function public.list_event_wishes_for_admin(uuid) from public, anon;
revoke all on function public.moderate_event_wish(uuid, text) from public, anon;
revoke all on function public.delete_event_wish(uuid) from public, anon;
revoke all on function public.fetch_layar_sapa_config(uuid) from public;

grant execute on function public.fetch_public_album(text, text, text) to anon, authenticated;
grant execute on function public.register_album_photo(text, text, uuid, text, text, text, int, int, int) to anon, authenticated;
grant execute on function public.fetch_public_album_photos(text, text, text, timestamptz, int) to anon, authenticated;
grant execute on function public.moderate_album_photo(uuid, text) to authenticated;
grant execute on function public.bulk_approve_album_photos(uuid) to authenticated;

grant execute on function public.submit_event_wish(text, text, text) to anon, authenticated;
grant execute on function public.fetch_public_wishes(uuid, text, text, int) to anon, authenticated;
grant execute on function public.list_event_wishes_for_admin(uuid) to authenticated;
grant execute on function public.moderate_event_wish(uuid, text) to authenticated;
grant execute on function public.delete_event_wish(uuid) to authenticated;
grant execute on function public.fetch_layar_sapa_config(uuid) to anon, authenticated;
