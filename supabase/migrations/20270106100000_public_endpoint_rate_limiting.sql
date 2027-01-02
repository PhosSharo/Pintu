-- =============================================================================
-- NERO · Server-Side Rate Limiting untuk Endpoint Publik (HTTP 429)
-- =============================================================================
-- Melindungi endpoint publik tanpa login dari banjir permintaan pada acara
-- 1.000+ tamu, dengan respons HTTP 429 (SQLSTATE `PT429` + header `Retry-After`)
-- dan pesan Bahasa Indonesia yang jelas:
--   1. Tabel internal `public.public_rate_limit_hits` (RLS aktif & forced, nol akses
--      langsung bagi `anon`/`authenticated`; hanya diakses oleh fungsi
--      `SECURITY DEFINER` dan Edge Function `service_role`).
--   2. `public.register_album_photo`: maks 30 unggahan/jam per `deviceToken`
--      (dan batas aman NAT 120/jam per IP) -> HTTP 429.
--   3. `public.submit_public_rsvp`: burst throttle maks 1/3 detik & 10/10 menit
--      per token (serta 60/menit per IP) -> HTTP 429.
--   4. `public.submit_event_wish`: burst throttle maks 1/15 detik & 5/10 menit
--      per token (serta 30/menit per IP) -> HTTP 429.
-- =============================================================================

create table if not exists public.public_rate_limit_hits (
  id bigint generated always as identity primary key,
  bucket_key text not null,
  scope text not null,
  created_at timestamptz not null default now()
);

create index if not exists public_rate_limit_hits_bucket_created_idx
  on public.public_rate_limit_hits (bucket_key, created_at desc);

create index if not exists public_rate_limit_hits_created_idx
  on public.public_rate_limit_hits (created_at);

alter table public.public_rate_limit_hits enable row level security;
alter table public.public_rate_limit_hits force row level security;

revoke all on table public.public_rate_limit_hits from public, anon, authenticated;
revoke all on sequence public.public_rate_limit_hits_id_seq from public, anon, authenticated;

-- Membaca IP klien dari header permintaan PostgREST (`cf-connecting-ip` -> `x-real-ip` -> `x-forwarded-for`).
create or replace function public.extract_request_client_ip()
returns text
language plpgsql
stable
set search_path = public, pg_temp
as $$
declare
  v_headers jsonb;
  v_ip text;
  v_xff text;
  v_parts text[];
begin
  begin
    v_headers := nullif(current_setting('request.headers', true), '')::jsonb;
  exception when others then
    return '';
  end;

  if v_headers is null then
    return '';
  end if;

  v_ip := nullif(btrim(coalesce(v_headers->>'cf-connecting-ip', '')), '');
  if v_ip is not null then
    return lower(v_ip);
  end if;

  v_ip := nullif(btrim(coalesce(v_headers->>'x-real-ip', '')), '');
  if v_ip is not null then
    return lower(v_ip);
  end if;

  v_xff := nullif(btrim(coalesce(v_headers->>'x-forwarded-for', '')), '');
  if v_xff is not null then
    v_parts := regexp_split_to_array(v_xff, '\s*,\s*');
    if array_length(v_parts, 1) >= 1 then
      return lower(btrim(v_parts[array_length(v_parts, 1)]));
    end if;
  end if;

  return '';
end;
$$;

revoke all on function public.extract_request_client_ip() from public, anon, authenticated;

-- Pencatat & pemeriksa rate limit sliding-window atomik; melempar HTTP 429 (`PT429`) saat melampaui batas.
create or replace function public.consume_public_rate_limit(
  p_bucket_key text,
  p_scope text,
  p_limit int,
  p_window_seconds int,
  p_message text
)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_since timestamptz := now() - make_interval(secs => greatest(1, p_window_seconds));
  v_count int := 0;
  v_oldest timestamptz;
  v_retry_after int := greatest(1, p_window_seconds);
begin
  if p_bucket_key is null or btrim(p_bucket_key) = '' then
    return;
  end if;

  -- Kunci transaksi ringan per-bucket untuk mencegah race condition saat burst paralel.
  perform pg_advisory_xact_lock(hashtextextended(p_bucket_key, 0));

  select count(*)::int, min(h.created_at)
  into v_count, v_oldest
  from public.public_rate_limit_hits h
  where h.bucket_key = p_bucket_key
    and h.created_at > v_since;

  if v_count >= greatest(1, p_limit) then
    if v_oldest is not null then
      v_retry_after := greatest(
        1,
        least(
          p_window_seconds,
          ceil(extract(epoch from ((v_oldest + make_interval(secs => p_window_seconds)) - now())))::int
        )
      );
    end if;

    perform set_config(
      'response.headers',
      jsonb_build_array(jsonb_build_object('Retry-After', v_retry_after::text))::text,
      true
    );

    raise exception '%', p_message
      using errcode = 'PT429',
            detail = format('scope=%s;retry_after=%s', p_scope, v_retry_after),
            hint = 'rate_limited';
  end if;

  insert into public.public_rate_limit_hits (bucket_key, scope)
  values (p_bucket_key, p_scope);

  -- Pembersihan probabilistik ringan (1% panggilan, dibatasi 500 baris) agar tabel tidak membengkak.
  if random() < 0.01 then
    delete from public.public_rate_limit_hits
    where id in (
      select id
      from public.public_rate_limit_hits
      where created_at < now() - interval '2 hours'
      order by created_at asc
      limit 500
    );
  end if;
end;
$$;

revoke all on function public.consume_public_rate_limit(text, text, int, int, text)
  from public, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 1. LIVE WEDDING ALBUM: `register_album_photo` (maks 30/jam per deviceToken, 120/jam per IP -> HTTP 429)
-- ---------------------------------------------------------------------------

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
  v_ip text := public.extract_request_client_ip();
  v_config public.album_configs%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_ent jsonb;
  v_participant public.album_participants%rowtype;
  v_current_count int := 0;
  v_event_total int := 0;
  v_max_album_photos int := 150;
  v_photo public.album_photos%rowtype;
  v_r2_photo_pattern text;
  v_r2_thumb_pattern text;
  v_legacy_photo_pattern text;
  v_legacy_thumb_pattern text;
  v_valid_r2_pair boolean := false;
  v_valid_legacy_pair boolean := false;
begin
  if v_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  if v_device = '' then
    return jsonb_build_object('ok', false, 'error', 'perangkat_tidak_valid');
  end if;

  -- Batas laju server-side: maks 30 unggahan/jam per deviceToken dan 120/jam per IP (aman NAT ballroom).
  perform public.consume_public_rate_limit(
    'album_reg:dev:' || md5(v_slug || ':' || v_device),
    'register_album_photo',
    30,
    3600,
    'Terlalu banyak unggahan foto dari perangkat ini (maksimal 30 foto per jam). Silakan tunggu beberapa menit lalu coba lagi.'
  );

  if v_ip <> '' then
    perform public.consume_public_rate_limit(
      'album_reg:ip:' || md5(v_slug || ':' || v_ip),
      'register_album_photo_ip',
      120,
      3600,
      'Terlalu banyak permintaan unggah foto dari jaringan ini. Tunggu beberapa saat lalu coba lagi.'
    );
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
  if not found or v_event.status <> 'aktif' then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  v_ent := public.resolve_event_entitlements_json(v_event.package_preset, v_event.entitlements);
  if not coalesce((v_ent->>'album')::boolean, false)
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'module_disabled');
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

  if position('..' in v_storage_path) > 0
     or position('..' in v_thumb_path) > 0
     or left(v_storage_path, 1) = '/'
     or left(v_thumb_path, 1) = '/' then
    return jsonb_build_object('ok', false, 'error', 'path_tidak_valid');
  end if;

  v_r2_photo_pattern :=
    '^events/' || v_event.id::text || '/album/' || p_photo_id::text || '\.(webp|jpg|jpeg|png|avif)$';
  v_r2_thumb_pattern :=
    '^events/' || v_event.id::text || '/album/thumbs/' || p_photo_id::text || '\.(webp|jpg|jpeg|png|avif)$';
  v_legacy_photo_pattern :=
    '^' || v_event.id::text || '/' || p_photo_id::text || '\.(webp|jpg|jpeg|png|avif)$';
  v_legacy_thumb_pattern :=
    '^' || v_event.id::text || '/thumbs/' || p_photo_id::text || '\.(webp|jpg|jpeg|png|avif)$';

  v_valid_r2_pair := (v_storage_path ~* v_r2_photo_pattern) and (v_thumb_path ~* v_r2_thumb_pattern);
  v_valid_legacy_pair :=
    (v_storage_path ~* v_legacy_photo_pattern) and (v_thumb_path ~* v_legacy_thumb_pattern);

  if not (v_valid_r2_pair or v_valid_legacy_pair) then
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

revoke all on function public.register_album_photo(text, text, uuid, text, text, text, int, int, int) from public;
grant execute on function public.register_album_photo(text, text, uuid, text, text, text, int, int, int) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. PUBLIC RSVP: `submit_public_rsvp` (burst throttle -> HTTP 429)
-- ---------------------------------------------------------------------------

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
  v_ip text := public.extract_request_client_ip();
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

  -- Burst throttling RSVP: maks 1/3 detik & 10/10 menit per token, serta 60/menit per IP -> HTTP 429.
  perform public.consume_public_rate_limit(
    'rsvp:tok_burst:' || md5(v_expected_slug || ':' || v_token),
    'submit_public_rsvp_burst',
    1,
    3,
    'Terlalu cepat memperbarui konfirmasi kehadiran. Tunggu beberapa detik lalu coba lagi.'
  );

  perform public.consume_public_rate_limit(
    'rsvp:tok_10m:' || md5(v_expected_slug || ':' || v_token),
    'submit_public_rsvp_window',
    10,
    600,
    'Terlalu banyak pembaruan konfirmasi kehadiran. Tunggu beberapa menit lalu coba lagi.'
  );

  if v_ip <> '' then
    perform public.consume_public_rate_limit(
      'rsvp:ip_1m:' || md5(v_ip),
      'submit_public_rsvp_ip',
      60,
      60,
      'Terlalu banyak permintaan konfirmasi dari jaringan ini. Tunggu sebentar lalu coba lagi.'
    );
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

  if v_guest.rsvp_at is not null and v_guest.rsvp_at > now() - interval '3 seconds' then
    perform set_config('response.headers', '[{"Retry-After":"3"}]', true);
    raise exception 'Terlalu cepat memperbarui konfirmasi kehadiran. Tunggu beberapa detik lalu coba lagi.'
      using errcode = 'PT429',
            detail = 'scope=submit_public_rsvp_cooldown;retry_after=3',
            hint = 'rate_limited';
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

-- ---------------------------------------------------------------------------
-- 3. PUBLIC WISHES: `submit_event_wish` (burst throttle -> HTTP 429)
-- ---------------------------------------------------------------------------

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
  v_ip text := public.extract_request_client_ip();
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

  -- Burst throttling ucapan: maks 1/15 detik & 5/10 menit per token, serta 30/menit per IP -> HTTP 429.
  perform public.consume_public_rate_limit(
    'wish:tok_burst:' || md5(v_expected_slug || ':' || v_token),
    'submit_event_wish_burst',
    1,
    15,
    'Terlalu cepat mengirim ucapan. Tunggu beberapa detik sebelum mengirim ucapan lagi.'
  );

  perform public.consume_public_rate_limit(
    'wish:tok_10m:' || md5(v_expected_slug || ':' || v_token),
    'submit_event_wish_window',
    5,
    600,
    'Batas pengiriman ucapan sementara tercapai (maksimal 5 ucapan per 10 menit). Coba lagi nanti.'
  );

  if v_ip <> '' then
    perform public.consume_public_rate_limit(
      'wish:ip_1m:' || md5(v_ip),
      'submit_event_wish_ip',
      30,
      60,
      'Terlalu banyak pengiriman ucapan dari jaringan ini. Tunggu sebentar lalu coba lagi.'
    );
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

  select
    count(*) filter (where ew.created_at > now() - interval '15 seconds')::int,
    count(*)::int
  into v_recent_burst, v_recent_window
  from public.event_wishes ew
  where ew.guest_id = v_guest.id
    and ew.created_at > now() - interval '10 minutes';

  if v_recent_burst >= 1 or v_recent_window >= 5 then
    perform set_config('response.headers', '[{"Retry-After":"15"}]', true);
    raise exception 'Terlalu cepat mengirim ucapan. Tunggu beberapa saat sebelum mengirim ucapan lagi.'
      using errcode = 'PT429',
            detail = 'scope=submit_event_wish_cooldown;retry_after=15',
            hint = 'rate_limited';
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
