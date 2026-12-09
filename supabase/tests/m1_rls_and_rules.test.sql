begin;
create extension if not exists pgtap with schema extensions;
select plan(31);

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
-- 1. ISOLASI TENANT
-- =========================================================================
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad01'), true);
reset role;
set local role authenticated;

select is(
  (select count(*) from public.guests where tenant_id = 'b0000000-0000-4000-8000-000000000001'),
  0::bigint,
  'Admin A tidak dapat membaca tamu Tenant B'
);

select is(
  (select count(*) from public.seat_tables where tenant_id = 'b0000000-0000-4000-8000-000000000001'),
  0::bigint,
  'Admin A tidak dapat membaca meja Tenant B'
);

select is(
  (select count(*) from public.chairs where tenant_id = 'b0000000-0000-4000-8000-000000000001'),
  0::bigint,
  'Admin A tidak dapat membaca kursi Tenant B'
);

select is(
  (select count(*) from public.staff_members where tenant_id = 'b0000000-0000-4000-8000-000000000001'),
  0::bigint,
  'Admin A tidak dapat membaca staf Tenant B'
);

select is(
  (select count(*) from public.events where tenant_id = 'b0000000-0000-4000-8000-000000000001'),
  0::bigint,
  'Admin A tidak dapat membaca acara Tenant B'
);

-- Upaya tulis lintas tenant harus tertolak RLS
select throws_ok(
  $$ insert into public.guests (tenant_id, event_id, name, people_invited)
     values ('b0000000-0000-4000-8000-000000000001',
             'b0000000-0000-4000-8000-0000000000e1', 'Penyusup', 1) $$,
  '42501',
  null,
  'Admin A diblokir menulis tamu ke Tenant B (RLS)'
);

select is(
  (select count(*) from public.guests where name = 'Penyusup'),
  0::bigint,
  'Tidak ada tamu penyusup yang tersimpan'
);

select is(
  (select count(*) from public.guests),
  (select count(*) from public.guests where tenant_id = 'a0000000-0000-4000-8000-000000000001'),
  'Seluruh baris tamu yang terbaca milik tenant sendiri'
);

select is(
  (select count(*) from public.tenants),
  1::bigint,
  'Admin hanya melihat instansinya sendiri pada tabel tenants'
);

-- ---------------------------------------------------------- tenant yang lain
select set_config('request.jwt.claims', pg_temp.claims_for('b0000000-0000-4000-8000-00000000ad01'), true);
reset role;
set local role authenticated;

select is(
  (select count(*) from public.guests where tenant_id = 'a0000000-0000-4000-8000-000000000001'),
  0::bigint,
  'Admin B tidak dapat membaca tamu Tenant A'
);

select is(
  (select count(*) from public.guests where tenant_id = 'b0000000-0000-4000-8000-000000000001'),
  1::bigint,
  'Admin B hanya melihat tamunya sendiri'
);

-- =========================================================================
-- 2. TANGGA PERAN
-- =========================================================================
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad03'), true);
reset role;
set local role authenticated; -- registration

select throws_ok(
  $$ insert into public.seat_tables (tenant_id, event_id, name, capacity)
     values ('a0000000-0000-4000-8000-000000000001',
             'a0000000-0000-4000-8000-0000000000e1', 'Meja Registrasi', 4) $$,
  '42501',
  null,
  'Registration diblokir membuat meja (butuh usher)'
);

select throws_ok(
  $$ insert into public.staff_members (tenant_id, event_id, name, role, pin_hash)
     values ('a0000000-0000-4000-8000-000000000001',
             'a0000000-0000-4000-8000-0000000000e1', 'Staf Baru', 'usher', 'x') $$,
  '42501',
  null,
  'Registration diblokir menambah staf (butuh customer_admin)'
);

select ok(
  (select count(*) from public.guests) > 0,
  'Registration tetap dapat membaca tamu'
);

select ok(
  (select count(*) from public.staff_members) = 0,
  'Registration tidak dapat membaca daftar staf'
);

-- ------------------------------------------------------------ usher
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad02'), true);
reset role;
set local role authenticated; -- usher

select lives_ok(
  $$ insert into public.seat_tables (tenant_id, event_id, name, capacity)
     values ('a0000000-0000-4000-8000-000000000001',
             'a0000000-0000-4000-8000-0000000000e1', 'Meja Usher', 4) $$,
  'Usher diizinkan membuat meja'
);

select throws_ok(
  $$ insert into public.staff_members (tenant_id, event_id, name, role, pin_hash)
     values ('a0000000-0000-4000-8000-000000000001',
             'a0000000-0000-4000-8000-0000000000e1', 'Staf Usher', 'usher', 'y') $$,
  '42501',
  null,
  'Usher diblokir menambah staf'
);

select throws_ok(
  $$ update public.events set name = 'Diubah Usher'
     where id = 'a0000000-0000-4000-8000-0000000000e1' $$,
  'P0001',
  null,
  'Usher diblokir mengubah konfigurasi acara'
);

select lives_ok(
  $$ update public.events set seated_tracking_enabled = true
     where id = 'a0000000-0000-4000-8000-0000000000e1' $$,
  'Usher diizinkan mengaktifkan pelacakan duduk'
);

-- =========================================================================
-- 3. INTEGRITAS KURSI & CHECK-IN
-- =========================================================================
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad02'), true);
reset role;
set local role authenticated; -- usher

-- Kursi yang sudah terisi di seed: "VIP A-1"
select throws_ok(
  $$ select public.apply_seat_assignments(
       'a1000000-0000-4000-8000-000000000005',
       jsonb_build_array(jsonb_build_object(
         'chair_id', (select id from public.chairs where label = 'VIP A-1'),
         'slot_index', 0
       )),
       (select id from public.seat_tables where name = 'VIP A'),
       true) $$,
  'P0001',
  'KURSI_TERISI',
  'Konflik kursi mengembalikan kode KURSI_TERISI (kursi sudah terisi)'
);

-- Check-in pertama sukses
select is(
  (select public.check_in_guest('a1000000-0000-4000-8000-000000000005', 2)) ->> 'status',
  'checked_in',
  'Check-in pertama berhasil'
);

-- Check-in kedua tidak menimpa yang pertama
select is(
  (select public.check_in_guest('a1000000-0000-4000-8000-000000000005', 5)) ->> 'status',
  'already_checked_in',
  'Check-in kedua tidak menimpa data pertama (first-write-wins)'
);

select is(
  (select public.check_in_guest('a1000000-0000-4000-8000-000000000005', 5)) ->> 'people',
  '2',
  'Jumlah orang pada check-in pertama dipertahankan'
);

select ok(
  (select (public.check_in_guest('a1000000-0000-4000-8000-000000000005', 5)) ->> 'confirmed_by') <> '',
  'Respons menyertakan siapa yang mengonfirmasi'
);

-- =========================================================================
-- 4. KUOTA & MASA BERLAKU
-- =========================================================================
select set_config('request.jwt.claims', pg_temp.claims_for('b0000000-0000-4000-8000-00000000ad01'), true);
reset role;
set local role authenticated; -- admin B (max_events = 1)

select throws_ok(
  $$ insert into public.events (tenant_id, name, type)
     values ('b0000000-0000-4000-8000-000000000001', 'Acara Kedua', 'pernikahan') $$,
  'P0001',
  null,
  'Pembuatan acara melebihi max_events ditolak'
);

-- Kuota tetap menghitung acara yang diarsipkan
update public.events set status = 'arsip'
where id = 'b0000000-0000-4000-8000-0000000000e1';

select throws_ok(
  $$ insert into public.events (tenant_id, name, type)
     values ('b0000000-0000-4000-8000-000000000001', 'Acara Ketiga', 'acara_umum') $$,
  'P0001',
  null,
  'Acara yang diarsipkan tetap dihitung dalam kuota'
);

-- Masa berlaku habis: pembuatan acara diblokir, operasional tetap jalan
update public.tenants
set max_events = 5, valid_until = now() - interval '1 day'
where id = 'b0000000-0000-4000-8000-000000000001';

select throws_ok(
  $$ insert into public.events (tenant_id, name, type)
     values ('b0000000-0000-4000-8000-000000000001', 'Acara Kedaluwarsa', 'pernikahan') $$,
  'P0001',
  null,
  'valid_until yang lewat memblokir pembuatan acara baru'
);

select set_config('request.jwt.claims', pg_temp.claims_for('b0000000-0000-4000-8000-00000000ad02'), true);
reset role;
set local role authenticated; -- usher B

select is(
  (select public.check_in_guest('b0000000-0000-4000-8000-000000000001', 4)) ->> 'status',
  'checked_in',
  'Check-in tetap berjalan walau valid_until telah lewat'
);

select lives_ok(
  $$ insert into public.guests (tenant_id, event_id, name, people_invited, attendance_status, is_walk_in)
     values ('b0000000-0000-4000-8000-000000000001',
             'b0000000-0000-4000-8000-0000000000e1', 'Walk-in Malam', 1, 'hadir', true) $$,
  'Walk-in tetap diizinkan walau valid_until telah lewat'
);

-- =========================================================================
-- 5. KATEGORI TAMU
-- =========================================================================
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad01'), true);
reset role;
set local role authenticated; -- admin A

select throws_ok(
  $$ insert into public.guest_categories (tenant_id, event_id, name, color)
     values ('a0000000-0000-4000-8000-000000000001',
             'a0000000-0000-4000-8000-0000000000e1', 'Merah Terlarang', '#DC2626') $$,
  '23514',
  null,
  'Warna merah ditolak sebagai warna kategori'
);

select throws_ok(
  $$ delete from public.guest_categories
     where event_id = 'a0000000-0000-4000-8000-0000000000e1' and name = 'Pihak Wanita' $$,
  'P0001',
  null,
  'Kategori yang masih dipakai tamu tidak boleh dihapus'
);

reset role;
select * from finish();
rollback;
