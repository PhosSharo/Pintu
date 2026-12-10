-- =============================================================================
-- Konsol: hapus instansi secara permanen
-- =============================================================================
-- Menghapus SATU instansi beserta seluruh data turunannya (acara, tamu, denah,
-- staf, tipe & kategori, kode aktivasi, PIN admin, sesi dukungan) dalam satu
-- transaksi. Akun auth milik instansi tidak dapat dihapus dari SQL — itu tugas
-- Edge Function `console-admin` lewat `service_role`.
--
-- Dua penjaga hapus (`guard_category_delete`, `guard_tier_delete`) dibuat agar
-- klien tidak dapat menghapus baris terakhir sebuah acara. Saat pembersihan
-- instansi keduanya tidak relevan (acaranya ikut hilang), jadi flag sesi
-- `pintu.purge_tenant` membuatnya melewati pemeriksaan — hanya selama transaksi
-- pembersihan, dan hanya bisa dipasang oleh fungsi definer di bawah (klien
-- tidak punya jalan untuk menyalakannya).
-- =============================================================================

create or replace function public.is_purging_tenant()
returns boolean
language sql
stable
as $$
  select coalesce(current_setting('pintu.purge_tenant', true), '') = 'on'
$$;

revoke all on function public.is_purging_tenant() from public, anon;

-- ---------------------------------------------------------- PENJAGA (ULANG)
-- Isi sama seperti M1/M6, ditambah satu jalan keluar untuk pembersihan instansi.
create or replace function public.guard_category_delete()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_remaining integer;
  v_used integer;
begin
  if public.is_purging_tenant() then
    return old;
  end if;

  select count(*) into v_remaining
  from public.guest_categories
  where event_id = old.event_id and id <> old.id;

  if v_remaining = 0 then
    raise exception 'Minimal harus ada satu kategori tamu.' using errcode = 'P0001';
  end if;

  select count(*) into v_used from public.guests where category_id = old.id;
  if v_used > 0 then
    raise exception 'Kategori masih dipakai % tamu. Pindahkan tamu terlebih dahulu.', v_used using errcode = 'P0001';
  end if;

  return old;
end;
$$;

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
  if public.is_purging_tenant() then
    return old;
  end if;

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

-- ------------------------------------------------------------- PEMBERSIHAN
-- Dipanggil Edge Function dengan token SUPERADMIN (bukan service_role) supaya
-- `auth.uid()` adalah superadmin asli dan `require_superadmin()` tetap berlaku.
-- Urutan hapus mengikuti ketergantungan antar tabel sehingga tidak ada baris
-- anak yang tertinggal maupun bentrok kunci asing.
create or replace function public.console_purge_tenant(p_tenant_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant public.tenants%rowtype;
  v_events integer;
  v_guests integer;
  v_staff integer;
begin
  perform public.require_superadmin();

  select * into v_tenant from public.tenants where id = p_tenant_id;
  if not found then
    raise exception 'Instansi tidak ditemukan.' using errcode = 'P0001';
  end if;

  select count(*) into v_events from public.events where tenant_id = p_tenant_id;
  select count(*) into v_guests from public.guests where tenant_id = p_tenant_id;
  select count(*) into v_staff from public.staff_members where tenant_id = p_tenant_id;

  -- Hanya berlaku di transaksi ini.
  perform set_config('pintu.purge_tenant', 'on', true);

  delete from public.arrivals where tenant_id = p_tenant_id;
  delete from public.chair_occupancy where tenant_id = p_tenant_id;
  delete from public.guests where tenant_id = p_tenant_id;
  delete from public.rundown_items where tenant_id = p_tenant_id;
  delete from public.chairs where tenant_id = p_tenant_id;
  delete from public.seat_tables where tenant_id = p_tenant_id;
  delete from public.floor_blocks where tenant_id = p_tenant_id;
  delete from public.rooms where tenant_id = p_tenant_id;
  delete from public.guest_tiers where tenant_id = p_tenant_id;
  delete from public.guest_categories where tenant_id = p_tenant_id;
  delete from public.audit_logs where tenant_id = p_tenant_id;
  delete from public.events where tenant_id = p_tenant_id;

  -- Sisa tabel ber-tenant ikut terhapus lewat `on delete cascade`: staf, kode
  -- aktivasi, PIN admin, sesi dukungan, dan console_audit_logs (tenant_id null).
  delete from public.tenants where id = p_tenant_id;

  perform set_config('pintu.purge_tenant', 'off', true);

  -- Jejak konsol ditulis setelah instansi hilang, jadi tenant_id sengaja null;
  -- identitas instansi tetap tersimpan di dalam detail.
  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, summary, detail)
  values (
    auth.uid(), public.superadmin_email(), 'delete_tenant', 'tenant', p_tenant_id, null,
    format('Menghapus permanen instansi %s', v_tenant.name),
    jsonb_build_object(
      'tenant_name', v_tenant.name,
      'events', v_events,
      'guests', v_guests,
      'staff', v_staff
    )
  );

  return jsonb_build_object(
    'tenant_id', p_tenant_id,
    'tenant_name', v_tenant.name,
    'events', v_events,
    'guests', v_guests,
    'staff', v_staff
  );
end;
$$;

revoke all on function public.console_purge_tenant(uuid) from public, anon;
grant execute on function public.console_purge_tenant(uuid) to authenticated;

-- --------------------------------------------------- UBAH DETAIL INSTANSI
-- `console_update_tenant` (M3) hanya menyentuh kuota & masa aktif. Layar
-- "Ubah" juga perlu mengganti nama, jadi satu RPC baru — signature lama sengaja
-- tidak diubah agar pemanggil dan pgTAP M3 tetap berlaku.
create or replace function public.console_update_tenant_details(
  p_tenant_id uuid,
  p_name text,
  p_max_events integer,
  p_valid_until timestamptz
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_before public.tenants%rowtype;
  v_tenant public.tenants%rowtype;
begin
  perform public.require_superadmin();

  select * into v_before from public.tenants where id = p_tenant_id;
  if not found then
    raise exception 'Instansi tidak ditemukan.' using errcode = 'P0001';
  end if;
  if length(v_name) < 1 then
    raise exception 'Nama instansi wajib diisi.' using errcode = 'P0001';
  end if;
  if length(v_name) > 120 then
    raise exception 'Nama instansi maksimal 120 karakter.' using errcode = 'P0001';
  end if;
  if p_max_events is null or p_max_events < 0 then
    raise exception 'Kuota acara tidak valid.' using errcode = 'P0001';
  end if;

  update public.tenants
  set name = v_name,
      max_events = p_max_events,
      valid_until = p_valid_until
  where id = p_tenant_id
  returning * into v_tenant;

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, summary, detail)
  values (
    auth.uid(), public.superadmin_email(), 'update_tenant', 'tenant', p_tenant_id, p_tenant_id,
    format('Memperbarui instansi %s', v_tenant.name),
    jsonb_build_object(
      'name_before', v_before.name,
      'name_after', v_tenant.name,
      'max_events_before', v_before.max_events,
      'max_events_after', v_tenant.max_events,
      'valid_until_before', v_before.valid_until,
      'valid_until_after', v_tenant.valid_until
    )
  );

  return jsonb_build_object(
    'tenant_id', v_tenant.id,
    'name', v_tenant.name,
    'max_events', v_tenant.max_events,
    'valid_until', v_tenant.valid_until,
    'updated_at', v_tenant.updated_at
  );
end;
$$;

revoke all on function public.console_update_tenant_details(uuid, text, integer, timestamptz) from public, anon;
grant execute on function public.console_update_tenant_details(uuid, text, integer, timestamptz) to authenticated;

-- ------------------------------------------------ JEJAK AKSI ADMIN EO
-- Aksi terhadap akun Auth tidak meninggalkan jejak di database mana pun.
-- Edge Function menulisnya lewat RPC ini dengan token superadmin sehingga
-- `auth.uid()` adalah pelaku sebenarnya (bukan service_role).
create or replace function public.console_log_admin_action(
  p_action text,
  p_summary text,
  p_target_type text,
  p_target_id uuid,
  p_tenant_id uuid,
  p_detail jsonb default '{}'::jsonb
)
returns void
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_superadmin();

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, summary, detail)
  values (
    auth.uid(), public.superadmin_email(),
    coalesce(nullif(btrim(p_action), ''), 'admin_eo_action'),
    coalesce(nullif(btrim(p_target_type), ''), 'system'),
    p_target_id, p_tenant_id,
    coalesce(p_summary, ''),
    coalesce(p_detail, '{}'::jsonb)
  );
end;
$$;

revoke all on function public.console_log_admin_action(text, text, text, uuid, uuid, jsonb) from public, anon;
grant execute on function public.console_log_admin_action(text, text, text, uuid, uuid, jsonb) to authenticated;
