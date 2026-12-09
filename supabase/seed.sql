-- =============================================================================
-- Data contoh lokal untuk Milestone 1.
-- Dua instansi terpisah (masing-masing satu acara, tamu, meja, kursi, staf)
-- agar isolasi RLS dan tangga peran dapat diuji sebelum layar login M2 ada.
--
-- Akun (hanya untuk pengembangan lokal):
--   admin.a@pintu.local / RahasiaA123  -> Admin instansi A
--   usher.a@pintu.local / RahasiaA123  -> Usher instansi A
--   registrasi.a@pintu.local / RahasiaA123 -> Meja Registrasi instansi A
--   usherutama.a@pintu.local / RahasiaA123 -> Usher Utama instansi A
--   admin.b@pintu.local / RahasiaB123  -> Admin instansi B
--   usher.b@pintu.local / RahasiaB123  -> Usher instansi B
-- =============================================================================

truncate table
  public.audit_logs,
  public.chair_occupancy,
  public.arrivals,
  public.rundown_items,
  public.guests,
  public.chairs,
  public.seat_tables,
  public.floor_blocks,
  public.rooms,
  public.guest_categories,
  public.staff_members,
  public.events,
  public.tenants
cascade;

-- --------------------------------------------------------------- AKUN AUTH
create or replace function pg_temp.make_user(
  p_id uuid,
  p_email text,
  p_password text,
  p_app_meta jsonb
) returns uuid
language plpgsql
as $$
begin
  -- GoTrue membaca kolom token sebagai string; isi dengan '' (bukan NULL) agar
  -- admin API (updateUserById) tidak gagal saat memuat pengguna.
  insert into auth.users (
    id, instance_id, aud, role, email, encrypted_password,
    email_confirmed_at, raw_app_meta_data, raw_user_meta_data,
    created_at, updated_at,
    confirmation_token, recovery_token, email_change, email_change_token_new,
    email_change_token_current, phone_change, phone_change_token,
    reauthentication_token
  ) values (
    p_id, '00000000-0000-0000-0000-000000000000', 'authenticated', 'authenticated',
    p_email, extensions.crypt(p_password, extensions.gen_salt('bf')),
    now(), p_app_meta, '{}'::jsonb, now(), now(),
    '', '', '', '', '', '', '', ''
  )
  on conflict (id) do update
    set email = excluded.email,
        encrypted_password = excluded.encrypted_password,
        raw_app_meta_data = excluded.raw_app_meta_data,
        email_confirmed_at = now(),
        updated_at = now();

  insert into auth.identities (id, provider_id, user_id, identity_data, provider, created_at, updated_at)
  values (
    gen_random_uuid(), p_id, p_id,
    jsonb_build_object('sub', p_id::text, 'email', p_email, 'email_verified', true),
    'email', now(), now()
  )
  on conflict (provider_id, provider) do nothing;

  return p_id;
end;
$$;

-- ------------------------------------------------------------------ TENANT A
insert into public.tenants (id, name, status, max_events, valid_until)
values ('a0000000-0000-4000-8000-000000000001', 'Instansi Contoh A', 'active', 2, now() + interval '1 year');

insert into public.events (id, tenant_id, name, date, type, status)
values (
  'a0000000-0000-4000-8000-0000000000e1',
  'a0000000-0000-4000-8000-000000000001',
  'Resepsi Keluarga Aruna & Bagas',
  (current_date + 30)::date,
  'pernikahan',
  'aktif'
);

-- ------------------------------------------------------------------ TENANT B
insert into public.tenants (id, name, status, max_events, valid_until)
values ('b0000000-0000-4000-8000-000000000001', 'Instansi Contoh B', 'active', 1, now() + interval '1 year');

insert into public.events (id, tenant_id, name, date, type, status)
values (
  'b0000000-0000-4000-8000-0000000000e1',
  'b0000000-0000-4000-8000-000000000001',
  'Gathering Tahunan Divisi Operasional',
  (current_date + 14)::date,
  'acara_umum',
  'aktif'
);

-- ------------------------------------------------------------------- STAF A
select pg_temp.make_user(
  'a0000000-0000-4000-8000-00000000ad01',
  'admin.a@pintu.local',
  'RahasiaA123',
  jsonb_build_object('tenant_id', 'a0000000-0000-4000-8000-000000000001', 'role', 'customer_admin')
);

select pg_temp.make_user(
  'a0000000-0000-4000-8000-00000000ad02',
  'usher.a@pintu.local',
  'RahasiaA123',
  jsonb_build_object(
    'tenant_id', 'a0000000-0000-4000-8000-000000000001',
    'event_id', 'a0000000-0000-4000-8000-0000000000e1',
    'staff_id', 'a0000000-0000-4000-8000-0000000000f1',
    'role', 'usher'
  )
);

select pg_temp.make_user(
  'a0000000-0000-4000-8000-00000000ad03',
  'registrasi.a@pintu.local',
  'RahasiaA123',
  jsonb_build_object(
    'tenant_id', 'a0000000-0000-4000-8000-000000000001',
    'event_id', 'a0000000-0000-4000-8000-0000000000e1',
    'staff_id', 'a0000000-0000-4000-8000-0000000000f2',
    'role', 'registration'
  )
);

-- Akun auth untuk Usher Utama (klaim staff_id -> baris staf is_lead_usher).
select pg_temp.make_user(
  'a0000000-0000-4000-8000-00000000ad04',
  'usherutama.a@pintu.local',
  'RahasiaA123',
  jsonb_build_object(
    'tenant_id', 'a0000000-0000-4000-8000-000000000001',
    'event_id', 'a0000000-0000-4000-8000-0000000000e1',
    'staff_id', 'a0000000-0000-4000-8000-0000000000f3',
    'role', 'usher'
  )
);

-- ------------------------------------------------------------------- STAF B
select pg_temp.make_user(
  'b0000000-0000-4000-8000-00000000ad01',
  'admin.b@pintu.local',
  'RahasiaB123',
  jsonb_build_object('tenant_id', 'b0000000-0000-4000-8000-000000000001', 'role', 'customer_admin')
);

select pg_temp.make_user(
  'b0000000-0000-4000-8000-00000000ad02',
  'usher.b@pintu.local',
  'RahasiaB123',
  jsonb_build_object(
    'tenant_id', 'b0000000-0000-4000-8000-000000000001',
    'event_id', 'b0000000-0000-4000-8000-0000000000e1',
    'staff_id', 'b0000000-0000-4000-8000-0000000000f1',
    'role', 'usher'
  )
);

-- PIN contoh: Usher A = 2222, Registrasi A = 1111, Usher B = 3333,
-- Usher Utama A = 4444.
insert into public.staff_members (id, tenant_id, event_id, name, role, pin_hash, auth_user_id, is_lead_usher)
values
  ('a0000000-0000-4000-8000-0000000000f1', 'a0000000-0000-4000-8000-000000000001',
   'a0000000-0000-4000-8000-0000000000e1', 'Bima Usher', 'usher',
   extensions.crypt('2222', extensions.gen_salt('bf', 8)), null, false),
  ('a0000000-0000-4000-8000-0000000000f2', 'a0000000-0000-4000-8000-000000000001',
   'a0000000-0000-4000-8000-0000000000e1', 'Nadia Registrasi', 'registration',
   extensions.crypt('1111', extensions.gen_salt('bf', 8)), null, false),
  ('b0000000-0000-4000-8000-0000000000f1', 'b0000000-0000-4000-8000-000000000001',
   'b0000000-0000-4000-8000-0000000000e1', 'Sari Usher', 'usher',
   extensions.crypt('3333', extensions.gen_salt('bf', 8)), null, false),
  -- Usher Utama contoh untuk Tenant A (PIN 4444): satu-satunya yang boleh
  -- mengubah geometri denah selain admin.
  ('a0000000-0000-4000-8000-0000000000f3', 'a0000000-0000-4000-8000-000000000001',
   'a0000000-0000-4000-8000-0000000000e1', 'Yoga Usher Utama', 'usher',
   extensions.crypt('4444', extensions.gen_salt('bf', 8)), null, true);

-- ------------------------------------------------------- KURSUS & TAMU TENANT A
-- Kategori bawaan sudah dibuat otomatis oleh trigger seed_event_defaults.
do $$
declare
  v_tenant uuid := 'a0000000-0000-4000-8000-000000000001';
  v_event uuid := 'a0000000-0000-4000-8000-0000000000e1';
  v_room uuid;
  v_wanita uuid;
  v_pria uuid;
  v_lead uuid;
  v_table_vip uuid := 'a0000000-0000-4000-8000-0000000000c1';
  v_table_main uuid := 'a0000000-0000-4000-8000-0000000000c2';
  v_guest record;
  v_idx integer;
  v_counter integer := 0;
  v_table_loop uuid;
  v_seats integer;
  v_tx double precision;
  v_ty double precision;
  v_tw double precision;
  v_th double precision;
  v_tname text;
begin
  select id into v_room from public.rooms where event_id = v_event order by sort_order limit 1;
  select id into v_wanita from public.guest_categories where event_id = v_event and name = 'Pihak Wanita';
  select id into v_pria from public.guest_categories where event_id = v_event and name = 'Pihak Pria';

  insert into public.seat_tables (id, tenant_id, event_id, room_id, name, capacity, shape, x, y, width, height)
  values
    (v_table_vip, v_tenant, v_event, v_room, 'VIP A', 6, 'round', 160, 200, 132, 132),
    (v_table_main, v_tenant, v_event, v_room, 'Meja 1', 8, 'round', 420, 200, 152, 152);

  -- Kursi melingkar untuk setiap meja. Posisi dihitung dari keliling meja
  -- (bukan baris datar seperti data contoh lama) supaya denah awal sudah
  -- rapi begitu dibuka. Rumusnya sama dengan auto-layout aplikasi.
  for v_table_loop, v_seats in
    select * from (values (v_table_vip, 6), (v_table_main, 8)) as t(table_id, seats)
  loop
    select st.x, st.y, st.width, st.height, st.name
      into v_tx, v_ty, v_tw, v_th, v_tname
    from public.seat_tables st where st.id = v_table_loop;

    declare
      v_ccx double precision := v_tx + v_tw / 2;
      v_ccy double precision := v_ty + v_th / 2;
      v_rx double precision := v_tw / 2 + 14 + 14;  -- radius + celah + setengah kursi
      v_ry double precision := v_th / 2 + 14 + 14;
      v_angle double precision;
    begin
      for v_idx in 1..v_seats loop
        v_angle := -pi() / 2 + (2 * pi() * (v_idx - 1)) / v_seats;
        insert into public.chairs (
          tenant_id, event_id, room_id, table_id, label, kind, seat_count,
          x, y, width, height, rotation
        ) values (
          v_tenant, v_event, v_room, v_table_loop,
          v_tname || '-' || v_idx,
          'single', 1,
          round((v_ccx + v_rx * cos(v_angle) - 14) * 10) / 10,
          round((v_ccy + v_ry * sin(v_angle) - 14) * 10) / 10,
          28, 28,
          round((degrees(v_angle) + 90)::numeric, 1)
        );
      end loop;
    end;
  end loop;

  -- Area tempat duduk
  insert into public.floor_blocks (tenant_id, event_id, room_id, label, element_type, kind, x, y, width, height)
  values (v_tenant, v_event, v_room, 'Zona Keluarga', 'area', 'label', 96, 96, 240, 48);

  -- Tamu + penempatan kursi (melewati fungsi agar seed tidak butuh sesi staf).
  -- Kategori mengikuti bawaan M5: Pihak Wanita & Pihak Pria.
  for v_guest in
    select * from (values
      ('Bpk.', 'Hendra Wijaya', 2, v_pria, v_table_vip),
      ('Ibu', 'Ratna Kusumawati', 2, v_wanita, v_table_vip),
      ('Bpk./Ibu', 'Slamet Riyadi', 3, v_pria, v_table_main),
      ('Sdr.', 'Rizky Pratama', 1, v_pria, v_table_main),
      ('Ibu', 'Dewi Lestari', 2, v_wanita, null)
    ) as g(title, name, people, category_id, table_id)
  loop
    v_counter := v_counter + 1;
    insert into public.guests (
      id, tenant_id, event_id, title, name, people_invited, category_id, table_id
    ) values (
      ('a1000000-0000-4000-8000-0000000000' || lpad(v_counter::text, 2, '0'))::uuid,
      v_tenant, v_event, v_guest.title, v_guest.name, v_guest.people, v_guest.category_id, v_guest.table_id
    );

    if v_guest.table_id is not null then
      for v_idx in 1..v_guest.people
      loop
        insert into public.chair_occupancy (
          tenant_id, event_id, chair_id, slot_index, guest_id, seated_state
        )
        select
          v_tenant, v_event, c.id, 0,
          ('a1000000-0000-4000-8000-0000000000' || lpad(v_counter::text, 2, '0'))::uuid,
          'untracked'
        from public.chairs c
        where c.table_id = v_guest.table_id
          and not exists (select 1 from public.chair_occupancy o where o.chair_id = c.id)
        order by c.label
        limit 1;
      end loop;
    end if;
  end loop;

  insert into public.rundown_items (
    tenant_id, event_id, start_time, end_time, title, pic, location, role_target, notes, sort_order
  ) values
    (v_tenant, v_event, '17:45', '18:30', 'Pembukaan Meja Registrasi', 'Tim Registrasi', 'Pintu Masuk', 'registration', 'Mulai pencatatan kehadiran tamu.', 0),
    (v_tenant, v_event, '18:30', '18:50', 'Kirab Pengantin', 'MC & Usher', 'Pelaminan', 'usher', 'Sterilkan jalur tengah.', 1),
    (v_tenant, v_event, '19:10', '19:45', 'Pembukaan Prasmanan', 'Katering & Usher', 'Prasmanan', 'semua', 'Persilakan meja VIP lebih dulu.', 2);
end $$;

-- ------------------------------------------------------- KURSUS & TAMU TENANT B
do $$
declare
  v_tenant uuid := 'b0000000-0000-4000-8000-000000000001';
  v_event uuid := 'b0000000-0000-4000-8000-0000000000e1';
  v_room uuid;
  v_cat uuid;
  v_table uuid := 'b0000000-0000-4000-8000-0000000000c1';
  v_idx integer;
  v_guest uuid;
begin
  select id into v_room from public.rooms where event_id = v_event order by sort_order limit 1;
  select id into v_cat from public.guest_categories where event_id = v_event order by sort_order limit 1;

  insert into public.seat_tables (id, tenant_id, event_id, room_id, name, capacity, shape, x, y, width, height)
  values (v_table, v_tenant, v_event, v_room, 'Meja Operasional', 6, 'long', 200, 220, 260, 76);

  for v_idx in 1..6 loop
    insert into public.chairs (tenant_id, event_id, room_id, table_id, label, x, y)
    values (v_tenant, v_event, v_room, v_table, 'Meja Operasional-' || v_idx, 120 + v_idx * 40, 340);
  end loop;

  insert into public.guests (id, tenant_id, event_id, name, people_invited, category_id, table_id)
  values ('b0000000-0000-4000-8000-000000000001', v_tenant, v_event, 'Peserta Gathering B', 4, v_cat, v_table);
end $$;

-- --------------------------------------------------------------- KODE AKTIVASI
-- Contoh kode untuk pengujian lokal: "PINTU-DEMO-AKTIVASI-2026"
-- (disimpan sebagai hash SHA-256; layar onboarding hanya menerima teks mentahnya).
insert into public.activation_codes (id, tenant_id, code_hash, label, max_redemptions, expires_at)
values (
  'a0000000-0000-4000-8000-0000000000ac',
  'a0000000-0000-4000-8000-000000000001',
  encode(extensions.digest('PINTUDEMOAKTIVASI2026', 'sha256'), 'hex'),
  'Kode demo lokal',
  3,
  now() + interval '30 days'
);

-- --------------------------------------------------------- SUPERADMIN (M3)
-- Akun internal untuk Konsol Developer. Tabel `superadmins` tidak dapat
-- ditulis klien; baris ini hanya dibuat lewat seed lokal atau CLI.
--
--   superadmin@pintu.local / SuperadminPintu2026  -> Konsol Developer (#/console)
insert into public.superadmins (auth_user_id, email, name, active, note)
select
  pg_temp.make_user(
    'c0000000-0000-4000-8000-00000000ad01',
    'superadmin@pintu.local',
    'SuperadminPintu2026',
    jsonb_build_object('role', 'superadmin')
  ),
  'superadmin@pintu.local',
  'Rani Superadmin',
  true,
  'Akun internal lokal untuk pengujian Konsol Developer.'
on conflict (auth_user_id) do update
  set email = excluded.email,
      name = excluded.name,
      active = true,
      note = excluded.note;

