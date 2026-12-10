begin;
create extension if not exists pgtap with schema extensions;
select plan(7);

-- ---------------------------------------------------------------- helper
create or replace function pg_temp.claims_for(p_user uuid)
returns text
language sql
security definer
set search_path = public, pg_temp
as $$
  select coalesce((
    select jsonb_build_object(
             'sub', u.id::text,
             'role', 'authenticated',
             'aud', 'authenticated',
             'app_metadata', coalesce(u.raw_app_meta_data, '{}'::jsonb)
           )::text
    from auth.users u
    where u.id = p_user
  ), '{}')
$$;

-- =========================================================================
-- 1. PIN Admin belum diatur pada instansi baru
-- =========================================================================
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad01'), true);
reset role;

select is(
  public.admin_pin_is_set(),
  false,
  'Instansi tanpa PIN Admin melaporkan status belum diatur'
);

-- =========================================================================
-- 2. Hanya admin yang dapat mengatur PIN
-- =========================================================================
reset role;
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-0000000000f2'), true);
set local role authenticated;

select throws_ok(
  $$ select public.set_admin_pin('246810') $$,
  'P0001',
  null,
  'Usher tidak dapat mengatur PIN Admin'
);

reset role;
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad01'), true);
set local role authenticated;

-- PIN harus tepat 6 angka.
select throws_ok(
  $$ select public.set_admin_pin('2468') $$,
  'P0001',
  null,
  'PIN Admin yang bukan 6 angka ditolak'
);

select is(
  (public.set_admin_pin('246810') ->> 'is_set')::boolean,
  true,
  'Admin dapat menetapkan PIN 6 angka'
);

select is(
  public.admin_pin_is_set(),
  true,
  'Status PIN Admin menjadi aktif setelah diatur'
);

-- =========================================================================
-- 3. Hash tidak pernah berupa teks terbuka
-- =========================================================================
reset role;
select ok(
  (select bool_and(pin_hash like '$2%') from public.admin_pins),
  'PIN Admin tersimpan sebagai hash bcrypt, bukan teks terbuka'
);

select throws_ok(
  $$ insert into public.admin_pins (tenant_id, pin_hash) values (
       'a0000000-0000-4000-8000-000000000002', '123456') $$,
  '42501',
  null,
  'Klien tidak dapat menulis langsung ke tabel PIN Admin'
);

reset role;
select * from finish();
rollback;
