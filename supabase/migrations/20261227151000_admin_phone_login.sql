-- =============================================================================
-- Login Admin via Email ATAU Nomor HP (tanpa biaya SMS OTP)
-- =============================================================================
-- 1. Tabel `public.admin_profiles` menyimpan pemetaan `phone` (format kanonik
--    Indonesia `62...`, unik parsial) ke `auth_user_id` & `auth_email` milik
--    akun `customer_admin`. Tabel ini sepenuhnya tertutup dari `anon` dan
--    `authenticated` — hanya dibaca `service_role` di Edge Function `admin-login`
--    dan dikelola admin pemilik akun lewat RPC khusus `auth.uid()`.
-- 2. Tabel `public.admin_login_attempts` membatasi percobaan masuk per IP di
--    Edge Function `admin-login` agar tidak ada enumerasi atau brute-force.
-- =============================================================================

create table if not exists public.admin_profiles (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  auth_email text not null,
  phone text,
  display_name text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint admin_profiles_phone_format
    check (phone is null or phone ~ '^62[0-9]{8,13}$')
);

create unique index if not exists admin_profiles_phone_unique
  on public.admin_profiles (phone)
  where phone is not null;

create index if not exists admin_profiles_tenant_idx
  on public.admin_profiles (tenant_id);

do $$
begin
  if not exists (select 1 from pg_trigger where tgname = 'admin_profiles_touch') then
    create trigger admin_profiles_touch before update on public.admin_profiles
      for each row execute function public.touch_updated_at();
  end if;
end $$;

alter table public.admin_profiles enable row level security;
revoke all on public.admin_profiles from anon, authenticated;

-- Pembatas percobaan masuk admin per IP (dipakai Edge Function `admin-login`).
create table if not exists public.admin_login_attempts (
  id uuid primary key default gen_random_uuid(),
  attempt_key text not null,
  created_at timestamptz not null default now()
);
create index if not exists admin_login_attempts_key_idx
  on public.admin_login_attempts (attempt_key, created_at desc);

alter table public.admin_login_attempts enable row level security;
revoke all on public.admin_login_attempts from anon, authenticated;

-- Normalisasi nomor HP Indonesia di SQL (selaras dengan klien & Edge Function).
create or replace function public.normalize_id_phone(p_raw text)
returns text
language plpgsql
immutable
as $$
declare
  v_trim text := btrim(coalesce(p_raw, ''));
  v_digits text;
begin
  if v_trim = '' or position('@' in v_trim) > 0 then
    return null;
  end if;
  if v_trim !~ '^[+0-9\s().-]+$' then
    return null;
  end if;

  v_digits := regexp_replace(v_trim, '[^0-9]', '', 'g');
  if v_digits = '' then
    return null;
  end if;

  if left(v_digits, 4) = '0062' then
    v_digits := '62' || substr(v_digits, 5);
  elsif left(v_digits, 1) = '0' then
    v_digits := '62' || substr(v_digits, 2);
  elsif left(v_digits, 1) = '8' and length(v_digits) between 8 and 13 then
    v_digits := '62' || v_digits;
  end if;

  if left(v_digits, 3) = '620' then
    v_digits := '62' || regexp_replace(substr(v_digits, 3), '^0+', '');
  end if;

  if v_digits ~ '^62[0-9]{8,13}$' then
    return v_digits;
  end if;
  return null;
end;
$$;

-- Membaca profil login (email & nomor HP) milik akun admin yang sedang masuk.
create or replace function public.get_my_admin_profile()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid := public.jwt_tenant_id();
  v_jwt_email text := lower(btrim(coalesce(public.jwt_claims() ->> 'email', '')));
  v_meta_phone text := public.normalize_id_phone(public.jwt_claims() -> 'app_metadata' ->> 'phone');
  v_row public.admin_profiles%rowtype;
  v_is_shadow_pin boolean;
  v_has_real_email boolean;
  v_phone text;
begin
  if not public.is_tenant_admin() or v_uid is null or v_tenant is null then
    raise exception 'Hanya admin yang dapat mengakses profil akun.' using errcode = 'P0001';
  end if;

  select * into v_row from public.admin_profiles where auth_user_id = v_uid;

  v_is_shadow_pin := v_jwt_email like 'admin.%@pintu.local';
  v_has_real_email := v_jwt_email <> '' and not (v_jwt_email like '%@pintu.local');
  v_phone := coalesce(v_row.phone, v_meta_phone);

  return jsonb_build_object(
    'email', case when v_has_real_email then v_jwt_email else null end,
    'phone', v_phone,
    'has_real_email', v_has_real_email,
    'is_shadow_pin_session', v_is_shadow_pin
  );
end;
$$;

revoke all on function public.get_my_admin_profile() from public, anon;
grant execute on function public.get_my_admin_profile() to authenticated;

-- Menambah atau memperbarui Nomor HP login milik akun admin yang sedang masuk.
create or replace function public.update_my_admin_phone(p_phone text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_uid uuid := auth.uid();
  v_tenant uuid := public.jwt_tenant_id();
  v_jwt_email text := lower(btrim(coalesce(public.jwt_claims() ->> 'email', '')));
  v_is_shadow_pin boolean;
  v_has_real_email boolean;
  v_raw text := btrim(coalesce(p_phone, ''));
  v_phone text;
begin
  if not public.is_tenant_admin() or v_uid is null or v_tenant is null then
    raise exception 'Hanya admin yang dapat mengubah nomor HP akun.' using errcode = 'P0001';
  end if;

  v_is_shadow_pin := v_jwt_email like 'admin.%@pintu.local';
  if v_is_shadow_pin then
    raise exception 'Masuk dengan email atau nomor HP Anda untuk mengubah nomor HP akun.' using errcode = 'P0001';
  end if;

  if v_jwt_email = '' then
    raise exception 'Sesi admin tidak valid. Masuk kembali.' using errcode = 'P0001';
  end if;

  v_has_real_email := not (v_jwt_email like '%@pintu.local');

  if v_raw = '' then
    if not v_has_real_email then
      raise exception 'Akun berbasis nomor HP tidak dapat mengosongkan nomor HP.' using errcode = 'P0001';
    end if;
    v_phone := null;
  else
    v_phone := public.normalize_id_phone(v_raw);
    if v_phone is null then
      raise exception 'Format nomor HP tidak valid. Contoh: 081234567890 atau +6281234567890.' using errcode = 'P0001';
    end if;

    if exists (
      select 1 from public.admin_profiles p
      where p.phone = v_phone
        and p.auth_user_id <> v_uid
    ) then
      raise exception 'Nomor HP ini sudah terdaftar pada akun lain.' using errcode = 'P0001';
    end if;
  end if;

  insert into public.admin_profiles (auth_user_id, tenant_id, auth_email, phone)
  values (v_uid, v_tenant, v_jwt_email, v_phone)
  on conflict (auth_user_id) do update
    set tenant_id = excluded.tenant_id,
        auth_email = excluded.auth_email,
        phone = excluded.phone;

  return jsonb_build_object(
    'email', case when v_has_real_email then v_jwt_email else null end,
    'phone', v_phone,
    'has_real_email', v_has_real_email,
    'is_shadow_pin_session', false
  );
end;
$$;

revoke all on function public.update_my_admin_phone(text) from public, anon;
grant execute on function public.update_my_admin_phone(text) to authenticated;
