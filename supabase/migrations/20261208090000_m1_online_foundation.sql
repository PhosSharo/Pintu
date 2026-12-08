-- =============================================================================
-- Pintu SaaS - Milestone 1: fondasi online, multi-tenant, peran, & sinkronisasi
-- =============================================================================
-- Model data:
--   tenants  -> events -> (rooms, guest_categories, guests, seat_tables, chairs,
--                          floor_blocks, rundown_items, staff_members, audit_logs)
--   chair_occupancy: sumber kebenaran tunggal penempatan kursi (unique per slot).
--
-- Klaim JWT yang dibaca RLS (app_metadata):
--   customer_admin : { tenant_id, role }
--   staf tablet    : { tenant_id, event_id, staff_id, role }
-- =============================================================================

create extension if not exists pgcrypto with schema extensions;

-- ------------------------------------------------------------------ ENUM
do $$ begin create type public.tenant_status as enum ('active', 'suspended'); exception when duplicate_object then null; end $$;
do $$ begin create type public.event_type as enum ('pernikahan', 'acara_umum'); exception when duplicate_object then null; end $$;
do $$ begin create type public.event_status as enum ('aktif', 'arsip'); exception when duplicate_object then null; end $$;
do $$ begin create type public.staff_role as enum ('registration', 'usher', 'customer_admin'); exception when duplicate_object then null; end $$;
do $$ begin create type public.attendance_status as enum ('belum_hadir', 'hadir', 'tidak_hadir'); exception when duplicate_object then null; end $$;
do $$ begin create type public.table_shape as enum ('round', 'rect', 'long'); exception when duplicate_object then null; end $$;
do $$ begin create type public.chair_kind as enum ('single', 'sofa'); exception when duplicate_object then null; end $$;
do $$ begin create type public.seated_state as enum ('untracked', 'duduk', 'sedang_pergi'); exception when duplicate_object then null; end $$;
do $$ begin create type public.floor_element_type as enum ('fasilitas', 'area'); exception when duplicate_object then null; end $$;
do $$ begin create type public.floor_block_kind as enum ('stage', 'entrance', 'catering', 'label', 'custom'); exception when duplicate_object then null; end $$;
do $$ begin create type public.rundown_status as enum ('belum', 'berlangsung', 'selesai'); exception when duplicate_object then null; end $$;
do $$ begin create type public.rundown_role_target as enum ('semua', 'registration', 'usher'); exception when duplicate_object then null; end $$;

-- ------------------------------------------------------------- UTILITAS JWT
create or replace function public.jwt_claims()
returns jsonb
language sql
stable
as $$
  select coalesce(
    nullif(current_setting('request.jwt.claims', true), '')::jsonb,
    '{}'::jsonb
  )
$$;

create or replace function public.jwt_tenant_id()
returns uuid
language sql
stable
as $$
  select nullif(public.jwt_claims() -> 'app_metadata' ->> 'tenant_id', '')::uuid
$$;

create or replace function public.jwt_event_id()
returns uuid
language sql
stable
as $$
  select nullif(public.jwt_claims() -> 'app_metadata' ->> 'event_id', '')::uuid
$$;

create or replace function public.jwt_staff_id()
returns uuid
language sql
stable
as $$
  select nullif(public.jwt_claims() -> 'app_metadata' ->> 'staff_id', '')::uuid
$$;

create or replace function public.jwt_role()
returns text
language sql
stable
as $$
  select coalesce(nullif(public.jwt_claims() -> 'app_metadata' ->> 'role', ''), '')
$$;

create or replace function public.role_rank(p_role text)
returns integer
language sql
immutable
as $$
  select case p_role
    when 'registration' then 1
    when 'usher' then 2
    when 'customer_admin' then 3
    else 0
  end
$$;

create or replace function public.has_role_at_least(p_role text)
returns boolean
language sql
stable
as $$
  select public.role_rank(public.jwt_role()) >= public.role_rank(p_role)
$$;

create or replace function public.is_tenant_admin()
returns boolean
language sql
stable
as $$
  select public.jwt_role() = 'customer_admin'
$$;

-- Akses ke sebuah event: tenant harus cocok, dan sesi staf hanya untuk event-nya.
create or replace function public.can_access_event(p_event_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid := public.jwt_tenant_id();
  v_event uuid := public.jwt_event_id();
begin
  if p_event_id is null or v_tenant is null then
    return false;
  end if;
  if v_event is not null and v_event <> p_event_id then
    return false;
  end if;
  return exists (
    select 1 from public.events e
    where e.id = p_event_id and e.tenant_id = v_tenant
  );
end;
$$;

-- ---------------------------------------------------- PALET WARNA TERKURASI
-- Merah sengaja TIDAK tersedia: warna merah hanya dipakai untuk status
-- "tidak hadir" pada Denah. Semua warna di bawah punya kontras >= 4.5:1
-- terhadap latar kanvas (#FAF7F4).
create or replace function public.category_palette()
returns text[]
language sql
immutable
as $$
  select array[
    '#2F6F55', '#1F5E8C', '#6B4E9B', '#0F766E',
    '#7C3AED', '#A16207', '#334155', '#4C6B2F'
  ]::text[]
$$;

create or replace function public.is_allowed_category_color(p_color text)
returns boolean
language sql
immutable
as $$
  select p_color = any (public.category_palette())
$$;

-- ------------------------------------------------------------------ TENANTS
create table if not exists public.tenants (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(btrim(name)) between 1 and 120),
  status public.tenant_status not null default 'active',
  max_events integer not null default 1 check (max_events >= 0),
  valid_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

-- ------------------------------------------------------------------- EVENTS
create table if not exists public.events (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 160),
  date date,
  type public.event_type not null default 'pernikahan',
  status public.event_status not null default 'aktif',
  module_flags jsonb not null default '{"invitation": false, "album": false, "tips": false}'::jsonb,
  seated_tracking_enabled boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint events_module_flags_is_object check (jsonb_typeof(module_flags) = 'object')
);
create index if not exists events_tenant_idx on public.events (tenant_id, status);

-- --------------------------------------------------------- GUEST CATEGORIES
create table if not exists public.guest_categories (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 60),
  color text not null default '#2F6F55',
  sort_order integer not null default 0,
  is_vip boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint guest_categories_color_allowed check (public.is_allowed_category_color(color))
);
create unique index if not exists guest_categories_unique_name
  on public.guest_categories (event_id, lower(btrim(name)));
create index if not exists guest_categories_event_idx
  on public.guest_categories (event_id, sort_order);

-- -------------------------------------------------------------------- ROOMS
create table if not exists public.rooms (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists rooms_event_idx on public.rooms (event_id, sort_order);

-- --------------------------------------------------------------- SEAT TABLES
create table if not exists public.seat_tables (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  room_id uuid references public.rooms(id) on delete set null,
  name text not null,
  capacity integer not null default 0 check (capacity >= 0),
  shape public.table_shape not null default 'round',
  x double precision not null default 0,
  y double precision not null default 0,
  width double precision not null default 108,
  height double precision not null default 108,
  rotation double precision not null default 0,
  locked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists seat_tables_event_idx on public.seat_tables (event_id, room_id);

-- ------------------------------------------------------------------- CHAIRS
create table if not exists public.chairs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  room_id uuid references public.rooms(id) on delete set null,
  table_id uuid references public.seat_tables(id) on delete cascade,
  label text not null default '',
  kind public.chair_kind not null default 'single',
  seat_count integer not null default 1 check (seat_count >= 1 and seat_count <= 12),
  x double precision not null default 0,
  y double precision not null default 0,
  width double precision not null default 28,
  height double precision not null default 28,
  rotation double precision not null default 0,
  locked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists chairs_event_idx on public.chairs (event_id, room_id);
create index if not exists chairs_table_idx on public.chairs (table_id);

-- --------------------------------------------------------------- FLOOR BLOCKS
-- Dibuat sebelum `guests` karena tamu dapat ditautkan ke sebuah Area.
create table if not exists public.floor_blocks (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  room_id uuid references public.rooms(id) on delete set null,
  label text not null default 'Area',
  element_type public.floor_element_type not null default 'area',
  kind public.floor_block_kind not null default 'label',
  x double precision not null default 80,
  y double precision not null default 48,
  width double precision not null default 200,
  height double precision not null default 64,
  rotation double precision not null default 0,
  locked boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists floor_blocks_event_idx on public.floor_blocks (event_id, room_id);

-- ---------------------------------------------------------------- GUESTS
create table if not exists public.guests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  title text,
  name text not null check (length(btrim(name)) between 1 and 160),
  people_invited integer not null default 1 check (people_invited >= 1),
  category_id uuid references public.guest_categories(id) on delete set null,
  table_id uuid references public.seat_tables(id) on delete set null,
  area_id uuid references public.floor_blocks(id) on delete set null,
  attendance_status public.attendance_status not null default 'belum_hadir',
  note text not null default '',
  is_walk_in boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists guests_event_idx on public.guests (event_id, name);
create index if not exists guests_category_idx on public.guests (category_id);

-- ------------------------------------------------------------ CHAIR OCCUPANCY
-- Satu dudukan (kursi + indeks slot) hanya boleh diisi satu tamu.
-- Inilah penjaga integritas "kursi sudah terisi" saat dua tablet berlomba.
create table if not exists public.chair_occupancy (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  chair_id uuid not null references public.chairs(id) on delete cascade,
  slot_index integer not null default 0 check (slot_index >= 0),
  guest_id uuid not null references public.guests(id) on delete cascade,
  seated_state public.seated_state not null default 'untracked',
  seated_updated_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint chair_occupancy_one_guest_per_slot unique (chair_id, slot_index)
);
create index if not exists chair_occupancy_guest_idx on public.chair_occupancy (guest_id);
create index if not exists chair_occupancy_event_idx on public.chair_occupancy (event_id);

-- --------------------------------------------------------------- ARRIVALS
create table if not exists public.arrivals (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  guest_id uuid not null references public.guests(id) on delete cascade,
  people_arrived integer not null default 1 check (people_arrived >= 1),
  arrived_at timestamptz not null default now(),
  created_by uuid,
  created_by_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists arrivals_event_idx on public.arrivals (event_id, arrived_at desc);
create index if not exists arrivals_guest_idx on public.arrivals (guest_id);

-- ---------------------------------------------------------- RUNDOWN ITEMS
create table if not exists public.rundown_items (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  start_time text not null default '18:00',
  end_time text not null default '',
  title text not null,
  pic text not null default '',
  location text not null default '',
  role_target public.rundown_role_target not null default 'semua',
  notes text not null default '',
  status public.rundown_status not null default 'belum',
  is_important boolean not null default false,
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists rundown_items_event_idx on public.rundown_items (event_id, sort_order);

-- ---------------------------------------------------------- STAFF MEMBERS
create table if not exists public.staff_members (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 80),
  role public.staff_role not null default 'registration'
    check (role in ('registration', 'usher')),
  pin_hash text not null,
  active boolean not null default true,
  auth_user_id uuid references auth.users(id) on delete set null,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists staff_members_event_idx on public.staff_members (event_id, role);
create unique index if not exists staff_members_unique_name
  on public.staff_members (event_id, lower(btrim(name)));
-- Keunikan PIN ditegakkan lewat verifikasi pada fungsi create_staff_member
-- dan reset_staff_pin (bcrypt memakai garam acak sehingga hash tidak sebanding).

-- -------------------------------------------------------------- AUDIT LOGS
create table if not exists public.audit_logs (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  actor_id uuid,
  actor_name text not null default '',
  actor_role text not null default '',
  action text not null,
  target_type text not null default 'system',
  target_id uuid,
  summary text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists audit_logs_event_idx on public.audit_logs (event_id, created_at desc);

-- =====================================================================
--  TRIGGER: updated_at, audit actor, penjaga peran, kuota & kategori
-- =====================================================================
create or replace function public.touch_updated_at()
returns trigger
language plpgsql
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'tenants', 'events', 'guest_categories', 'rooms', 'seat_tables', 'chairs',
    'guests', 'chair_occupancy', 'floor_blocks', 'arrivals', 'rundown_items',
    'staff_members', 'audit_logs'
  ]
  loop
    execute format(
      'drop trigger if exists %I_touch on public.%I', t, t
    );
    execute format(
      'create trigger %I_touch before update on public.%I
         for each row execute function public.touch_updated_at()', t, t
    );
  end loop;
end $$;

-- Aktor audit selalu diambil dari sesi, bukan dari input klien.
create or replace function public.set_audit_actor()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_staff uuid := public.jwt_staff_id();
  v_name text;
begin
  new.actor_id := coalesce(v_staff, auth.uid());
  new.actor_role := public.jwt_role();
  if v_staff is not null then
    select s.name into v_name from public.staff_members s where s.id = v_staff;
    if v_name is not null then
      new.actor_name := v_name;
    end if;
  elsif new.actor_name = '' then
    new.actor_name := 'Admin';
  end if;
  return new;
end;
$$;

drop trigger if exists audit_logs_actor on public.audit_logs;
create trigger audit_logs_actor
  before insert on public.audit_logs
  for each row execute function public.set_audit_actor();

-- Cakupan tenant/event diisi otomatis dari sesi, lalu tetap divalidasi trigger.
-- Dengan begitu klien cukup mengirim `event_id`; RLS tetap menjadi penjaga akhir.
create or replace function public.fill_row_scope()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid;
begin
  if new.event_id is null then
    return new;
  end if;

  select e.tenant_id into v_tenant from public.events e where e.id = new.event_id;
  if new.tenant_id is null then
    new.tenant_id := v_tenant;
  end if;
  return new;
end;
$$;

-- Tenant & event pada setiap baris anak harus konsisten.
create or replace function public.enforce_row_scope()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event uuid;
begin
  select e.tenant_id into v_event from public.events e where e.id = new.event_id;
  if v_event is null or v_event <> new.tenant_id then
    raise exception 'tenant_id tidak sesuai dengan event.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'guest_categories', 'rooms', 'seat_tables', 'chairs', 'guests',
    'chair_occupancy', 'floor_blocks', 'arrivals', 'rundown_items',
    'staff_members', 'audit_logs'
  ]
  loop
    execute format('drop trigger if exists %I_fill_scope on public.%I', t, t);
    execute format(
      'create trigger %I_fill_scope before insert on public.%I
         for each row execute function public.fill_row_scope()', t, t
    );
    execute format('drop trigger if exists %I_scope on public.%I', t, t);
    execute format(
      'create trigger %I_scope before insert or update on public.%I
         for each row execute function public.enforce_row_scope()', t, t
    );
  end loop;
end $$;

-- Kuota event & masa berlaku: HANYA memblokir PEMBUATAN acara baru.
-- Acara yang sudah berjalan, check-in, kursi, dan walk-in tidak pernah diblokir.
create or replace function public.enforce_event_creation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant public.tenants%rowtype;
  v_count integer;
begin
  select * into v_tenant from public.tenants where id = new.tenant_id;
  if not found then
    raise exception 'Instansi tidak ditemukan.' using errcode = 'P0001';
  end if;
  if v_tenant.status <> 'active' then
    raise exception 'Akun instansi sedang tidak aktif.' using errcode = 'P0001';
  end if;
  if v_tenant.valid_until is not null and now() > v_tenant.valid_until then
    raise exception 'Masa aktif akun telah berakhir.' using errcode = 'P0001';
  end if;
  select count(*) into v_count from public.events where tenant_id = new.tenant_id;
  if v_count >= v_tenant.max_events then
    raise exception 'Batas jumlah acara (%) telah tercapai.', v_tenant.max_events using errcode = 'P0001';
  end if;
  return new;
end;
$$;

create or replace function public.fill_event_tenant()
returns trigger
language plpgsql
as $$
begin
  if new.tenant_id is null then
    new.tenant_id := public.jwt_tenant_id();
  end if;
  return new;
end;
$$;

drop trigger if exists events_fill_tenant on public.events;
create trigger events_fill_tenant
  before insert on public.events
  for each row execute function public.fill_event_tenant();

drop trigger if exists events_enforce_creation on public.events;
create trigger events_enforce_creation
  before insert on public.events
  for each row execute function public.enforce_event_creation();

-- Usher hanya boleh mengubah pelacakan duduk; konfigurasi acara milik admin.
create or replace function public.guard_event_update()
returns trigger
language plpgsql
as $$
begin
  if public.is_tenant_admin() then
    return new;
  end if;
  if (new.name, new.date, new.type, new.status, new.module_flags)
     is distinct from (old.name, old.date, old.type, old.status, old.module_flags) then
    raise exception 'Hanya admin yang dapat mengubah konfigurasi acara.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

drop trigger if exists events_guard_update on public.events;
create trigger events_guard_update
  before update on public.events
  for each row execute function public.guard_event_update();

-- ------------------------------------------------------- STAF & PIN (M1 + M2)
-- PIN di-hash server-side (bcrypt) dan tidak pernah dikirim balik ke klien.
create or replace function public.create_staff_member(
  p_event_id uuid,
  p_name text,
  p_role public.staff_role,
  p_pin text
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_id uuid;
  v_hash text;
begin
  if not public.is_tenant_admin() then
    raise exception 'Hanya admin yang dapat mengelola staf.' using errcode = 'P0001';
  end if;
  if p_role not in ('registration', 'usher') then
    raise exception 'Peran staf tidak valid.' using errcode = 'P0001';
  end if;
  if p_pin !~ '^\d{4,6}$' then
    raise exception 'PIN harus terdiri dari 4 sampai 6 angka.' using errcode = 'P0001';
  end if;
  if length(btrim(coalesce(p_name, ''))) < 1 then
    raise exception 'Nama staf wajib diisi.' using errcode = 'P0001';
  end if;

  select * into v_event from public.events where id = p_event_id;
  if not found or not public.can_access_event(p_event_id) then
    raise exception 'Acara tidak ditemukan.' using errcode = 'P0001';
  end if;

  v_hash := extensions.crypt(p_pin, extensions.gen_salt('bf', 8));

  -- bcrypt memakai garam acak, jadi kecocokan PIN diuji dengan verifikasi,
  -- bukan dengan membandingkan string hash.
  if exists (
    select 1 from public.staff_members s
    where s.event_id = p_event_id
      and s.active
      and extensions.crypt(p_pin, s.pin_hash) = s.pin_hash
  ) then
    raise exception 'PIN tersebut sudah dipakai staf lain di acara ini. Setiap staf harus memakai PIN unik.'
      using errcode = 'P0001';
  end if;

  insert into public.staff_members (tenant_id, event_id, name, role, pin_hash)
  values (v_event.tenant_id, p_event_id, btrim(p_name), p_role, v_hash)
  returning id into v_id;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_role, action, target_type, target_id, summary)
  values (v_event.tenant_id, p_event_id, auth.uid(), public.jwt_role(), 'add_staff', 'staff', v_id,
          format('Menambah staf %s (%s)', btrim(p_name), p_role));

  return jsonb_build_object('id', v_id);
end;
$$;

create or replace function public.reset_staff_pin(p_staff_id uuid, p_pin text)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_staff public.staff_members%rowtype;
  v_hash text;
begin
  if not public.is_tenant_admin() then
    raise exception 'Hanya admin yang dapat mengelola staf.' using errcode = 'P0001';
  end if;
  if p_pin !~ '^\d{4,6}$' then
    raise exception 'PIN baru harus terdiri dari 4 sampai 6 angka.' using errcode = 'P0001';
  end if;

  select * into v_staff from public.staff_members where id = p_staff_id;
  if not found or not public.can_access_event(v_staff.event_id) then
    raise exception 'Staf tidak ditemukan.' using errcode = 'P0001';
  end if;

  v_hash := extensions.crypt(p_pin, extensions.gen_salt('bf', 8));
  if exists (
    select 1 from public.staff_members s
    where s.event_id = v_staff.event_id
      and s.id <> p_staff_id
      and s.active
      and extensions.crypt(p_pin, s.pin_hash) = s.pin_hash
  ) then
    raise exception 'PIN tersebut sudah dipakai staf lain. Gunakan PIN unik.' using errcode = 'P0001';
  end if;

  update public.staff_members
  set pin_hash = v_hash, failed_attempts = 0, locked_until = null
  where id = p_staff_id;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_role, action, target_type, target_id, summary)
  values (v_staff.tenant_id, v_staff.event_id, auth.uid(), public.jwt_role(), 'reset_staff_pin', 'staff', p_staff_id,
          format('Mereset PIN staf %s', v_staff.name));

  return jsonb_build_object('id', p_staff_id);
end;
$$;

create or replace function public.delete_staff_member(p_staff_id uuid)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_staff public.staff_members%rowtype;
begin
  if not public.is_tenant_admin() then
    raise exception 'Hanya admin yang dapat menghapus staf.' using errcode = 'P0001';
  end if;
  select * into v_staff from public.staff_members where id = p_staff_id;
  if not found or not public.can_access_event(v_staff.event_id) then
    raise exception 'Staf tidak ditemukan.' using errcode = 'P0001';
  end if;

  delete from public.staff_members where id = p_staff_id;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_role, action, target_type, target_id, summary)
  values (v_staff.tenant_id, v_staff.event_id, auth.uid(), public.jwt_role(), 'remove_staff', 'staff', p_staff_id,
          format('Menghapus staf %s', v_staff.name));

  return jsonb_build_object('id', p_staff_id);
end;
$$;

-- ------------------------------------------------------------ SEED BAWAAN
-- Setiap acara baru otomatis mendapat ruangan, kategori, dan fasilitas awal.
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
      (new.tenant_id, new.id, 'VIP', '#A16207', 0, true),
      (new.tenant_id, new.id, 'Reguler', '#2F6F55', 1, false),
      (new.tenant_id, new.id, 'Umum', '#334155', 2, false);

    insert into public.floor_blocks (tenant_id, event_id, room_id, label, element_type, kind, x, y, width, height)
    values (new.tenant_id, new.id, v_room, 'Pelaminan', 'fasilitas', 'stage', 288, 32, 416, 96);
  else
    insert into public.guest_categories (tenant_id, event_id, name, color, sort_order) values
      (new.tenant_id, new.id, 'Tamu Undangan', '#2F6F55', 0),
      (new.tenant_id, new.id, 'Panitia', '#1F5E8C', 1),
      (new.tenant_id, new.id, 'Umum', '#334155', 2);
  end if;

  select count(*) into v_count from public.guest_categories where event_id = new.id;
  if v_count = 0 then
    insert into public.guest_categories (tenant_id, event_id, name, color, sort_order)
    values (new.tenant_id, new.id, 'Umum', '#334155', 0);
  end if;

  return new;
end;
$$;

drop trigger if exists events_seed_defaults on public.events;
create trigger events_seed_defaults
  after insert on public.events
  for each row execute function public.seed_event_defaults();

-- Kategori terakhir tidak boleh dihapus.
create or replace function public.guard_category_delete()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_remaining integer;
  v_used integer;
begin
  select count(*) into v_remaining
  from public.guest_categories
  where event_id = old.event_id and id <> old.id;

  if v_remaining = 0 then
    raise exception 'Minimal harus ada satu kategori tamu.' using errcode = 'P0001';
  end if;

  select count(*) into v_used from public.guests where category_id = old.id;
  if v_used > 0 then
    raise exception 'Kategori masih dipakai % tamu. Pindahkan tamu terlebih dahulu.', v_used using errcode = 'P0001';
  end if;

  return old;
end;
$$;

drop trigger if exists guest_categories_guard_delete on public.guest_categories;
create trigger guest_categories_guard_delete
  before delete on public.guest_categories
  for each row execute function public.guard_category_delete();

-- =====================================================================
--  FUNGSI OPERASIONAL (dipanggil klien, tetap dinilai ulang oleh RLS)
-- =====================================================================

-- --------------------------------------------------------------- CHECK-IN
-- First-write-wins: permintaan check-in kedua pada tamu yang sudah ditandai
-- hadir TIDAK menimpa data pertama, melainkan mengembalikan siapa & kapan.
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

-- ------------------------------------------------------------ BATALKAN HADIR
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
    update public.guests set attendance_status = 'belum_hadir' where id = v_guest.id;
  end if;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_role, action, target_type, target_id, summary)
  values (v_arr.tenant_id, v_arr.event_id, auth.uid(), public.jwt_role(),
          'undo_checkin', 'arrival', p_arrival_id,
          format('Membatalkan check-in %s', v_guest.name));

  return jsonb_build_object('status', 'undone');
end;
$$;

-- -------------------------------------------------------- PENEMPATAN KURSI
-- Klien merencanakan slot; database menegakkan integritas. Bila dua tablet
-- memilih dudukan yang sama, yang kedua menerima 'KURSI_TERISI'.
create or replace function public.apply_seat_assignments(
  p_guest_id uuid,
  p_entries jsonb,
  p_table_id uuid default null,
  p_release_guest boolean default true
)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_guest public.guests%rowtype;
  v_entry jsonb;
  v_chair uuid;
  v_slot integer;
  v_state public.seated_state;
  v_inserted integer;
  v_kept uuid[] := '{}';
begin
  if not public.has_role_at_least('usher') then
    raise exception 'Hanya Usher yang dapat menempatkan tamu ke kursi.' using errcode = 'P0001';
  end if;

  select * into v_guest from public.guests where id = p_guest_id for update;
  if not found or not public.can_access_event(v_guest.event_id) then
    raise exception 'Tamu tidak ditemukan.' using errcode = 'P0001';
  end if;

  if p_release_guest then
    delete from public.chair_occupancy where guest_id = p_guest_id;
  end if;

  for v_entry in select * from jsonb_array_elements(coalesce(p_entries, '[]'::jsonb))
  loop
    v_chair := (v_entry ->> 'chair_id')::uuid;
    v_slot := coalesce((v_entry ->> 'slot_index')::integer, 0);
    v_state := coalesce(nullif(v_entry ->> 'seated_state', ''), 'untracked')::public.seated_state;

    if not exists (
      select 1 from public.chairs c
      where c.id = v_chair and c.event_id = v_guest.event_id
    ) then
      raise exception 'Kursi tidak ditemukan pada acara ini.' using errcode = 'P0001';
    end if;

    insert into public.chair_occupancy (
      tenant_id, event_id, chair_id, slot_index, guest_id, seated_state, seated_updated_at
    ) values (
      v_guest.tenant_id, v_guest.event_id, v_chair, v_slot, p_guest_id, v_state,
      case when v_state = 'untracked' then null else now() end
    )
    on conflict (chair_id, slot_index) do nothing;

    get diagnostics v_inserted = row_count;
    if v_inserted = 0 then
      raise exception 'KURSI_TERISI' using errcode = 'P0001';
    end if;
    v_kept := array_append(v_kept, v_chair);
  end loop;

  update public.guests
  set table_id = p_table_id,
      updated_at = now()
  where id = p_guest_id;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_role, action, target_type, target_id, summary)
  values (v_guest.tenant_id, v_guest.event_id, auth.uid(), public.jwt_role(),
          'assign_seats', 'guest', p_guest_id,
          format('Menempatkan %s ke %s kursi', v_guest.name, coalesce(array_length(v_kept, 1), 0)));

  return jsonb_build_object('status', 'ok', 'chair_ids', to_jsonb(v_kept));
end;
$$;

-- Menyelaraskan ulang guests.table_id dengan kursi pertama yang benar-benar
-- ditempati (dipakai setelah kursi dilepas / meja dihapus).
create or replace function public.sync_guest_table(p_guest_id uuid)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_table uuid;
begin
  select c.table_id into v_table
  from public.chair_occupancy o
  join public.chairs c on c.id = o.chair_id
  where o.guest_id = p_guest_id
  order by c.label
  limit 1;

  update public.guests set table_id = v_table where id = p_guest_id and table_id is distinct from v_table;
end;
$$;

-- Menukar dua kumpulan dudukan sekaligus dalam satu transaksi. Kedua tamu
-- dilepas lebih dulu agar batasan unik (chair_id, slot_index) tidak pernah
-- bertabrakan di tengah jalan.
create or replace function public.swap_guest_seats(
  p_guest_a uuid,
  p_entries_a jsonb,
  p_guest_b uuid,
  p_entries_b jsonb
)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if not public.has_role_at_least('usher') then
    raise exception 'Hanya Usher yang dapat memindahkan kursi tamu.' using errcode = 'P0001';
  end if;

  delete from public.chair_occupancy where guest_id in (p_guest_a, p_guest_b);

  insert into public.chair_occupancy (tenant_id, event_id, chair_id, slot_index, guest_id, seated_state)
  select g.tenant_id, g.event_id, e.chair_id, e.slot_index, p_guest_a, coalesce(e.seated_state, 'untracked')
  from public.guests g
  cross join lateral (
    select
      (item ->> 'chair_id')::uuid as chair_id,
      coalesce((item ->> 'slot_index')::integer, 0) as slot_index,
      nullif(item ->> 'seated_state', '')::public.seated_state as seated_state
    from jsonb_array_elements(coalesce(p_entries_a, '[]'::jsonb)) item
  ) e
  where g.id = p_guest_a;

  insert into public.chair_occupancy (tenant_id, event_id, chair_id, slot_index, guest_id, seated_state)
  select g.tenant_id, g.event_id, e.chair_id, e.slot_index, p_guest_b, coalesce(e.seated_state, 'untracked')
  from public.guests g
  cross join lateral (
    select
      (item ->> 'chair_id')::uuid as chair_id,
      coalesce((item ->> 'slot_index')::integer, 0) as slot_index,
      nullif(item ->> 'seated_state', '')::public.seated_state as seated_state
    from jsonb_array_elements(coalesce(p_entries_b, '[]'::jsonb)) item
  ) e
  where g.id = p_guest_b;

  perform public.sync_guest_table(p_guest_a);
  perform public.sync_guest_table(p_guest_b);
end;
$$;

-- ------------------------------------------------------ GEOMETRI BATCH DENAH
create or replace function public.apply_geometry(p_entities jsonb)
returns integer
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_item jsonb;
  v_kind text;
  v_id uuid;
  v_count integer := 0;
begin
  if not public.has_role_at_least('usher') then
    raise exception 'Hanya Usher yang dapat mengubah tata letak denah.' using errcode = 'P0001';
  end if;

  for v_item in select * from jsonb_array_elements(coalesce(p_entities, '[]'::jsonb))
  loop
    v_kind := v_item ->> 'kind';
    v_id := (v_item ->> 'id')::uuid;

    if v_kind = 'table' then
      update public.seat_tables set
        x = (v_item ->> 'x')::double precision,
        y = (v_item ->> 'y')::double precision,
        width = (v_item ->> 'width')::double precision,
        height = (v_item ->> 'height')::double precision,
        rotation = (v_item ->> 'rotation')::double precision,
        updated_at = now()
      where id = v_id and public.can_access_event(event_id);
    elsif v_kind = 'chair' then
      update public.chairs set
        x = (v_item ->> 'x')::double precision,
        y = (v_item ->> 'y')::double precision,
        width = (v_item ->> 'width')::double precision,
        height = (v_item ->> 'height')::double precision,
        rotation = (v_item ->> 'rotation')::double precision,
        label = coalesce(nullif(v_item ->> 'label', ''), label),
        updated_at = now()
      where id = v_id and public.can_access_event(event_id);
    elsif v_kind = 'block' then
      update public.floor_blocks set
        x = (v_item ->> 'x')::double precision,
        y = (v_item ->> 'y')::double precision,
        width = (v_item ->> 'width')::double precision,
        height = (v_item ->> 'height')::double precision,
        rotation = (v_item ->> 'rotation')::double precision,
        label = coalesce(nullif(v_item ->> 'label', ''), label),
        kind = coalesce(nullif(v_item ->> 'block_kind', '')::public.floor_block_kind, kind),
        updated_at = now()
      where id = v_id and public.can_access_event(event_id);
    else
      raise exception 'Jenis objek tidak dikenal: %', v_kind using errcode = 'P0001';
    end if;

    v_count := v_count + 1;
  end loop;

  return v_count;
end;
$$;

-- ------------------------------------------------------- PENANDAAN DUDUK
create or replace function public.set_seated_state(
  p_chair_id uuid,
  p_state public.seated_state,
  p_slot_index integer default null
)
returns void
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if not public.has_role_at_least('usher') then
    raise exception 'Hanya Usher yang dapat mengubah status duduk.' using errcode = 'P0001';
  end if;

  update public.chair_occupancy
  set seated_state = p_state,
      seated_updated_at = case when p_state = 'untracked' then null else now() end,
      updated_at = now()
  where chair_id = p_chair_id
    and (p_slot_index is null or slot_index = p_slot_index)
    and public.can_access_event(event_id);
end;
$$;

-- =====================================================================
--  ROW LEVEL SECURITY
-- =====================================================================
alter table public.tenants enable row level security;
alter table public.events enable row level security;
alter table public.guest_categories enable row level security;
alter table public.rooms enable row level security;
alter table public.seat_tables enable row level security;
alter table public.chairs enable row level security;
alter table public.guests enable row level security;
alter table public.chair_occupancy enable row level security;
alter table public.floor_blocks enable row level security;
alter table public.arrivals enable row level security;
alter table public.rundown_items enable row level security;
alter table public.staff_members enable row level security;
alter table public.audit_logs enable row level security;

-- Bersihkan policy lama agar migrasi idempoten.
do $$
declare r record;
begin
  for r in
    select schemaname, tablename, policyname from pg_policies where schemaname = 'public'
  loop
    execute format('drop policy if exists %I on %I.%I', r.policyname, r.schemaname, r.tablename);
  end loop;
end $$;

-- TENANTS: hanya tenant sendiri, dan hanya admin yang boleh membacanya.
create policy tenants_select on public.tenants
  for select to authenticated
  using (id = public.jwt_tenant_id() and public.is_tenant_admin());

-- EVENTS
create policy events_select on public.events
  for select to authenticated
  using (public.can_access_event(id));
create policy events_insert on public.events
  for insert to authenticated
  with check (public.is_tenant_admin() and tenant_id = public.jwt_tenant_id());
create policy events_update on public.events
  for update to authenticated
  using (public.can_access_event(id) and public.has_role_at_least('usher'))
  with check (public.can_access_event(id) and public.has_role_at_least('usher'));
create policy events_delete on public.events
  for delete to authenticated
  using (public.is_tenant_admin() and tenant_id = public.jwt_tenant_id());

-- Tabel dengan pola seragam: baca untuk peran apa pun di event,
-- tulis sesuai tangga peran.
do $$
declare
  spec record;
begin
  for spec in
    select * from (values
      ('guest_categories', 'registration', 'customer_admin'),
      ('rooms', 'registration', 'usher'),
      ('seat_tables', 'registration', 'usher'),
      ('chairs', 'registration', 'usher'),
      ('floor_blocks', 'registration', 'usher'),
      ('rundown_items', 'registration', 'registration'),
      ('arrivals', 'registration', 'registration'),
      ('chair_occupancy', 'registration', 'usher')
    ) as t(tbl, read_role, write_role)
  loop
    execute format(
      'create policy %I_select on public.%I for select to authenticated
         using (public.can_access_event(event_id) and public.has_role_at_least(%L))',
      spec.tbl, spec.tbl, spec.read_role
    );
    execute format(
      'create policy %I_insert on public.%I for insert to authenticated
         with check (public.can_access_event(event_id) and public.has_role_at_least(%L))',
      spec.tbl, spec.tbl, spec.write_role
    );
    execute format(
      'create policy %I_update on public.%I for update to authenticated
         using (public.can_access_event(event_id) and public.has_role_at_least(%L))
         with check (public.can_access_event(event_id) and public.has_role_at_least(%L))',
      spec.tbl, spec.tbl, spec.write_role, spec.write_role
    );
    execute format(
      'create policy %I_delete on public.%I for delete to authenticated
         using (public.can_access_event(event_id) and public.has_role_at_least(%L))',
      spec.tbl, spec.tbl, spec.write_role
    );
  end loop;
end $$;

-- GUESTS: staf boleh menambah/mengubah; penghapusan oleh Usher ke atas.
create policy guests_select on public.guests
  for select to authenticated
  using (public.can_access_event(event_id) and public.has_role_at_least('registration'));
create policy guests_insert on public.guests
  for insert to authenticated
  with check (public.can_access_event(event_id) and public.has_role_at_least('registration'));
create policy guests_update on public.guests
  for update to authenticated
  using (public.can_access_event(event_id) and public.has_role_at_least('registration'))
  with check (public.can_access_event(event_id) and public.has_role_at_least('registration'));
create policy guests_delete on public.guests
  for delete to authenticated
  using (public.can_access_event(event_id) and public.has_role_at_least('usher'));

-- STAFF: hanya admin yang mengelola & melihat daftar staf.
create policy staff_members_select on public.staff_members
  for select to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());
create policy staff_members_insert on public.staff_members
  for insert to authenticated
  with check (public.can_access_event(event_id) and public.is_tenant_admin());
create policy staff_members_update on public.staff_members
  for update to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin())
  with check (public.can_access_event(event_id) and public.is_tenant_admin());
create policy staff_members_delete on public.staff_members
  for delete to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

-- AUDIT: semua staf boleh menulis jejak; hanya admin yang membacanya.
create policy audit_logs_select on public.audit_logs
  for select to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());
create policy audit_logs_insert on public.audit_logs
  for insert to authenticated
  with check (public.can_access_event(event_id) and public.has_role_at_least('registration'));
create policy audit_logs_delete on public.audit_logs
  for delete to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

-- ------------------------------------------------------------ REALTIME
do $$
declare t text;
begin
  foreach t in array array[
    'events', 'guest_categories', 'rooms', 'seat_tables', 'chairs', 'guests',
    'chair_occupancy', 'floor_blocks', 'arrivals', 'rundown_items',
    'staff_members', 'audit_logs'
  ]
  loop
    begin
      execute format('alter publication supabase_realtime add table public.%I', t);
    exception when duplicate_object then null;
    end;
  end loop;
end $$;

-- Realtime perlu data lengkap pada UPDATE/DELETE agar klien dapat refetch.
alter table public.guests replica identity full;
alter table public.chairs replica identity full;
alter table public.chair_occupancy replica identity full;
alter table public.seat_tables replica identity full;
alter table public.floor_blocks replica identity full;
alter table public.arrivals replica identity full;

-- ---------------------------------------------------------- HAK AKSES API
grant usage on schema public to anon, authenticated;
grant select, insert, update, delete on all tables in schema public to authenticated;
revoke all on public.tenants from anon;
revoke all on public.staff_members from anon;
grant execute on all functions in schema public to authenticated;
