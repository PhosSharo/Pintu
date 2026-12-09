-- =============================================================================
-- Tipe tamu: dimensi wajib yang terpisah dari kategori relasi.
--
-- Kategori (`guest_categories`) menjawab "tamu pihak siapa" — Pihak Wanita,
-- Pihak Pria, Alumni. Tipe tamu menjawab "seberapa penting kursinya" — VIP,
-- Reguler, Umum. Klien meminta keduanya tampil berdampingan, jadi tipe tidak
-- boleh menumpang kolom `is_vip` pada kategori.
--
-- Setiap acara lahir dengan tiga tipe bawaan (VIP, Reguler, Umum); admin bebas
-- mengganti nama, warna, urutan, dan tipe bawaannya. `guests.tier_id` wajib
-- terisi: trigger mengisinya dengan tipe bawaan acara bila klien belum memilih,
-- lalu NOT NULL menjaga agar tidak ada tamu tanpa tipe.
-- =============================================================================

create table if not exists public.guest_tiers (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  name text not null check (length(btrim(name)) between 1 and 40),
  color text not null default '#334155',
  sort_order integer not null default 0,
  /** Tipe yang dipakai sebagai pilihan awal di formulir tamu & walk-in. */
  is_default boolean not null default false,
  /** Tipe yang mendapat penekanan visual (bawaan: VIP). */
  is_priority boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint guest_tiers_color_allowed check (public.is_allowed_category_color(color))
);

create unique index if not exists guest_tiers_unique_name
  on public.guest_tiers (event_id, lower(btrim(name)));
create index if not exists guest_tiers_event_idx
  on public.guest_tiers (event_id, sort_order);
-- Hanya satu tipe bawaan per acara.
create unique index if not exists guest_tiers_unique_default
  on public.guest_tiers (event_id)
  where is_default;

-- Memindahkan status bawaan: menyalakan satu tipe mematikan yang lain.
create or replace function public.enforce_single_default_tier()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if new.is_default then
    update public.guest_tiers
       set is_default = false
     where event_id = new.event_id
       and id <> new.id
       and is_default;
  end if;
  return new;
end;
$$;

drop trigger if exists guest_tiers_single_default on public.guest_tiers;
create trigger guest_tiers_single_default
  before insert or update on public.guest_tiers
  for each row execute function public.enforce_single_default_tier();

-- Tipe terakhir tidak boleh hilang: setiap tamu wajib punya tipe.
create or replace function public.guard_tier_delete()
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
  from public.guest_tiers
  where event_id = old.event_id and id <> old.id;

  if v_remaining = 0 then
    raise exception 'Minimal harus ada satu tipe tamu.' using errcode = 'P0001';
  end if;

  select count(*) into v_used from public.guests where tier_id = old.id;
  if v_used > 0 then
    raise exception 'Tipe masih dipakai % tamu. Pindahkan tamu terlebih dahulu.', v_used using errcode = 'P0001';
  end if;

  return old;
end;
$$;

drop trigger if exists guest_tiers_guard_delete on public.guest_tiers;
create trigger guest_tiers_guard_delete
  before delete on public.guest_tiers
  for each row execute function public.guard_tier_delete();

-- ------------------------------------------------------------------ SEEDING

/**
 * Pastikan satu acara punya tiga tipe bawaan. Idempoten: aman dipanggil saat
 * pembuatan acara maupun saat migrasi acara lama.
 */
create or replace function public.seed_guest_tiers(p_tenant uuid, p_event uuid)
returns void
language plpgsql
security definer
set search_path = public, pg_temp
as $$
begin
  if exists (select 1 from public.guest_tiers where event_id = p_event) then
    return;
  end if;

  insert into public.guest_tiers (tenant_id, event_id, name, color, sort_order, is_default, is_priority) values
    (p_tenant, p_event, 'VIP', '#6B4E9B', 0, false, true),
    (p_tenant, p_event, 'Reguler', '#1F5E8C', 1, false, false),
    (p_tenant, p_event, 'Umum', '#334155', 2, true, false);
end;
$$;

-- Acara baru: tipe ikut disiapkan bersama kategori, ruangan, dan pelaminan.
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

  perform public.seed_guest_tiers(new.tenant_id, new.id);

  return new;
end;
$$;

-- Acara lama: beri tiga tipe bawaan sebelum kolom tamu diisi.
do $$
declare
  e record;
begin
  for e in select id, tenant_id from public.events loop
    perform public.seed_guest_tiers(e.tenant_id, e.id);
  end loop;
end $$;

-- --------------------------------------------------------- KOLOM TAMU WAJIB
alter table public.guests
  add column if not exists tier_id uuid references public.guest_tiers(id) on delete set null;

create index if not exists guests_tier_idx on public.guests (tier_id);

/**
 * Isi tipe bawaan acara bila klien tidak memilih. Formulir dan walk-in tetap
 * mengirim pilihan eksplisit; trigger ini penjaga terakhir agar tidak pernah
 * ada tamu tanpa tipe (impor CSV lama, klien versi sebelumnya, dsb.).
 */
create or replace function public.fill_guest_tier()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tier uuid;
begin
  if new.tier_id is null then
    select t.id into v_tier
    from public.guest_tiers t
    where t.event_id = new.event_id
    order by t.is_default desc, t.sort_order, t.name
    limit 1;

    if v_tier is null then
      raise exception 'Tipe tamu belum disiapkan untuk acara ini.' using errcode = 'P0001';
    end if;
    new.tier_id := v_tier;
  end if;
  return new;
end;
$$;

drop trigger if exists guests_fill_tier on public.guests;
create trigger guests_fill_tier
  before insert or update on public.guests
  for each row execute function public.fill_guest_tier();

-- Backfill lalu kunci: setiap tamu wajib bertipe.
update public.guests g
   set tier_id = t.id
  from public.guest_tiers t
 where g.tier_id is null
   and t.event_id = g.event_id
   and t.is_default;

update public.guests g
   set tier_id = t.id
  from public.guest_tiers t
 where g.tier_id is null
   and t.event_id = g.event_id
   and t.id = (
     select t2.id from public.guest_tiers t2
      where t2.event_id = g.event_id
      order by t2.sort_order, t2.name
      limit 1
   );

alter table public.guests alter column tier_id set not null;

-- ------------------------------------------------------- TRIGGER & REALTIME
do $$
declare t text;
begin
  foreach t in array array['guest_tiers']
  loop
    execute format('drop trigger if exists %I_touch on public.%I', t, t);
    execute format(
      'create trigger %I_touch before update on public.%I
         for each row execute function public.touch_updated_at()', t, t
    );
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

alter table public.guest_tiers enable row level security;

-- Pola yang sama dengan `guest_categories`: semua peran membaca, hanya admin menulis.
do $$
declare
  v_tbl text := 'guest_tiers';
  v_read text := 'registration';
  v_write text := 'customer_admin';
begin
  execute format('drop policy if exists %I_select on public.%I', v_tbl, v_tbl);
  execute format(
    'create policy %I_select on public.%I for select to authenticated
       using (public.can_access_event(event_id) and public.has_role_at_least(%L))',
    v_tbl, v_tbl, v_read
  );
  execute format('drop policy if exists %I_insert on public.%I', v_tbl, v_tbl);
  execute format(
    'create policy %I_insert on public.%I for insert to authenticated
       with check (public.can_access_event(event_id) and public.has_role_at_least(%L))',
    v_tbl, v_tbl, v_write
  );
  execute format('drop policy if exists %I_update on public.%I', v_tbl, v_tbl);
  execute format(
    'create policy %I_update on public.%I for update to authenticated
       using (public.can_access_event(event_id) and public.has_role_at_least(%L))
       with check (public.can_access_event(event_id) and public.has_role_at_least(%L))',
    v_tbl, v_tbl, v_write, v_write
  );
  execute format('drop policy if exists %I_delete on public.%I', v_tbl, v_tbl);
  execute format(
    'create policy %I_delete on public.%I for delete to authenticated
       using (public.can_access_event(event_id) and public.has_role_at_least(%L))',
    v_tbl, v_tbl, v_write
  );
end $$;

alter table public.guest_tiers replica identity full;

do $$
begin
  begin
    alter publication supabase_realtime add table public.guest_tiers;
  exception when duplicate_object then null;
  end;
end $$;

grant select, insert, update, delete on public.guest_tiers to authenticated;
