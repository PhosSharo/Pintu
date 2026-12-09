-- =============================================================================
-- Milestone 5: Usher Utama (penjaga tata letak) & kategori bawaan yang bersih
--
-- Dua aturan bisnis yang ditegakkan di database, bukan hanya di tampilan:
--   1. Geometri denah (posisi, ukuran, rotasi, fasilitas, ruangan) hanya boleh
--      diubah oleh `customer_admin` dan `Usher Utama` (`is_lead_usher`).
--      Usher biasa tetap memegang penuh pelacakan lantai: menempatkan tamu,
--      memindahkan kursi, check-in, dan status duduk (Belum Duduk / Sudah Duduk
--      / Pergi). Meja & kapasitas juga tetap dapat dikelola lewat layar Meja.
--   2. Acara pernikahan baru hanya dimulai dengan dua kategori yang jelas —
--      `Pihak Wanita` dan `Pihak Pria` — bukan tiga kategori bertumpuk yang
--      membuat staf bingung saat memindai daftar tamu.
-- =============================================================================

-- ------------------------------------------------------------- USHER UTAMA
alter table public.staff_members
  add column if not exists is_lead_usher boolean not null default false;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'staff_members_lead_usher_only'
  ) then
    alter table public.staff_members
      add constraint staff_members_lead_usher_only
      check (not is_lead_usher or role = 'usher');
  end if;
end $$;

-- Hanya satu Usher Utama per acara: penjaga tunggal tata letak, sehingga dua
-- petugas tidak pernah menggeser meja yang sama secara bersamaan.
create index if not exists staff_members_lead_idx
  on public.staff_members (event_id)
  where is_lead_usher;

create or replace function public.enforce_single_lead_usher()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if coalesce(new.is_lead_usher, false) then
    update public.staff_members
    set is_lead_usher = false
    where event_id = new.event_id
      and id <> new.id
      and is_lead_usher;
  end if;
  return new;
end;
$$;

drop trigger if exists staff_members_single_lead on public.staff_members;
create trigger staff_members_single_lead
  before insert or update of is_lead_usher on public.staff_members
  for each row execute function public.enforce_single_lead_usher();

-- ------------------------------------------------------- PREDIKAT IZIN DENAH
-- `security definer` diperlukan: daftar staf hanya terbaca admin, sedangkan
-- Usher Utama harus dapat membuktikan statusnya sendiri tanpa membuka tabel.
create or replace function public.is_lead_usher()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1
    from public.staff_members s
    where s.id = public.jwt_staff_id()
      and s.active
      and s.is_lead_usher
  )
$$;

create or replace function public.can_edit_layout()
returns boolean
language sql
stable
as $$
  select public.jwt_role() = 'customer_admin' or public.is_lead_usher()
$$;

grant execute on function public.is_lead_usher() to authenticated;
grant execute on function public.can_edit_layout() to authenticated;

-- ------------------------------------------------------------ GEOMETRI DENAH
-- Geser/ukuran/rotasi tidak boleh berubah kecuali oleh Usher Utama / admin.
-- Nama, kapasitas, dan label tetap dapat diubah agar layar Meja tetap utuh.
create or replace function public.guard_layout_geometry()
returns trigger
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
begin
  if public.can_edit_layout() then
    return new;
  end if;

  if tg_op = 'UPDATE' and (
        new.x is distinct from old.x
     or new.y is distinct from old.y
     or new.width is distinct from old.width
     or new.height is distinct from old.height
     or new.rotation is distinct from old.rotation
  ) then
    raise exception 'Hanya Usher Utama yang dapat mengubah tata letak denah.'
      using errcode = '42501';
  end if;

  return new;
end;
$$;

drop trigger if exists seat_tables_guard_geometry on public.seat_tables;
create trigger seat_tables_guard_geometry
  before update on public.seat_tables
  for each row execute function public.guard_layout_geometry();

drop trigger if exists chairs_guard_geometry on public.chairs;
create trigger chairs_guard_geometry
  before update on public.chairs
  for each row execute function public.guard_layout_geometry();

-- --------------------------------------------------- FASILITAS & RUANGAN
-- Kedua tabel ini murni tata letak (tidak dipakai layar Meja/Pintu), jadi
-- seluruh penulisannya dijaga oleh predikat yang sama.
do $$
declare
  spec record;
begin
  for spec in
    select * from (values ('floor_blocks'), ('rooms')) as t(tbl)
  loop
    execute format('drop policy if exists %I_insert on public.%I', spec.tbl, spec.tbl);
    execute format('drop policy if exists %I_update on public.%I', spec.tbl, spec.tbl);
    execute format('drop policy if exists %I_delete on public.%I', spec.tbl, spec.tbl);

    execute format(
      'create policy %I_insert on public.%I for insert to authenticated
         with check (public.can_access_event(event_id) and public.can_edit_layout())',
      spec.tbl, spec.tbl
    );
    execute format(
      'create policy %I_update on public.%I for update to authenticated
         using (public.can_access_event(event_id) and public.can_edit_layout())
         with check (public.can_access_event(event_id) and public.can_edit_layout())',
      spec.tbl, spec.tbl
    );
    execute format(
      'create policy %I_delete on public.%I for delete to authenticated
         using (public.can_access_event(event_id) and public.can_edit_layout())',
      spec.tbl, spec.tbl
    );
  end loop;
end $$;

-- `apply_geometry` ditegakkan ulang di fungsi agar pesannya jelas (bukan
-- sekadar "row-level security").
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
  if not public.can_edit_layout() then
    raise exception 'Hanya Usher Utama yang dapat mengubah tata letak denah.' using errcode = '42501';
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

-- ------------------------------------------------------------ KATEGORI BAWAAN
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
    -- Dua kategori yang benar-benar dipakai di lapangan. Admin tetap bebas
    -- menambah VIP, Keluarga, atau kategori lain dari panel admin.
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

  return new;
end;
$$;

-- ---------------------------------------------------- RPC STAF: USHER UTAMA
-- Tanda tangan lama dihapus agar PostgREST tidak menemukan dua kandidat.
drop function if exists public.create_staff_member(uuid, text, public.staff_role, text);

create or replace function public.create_staff_member(
  p_event_id uuid,
  p_name text,
  p_role public.staff_role,
  p_pin text,
  p_is_lead_usher boolean default false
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
  v_lead boolean := coalesce(p_is_lead_usher, false);
begin
  if not public.is_tenant_admin() then
    raise exception 'Hanya admin yang dapat mengelola staf.' using errcode = 'P0001';
  end if;
  if p_role not in ('registration', 'usher') then
    raise exception 'Peran staf tidak valid.' using errcode = 'P0001';
  end if;
  if v_lead and p_role <> 'usher' then
    raise exception 'Hanya peran Usher yang dapat menjadi Usher Utama.' using errcode = 'P0001';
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

  if exists (
    select 1 from public.staff_members s
    where s.event_id = p_event_id
      and s.active
      and extensions.crypt(p_pin, s.pin_hash) = s.pin_hash
  ) then
    raise exception 'PIN tersebut sudah dipakai staf lain di acara ini. Setiap staf harus memakai PIN unik.'
      using errcode = 'P0001';
  end if;

  insert into public.staff_members (tenant_id, event_id, name, role, pin_hash, is_lead_usher)
  values (v_event.tenant_id, p_event_id, btrim(p_name), p_role, v_hash, v_lead)
  returning id into v_id;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_role, action, target_type, target_id, summary)
  values (v_event.tenant_id, p_event_id, auth.uid(), public.jwt_role(), 'add_staff', 'staff', v_id,
          format('Menambah staf %s (%s%s)', btrim(p_name), p_role,
                 case when v_lead then ', Usher Utama' else '' end));

  return jsonb_build_object('id', v_id);
end;
$$;

grant execute on function public.create_staff_member(uuid, text, public.staff_role, text, boolean) to authenticated;
