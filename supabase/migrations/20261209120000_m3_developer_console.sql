-- =============================================================================
-- Milestone 3: Konsol Developer / Superadmin (INTERNAL)
-- =============================================================================
-- Model keamanan:
--
-- 1. `superadmins` adalah SATU-SATUNYA sumber kebenaran status superadmin.
--    Tabel ini tidak dapat dibaca/ditulis klien (RLS aktif tanpa policy, dan
--    seluruh hak API dicabut). Baris hanya disemai lewat CLI / seed lokal.
--
-- 2. Semua RPC konsol adalah SECURITY DEFINER dan memanggil
--    `require_superadmin()` di baris pertama. Tidak ada jalur lintas tenant
--    yang dapat dipakai peran pelanggan (customer_admin, usher, registration).
--
-- 3. Konsol masuk dengan email + kata sandi memakai klien Supabase TERPISAH
--    (storageKey `pintu:console-auth:v1`), sehingga sesi konsol tidak pernah
--    bercampur dengan sesi aplikasi pelanggan/staf.
--
-- 4. Mode Dukungan memakai akun bayangan (shadow user) yang dibatasi RLS
--    normal, dengan klaim `support_session_id`. RLS hanya mengizinkannya
--    selama baris `support_sessions` masih terbuka, sehingga sesi dapat
--    dicabut seketika di server. Setiap mutasi dicatat oleh trigger ke
--    `audit_logs` dengan actor superadmin asli + alasannya.
--
-- 5. Instansi berstatus `suspended` kehilangan akses data (RLS) dan
--    pembuatan acara, tetapi seluruh baris tetap utuh. Sesi Mode Dukungan
--    dikecualikan agar tim internal tetap dapat memperbaiki data.
-- =============================================================================

-- --------------------------------------------------------------- SUPERADMINS
create table if not exists public.superadmins (
  auth_user_id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  name text not null default '',
  active boolean not null default true,
  note text not null default '',
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

drop trigger if exists superadmins_touch on public.superadmins;
create trigger superadmins_touch
  before update on public.superadmins
  for each row execute function public.touch_updated_at();

alter table public.superadmins enable row level security;
revoke all on public.superadmins from anon, authenticated;

create or replace function public.is_superadmin()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.superadmins s
    where s.auth_user_id = auth.uid() and s.active
  )
$$;

create or replace function public.superadmin_identity()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'id', s.auth_user_id,
    'email', s.email,
    'name', s.name
  )
  from public.superadmins s
  where s.auth_user_id = auth.uid() and s.active
$$;

create or replace function public.superadmin_email()
returns text
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select coalesce(
    (select s.email from public.superadmins s where s.auth_user_id = auth.uid() and s.active),
    ''
  )
$$;

-- Penjaga tunggal untuk setiap RPC konsol.
create or replace function public.require_superadmin()
returns void
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  if not public.is_superadmin() then
    raise exception 'Akses ditolak: hanya superadmin.' using errcode = 'P0001';
  end if;
end;
$$;

-- ------------------------------------------------------- KLAIM SESI DUKUNGAN
create or replace function public.jwt_support_session_id()
returns uuid
language sql
stable
as $$
  select nullif(public.jwt_claims() -> 'app_metadata' ->> 'support_session_id', '')::uuid
$$;

create or replace function public.jwt_support_superadmin_id()
returns uuid
language sql
stable
as $$
  select nullif(public.jwt_claims() -> 'app_metadata' ->> 'support_superadmin_id', '')::uuid
$$;

create or replace function public.jwt_support_reason()
returns text
language sql
stable
as $$
  select coalesce(public.jwt_claims() -> 'app_metadata' ->> 'support_reason', '')
$$;

-- ------------------------------------------------------------ SESI DUKUNGAN
create table if not exists public.support_sessions (
  id uuid primary key default gen_random_uuid(),
  superadmin_id uuid not null references auth.users(id) on delete cascade,
  superadmin_email text not null default '',
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  reason text not null check (length(btrim(reason)) between 3 and 200),
  -- Akun bayangan yang menjadi identitas sesi ini. Tidak punya akses apa pun
  -- begitu `ended_at` terisi karena RLS memeriksa baris ini setiap permintaan.
  auth_user_id uuid,
  started_at timestamptz not null default now(),
  ended_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists support_sessions_tenant_idx
  on public.support_sessions (tenant_id, started_at desc);

drop trigger if exists support_sessions_touch on public.support_sessions;
create trigger support_sessions_touch
  before update on public.support_sessions
  for each row execute function public.touch_updated_at();

alter table public.support_sessions enable row level security;
revoke all on public.support_sessions from anon, authenticated;

-- ------------------------------------------------------ JEJAK AKSI KONSOL
-- Aksi tingkat instansi (buat tenant, kuota, modul) tidak punya event_id,
-- sehingga tidak dapat ditulis ke `audit_logs` milik pelanggan.
create table if not exists public.console_audit_logs (
  id uuid primary key default gen_random_uuid(),
  actor_id uuid,
  actor_email text not null default '',
  action text not null,
  target_type text not null default 'system',
  target_id uuid,
  tenant_id uuid references public.tenants(id) on delete set null,
  event_id uuid references public.events(id) on delete set null,
  support_session_id uuid,
  summary text not null default '',
  detail jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint console_audit_logs_detail_is_object check (jsonb_typeof(detail) = 'object')
);
create index if not exists console_audit_logs_created_idx
  on public.console_audit_logs (created_at desc);

drop trigger if exists console_audit_logs_touch on public.console_audit_logs;
create trigger console_audit_logs_touch
  before update on public.console_audit_logs
  for each row execute function public.touch_updated_at();

alter table public.console_audit_logs enable row level security;
revoke all on public.console_audit_logs from anon, authenticated;

-- ------------------------------------------------------- AUDIT: KOLOM BARU
alter table public.audit_logs
  add column if not exists support_session_id uuid,
  add column if not exists support_reason text not null default '';

-- ---------------------------------------------------- AUDIT: ATRIBUSI AKTOR
-- Aturan yang dipertahankan (M1):
--   staf      -> actor_id = auth.uid(), actor_name = nama staf
--   admin     -> actor_id = auth.uid(), actor_name = 'Admin' bila kosong
-- Aturan baru (M3):
--   superadmin          -> actor_role = 'superadmin', nama dari tabel superadmins
--   sesi mode dukungan  -> actor_id = superadmin asli (bukan akun bayangan)
create or replace function public.set_audit_actor()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_staff uuid := public.jwt_staff_id();
  v_support uuid := public.jwt_support_session_id();
  v_name text;
begin
  if v_support is not null then
    new.actor_id := coalesce(public.jwt_support_superadmin_id(), auth.uid());
    new.actor_role := 'superadmin';
    new.support_session_id := v_support;
    new.support_reason := public.jwt_support_reason();
    select coalesce(nullif(btrim(s.name), ''), s.email, 'Superadmin')
      into v_name
    from public.superadmins s
    where s.auth_user_id = new.actor_id;
    new.actor_name := coalesce(v_name, 'Superadmin');
    return new;
  end if;

  new.actor_id := coalesce(v_staff, auth.uid());

  if public.is_superadmin() then
    new.actor_role := 'superadmin';
    select coalesce(nullif(btrim(s.name), ''), s.email, 'Superadmin')
      into v_name
    from public.superadmins s
    where s.auth_user_id = auth.uid();
    new.actor_name := coalesce(v_name, 'Superadmin');
    return new;
  end if;

  new.actor_role := public.jwt_role();
  if v_staff is not null then
    select s.name into v_name from public.staff_members s where s.id = v_staff;
    if v_name is not null then
      new.actor_name := v_name;
    end if;
  elsif new.actor_name = '' then
    new.actor_name := 'Admin';
  end if;
  return new;
end;
$$;

-- ------------------------------------------------- AUDIT: MUTASI DUKUNGAN
-- Setiap tulisan klien selama Mode Dukungan tercatat otomatis, termasuk
-- penulisan langsung ke tabel (tamu, meja, kursi, denah, kategori, rundown).
-- Tidak aktif sama sekali di luar Mode Dukungan (biaya nol).
create or replace function public.record_support_mutation()
returns trigger
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_support uuid := public.jwt_support_session_id();
  v_row jsonb;
  v_event uuid;
  v_tenant uuid;
  v_target uuid;
  v_label text;
  v_verb text;
  v_action text;
begin
  if v_support is null then
    return null;
  end if;

  if tg_op = 'DELETE' then
    v_row := to_jsonb(old);
    v_verb := 'Menghapus';
    v_action := 'support_delete';
  elsif tg_op = 'INSERT' then
    v_row := to_jsonb(new);
    v_verb := 'Menambah';
    v_action := 'support_insert';
  else
    v_row := to_jsonb(new);
    v_verb := 'Mengubah';
    v_action := 'support_update';
  end if;

  if tg_table_name = 'events' then
    v_event := (v_row ->> 'id')::uuid;
  else
    v_event := (v_row ->> 'event_id')::uuid;
  end if;
  v_tenant := (v_row ->> 'tenant_id')::uuid;
  v_target := (v_row ->> 'id')::uuid;

  v_label := coalesce(
    nullif(v_row ->> 'name', ''),
    nullif(v_row ->> 'label', ''),
    nullif(v_row ->> 'title', ''),
    ''
  );

  if v_event is null or v_tenant is null then
    return null;
  end if;

  -- Acara yang dihapus (beserta baris anaknya) tidak dapat menerima catatan
  -- audit karena kolomnya berkunci asing. Penghapusan sudah tercatat di
  -- console_audit_logs bila dilakukan dari konsol.
  if not exists (select 1 from public.events e where e.id = v_event) then
    return null;
  end if;

  insert into public.audit_logs (
    tenant_id, event_id, action, target_type, target_id, summary
  ) values (
    v_tenant, v_event, v_action, tg_table_name, v_target,
    format('Mode Dukungan: %s %s%s', v_verb, tg_table_name,
           case when v_label <> '' then ' "' || v_label || '"' else '' end)
  );

  return null;
end;
$$;

do $$
declare t text;
begin
  foreach t in array array[
    'events', 'guests', 'seat_tables', 'chairs', 'floor_blocks',
    'guest_categories', 'rooms', 'rundown_items'
  ]
  loop
    execute format('drop trigger if exists %I_support_mutation on public.%I', t, t);
    execute format(
      'create trigger %I_support_mutation after insert or update or delete on public.%I
         for each row execute function public.record_support_mutation()', t, t
    );
  end loop;
end $$;

-- ------------------------------------------------- AKTIVASI: PEMBUAT KODE
-- Kode dibuat di server; yang tersimpan hanya hash SHA-256 (sama seperti M2).
create or replace function public.generate_activation_code()
returns text
language plpgsql
volatile
set search_path = public, extensions, pg_temp
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(24);
  v_out text := '';
  i integer;
begin
  for i in 0..23 loop
    v_out := v_out || substr(v_alphabet, (get_byte(v_bytes, i) % length(v_alphabet)) + 1, 1);
  end loop;
  return v_out;
end;
$$;
revoke all on function public.generate_activation_code() from public;

-- =============================================================================
--  AKSES DATA: INSTANSI DITANGGUHKAN & SESI DUKUNGAN
-- =============================================================================
-- Pengganti `can_access_event` M1. Perubahan:
--   - Instansi `suspended` tidak lagi lolos RLS (data tetap utuh di meja).
--   - Sesi Mode Dukungan valid hanya selama baris support_sessions terbuka.
-- Di luar Mode Dukungan, biaya tambahan hanyalah satu join ke `tenants`.
create or replace function public.can_access_event(p_event_id uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid := public.jwt_tenant_id();
  v_event uuid := public.jwt_event_id();
  v_support uuid := public.jwt_support_session_id();
begin
  if p_event_id is null or v_tenant is null then
    return false;
  end if;
  if v_event is not null and v_event <> p_event_id then
    return false;
  end if;

  if not exists (
    select 1 from public.events e
    where e.id = p_event_id and e.tenant_id = v_tenant
  ) then
    return false;
  end if;

  -- Mode Dukungan: dikecualikan dari cek status instansi agar tim internal
  -- tetap dapat memperbaiki data instansi yang sedang ditangguhkan.
  if v_support is not null then
    return exists (
      select 1
      from public.support_sessions s
      where s.id = v_support
        and s.tenant_id = v_tenant
        and s.event_id = p_event_id
        and s.ended_at is null
    );
  end if;

  return exists (
    select 1 from public.tenants t
    where t.id = v_tenant and t.status = 'active'
  );
end;
$$;

-- Instansi yang ditangguhkan tidak boleh mengubah konfigurasi acara.
-- Superadmin (Konsol) dikecualikan agar tetap dapat mengelola modul.
create or replace function public.guard_event_update()
returns trigger
language plpgsql
as $$
begin
  if public.is_tenant_admin() or public.is_superadmin() then
    return new;
  end if;
  if (new.name, new.date, new.type, new.status, new.module_flags)
     is distinct from (old.name, old.date, old.type, old.status, old.module_flags) then
    raise exception 'Hanya admin yang dapat mengubah konfigurasi acara.' using errcode = 'P0001';
  end if;
  return new;
end;
$$;

-- Verifikasi PIN menolak instansi yang ditangguhkan (lapisan database).
-- Masa berlaku yang lewat TETAP tidak memblokir operasional (aturan M1/M2).
create or replace function public.verify_staff_pin(
  p_event_id uuid,
  p_role public.staff_role,
  p_pin text
)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_staff public.staff_members%rowtype;
  v_tenant_status public.tenant_status;
  v_max_attempts constant integer := 5;
  v_lock_minutes constant integer := 5;
begin
  if p_pin !~ '^\d{4,6}$' then
    return jsonb_build_object('status', 'invalid_format', 'message', 'PIN harus terdiri dari 4 sampai 6 angka.');
  end if;

  select t.status into v_tenant_status
  from public.events e
  join public.tenants t on t.id = e.tenant_id
  where e.id = p_event_id;

  if v_tenant_status is null then
    return jsonb_build_object('status', 'invalid', 'message', 'Acara tidak ditemukan.');
  end if;
  if v_tenant_status <> 'active' then
    return jsonb_build_object(
      'status', 'tenant_suspended',
      'message', 'Akun instansi sedang ditangguhkan. Hubungi penyedia layanan.'
    );
  end if;

  -- Cari staf aktif pada acara & peran ini yang hash-nya cocok.
  select * into v_staff
  from public.staff_members s
  where s.event_id = p_event_id
    and s.role = p_role
    and s.active
    and public.verify_pin_hash(p_pin, s.pin_hash)
  limit 1;

  if not found then
    -- Naikkan hitungan salah pada staf yang PALING mungkin: semua staf aktif di acara ini
    -- tanpa membocorkan PIN mana yang mendekati cocok.
    update public.staff_members
    set failed_attempts = failed_attempts + 1,
        locked_until = case
          when failed_attempts + 1 >= v_max_attempts then now() + (v_lock_minutes || ' minutes')::interval
          else locked_until
        end
    where event_id = p_event_id and role = p_role and active;
    return jsonb_build_object('status', 'invalid', 'message', 'PIN tidak dikenali.');
  end if;

  if v_staff.locked_until is not null and v_staff.locked_until > now() then
    return jsonb_build_object(
      'status', 'locked',
      'message', 'Terlalu banyak percobaan. Coba lagi beberapa saat lagi.',
      'locked_for_seconds', ceil(extract(epoch from (v_staff.locked_until - now())))::integer
    );
  end if;

  update public.staff_members
  set failed_attempts = 0, locked_until = null
  where id = v_staff.id;

  return jsonb_build_object('status', 'ok', 'staff_id', v_staff.id, 'staff_name', v_staff.name);
end;
$$;

-- =============================================================================
--  RPC KONSOL (SETIAP FUNGSI DIMULAI DENGAN require_superadmin)
-- =============================================================================

-- Identitas sesi konsol. TIDAK melempar galat: dipakai layar masuk untuk
-- membedakan "belum punya akses" dari "server bermasalah".
create or replace function public.console_me()
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'is_superadmin', public.is_superadmin(),
    'id', (select s.auth_user_id from public.superadmins s where s.auth_user_id = auth.uid() and s.active),
    'email', (select s.email from public.superadmins s where s.auth_user_id = auth.uid() and s.active),
    'name', (select s.name from public.superadmins s where s.auth_user_id = auth.uid() and s.active)
  )
$$;

create or replace function public.console_list_tenants()
returns setof jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_superadmin();
  return query
    select jsonb_build_object(
      'id', t.id,
      'name', t.name,
      'status', t.status,
      'max_events', t.max_events,
      'valid_until', t.valid_until,
      'created_at', t.created_at,
      'used_events', (select count(*) from public.events e where e.tenant_id = t.id),
      'total_guests', (select count(*) from public.guests g where g.tenant_id = t.id),
      'total_staff', (select count(*) from public.staff_members s where s.tenant_id = t.id),
      'pending_codes', (
        select count(*) from public.activation_codes c
        where c.tenant_id = t.id
          and c.redemption_count = 0
          and (c.expires_at is null or c.expires_at > now())
      ),
      'last_activity_at', coalesce(
        (select max(a.created_at) from public.audit_logs a where a.tenant_id = t.id),
        (select max(e.updated_at) from public.events e where e.tenant_id = t.id),
        t.created_at
      )
    )
    from public.tenants t
    order by t.created_at desc;
end;
$$;

-- Membuat instansi baru + kode aktivasi sekali pakai. Nilai mentah kode
-- dikembalikan SEKALI di sini; database hanya menyimpan hash SHA-256-nya.
create or replace function public.console_create_tenant(
  p_name text,
  p_max_events integer default 1,
  p_valid_days integer default 365
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_name text := btrim(coalesce(p_name, ''));
  v_tenant public.tenants%rowtype;
  v_code text;
  v_expires timestamptz := now() + interval '30 days';
begin
  perform public.require_superadmin();

  if length(v_name) < 1 then
    raise exception 'Nama instansi wajib diisi.' using errcode = 'P0001';
  end if;
  if length(v_name) > 120 then
    raise exception 'Nama instansi maksimal 120 karakter.' using errcode = 'P0001';
  end if;
  if p_max_events is null or p_max_events < 0 then
    raise exception 'Kuota acara tidak valid.' using errcode = 'P0001';
  end if;
  if p_valid_days is null or p_valid_days < 1 then
    raise exception 'Masa aktif minimal 1 hari.' using errcode = 'P0001';
  end if;

  insert into public.tenants (name, status, max_events, valid_until)
  values (v_name, 'active', p_max_events, now() + make_interval(days => p_valid_days))
  returning * into v_tenant;

  v_code := public.generate_activation_code();
  insert into public.activation_codes (tenant_id, code_hash, label, max_redemptions, expires_at)
  values (
    v_tenant.id,
    encode(extensions.digest(v_code, 'sha256'), 'hex'),
    'Kode aktivasi awal',
    1,
    v_expires
  );

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, summary, detail)
  values (
    auth.uid(), public.superadmin_email(), 'create_tenant', 'tenant', v_tenant.id, v_tenant.id,
    format('Membuat instansi %s', v_tenant.name),
    jsonb_build_object('max_events', v_tenant.max_events, 'valid_until', v_tenant.valid_until)
  );

  return jsonb_build_object(
    'tenant_id', v_tenant.id,
    'tenant_name', v_tenant.name,
    'activation_code', v_code,
    'code_expires_at', v_expires,
    'max_events', v_tenant.max_events,
    'valid_until', v_tenant.valid_until
  );
end;
$$;

-- Menerbitkan kode baru sekaligus mencabut kode yang belum pernah dipakai.
create or replace function public.console_issue_activation_code(
  p_tenant_id uuid,
  p_valid_days integer default 30
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_tenant public.tenants%rowtype;
  v_code text;
  v_revoked integer;
  v_expires timestamptz;
begin
  perform public.require_superadmin();

  select * into v_tenant from public.tenants where id = p_tenant_id;
  if not found then
    raise exception 'Instansi tidak ditemukan.' using errcode = 'P0001';
  end if;
  if p_valid_days is null or p_valid_days < 1 then
    raise exception 'Masa berlaku kode minimal 1 hari.' using errcode = 'P0001';
  end if;

  with revoked as (
    delete from public.activation_codes
    where tenant_id = p_tenant_id and redemption_count = 0
    returning id
  )
  select count(*) into v_revoked from revoked;

  v_code := public.generate_activation_code();
  v_expires := now() + make_interval(days => p_valid_days);
  insert into public.activation_codes (tenant_id, code_hash, label, max_redemptions, expires_at)
  values (
    p_tenant_id,
    encode(extensions.digest(v_code, 'sha256'), 'hex'),
    'Kode aktivasi terbitan konsol',
    1,
    v_expires
  );

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, summary, detail)
  values (
    auth.uid(), public.superadmin_email(), 'issue_activation_code', 'tenant', p_tenant_id, p_tenant_id,
    format('Menerbitkan kode aktivasi baru untuk %s', v_tenant.name),
    jsonb_build_object('revoked_count', v_revoked, 'expires_at', v_expires)
  );

  return jsonb_build_object(
    'tenant_id', p_tenant_id,
    'activation_code', v_code,
    'code_expires_at', v_expires,
    'revoked_count', v_revoked
  );
end;
$$;

create or replace function public.console_revoke_activation_codes(p_tenant_id uuid)
returns integer
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant public.tenants%rowtype;
  v_count integer;
begin
  perform public.require_superadmin();

  select * into v_tenant from public.tenants where id = p_tenant_id;
  if not found then
    raise exception 'Instansi tidak ditemukan.' using errcode = 'P0001';
  end if;

  with revoked as (
    delete from public.activation_codes
    where tenant_id = p_tenant_id and redemption_count = 0
    returning id
  )
  select count(*) into v_count from revoked;

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, summary, detail)
  values (
    auth.uid(), public.superadmin_email(), 'revoke_activation_codes', 'tenant', p_tenant_id, p_tenant_id,
    format('Mencabut %s kode aktivasi belum terpakai milik %s', v_count, v_tenant.name),
    jsonb_build_object('revoked_count', v_count)
  );

  return v_count;
end;
$$;

create or replace function public.console_set_tenant_status(
  p_tenant_id uuid,
  p_status public.tenant_status
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant public.tenants%rowtype;
begin
  perform public.require_superadmin();

  select * into v_tenant from public.tenants where id = p_tenant_id;
  if not found then
    raise exception 'Instansi tidak ditemukan.' using errcode = 'P0001';
  end if;
  if p_status is null then
    raise exception 'Status instansi tidak valid.' using errcode = 'P0001';
  end if;

  update public.tenants set status = p_status where id = p_tenant_id
  returning * into v_tenant;

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, summary, detail)
  values (
    auth.uid(), public.superadmin_email(),
    case when p_status = 'suspended' then 'suspend_tenant' else 'activate_tenant' end,
    'tenant', p_tenant_id, p_tenant_id,
    format('%s instansi %s',
           case when p_status = 'suspended' then 'Menangguhkan' else 'Mengaktifkan kembali' end,
           v_tenant.name),
    jsonb_build_object('status', p_status)
  );

  return jsonb_build_object('id', v_tenant.id, 'status', v_tenant.status, 'updated_at', v_tenant.updated_at);
end;
$$;

create or replace function public.console_update_tenant(
  p_tenant_id uuid,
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
  v_tenant public.tenants%rowtype;
  v_before public.tenants%rowtype;
begin
  perform public.require_superadmin();

  select * into v_before from public.tenants where id = p_tenant_id;
  if not found then
    raise exception 'Instansi tidak ditemukan.' using errcode = 'P0001';
  end if;
  if p_max_events is null or p_max_events < 0 then
    raise exception 'Kuota acara tidak valid.' using errcode = 'P0001';
  end if;

  update public.tenants
  set max_events = p_max_events,
      valid_until = p_valid_until
  where id = p_tenant_id
  returning * into v_tenant;

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, summary, detail)
  values (
    auth.uid(), public.superadmin_email(), 'update_tenant', 'tenant', p_tenant_id, p_tenant_id,
    format('Memperbarui kuota & masa aktif instansi %s', v_tenant.name),
    jsonb_build_object(
      'max_events_before', v_before.max_events,
      'max_events_after', v_tenant.max_events,
      'valid_until_before', v_before.valid_until,
      'valid_until_after', v_tenant.valid_until
    )
  );

  return jsonb_build_object(
    'id', v_tenant.id,
    'max_events', v_tenant.max_events,
    'valid_until', v_tenant.valid_until,
    'updated_at', v_tenant.updated_at
  );
end;
$$;

create or replace function public.console_list_events(p_tenant_id uuid)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_superadmin();
  return query
    select jsonb_build_object(
      'id', e.id,
      'tenant_id', e.tenant_id,
      'name', e.name,
      'date', e.date,
      'type', e.type,
      'status', e.status,
      'module_flags', e.module_flags,
      'updated_at', e.updated_at,
      'guest_count', (select count(*) from public.guests g where g.event_id = e.id),
      'arrived_count', (
        select count(*) from public.guests g
        where g.event_id = e.id and g.attendance_status = 'hadir'
      )
    )
    from public.events e
    where e.tenant_id = p_tenant_id
    order by e.created_at desc;
end;
$$;

create or replace function public.console_set_module_flags(
  p_event_id uuid,
  p_flags jsonb
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_key text;
  v_flags jsonb;
begin
  perform public.require_superadmin();

  select * into v_event from public.events where id = p_event_id;
  if not found then
    raise exception 'Acara tidak ditemukan.' using errcode = 'P0001';
  end if;
  if p_flags is null or jsonb_typeof(p_flags) <> 'object' then
    raise exception 'Format modul tidak valid.' using errcode = 'P0001';
  end if;

  for v_key in select jsonb_object_keys(p_flags)
  loop
    if v_key not in ('invitation', 'album', 'tips') then
      raise exception 'Modul tidak dikenal: %.', v_key using errcode = 'P0001';
    end if;
    if jsonb_typeof(p_flags -> v_key) <> 'boolean' then
      raise exception 'Nilai modul % wajib bernilai benar/salah.', v_key using errcode = 'P0001';
    end if;
  end loop;

  v_flags := jsonb_build_object(
    'invitation', coalesce((p_flags ->> 'invitation')::boolean, false),
    'album', coalesce((p_flags ->> 'album')::boolean, false),
    'tips', coalesce((p_flags ->> 'tips')::boolean, false)
  );

  update public.events set module_flags = v_flags where id = p_event_id;

  insert into public.audit_logs
    (tenant_id, event_id, action, target_type, target_id, summary)
  values (
    v_event.tenant_id, p_event_id, 'update_module_flags', 'event', p_event_id,
    format('Mengubah modul acara: undangan %s, album %s, tips %s',
           case when (v_flags ->> 'invitation')::boolean then 'aktif' else 'nonaktif' end,
           case when (v_flags ->> 'album')::boolean then 'aktif' else 'nonaktif' end,
           case when (v_flags ->> 'tips')::boolean then 'aktif' else 'nonaktif' end)
  );

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, event_id, summary, detail)
  values (
    auth.uid(), public.superadmin_email(), 'update_module_flags', 'event', p_event_id,
    v_event.tenant_id, p_event_id,
    format('Mengubah modul acara %s', v_event.name),
    jsonb_build_object('module_flags', v_flags, 'before', v_event.module_flags)
  );

  return jsonb_build_object('event_id', p_event_id, 'module_flags', v_flags);
end;
$$;

-- ------------------------------------------------------------ MODE DUKUNGAN
create or replace function public.console_support_start(
  p_event_id uuid,
  p_reason text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_reason text := btrim(coalesce(p_reason, ''));
  v_event public.events%rowtype;
  v_tenant_name text;
  v_session public.support_sessions%rowtype;
  v_me jsonb := public.superadmin_identity();
begin
  perform public.require_superadmin();

  if length(v_reason) < 3 then
    raise exception 'Alasan dukungan wajib diisi (minimal 3 karakter).' using errcode = 'P0001';
  end if;
  if length(v_reason) > 200 then
    raise exception 'Alasan dukungan maksimal 200 karakter.' using errcode = 'P0001';
  end if;

  select * into v_event from public.events where id = p_event_id;
  if not found then
    raise exception 'Acara tidak ditemukan.' using errcode = 'P0001';
  end if;

  select t.name into v_tenant_name from public.tenants t where t.id = v_event.tenant_id;

  insert into public.support_sessions (superadmin_id, superadmin_email, tenant_id, event_id, reason)
  values (auth.uid(), coalesce(v_me ->> 'email', ''), v_event.tenant_id, p_event_id, v_reason)
  returning * into v_session;

  insert into public.audit_logs
    (tenant_id, event_id, action, target_type, target_id, summary, support_session_id, support_reason)
  values (
    v_event.tenant_id, p_event_id, 'support_mode_start', 'support_session', v_session.id,
    format('Superadmin masuk Mode Dukungan: %s', v_reason),
    v_session.id, v_reason
  );

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, event_id, support_session_id, summary, detail)
  values (
    auth.uid(), coalesce(v_me ->> 'email', ''), 'support_mode_start', 'support_session', v_session.id,
    v_event.tenant_id, p_event_id, v_session.id,
    format('Mulai Mode Dukungan untuk %s: %s', v_event.name, v_reason),
    jsonb_build_object('reason', v_reason)
  );

  return jsonb_build_object(
    'session_id', v_session.id,
    'tenant_id', v_event.tenant_id,
    'tenant_name', v_tenant_name,
    'event_id', p_event_id,
    'event_name', v_event.name,
    'reason', v_reason,
    'superadmin_id', auth.uid(),
    'superadmin_email', coalesce(v_me ->> 'email', '')
  );
end;
$$;

create or replace function public.console_support_end(p_session_id uuid)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_session public.support_sessions%rowtype;
  v_me jsonb := public.superadmin_identity();
begin
  perform public.require_superadmin();

  select * into v_session from public.support_sessions where id = p_session_id for update;
  if not found then
    raise exception 'Sesi dukungan tidak ditemukan.' using errcode = 'P0001';
  end if;

  if v_session.ended_at is not null then
    return jsonb_build_object(
      'session_id', v_session.id,
      'ended_at', v_session.ended_at,
      'already_ended', true
    );
  end if;

  update public.support_sessions
  set ended_at = now()
  where id = p_session_id
  returning * into v_session;

  insert into public.audit_logs
    (tenant_id, event_id, action, target_type, target_id, summary, support_session_id, support_reason)
  values (
    v_session.tenant_id, v_session.event_id, 'support_mode_exit', 'support_session', v_session.id,
    format('Superadmin keluar dari Mode Dukungan: %s', v_session.reason),
    v_session.id, v_session.reason
  );

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, event_id, support_session_id, summary, detail)
  values (
    auth.uid(), coalesce(v_me ->> 'email', ''), 'support_mode_exit', 'support_session', v_session.id,
    v_session.tenant_id, v_session.event_id, v_session.id,
    format('Selesai Mode Dukungan: %s', v_session.reason),
    jsonb_build_object('reason', v_session.reason, 'started_at', v_session.started_at)
  );

  return jsonb_build_object(
    'session_id', v_session.id,
    'ended_at', v_session.ended_at,
    'already_ended', false
  );
end;
$$;

create or replace function public.console_list_support_sessions(p_limit integer default 50)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_superadmin();
  return query
    select jsonb_build_object(
      'id', s.id,
      'tenant_id', s.tenant_id,
      'tenant_name', t.name,
      'event_id', s.event_id,
      'event_name', e.name,
      'reason', s.reason,
      'superadmin_email', s.superadmin_email,
      'started_at', s.started_at,
      'ended_at', s.ended_at
    )
    from public.support_sessions s
    join public.tenants t on t.id = s.tenant_id
    join public.events e on e.id = s.event_id
    order by s.started_at desc
    limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;

create or replace function public.console_recent_activity(p_limit integer default 50)
returns setof jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
begin
  perform public.require_superadmin();
  return query
    select jsonb_build_object(
      'id', c.id,
      'action', c.action,
      'summary', c.summary,
      'actor_email', c.actor_email,
      'tenant_id', c.tenant_id,
      'tenant_name', t.name,
      'created_at', c.created_at
    )
    from public.console_audit_logs c
    left join public.tenants t on t.id = c.tenant_id
    order by c.created_at desc
    limit greatest(1, least(coalesce(p_limit, 50), 200));
end;
$$;

-- ------------------------------------------------------------ HAK EKSEKUSI
-- Postgres memberi EXECUTE kepada PUBLIC secara bawaan; cabut dulu agar anon
-- tidak dapat memanggil RPC konsol sama sekali, lalu berikan hanya ke sesi
-- terautentikasi (yang tetap harus lolos require_superadmin).
revoke all on function public.require_superadmin() from public, anon, authenticated;
revoke all on function public.superadmin_identity() from public, anon, authenticated;
revoke all on function public.superadmin_email() from public, anon, authenticated;
revoke all on function public.is_superadmin() from public, anon;
revoke all on function public.console_me() from public, anon;
revoke all on function public.console_list_tenants() from public, anon;
revoke all on function public.console_create_tenant(text, integer, integer) from public, anon;
revoke all on function public.console_issue_activation_code(uuid, integer) from public, anon;
revoke all on function public.console_revoke_activation_codes(uuid) from public, anon;
revoke all on function public.console_set_tenant_status(uuid, public.tenant_status) from public, anon;
revoke all on function public.console_update_tenant(uuid, integer, timestamptz) from public, anon;
revoke all on function public.console_list_events(uuid) from public, anon;
revoke all on function public.console_set_module_flags(uuid, jsonb) from public, anon;
revoke all on function public.console_support_start(uuid, text) from public, anon;
revoke all on function public.console_support_end(uuid) from public, anon;
revoke all on function public.console_list_support_sessions(integer) from public, anon;
revoke all on function public.console_recent_activity(integer) from public, anon;

grant execute on function public.is_superadmin() to authenticated;
grant execute on function public.console_me() to authenticated;
grant execute on function public.console_list_tenants() to authenticated;
grant execute on function public.console_create_tenant(text, integer, integer) to authenticated;
grant execute on function public.console_issue_activation_code(uuid, integer) to authenticated;
grant execute on function public.console_revoke_activation_codes(uuid) to authenticated;
grant execute on function public.console_set_tenant_status(uuid, public.tenant_status) to authenticated;
grant execute on function public.console_update_tenant(uuid, integer, timestamptz) to authenticated;
grant execute on function public.console_list_events(uuid) to authenticated;
grant execute on function public.console_set_module_flags(uuid, jsonb) to authenticated;
grant execute on function public.console_support_start(uuid, text) to authenticated;
grant execute on function public.console_support_end(uuid) to authenticated;
grant execute on function public.console_list_support_sessions(integer) to authenticated;
grant execute on function public.console_recent_activity(integer) to authenticated;

-- Edge Function `console-support` memakai service_role untuk membuat akun
-- bayangan; ia juga mencatat identitas ke baris support_sessions.
grant execute on function public.console_support_start(uuid, text) to service_role;
grant execute on function public.console_support_end(uuid) to service_role;
