begin;
create extension if not exists pgtap with schema extensions;
select plan(20);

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

-- Satu meja acuan + posisi awalnya. Disimpan di variabel sesi, bukan tabel
-- sementara, karena peran `authenticated` tidak memiliki akses ke pg_temp.
select set_config('m5.probe_table', (
  select id::text from public.seat_tables
  where event_id = 'a0000000-0000-4000-8000-0000000000e1'
  order by name limit 1
), true);
select set_config('m5.probe_x', (
  select x::text from public.seat_tables
  where id = current_setting('m5.probe_table')::uuid
), true);
select set_config('m5.probe_chair', (
  select id::text from public.chairs
  where table_id = current_setting('m5.probe_table')::uuid
  order by label limit 1
), true);

-- =========================================================================
-- 1. USHER BIASA: pelacakan lantai boleh, geometri denah tidak
-- =========================================================================
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad02'), true);
reset role;
set local role authenticated; -- usher (bukan Usher Utama)

select ok(
  not public.can_edit_layout(),
  'Usher biasa tidak memegang izin tata letak'
);

select throws_ok(
  format('update public.seat_tables set x = x + 40 where id = %L', current_setting('m5.probe_table')),
  '42501',
  null,
  'Usher biasa diblokir menggeser meja (geometri)'
);

select throws_ok(
  format('update public.chairs set x = x + 40 where id = %L', current_setting('m5.probe_chair')),
  '42501',
  null,
  'Usher biasa diblokir menggeser kursi (geometri)'
);

select throws_ok(
  format('update public.seat_tables set rotation = coalesce(rotation, 0) + 15 where id = %L', current_setting('m5.probe_table')),
  '42501',
  null,
  'Usher biasa diblokir memutar meja'
);

select throws_ok(
  $$ insert into public.floor_blocks (tenant_id, event_id, label, element_type, kind)
     values ('a0000000-0000-4000-8000-000000000001',
             'a0000000-0000-4000-8000-0000000000e1', 'Panggung Sisipan', 'fasilitas', 'stage') $$,
  '42501',
  null,
  'Usher biasa diblokir menambah fasilitas denah'
);

select throws_ok(
  $$ insert into public.rooms (tenant_id, event_id, name, sort_order)
     values ('a0000000-0000-4000-8000-000000000001',
             'a0000000-0000-4000-8000-0000000000e1', 'Lantai Tambahan', 9) $$,
  '42501',
  null,
  'Usher biasa diblokir menambah ruangan'
);

select throws_ok(
  format('select public.apply_geometry(%L::jsonb)',
    jsonb_build_array(jsonb_build_object(
      'kind', 'table',
      'id', current_setting('m5.probe_table'),
      'x', 1, 'y', 1, 'width', 120, 'height', 120, 'rotation', 0
    ))::text),
  '42501',
  null,
  'apply_geometry menolak usher biasa dengan pesan peran'
);

select is(
  (select x from public.seat_tables where id = current_setting('m5.probe_table')::uuid),
  current_setting('m5.probe_x')::double precision,
  'Posisi meja tidak berubah setelah percobaan usher biasa'
);

-- Usher biasa TETAP dapat: mengubah status duduk, menempatkan tamu, dan
-- mengubah nama/kapasitas meja lewat layar Meja.
select lives_ok(
  format('select public.set_seated_state(%L, %L, 0)', current_setting('m5.probe_chair'), 'duduk'),
  'Usher biasa tetap dapat menandai status duduk'
);

select lives_ok(
  format('update public.seat_tables set name = name where id = %L', current_setting('m5.probe_table')),
  'Usher biasa tetap dapat mengubah atribut non-geometri meja'
);

select lives_ok(
  format(
    'select public.apply_seat_assignments(%L, %L::jsonb, %L, false)',
    'a1000000-0000-4000-8000-000000000005',
    jsonb_build_array(jsonb_build_object(
      'chair_id', (select c.id from public.chairs c
        where c.table_id = current_setting('m5.probe_table')::uuid
          and not exists (
            select 1 from public.chair_occupancy o
            where o.chair_id = c.id and o.slot_index = 0
          )
        order by c.label limit 1),
      'slot_index', 0,
      'seated_state', 'untracked'
    ))::text,
    current_setting('m5.probe_table')
  ),
  'Usher biasa tetap dapat menempatkan tamu ke kursi'
);

-- =========================================================================
-- 2. USHER UTAMA: boleh mengubah geometri, tetap bukan admin
-- =========================================================================
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad04'), true);
reset role;
set local role authenticated; -- usher utama

select ok(
  public.can_edit_layout(),
  'Usher Utama memegang izin tata letak'
);

select lives_ok(
  format('update public.seat_tables set x = x + 24 where id = %L', current_setting('m5.probe_table')),
  'Usher Utama boleh menggeser meja'
);

select lives_ok(
  format('select public.apply_geometry(%L::jsonb)',
    jsonb_build_array(jsonb_build_object(
      'kind', 'chair',
      'id', current_setting('m5.probe_chair'),
      'x', 300, 'y', 300, 'width', 28, 'height', 28, 'rotation', 0
    ))::text),
  'Usher Utama boleh menyimpan geometri kursi lewat apply_geometry'
);

select throws_ok(
  $$ insert into public.staff_members (tenant_id, event_id, name, role, pin_hash)
     values ('a0000000-0000-4000-8000-000000000001',
             'a0000000-0000-4000-8000-0000000000e1', 'Staf Liar', 'usher', 'x') $$,
  '42501',
  null,
  'Usher Utama tetap bukan admin: tidak boleh menambah staf'
);

-- =========================================================================
-- 3. ADMIN: selalu boleh, dan Usher Utama unik per acara
-- =========================================================================
select set_config('request.jwt.claims', pg_temp.claims_for('a0000000-0000-4000-8000-00000000ad01'), true);
reset role;
set local role authenticated; -- admin A

select lives_ok(
  format('update public.seat_tables set y = y + 8 where id = %L', current_setting('m5.probe_table')),
  'Admin boleh menggeser meja'
);

select lives_ok(
  $$ select public.create_staff_member(
       'a0000000-0000-4000-8000-0000000000e1', 'Usher Utama Kedua', 'usher', '987654', true) $$,
  'Admin dapat menetapkan Usher Utama baru'
);

select is(
  (select count(*) from public.staff_members
    where event_id = 'a0000000-0000-4000-8000-0000000000e1' and is_lead_usher),
  1::bigint,
  'Hanya satu Usher Utama yang tersisa per acara'
);

select throws_ok(
  $$ select public.create_staff_member(
       'a0000000-0000-4000-8000-0000000000e1', 'Registrasi Salah Tanda', 'registration', '987650', true) $$,
  'P0001',
  null,
  'Peran registrasi tidak dapat dijadikan Usher Utama'
);

-- =========================================================================
-- 4. KATEGORI BAWAAN PERNIKAHAN
-- =========================================================================
select is(
  (select array_agg(name order by sort_order)
     from public.guest_categories
    where event_id = 'a0000000-0000-4000-8000-0000000000e1'),
  array['Pihak Wanita', 'Pihak Pria'],
  'Acara pernikahan baru hanya mendapat kategori Pihak Wanita & Pihak Pria'
);

reset role;
select * from finish();
rollback;
