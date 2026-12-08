-- =============================================================================
-- Milestone 2: kode aktivasi, provisioning tenant, akun admin, & sesi staf PIN
-- =============================================================================

-- ------------------------------------------------------------- KODE AKTIVASI
-- Kode hanya disimpan sebagai hash. Nilai mentah ditampilkan sekali oleh skrip
-- `scripts/create-tenant` (service_role di lingkungan shell, tidak pernah klien).
create table if not exists public.activation_codes (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  code_hash text not null unique,
  label text not null default '',
  max_redemptions integer not null default 1 check (max_redemptions >= 1),
  redemption_count integer not null default 0 check (redemption_count >= 0),
  expires_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists activation_codes_tenant_idx on public.activation_codes (tenant_id);

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'activation_codes_touch') then
    create trigger activation_codes_touch before update on public.activation_codes
      for each row execute function public.touch_updated_at();
  end if;
end $$;

-- -------------------------------------------------- HASH PIN (server-side)
-- PIN tidak pernah dikirim balik ke klien: hanya bcrypt hash yang disimpan.
-- Untuk Mode Pengembangan (hanya build lokal / `supabase db reset`), PIN bawaan
-- data contoh juga di-hash dengan cara yang sama oleh `seed.sql`.

create or replace function public.verify_pin_hash(p_pin text, p_hash text)
returns boolean
language sql
immutable
set search_path = public, extensions, pg_temp
as $$
  select p_hash like '$2%' and extensions.crypt(p_pin, p_hash) = p_hash
$$;

create or replace function public.hash_pin(p_pin text)
returns text
language sql
volatile
set search_path = public, extensions, pg_temp
as $$
  select extensions.crypt(p_pin, extensions.gen_salt('bf', 8))
$$;

-- ------------------------------------------------- PEMBATAS PERCOBAAN PIN
-- Brute-force diblokir di server: hitungan per staf, dengan kunci sementara.
alter table public.staff_members
  add column if not exists failed_attempts integer not null default 0,
  add column if not exists locked_until timestamptz;

create or replace function public.verify_staff_pin(
  p_event_id uuid,
  p_role public.staff_role,
  p_pin text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_staff public.staff_members%rowtype;
  v_max_attempts constant integer := 5;
  v_lock_minutes constant integer := 5;
begin
  if p_pin !~ '^\d{4,6}$' then
    return jsonb_build_object('status', 'invalid_format', 'message', 'PIN harus terdiri dari 4 sampai 6 angka.');
  end if;

  -- Cari staf aktif pada acara & peran ini yang hash-nya cocok.
  select * into v_staff
  from public.staff_members s
  where s.event_id = p_event_id
    and s.role = p_role
    and s.active
    and public.verify_pin_hash(p_pin, s.pin_hash)
  limit 1;

  if not found then
    -- Naikkan hitungan salah pada staf yang PALING mungkin: semua staf aktif di acara ini
    -- tanpa membocorkan PIN mana yang mendekati cocok.
    update public.staff_members
    set failed_attempts = failed_attempts + 1,
        locked_until = case
          when failed_attempts + 1 >= v_max_attempts then now() + (v_lock_minutes || ' minutes')::interval
          else locked_until
        end
    where event_id = p_event_id and role = p_role and active;
    return jsonb_build_object('status', 'invalid', 'message', 'PIN tidak dikenali.');
  end if;

  if v_staff.locked_until is not null and v_staff.locked_until > now() then
    return jsonb_build_object(
      'status', 'locked',
      'message', 'Terlalu banyak percobaan. Coba lagi beberapa saat lagi.',
      'locked_for_seconds', ceil(extract(epoch from (v_staff.locked_until - now())))::integer
    );
  end if;

  update public.staff_members
  set failed_attempts = 0, locked_until = null
  where id = v_staff.id;

  return jsonb_build_object('status', 'ok', 'staff_id', v_staff.id, 'staff_name', v_staff.name);
end;
$$;

-- ----------------------------------------------------- TENANT & KUOTA (M2)
-- Event yang diarsipkan tetap dihitung; fungsi ini dipakai layar onboarding.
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

-- ---------------------------------------------------------- HAK AKSES (M2)
-- Kode aktivasi tidak boleh terbaca anon/authenticated sama sekali.
alter table public.activation_codes enable row level security;
revoke all on public.activation_codes from anon, authenticated;

grant execute on function public.verify_staff_pin(uuid, public.staff_role, text) to service_role;
grant execute on function public.tenant_usage(uuid) to authenticated;

-- ------------------------------------------------ PEMBATAS PERCOBAAN KODE
-- Disimpan di server saja; Edge Function `redeem-activation` menulis ke sini.
create table if not exists public.activation_attempts (
  id uuid primary key default gen_random_uuid(),
  attempt_key text not null,
  created_at timestamptz not null default now()
);
create index if not exists activation_attempts_key_idx
  on public.activation_attempts (attempt_key, created_at desc);

alter table public.activation_attempts enable row level security;
revoke all on public.activation_attempts from anon, authenticated;

-- ------------------------------------------------ HAK AKSES RPC AKTIVASI
-- `tenant_usage` hanya untuk tenant sendiri; cegah pembacaan lintas instansi.
create or replace function public.my_tenant_usage()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select public.tenant_usage(public.jwt_tenant_id())
$$;

grant execute on function public.my_tenant_usage() to authenticated;

-- -------------------------------------------- DAFTAR ACARA UNTUK ADMIN
-- Panel admin memerlukan daftar acara dalam instansinya untuk pemilihan,
-- pembuatan acara baru, dan pemasangan tablet.
create or replace function public.list_tenant_events()
returns setof public.events
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select e.*
  from public.events e
  where e.tenant_id = public.jwt_tenant_id()
    and public.is_tenant_admin()
  order by e.status asc, e.created_at desc
$$;

grant execute on function public.list_tenant_events() to authenticated;
