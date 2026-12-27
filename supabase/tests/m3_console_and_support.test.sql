begin;
create extension if not exists pgtap with schema extensions;
select plan(43);

-- ---------------------------------------------------------------- helpers
-- Semua nilai yang dipakai berulang disimpan di GUC lokal, bukan tabel temp:
-- baris tabel temp dimiliki peran `postgres` dan tidak terbaca setelah
-- `set local role authenticated`.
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

-- Klaim akun bayangan Mode Dukungan (dibuat Edge Function dalam produksi).
create or replace function pg_temp.claims_support(
  p_sub uuid,
  p_superadmin uuid,
  p_tenant uuid,
  p_event uuid,
  p_session uuid,
  p_reason text
)
returns text
language sql
immutable
as $$
  select jsonb_build_object(
           'sub', p_sub::text,
           'role', 'authenticated',
           'aud', 'authenticated',
           'app_metadata', jsonb_build_object(
             'tenant_id', p_tenant,
             'event_id', p_event,
             'role', 'customer_admin',
             'staff_name', 'Dukungan',
             'support_session_id', p_session,
             'support_superadmin_id', p_superadmin,
             'support_reason', p_reason
           )
         )::text
$$;

-- Kunci data contoh (lihat supabase/seed.sql)
--   A admin : a0000000-0000-4000-8000-00000000ad01
--   A usher : a0000000-0000-4000-8000-00000000ad02
--   A regis : a0000000-0000-4000-8000-00000000ad03
--   B admin : b0000000-0000-4000-8000-00000000ad01
--   super   : c0000000-0000-4000-8000-00000000ad01
--   acara A : a0000000-0000-4000-8000-0000000000e1
--   acara B : b0000000-0000-4000-8000-0000000000e1

-- =========================================================================
-- 1. NON-SUPERADMIN DITOLAK SETIAP RPC KONSOL
-- =========================================================================
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad01'), true);
reset role;
set local role authenticated; -- customer_admin instansi A

select throws_ok(
  $$ select public.console_list_tenants() $$,
  'P0001', null,
  'Admin pelanggan ditolak membaca daftar seluruh instansi'
);

select throws_ok(
  $$ select public.console_create_tenant('Instansi Selundupan', 1, 30) $$,
  'P0001', null,
  'Admin pelanggan ditolak membuat instansi baru'
);

select throws_ok(
  $$ select public.console_support_start(
       'a0000000-0000-4000-8000-0000000000e1', 'Mencoba menyusup') $$,
  'P0001', null,
  'Admin pelanggan ditolak memulai Mode Dukungan'
);

select throws_ok(
  $$ select public.console_update_tenant(
       'a0000000-0000-4000-8000-000000000001', 99, now() + interval '5 years') $$,
  'P0001', null,
  'Admin pelanggan ditolak mengubah kuota instansinya sendiri'
);

select throws_ok(
  $$ select public.console_set_tenant_status(
       'a0000000-0000-4000-8000-000000000001', 'suspended') $$,
  'P0001', null,
  'Admin pelanggan ditolak menangguhkan instansi'
);

select is(
  (public.console_me() ->> 'is_superadmin')::boolean,
  false,
  'console_me melaporkan sesi admin pelanggan BUKAN superadmin'
);

-- Usher instansi A
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad02'), true);
reset role;
set local role authenticated;

select throws_ok(
  $$ select public.console_create_tenant('Instansi Usher', 1, 30) $$,
  'P0001', null,
  'Usher ditolak membuat instansi'
);

select throws_ok(
  $$ select public.console_set_module_flags(
       'a0000000-0000-4000-8000-0000000000e1', '{"tips": true}'::jsonb) $$,
  'P0001', null,
  'Usher ditolak mengubah modul acara dari konsol'
);

-- Meja Registrasi instansi A
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad03'), true);
reset role;
set local role authenticated;

select throws_ok(
  $$ select public.console_list_tenants() $$,
  'P0001', null,
  'Meja Registrasi ditolak membaca daftar instansi'
);

-- Admin instansi B mengakses instansi A
select set_config('request.jwt.claims', pg_temp.claims_for('b0000000-0000-4000-8000-00000000ad01'), true);
reset role;
set local role authenticated;

select throws_ok(
  $$ select public.console_update_tenant(
       'a0000000-0000-4000-8000-000000000001', 50, null) $$,
  'P0001', null,
  'Admin instansi B ditolak mengubah kuota instansi A'
);

-- Tanpa sesi sama sekali
select set_config('request.jwt.claims', '{}', true);
reset role;
set local role anon;

select throws_ok(
  $$ select public.console_list_tenants() $$,
  '42501', null,
  'Anon tidak memiliki hak eksekusi RPC konsol'
);

-- Tabel internal tidak dapat dibaca peran API mana pun
reset role;
set local role authenticated;

select throws_ok(
  $$ select * from public.superadmins $$,
  '42501', null,
  'Tabel superadmins tidak dapat dibaca sesi authenticated'
);

select throws_ok(
  $$ select * from public.support_sessions $$,
  '42501', null,
  'Tabel support_sessions tidak dapat dibaca sesi authenticated'
);

-- =========================================================================
-- 2. IDENTITAS SUPERADMIN
-- =========================================================================
reset role;
select set_config('request.jwt.claims', pg_temp.claims_for('c0000000-0000-4000-8000-00000000ad01'), true);
set local role authenticated;

select is(
  public.console_me() ->> 'email',
  'superadmin@pintu.local',
  'console_me mengembalikan identitas superadmin yang sedang masuk'
);

select is(
  (select count(*) from public.console_list_tenants()),
  2::bigint,
  'Superadmin melihat kedua instansi pelanggan'
);

-- =========================================================================
-- 3. MANAJEMEN INSTANSI: BUAT, KODE AKTIVASI, KUOTA, MODUL
-- =========================================================================
select set_config(
  't.c3',
  public.console_create_tenant('Instansi Konsol C', 3, 60)::text,
  true
);

select ok(
  (current_setting('t.c3')::jsonb ->> 'activation_code') ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$',
  'Pembuatan instansi mengembalikan kode lisensi ringkas 8 karakter (XXXX-XXXX)'
);

reset role;
select is(
  (select bool_and(code_hash ~ '^[0-9a-f]{64}$') and count(*) = 1
   from public.activation_codes
   where tenant_id = (current_setting('t.c3')::jsonb ->> 'tenant_id')::uuid),
  true,
  'Database hanya menyimpan hash SHA-256 kode aktivasi baru'
);

select set_config('request.jwt.claims', pg_temp.claims_for('c0000000-0000-4000-8000-00000000ad01'), true);
set local role authenticated;

select set_config(
  't.c4',
  public.console_issue_activation_code((current_setting('t.c3')::jsonb ->> 'tenant_id')::uuid, 14)::text,
  true
);

select ok(
  ((current_setting('t.c4')::jsonb ->> 'revoked_count')::int >= 1)
  and (current_setting('t.c4')::jsonb ->> 'activation_code') ~ '^[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}-[ABCDEFGHJKMNPQRSTUVWXYZ23456789]{4}$',
  'Menerbitkan kode baru mencabut kode lama yang belum terpakai dan memakai format XXXX-XXXX'
);

select is(
  public.console_revoke_activation_codes((current_setting('t.c3')::jsonb ->> 'tenant_id')::uuid),
  1,
  'Pencabutan kode menghapus tepat satu kode belum terpakai'
);

-- Tabel activation_codes memang tidak dapat dibaca peran authenticated;
-- pemeriksaan langsung dijalankan sebagai pemilik database.
reset role;
select is(
  (select count(*) from public.activation_codes
   where tenant_id = (current_setting('t.c3')::jsonb ->> 'tenant_id')::uuid),
  0::bigint,
  'Tidak ada kode aktivasi tersisa setelah dicabut'
);

select set_config('request.jwt.claims', pg_temp.claims_for('c0000000-0000-4000-8000-00000000ad01'), true);
set local role authenticated;

select is(
  public.console_set_tenant_status('b0000000-0000-4000-8000-000000000001', 'suspended') ->> 'status',
  'suspended',
  'Superadmin dapat menangguhkan instansi'
);

select is(
  (select (public.console_update_tenant(
             'b0000000-0000-4000-8000-000000000001', 4, now() + interval '90 days'))
          ->> 'max_events')::int,
  4,
  'Superadmin dapat mengubah kuota acara instansi'
);

select is(
  public.console_set_module_flags(
    'b0000000-0000-4000-8000-0000000000e1',
    '{"invitation": true, "album": true, "tips": false}'::jsonb
  ) -> 'module_flags' ->> 'album',
  'true',
  'Superadmin dapat mengaktifkan modul acara'
);

select throws_ok(
  $$ select public.console_set_module_flags(
       'b0000000-0000-4000-8000-0000000000e1', '{"pembayaran": true}'::jsonb) $$,
  'P0001', null,
  'Modul di luar invitation/album/tips ditolak'
);

select is(
  public.console_set_module_flags(
    'b0000000-0000-4000-8000-0000000000e1', '{"tips": true}'::jsonb
  ) -> 'module_flags',
  '{"invitation": false, "album": false, "tips": true}'::jsonb,
  'Modul yang tidak disebut dinormalkan menjadi nonaktif'
);

-- =========================================================================
-- 4. INSTANSI DITANGGUHKAN: BLOKIR AKSES, DATA TETAP UTUH
-- =========================================================================
reset role;
select set_config('request.jwt.claims', pg_temp.claims_for('b0000000-0000-4000-8000-00000000ad01'), true);
set local role authenticated; -- admin B (status suspended sejak bagian 3)

select is(
  (select count(*) from public.guests),
  0::bigint,
  'Admin instansi ditangguhkan tidak dapat membaca data acara (RLS)'
);

select throws_ok(
  $$ insert into public.events (tenant_id, name, type)
     values ('b0000000-0000-4000-8000-000000000001', 'Acara Saat Ditangguhkan', 'pernikahan') $$,
  'P0001', null,
  'Instansi ditangguhkan tidak dapat membuat acara baru'
);

reset role;
select is(
  (public.verify_staff_pin('b0000000-0000-4000-8000-0000000000e1', 'usher', '3333') ->> 'status'),
  'tenant_suspended',
  'Verifikasi PIN menolak login staf pada instansi ditangguhkan'
);

select ok(
  (select count(*) from public.guests
   where tenant_id = 'b0000000-0000-4000-8000-000000000001') > 0,
  'Penangguhan tidak menghapus data tamu (baris tetap utuh)'
);

select set_config('request.jwt.claims', pg_temp.claims_for('c0000000-0000-4000-8000-00000000ad01'), true);
reset role;
set local role authenticated; -- superadmin

select is(
  public.console_set_tenant_status('b0000000-0000-4000-8000-000000000001', 'active') ->> 'status',
  'active',
  'Superadmin dapat mengaktifkan kembali instansi'
);

-- =========================================================================
-- 5. MODE DUKUNGAN: MASUK, MUTASI, KELUAR — SEMUA TERCATAT
-- =========================================================================
-- Instansi A sengaja ditangguhkan agar terbukti Mode Dukungan dikecualikan.
reset role;
select set_config('request.jwt.claims', pg_temp.claims_for('c0000000-0000-4000-8000-00000000ad01'), true);
update public.tenants set status = 'suspended'
where id = 'a0000000-0000-4000-8000-000000000001';

select set_config(
  't.s1',
  public.console_support_start(
    'a0000000-0000-4000-8000-0000000000e1', 'Bantu perbaiki denah'
  )::text,
  true
);

select is(
  current_setting('t.s1')::jsonb ->> 'reason',
  'Bantu perbaiki denah',
  'Memulai Mode Dukungan menyimpan alasan yang diwajibkan'
);

select ok(
  (select superadmin_id = 'c0000000-0000-4000-8000-00000000ad01'
          and ended_at is null
          and btrim(reason) = 'Bantu perbaiki denah'
   from public.support_sessions
   where id = (current_setting('t.s1')::jsonb ->> 'session_id')::uuid),
  'Baris sesi dukungan mencatat superadmin, alasan, dan status terbuka'
);

-- Pemeriksaan tabel internal langsung dijalankan sebagai pemilik database.
reset role;
select is(
  (select count(*) from public.audit_logs
   where action = 'support_mode_start'
     and support_session_id = (current_setting('t.s1')::jsonb ->> 'session_id')::uuid
     and support_reason = 'Bantu perbaiki denah'),
  1::bigint,
  'Masuk Mode Dukungan tercatat di audit_logs beserta alasannya'
);

select is(
  (select actor_id from public.audit_logs
   where action = 'support_mode_start'
     and support_session_id = (current_setting('t.s1')::jsonb ->> 'session_id')::uuid),
  'c0000000-0000-4000-8000-00000000ad01'::uuid,
  'Catatan masuk Mode Dukungan memakai ID superadmin asli sebagai aktor'
);

-- Sesi bayangan: identitas berbeda, dibatasi baris support_sessions.
select set_config(
  'request.jwt.claims',
  pg_temp.claims_support(
    'c0000000-0000-4000-8000-00000000ff01',
    'c0000000-0000-4000-8000-00000000ad01',
    'a0000000-0000-4000-8000-000000000001',
    'a0000000-0000-4000-8000-0000000000e1',
    (current_setting('t.s1')::jsonb ->> 'session_id')::uuid,
    'Bantu perbaiki denah'
  ),
  true
);
reset role;
set local role authenticated;

select is(
  (select count(*) from public.guests),
  5::bigint,
  'Sesi dukungan dapat membaca data instansi yang sedang ditangguhkan'
);

select lives_ok(
  $$ update public.guests set note = 'Diperbaiki lewat Mode Dukungan'
     where id = 'a1000000-0000-4000-8000-000000000001' $$,
  'Mutasi data di Mode Dukungan diizinkan (dan akan diaudit)'
);

select is(
  (select count(*) from public.audit_logs
   where action = 'support_update'
     and actor_id = 'c0000000-0000-4000-8000-00000000ad01'
     and support_session_id = (current_setting('t.s1')::jsonb ->> 'session_id')::uuid
     and support_reason = 'Bantu perbaiki denah'
     and target_type = 'guests'),
  1::bigint,
  'Setiap mutasi Mode Dukungan tercatat dengan aktor superadmin & alasan'
);

reset role;
set local role authenticated;

-- Non-superadmin tidak dapat menutup sesi dukungan milik superadmin.
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad01'), true);
reset role;
set local role authenticated;

select throws_ok(
  format(
    'select public.console_support_end(%L::uuid)',
    current_setting('t.s1')::jsonb ->> 'session_id'
  ),
  'P0001', null,
  'Admin pelanggan ditolak menutup sesi dukungan aktif'
);

-- Superadmin menutup sesi.
select set_config('request.jwt.claims', pg_temp.claims_for('c0000000-0000-4000-8000-00000000ad01'), true);
reset role;
set local role authenticated;

select is(
  public.console_support_end((current_setting('t.s1')::jsonb ->> 'session_id')::uuid) ->> 'already_ended',
  'false',
  'Superadmin dapat menutup sesi dukungan'
);

reset role;
select is(
  (select count(*) from public.audit_logs
   where action = 'support_mode_exit'
     and support_session_id = (current_setting('t.s1')::jsonb ->> 'session_id')::uuid
     and support_reason = 'Bantu perbaiki denah'),
  1::bigint,
  'Keluar Mode Dukungan tercatat di audit_logs beserta alasannya'
);

-- Setelah ditutup, klaim bayangan yang sama kehilangan akses seketika.
select set_config(
  'request.jwt.claims',
  pg_temp.claims_support(
    'c0000000-0000-4000-8000-00000000ff01',
    'c0000000-0000-4000-8000-00000000ad01',
    'a0000000-0000-4000-8000-000000000001',
    'a0000000-0000-4000-8000-0000000000e1',
    (current_setting('t.s1')::jsonb ->> 'session_id')::uuid,
    'Bantu perbaiki denah'
  ),
  true
);
reset role;
set local role authenticated;

select is(
  (select count(*) from public.guests),
  0::bigint,
  'Sesi dukungan yang sudah ditutup tidak dapat membaca data lagi'
);

-- =========================================================================
-- 6. JEJAK AKSI TINGKAT INSTANSI
-- =========================================================================
select set_config('request.jwt.claims', pg_temp.claims_for('c0000000-0000-4000-8000-00000000ad01'), true);
reset role;
set local role authenticated;

select ok(
  (select count(*) from public.console_recent_activity(200)) >= 5,
  'Jejak aksi konsol (buat instansi, kode, penangguhan, dukungan) tercatat'
);

select ok(
  (select count(*) from public.console_list_support_sessions(50)) >= 1,
  'Daftar sesi dukungan tersedia untuk superadmin'
);

reset role;
select * from finish();
rollback;
