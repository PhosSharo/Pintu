-- =============================================================================
-- Plug-and-Use Event Pass (`event_code` / Kode Acara) & Zero-Config Provisioning
-- =============================================================================
-- 1. Menambahkan `events.event_code` permanen & unik (auto-generate anti-bentrok)
--    untuk akses langsung kru WO di tablet tanpa akun/email/kata sandi.
-- 2. Menyalakan `module_flags.album = true` secara bawaan untuk acara baru dan
--    otomatis mengisi baris `album_configs` (slug bersih, reveal_mode = 'live',
--    kuota 20 foto/tamu, filter hangat) lewat trigger `seed_event_defaults` agar
--    QR meja, `/a/:slug`, `/a/:slug/layar`, dan `/i/:token` langsung aktif.
-- 3. Menyediakan RPC `verify_event_code` khusus `service_role` (dipanggil Edge
--    Function `crew-login`) dengan pembatas percobaan di server. Sesi kru tetap
--    tunduk penuh pada RLS (`can_access_event(event_id)` mengisolasi satu acara).
-- =============================================================================

-- ---------------------------------------------------------- 1. KODE ACARA
alter table public.events
  add column if not exists event_code text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'events_event_code_format'
  ) then
    alter table public.events
      add constraint events_event_code_format
      check (event_code is null or event_code ~ '^[A-Z0-9]{4,24}$');
  end if;
end $$;

create unique index if not exists events_event_code_unique
  on public.events (upper(btrim(event_code)))
  where event_code is not null and btrim(event_code) <> '';

-- Pembangkit Kode Acara 6-8 karakter huruf besar/angka tanpa huruf ambigu (0/O/1/I/L).
create or replace function public.gen_event_code(
  p_name text default null,
  p_date date default null
)
returns text
language plpgsql
volatile
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_clean text;
  v_word text := '';
  v_prefix text := '';
  v_year text;
  v_suffix text := '';
  v_i int;
begin
  v_clean := lower(coalesce(p_name, ''));
  -- Buang awalan umum agar kode mengambil nama pasangan / inti acara.
  v_clean := regexp_replace(
    v_clean,
    '^\s*(the\s+wedding\s+of|wedding\s+of|resepsi\s+pernikahan|resepsi\s+keluarga|resepsi|pernikahan|akad\s+nikah|walimatul\s+ursy|keluarga|acara)\s+',
    '',
    'i'
  );
  v_word := coalesce(substring(v_clean from '([a-z0-9]+)'), '');
  v_prefix := upper(regexp_replace(v_word, '[^a-z0-9]', '', 'gi'));
  -- Hindari huruf/angka ambigu pada prefix pendek bila tidak ada huruf jelas.
  v_prefix := left(v_prefix, 4);

  v_year := to_char(coalesce(p_date, current_date), 'YY');

  if length(v_prefix) >= 3 then
    for v_i in 1..2 loop
      v_suffix := v_suffix || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
    end loop;
    return v_prefix || v_year || v_suffix;
  end if;

  v_suffix := '';
  for v_i in 1..6 loop
    v_suffix := v_suffix || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
  end loop;
  return v_suffix;
end;
$$;

create or replace function public.events_assign_event_code()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_candidate text;
  v_tries int := 0;
begin
  if new.event_code is not null and btrim(new.event_code) <> '' then
    v_candidate := upper(regexp_replace(btrim(new.event_code), '[^A-Za-z0-9]+', '', 'g'));
    if length(v_candidate) between 4 and 24
       and not exists (
         select 1 from public.events e
         where upper(btrim(e.event_code)) = v_candidate
           and (tg_op = 'INSERT' or e.id <> new.id)
       ) then
      new.event_code := v_candidate;
      return new;
    end if;
  end if;

  loop
    v_tries := v_tries + 1;
    v_candidate := public.gen_event_code(new.name, new.date);
    exit when not exists (
      select 1 from public.events e where upper(btrim(e.event_code)) = v_candidate
    );
    if v_tries > 40 then
      raise exception 'Gagal menghasilkan Kode Acara unik.' using errcode = 'P0001';
    end if;
  end loop;

  new.event_code := v_candidate;
  return new;
end;
$$;

drop trigger if exists events_02_assign_event_code on public.events;
create trigger events_02_assign_event_code
  before insert on public.events
  for each row execute function public.events_assign_event_code();

-- Backfill Kode Acara untuk acara lama yang belum memilikinya.
alter table public.events disable trigger events_guard_update;

do $$
declare
  v_ev record;
  v_code text;
  v_tries int;
begin
  for v_ev in select id, name, date from public.events where event_code is null or btrim(event_code) = '' loop
    v_tries := 0;
    loop
      v_tries := v_tries + 1;
      v_code := public.gen_event_code(v_ev.name, v_ev.date);
      exit when not exists (
        select 1 from public.events e where upper(btrim(e.event_code)) = v_code
      );
      if v_tries > 40 then
        raise exception 'Backfill event_code gagal untuk acara %', v_ev.id;
      end if;
    end loop;
    update public.events set event_code = v_code where id = v_ev.id;
  end loop;
end $$;

alter table public.events enable trigger events_guard_update;

alter table public.events alter column event_code set not null;

-- Pastikan non-admin tidak dapat mengubah event_code, slug, atau invitation_config.
create or replace function public.guard_event_update()
returns trigger
language plpgsql
as $$
begin
  if public.is_tenant_admin() then
    return new;
  end if;
  if (new.name, new.date, new.type, new.status, new.module_flags, new.event_code, new.slug, new.invitation_config)
     is distinct from (old.name, old.date, old.type, old.status, old.module_flags, old.event_code, old.slug, old.invitation_config) then
    raise exception 'Hanya admin yang dapat mengubah konfigurasi acara.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- -------------------------------------------- 2. ZERO-CONFIG ALBUM ACARA
alter table public.events
  alter column module_flags
  set default '{"invitation": true, "album": true, "tips": false}'::jsonb;

create or replace function public.gen_album_slug(p_name text)
returns text
language plpgsql
immutable
as $$
declare
  v_slug text;
begin
  v_slug := lower(coalesce(p_name, ''));
  v_slug := regexp_replace(v_slug, '[^a-z0-9]+', '-', 'g');
  v_slug := regexp_replace(v_slug, '^-+|-+$', '', 'g');
  v_slug := left(v_slug, 68);
  v_slug := regexp_replace(v_slug, '-+$', '', 'g');
  if v_slug = '' then
    return 'album-acara';
  end if;
  return v_slug;
end;
$$;

create or replace function public.ensure_event_album_config(
  p_event_id uuid,
  p_name text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existing text;
  v_base text;
  v_candidate text;
  v_n int := 1;
  v_alphabet constant text := 'abcdefghjkmnpqrstuvwxyz23456789';
  v_rand text;
  v_i int;
begin
  select c.slug into v_existing
  from public.album_configs c
  where c.event_id = p_event_id
  limit 1;

  if v_existing is not null then
    return v_existing;
  end if;

  v_base := public.gen_album_slug(p_name);
  v_candidate := v_base;

  while exists (select 1 from public.album_configs c where c.slug = v_candidate) loop
    v_n := v_n + 1;
    if v_n <= 20 then
      v_candidate := left(v_base, 74) || '-' || v_n::text;
    else
      v_rand := '';
      for v_i in 1..4 loop
        v_rand := v_rand || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
      end loop;
      v_candidate := left(v_base, 74) || '-' || v_rand;
    end if;
  end loop;

  insert into public.album_configs (
    event_id,
    slug,
    reveal_mode,
    reveal_at,
    max_photos_per_guest,
    default_filter,
    guest_can_view_all
  ) values (
    p_event_id,
    v_candidate,
    'live',
    null,
    20,
    'warm',
    true
  )
  on conflict (event_id) do nothing;

  return v_candidate;
end;
$$;

-- Perbarui trigger seed_event_defaults agar setiap acara baru langsung punya
-- ruangan, kategori, tipe tamu, pelaminan, DAN konfigurasi Album Acara siap pakai.
create or replace function public.seed_event_defaults()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_room uuid;
  v_count integer;
begin
  insert into public.rooms (tenant_id, event_id, name, sort_order)
  values (new.tenant_id, new.id, 'Lantai 1', 0)
  returning id into v_room;

  if new.type = 'pernikahan' then
    insert into public.guest_categories (tenant_id, event_id, name, color, sort_order, is_vip) values
      (new.tenant_id, new.id, 'Pihak Wanita', '#6B4E9B', 0, false),
      (new.tenant_id, new.id, 'Pihak Pria', '#1F5E8C', 1, false);

    insert into public.floor_blocks (tenant_id, event_id, room_id, label, element_type, kind, x, y, width, height)
    values (new.tenant_id, new.id, v_room, 'Pelaminan', 'fasilitas', 'stage', 288, 32, 416, 96);
  else
    insert into public.guest_categories (tenant_id, event_id, name, color, sort_order) values
      (new.tenant_id, new.id, 'Tamu Undangan', '#2F6F55', 0);
  end if;

  select count(*) into v_count from public.guest_categories where event_id = new.id;
  if v_count = 0 then
    insert into public.guest_categories (tenant_id, event_id, name, color, sort_order)
    values (new.tenant_id, new.id, 'Umum', '#334155', 0);
  end if;

  perform public.seed_guest_tiers(new.tenant_id, new.id);
  perform public.ensure_event_album_config(new.id, new.name);

  return new;
end;
$$;

-- Lengkapi konfigurasi album untuk acara lama yang modul albumnya sudah aktif
-- tetapi belum sempat menekan "Simpan Pengaturan".
do $$
declare
  v_ev record;
begin
  for v_ev in
    select e.id, e.name
    from public.events e
    where coalesce((e.module_flags->>'album')::boolean, false) = true
      and not exists (select 1 from public.album_configs c where c.event_id = e.id)
  loop
    perform public.ensure_event_album_config(v_ev.id, v_ev.name);
  end loop;
end $$;

-- --------------------------------------- 3. VERIFIKASI KODE ACARA & AUDIT
create table if not exists public.event_code_attempts (
  id uuid primary key default gen_random_uuid(),
  attempt_key text not null,
  created_at timestamptz not null default now()
);
create index if not exists event_code_attempts_key_idx
  on public.event_code_attempts (attempt_key, created_at desc);

alter table public.event_code_attempts enable row level security;
revoke all on public.event_code_attempts from anon, authenticated;

-- Dipanggil HANYA oleh Edge Function `crew-login` (service_role) agar pembatasan
-- percobaan berjalan di server dan kode acara lain tidak bisa dienumerasi anon.
create or replace function public.verify_event_code(
  p_code text,
  p_attempt_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := upper(regexp_replace(btrim(coalesce(p_code, '')), '[^A-Za-z0-9]+', '', 'g'));
  v_key text := nullif(btrim(coalesce(p_attempt_key, '')), '');
  v_max_attempts constant integer := 12;
  v_window constant interval := interval '5 minutes';
  v_recent integer := 0;
  v_oldest timestamptz;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
begin
  if length(v_code) < 4 or length(v_code) > 24 then
    return jsonb_build_object(
      'status', 'invalid_format',
      'message', 'Kode Acara minimal 4 karakter huruf atau angka.'
    );
  end if;

  if v_key is not null then
    -- Bersihkan catatan percobaan yang sudah lewat jendela waktu.
    delete from public.event_code_attempts
    where attempt_key = v_key and created_at < now() - v_window;

    select count(*)::int, min(created_at)
      into v_recent, v_oldest
    from public.event_code_attempts
    where attempt_key = v_key and created_at >= now() - v_window;

    if v_recent >= v_max_attempts then
      return jsonb_build_object(
        'status', 'locked',
        'message', 'Terlalu banyak percobaan salah. Tunggu sebentar lalu coba lagi.',
        'locked_for_seconds', greatest(
          10,
          ceil(extract(epoch from ((v_oldest + v_window) - now())))::integer
        )
      );
    end if;
  end if;

  select * into v_event
  from public.events e
  where upper(btrim(e.event_code)) = v_code
  limit 1;

  if not found then
    if v_key is not null then
      insert into public.event_code_attempts (attempt_key) values (v_key);
    end if;
    return jsonb_build_object(
      'status', 'invalid',
      'message', 'Kode Acara tidak ditemukan. Periksa kembali kode dari koordinator acara.'
    );
  end if;

  if v_event.status <> 'aktif' then
    return jsonb_build_object(
      'status', 'archived',
      'message', 'Acara ini sudah diarsipkan dan tidak lagi menerima akses kru.'
    );
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object(
      'status', 'suspended',
      'message', 'Akun penyelenggara sedang tidak aktif. Hubungi koordinator acara.'
    );
  end if;

  if v_key is not null then
    delete from public.event_code_attempts where attempt_key = v_key;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'event_id', v_event.id,
    'tenant_id', v_event.tenant_id,
    'event_name', v_event.name,
    'event_date', v_event.date,
    'event_code', v_event.event_code
  );
end;
$$;

revoke all on function public.verify_event_code(text, text) from public, anon, authenticated;
grant execute on function public.verify_event_code(text, text) to service_role;

-- Aktor audit & check-in memakai `app_metadata.staff_name` ("Kru Acara") untuk
-- sesi Kode Acara yang tidak memakai `staff_id`, sebelum jatuh ke 'Admin'.
create or replace function public.set_audit_actor()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_staff uuid := public.jwt_staff_id();
  v_name text;
  v_claim_name text := nullif(btrim(coalesce(public.jwt_claims() -> 'app_metadata' ->> 'staff_name', '')), '');
begin
  new.actor_id := coalesce(v_staff, auth.uid());
  new.actor_role := public.jwt_role();
  if v_staff is not null then
    select s.name into v_name from public.staff_members s where s.id = v_staff;
    if v_name is not null then
      new.actor_name := v_name;
    end if;
  elsif new.actor_name = '' then
    new.actor_name := coalesce(v_claim_name, 'Admin');
  end if;
  return new;
end;
$$;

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
  v_claim_name text := nullif(btrim(coalesce(public.jwt_claims() -> 'app_metadata' ->> 'staff_name', '')), '');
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
    v_claim_name,
    'Admin'
  );

  insert into public.arrivals (tenant_id, event_id, guest_id, people_arrived, created_by, created_by_name)
  values (v_guest.tenant_id, v_guest.event_id, v_guest.id, v_people, auth.uid(), v_actor_name)
  returning * into v_arrival;

  update public.guests
  set attendance_status = 'hadir'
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
