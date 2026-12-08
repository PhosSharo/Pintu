begin;
create extension if not exists pgtap with schema extensions;
select plan(17);

-- ---------------------------------------------------------------- helpers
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

create or replace function pg_temp.state_of(p_hash text)
returns text
language sql
security definer
set search_path = public, extensions, pg_temp
as $$
  select case when p_hash like '$2%' then 'bcrypt' else 'plain' end
$$;

-- =========================================================================
-- 1. KODE AKTIVASI
-- =========================================================================
-- Kode disimpan sebagai hash SHA-256 heksadesimal, bukan teks mentah.
select ok(
  (select bool_and(code_hash ~ '^[0-9a-f]{64}$') from public.activation_codes),
  'Kode aktivasi tersimpan sebagai hash SHA-256, bukan teks mentah'
);

-- anon tidak memiliki akses apa pun ke tabel kode aktivasi.
select set_config('request.jwt.claims', '{}', true);
reset role;
set local role anon;
select throws_ok(
  $$ select * from public.activation_codes $$,
  '42501',
  null,
  'Anon tidak dapat membaca kode aktivasi'
);
reset role;

-- Admin juga tidak membaca tabel kode aktivasi (hanya edge function service_role).
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad01'), true);
reset role;
set local role authenticated;
select throws_ok(
  $$ select * from public.activation_codes $$,
  '42501',
  null,
  'Admin pun tidak membaca tabel kode aktivasi dari klien'
);

-- =========================================================================
-- 2. KUOTA, MASA AKTIF & PEMBUATAN ACARA
-- =========================================================================
select ok(
  (select (public.tenant_usage('b0000000-0000-4000-8000-000000000001') ->> 'max_events')::int = 1),
  'tenant_usage melaporkan kuota instansi'
);

select ok(
  (public.my_tenant_usage() ->> 'found')::boolean,
  'Admin dapat membaca pemakaian instansinya sendiri'
);

reset role;
select set_config('request.jwt.claims', pg_temp.claims_for('b0000000-0000-4000-8000-00000000ad01'), true);
set local role authenticated;

select throws_ok(
  $$ insert into public.events (tenant_id, name, type)
     values ('b0000000-0000-4000-8000-000000000001', 'Acara Kedua B', 'pernikahan') $$,
  'P0001',
  null,
  'Pembuatan acara melebihi kuota ditolak'
);

reset role;
update public.tenants set valid_until = now() - interval '1 day'
where id = 'b0000000-0000-4000-8000-000000000001';
update public.tenants set max_events = 5 where id = 'b0000000-0000-4000-8000-000000000001';

select set_config('request.jwt.claims', pg_temp.claims_for('b0000000-0000-4000-8000-00000000ad01'), true);
set local role authenticated;

select throws_ok(
  $$ insert into public.events (tenant_id, name, type)
     values ('b0000000-0000-4000-8000-000000000001', 'Acara Kedaluwarsa B', 'acara_umum') $$,
  'P0001',
  null,
  'Masa aktif lewat memblokir pembuatan acara meski kuota tersisa'
);

select ok(
  not (public.my_tenant_usage() ->> 'can_create_event')::boolean,
  'tenant_usage menandai pembuatan acara tidak diizinkan'
);

-- Operasional pada acara berjalan TIDAK terblokir oleh masa aktif.
select set_config('request.jwt.claims', pg_temp.claims_for('b0000000-0000-4000-8000-00000000ad02'), true);
reset role;
set local role authenticated;

select is(
  (select public.check_in_guest('b0000000-0000-4000-8000-000000000001', 2)) ->> 'status',
  'checked_in',
  'Check-in tetap berjalan setelah masa aktif berakhir'
);

select lives_ok(
  $$ insert into public.guests (tenant_id, event_id, name, people_invited, attendance_status, is_walk_in)
     values ('b0000000-0000-4000-8000-000000000001',
             'b0000000-0000-4000-8000-0000000000e1', 'Walk-in Kedaluwarsa', 1, 'hadir', true) $$,
  'Walk-in tetap diizinkan setelah masa aktif berakhir'
);

-- =========================================================================
-- 3. PIN STAF: HASH, UNIK, LOCKOUT
-- =========================================================================
reset role;
select ok(
  (select bool_and(pin_hash like '$2%') from public.staff_members),
  'PIN staf disimpan sebagai hash bcrypt, bukan teks terbuka'
);

select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad01'), true);
set local role authenticated;

-- PIN benar menghasilkan identitas staf.
reset role;
select is(
  (public.verify_staff_pin('a0000000-0000-4000-8000-0000000000e1', 'usher', '2222') ->> 'status'),
  'ok',
  'verify_staff_pin menerima PIN benar dan mengembalikan staf'
);

-- PIN harus unik dalam satu acara.
reset role;
update public.staff_members set failed_attempts = 0, locked_until = null;
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad01'), true);
set local role authenticated;

select throws_ok(
  $$ select public.create_staff_member(
       'a0000000-0000-4000-8000-0000000000e1', 'Staf PIN Kembar', 'usher', '2222') $$,
  'P0001',
  null,
  'PIN yang sudah dipakai staf lain ditolak'
);

-- Lockout setelah percobaan salah berulang.
reset role;
select set_config('request.jwt.claims', '{}', true);
select public.verify_staff_pin('a0000000-0000-4000-8000-0000000000e1', 'usher', '0000');
select public.verify_staff_pin('a0000000-0000-4000-8000-0000000000e1', 'usher', '0001');
select public.verify_staff_pin('a0000000-0000-4000-8000-0000000000e1', 'usher', '0002');
select public.verify_staff_pin('a0000000-0000-4000-8000-0000000000e1', 'usher', '0003');
select public.verify_staff_pin('a0000000-0000-4000-8000-0000000000e1', 'usher', '0004');

select is(
  (public.verify_staff_pin('a0000000-0000-4000-8000-0000000000e1', 'usher', '2222') ->> 'status'),
  'locked',
  'Setelah 5 percobaan salah, PIN staf dikunci sementara'
);

select ok(
  (select count(*) from public.staff_members
   where event_id = 'a0000000-0000-4000-8000-0000000000e1' and locked_until > now()) > 0,
  'Waktu kunci tersimpan di server, bukan di perangkat'
);

-- =========================================================================
-- 4. PENEGAKAN PERAN DI DATABASE (RINGKASAN)
-- =========================================================================
reset role;
update public.staff_members set failed_attempts = 0, locked_until = null;

select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad03'), true);
set local role authenticated;

select throws_ok(
  $$ select public.create_staff_member(
       'a0000000-0000-4000-8000-0000000000e1', 'Staf Ilegal', 'usher', '7777') $$,
  'P0001',
  null,
  'Meja Registrasi tidak dapat membuat staf'
);

select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad02'), true);
reset role;
set local role authenticated;

select throws_ok(
  $$ select public.reset_staff_pin('a0000000-0000-4000-8000-0000000000f2', '8888') $$,
  'P0001',
  null,
  'Usher tidak dapat mereset PIN staf lain'
);

reset role;
select * from finish();
rollback;
