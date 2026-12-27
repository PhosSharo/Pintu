-- =============================================================================
-- 1. Pengerasan `verify_event_code` (normalisasi penuh, bebas syarat staf)
-- 2. PIN Admin dapat dilihat (khusus admin) & dapat dinyalakan/dimatikan (toggle)
-- 3. PIN Staf dapat dilihat & disalin oleh admin instansi (terlindungi RLS admin)
-- =============================================================================

-- ------------------------------------------ 1. VERIFY EVENT CODE HARDENING
create or replace function public.verify_event_code(
  p_code text,
  p_attempt_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_code text := upper(regexp_replace(btrim(coalesce(p_code, '')), '[^A-Za-z0-9]+', '', 'g'));
  v_key text := nullif(btrim(coalesce(p_attempt_key, '')), '');
  v_max_attempts constant integer := 12;
  v_window constant interval := interval '5 minutes';
  v_recent integer := 0;
  v_oldest timestamptz;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
begin
  if length(v_code) < 4 or length(v_code) > 24 then
    return jsonb_build_object(
      'status', 'invalid_format',
      'message', 'Kode Acara minimal 4 karakter huruf atau angka.'
    );
  end if;

  if v_key is not null then
    delete from public.event_code_attempts
    where attempt_key = v_key and created_at < now() - v_window;

    select count(*)::int, min(created_at)
      into v_recent, v_oldest
    from public.event_code_attempts
    where attempt_key = v_key and created_at >= now() - v_window;

    if v_recent >= v_max_attempts then
      return jsonb_build_object(
        'status', 'locked',
        'message', 'Terlalu banyak percobaan salah. Tunggu sebentar lalu coba lagi.',
        'locked_for_seconds', greatest(
          10,
          ceil(extract(epoch from ((v_oldest + v_window) - now())))::integer
        )
      );
    end if;
  end if;

  -- Cocokkan langsung ke indeks unik terlebih dulu; fallback normalisasi bila ada spasi/tanda hubung.
  -- Sengaja tidak bergantung pada `staff_members`: acara dengan 0 staf tetap dapat diakses kru.
  select * into v_event
  from public.events e
  where upper(btrim(e.event_code)) = v_code
  limit 1;

  if not found then
    select * into v_event
    from public.events e
    where upper(regexp_replace(btrim(coalesce(e.event_code, '')), '[^A-Za-z0-9]+', '', 'g')) = v_code
    limit 1;
  end if;

  if not found then
    if v_key is not null then
      insert into public.event_code_attempts (attempt_key) values (v_key);
    end if;
    return jsonb_build_object(
      'status', 'invalid',
      'message', 'Kode Acara tidak ditemukan. Periksa kembali kode dari koordinator acara.'
    );
  end if;

  if v_event.status <> 'aktif' then
    return jsonb_build_object(
      'status', 'archived',
      'message', 'Acara ini sudah diarsipkan dan tidak lagi menerima akses kru.'
    );
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object(
      'status', 'suspended',
      'message', 'Akun penyelenggara sedang tidak aktif. Hubungi koordinator acara.'
    );
  end if;

  if v_key is not null then
    delete from public.event_code_attempts where attempt_key = v_key;
  end if;

  return jsonb_build_object(
    'status', 'ok',
    'event_id', v_event.id,
    'tenant_id', v_event.tenant_id,
    'event_name', v_event.name,
    'event_date', v_event.date,
    'event_code', v_event.event_code
  );
end;
$$;

revoke all on function public.verify_event_code(text, text) from public, anon, authenticated;
grant execute on function public.verify_event_code(text, text) to service_role;

-- ------------------------------------------- 2. PIN ADMIN: TOGGLE & DISPLAY
alter table public.admin_pins
  add column if not exists enabled boolean not null default true,
  add column if not exists pin_display text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'admin_pins_pin_display_format'
  ) then
    alter table public.admin_pins
      add constraint admin_pins_pin_display_format
      check (pin_display is null or pin_display ~ '^\d{6}$');
  end if;
end $$;

-- Boolean aman untuk layar petugas: true HANYA jika PIN Admin sudah ada DAN aktif.
create or replace function public.admin_pin_is_set()
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.admin_pins
    where tenant_id = public.jwt_tenant_id()
      and enabled = true
  )
$$;

grant execute on function public.admin_pin_is_set() to authenticated;

-- Khusus admin instansi: membaca status aktif/nonaktif & nilai PIN (null untuk PIN lama).
create or replace function public.get_admin_pin_state()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid := public.jwt_tenant_id();
  v_row public.admin_pins%rowtype;
begin
  if not public.is_tenant_admin() or v_tenant is null then
    raise exception 'Hanya admin yang dapat melihat pengaturan PIN Admin.' using errcode = 'P0001';
  end if;

  select * into v_row from public.admin_pins where tenant_id = v_tenant;
  if not found then
    return jsonb_build_object(
      'has_pin', false,
      'enabled', false,
      'pin_display', null
    );
  end if;

  return jsonb_build_object(
    'has_pin', true,
    'enabled', v_row.enabled,
    'pin_display', v_row.pin_display
  );
end;
$$;

revoke all on function public.get_admin_pin_state() from public, anon;
grant execute on function public.get_admin_pin_state() to authenticated;

create or replace function public.set_admin_pin(p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_tenant uuid := public.jwt_tenant_id();
  v_uid uuid := auth.uid();
begin
  if not public.is_tenant_admin() then
    raise exception 'Hanya admin yang dapat mengatur PIN Admin.' using errcode = 'P0001';
  end if;
  if v_tenant is null or v_uid is null then
    raise exception 'Sesi admin tidak valid. Masuk kembali.' using errcode = 'P0001';
  end if;
  if p_pin !~ '^\d{6}$' then
    raise exception 'PIN Admin harus tepat 6 angka.' using errcode = 'P0001';
  end if;

  insert into public.admin_pins (tenant_id, pin_hash, pin_display, enabled, created_by)
  values (v_tenant, public.hash_pin(p_pin), p_pin, true, v_uid)
  on conflict (tenant_id) do update
    set pin_hash = excluded.pin_hash,
        pin_display = excluded.pin_display,
        enabled = true,
        created_by = excluded.created_by,
        failed_attempts = 0,
        locked_until = null;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_name, actor_role, action, target_type, summary)
  select v_tenant, e.id, v_uid, 'Admin', public.jwt_role(), 'set_admin_pin', 'system',
         'Mengatur PIN Admin'
  from (
    select id from public.events
    where tenant_id = v_tenant
    order by (status = 'aktif') desc, created_at desc
    limit 1
  ) e;

  return jsonb_build_object(
    'is_set', true,
    'has_pin', true,
    'enabled', true,
    'pin_display', p_pin
  );
end;
$$;

grant execute on function public.set_admin_pin(text) to authenticated;

create or replace function public.set_admin_pin_enabled(p_enabled boolean)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant uuid := public.jwt_tenant_id();
  v_uid uuid := auth.uid();
  v_row public.admin_pins%rowtype;
begin
  if not public.is_tenant_admin() or v_tenant is null or v_uid is null then
    raise exception 'Hanya admin yang dapat mengubah status PIN Admin.' using errcode = 'P0001';
  end if;

  select * into v_row from public.admin_pins where tenant_id = v_tenant;
  if not found then
    if coalesce(p_enabled, false) then
      raise exception 'PIN Admin belum dibuat. Atur PIN 6 angka terlebih dahulu.' using errcode = 'P0001';
    end if;
    return jsonb_build_object('has_pin', false, 'enabled', false, 'pin_display', null);
  end if;

  update public.admin_pins
  set enabled = coalesce(p_enabled, false),
      failed_attempts = case when coalesce(p_enabled, false) then 0 else failed_attempts end,
      locked_until = case when coalesce(p_enabled, false) then null else locked_until end
  where tenant_id = v_tenant
  returning * into v_row;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_name, actor_role, action, target_type, summary)
  select v_tenant, e.id, v_uid, 'Admin', public.jwt_role(), 'toggle_admin_pin', 'system',
         case when v_row.enabled then 'Mengaktifkan PIN Admin' else 'Menonaktifkan PIN Admin' end
  from (
    select id from public.events
    where tenant_id = v_tenant
    order by (status = 'aktif') desc, created_at desc
    limit 1
  ) e;

  return jsonb_build_object(
    'has_pin', true,
    'enabled', v_row.enabled,
    'pin_display', v_row.pin_display
  );
end;
$$;

revoke all on function public.set_admin_pin_enabled(boolean) from public, anon;
grant execute on function public.set_admin_pin_enabled(boolean) to authenticated;

create or replace function public.verify_admin_pin(p_tenant_id uuid, p_pin text)
returns jsonb
language plpgsql
security definer
set search_path = public, extensions, pg_temp
as $$
declare
  v_row public.admin_pins%rowtype;
  v_max_attempts constant integer := 5;
  v_cooldown constant interval := interval '30 seconds';
  v_attempts integer;
begin
  if p_tenant_id is null then
    return jsonb_build_object('status', 'invalid_tenant', 'message', 'Instansi tidak valid.');
  end if;
  if p_pin !~ '^\d{6}$' then
    return jsonb_build_object('status', 'invalid_format', 'message', 'PIN Admin harus tepat 6 angka.');
  end if;

  select * into v_row from public.admin_pins where tenant_id = p_tenant_id;
  if not found then
    return jsonb_build_object('status', 'not_set', 'message', 'PIN Admin belum diatur untuk instansi ini.');
  end if;
  if not v_row.enabled then
    return jsonb_build_object('status', 'disabled', 'message', 'PIN Admin sedang dinonaktifkan.');
  end if;

  if v_row.locked_until is not null and v_row.locked_until > now() then
    return jsonb_build_object(
      'status', 'locked',
      'message', 'Terlalu banyak percobaan. Coba lagi beberapa saat lagi.',
      'locked_for_seconds', ceil(extract(epoch from (v_row.locked_until - now())))::integer
    );
  end if;

  if not public.verify_pin_hash(p_pin, v_row.pin_hash) then
    v_attempts := case
      when v_row.locked_until is not null and v_row.locked_until <= now() then 1
      else v_row.failed_attempts + 1
    end;

    update public.admin_pins
    set failed_attempts = v_attempts,
        locked_until = case when v_attempts >= v_max_attempts then now() + v_cooldown else null end
    where tenant_id = p_tenant_id;

    if v_attempts >= v_max_attempts then
      return jsonb_build_object(
        'status', 'locked',
        'message', 'Terlalu banyak percobaan. Coba lagi beberapa saat lagi.',
        'locked_for_seconds', ceil(extract(epoch from v_cooldown))::integer
      );
    end if;

    return jsonb_build_object(
      'status', 'invalid',
      'message', 'PIN Admin tidak dikenali.',
      'attempts_left', v_max_attempts - v_attempts
    );
  end if;

  update public.admin_pins set failed_attempts = 0, locked_until = null
  where tenant_id = p_tenant_id;

  return jsonb_build_object(
    'status', 'ok',
    'tenant_id', v_row.tenant_id,
    'session_user_id', v_row.session_user_id
  );
end;
$$;

revoke all on function public.verify_admin_pin(uuid, text) from public, anon, authenticated;
grant execute on function public.verify_admin_pin(uuid, text) to service_role;

-- ------------------------------------------- 3. PIN STAF: DISPLAY (RLS ADMIN)
-- Tabel `staff_members` sudah memiliki RLS `staff_members_select` khusus
-- `public.is_tenant_admin()` dan hak `anon` dicabut seluruhnya.
alter table public.staff_members
  add column if not exists pin_display text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'staff_members_pin_display_format'
  ) then
    alter table public.staff_members
      add constraint staff_members_pin_display_format
      check (pin_display is null or pin_display ~ '^\d{4,6}$');
  end if;
end $$;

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

  insert into public.staff_members (tenant_id, event_id, name, role, pin_hash, pin_display, is_lead_usher)
  values (v_event.tenant_id, p_event_id, btrim(p_name), p_role, v_hash, p_pin, v_lead)
  returning id into v_id;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_role, action, target_type, target_id, summary)
  values (v_event.tenant_id, p_event_id, auth.uid(), public.jwt_role(), 'add_staff', 'staff', v_id,
          format('Menambah staf %s (%s%s)', btrim(p_name), p_role,
                 case when v_lead then ', Usher Utama' else '' end));

  return jsonb_build_object('id', v_id, 'pin_display', p_pin);
end;
$$;

grant execute on function public.create_staff_member(uuid, text, public.staff_role, text, boolean) to authenticated;

create or replace function public.reset_staff_pin(p_staff_id uuid, p_pin text)
returns jsonb
language plpgsql
security invoker
set search_path = public, pg_temp
as $$
declare
  v_staff public.staff_members%rowtype;
  v_hash text;
begin
  if not public.is_tenant_admin() then
    raise exception 'Hanya admin yang dapat mengelola staf.' using errcode = 'P0001';
  end if;
  if p_pin !~ '^\d{4,6}$' then
    raise exception 'PIN baru harus terdiri dari 4 sampai 6 angka.' using errcode = 'P0001';
  end if;

  select * into v_staff from public.staff_members where id = p_staff_id;
  if not found or not public.can_access_event(v_staff.event_id) then
    raise exception 'Staf tidak ditemukan.' using errcode = 'P0001';
  end if;

  v_hash := extensions.crypt(p_pin, extensions.gen_salt('bf', 8));
  if exists (
    select 1 from public.staff_members s
    where s.event_id = v_staff.event_id
      and s.id <> p_staff_id
      and s.active
      and extensions.crypt(p_pin, s.pin_hash) = s.pin_hash
  ) then
    raise exception 'PIN tersebut sudah dipakai staf lain. Gunakan PIN unik.' using errcode = 'P0001';
  end if;

  update public.staff_members
  set pin_hash = v_hash,
      pin_display = p_pin,
      failed_attempts = 0,
      locked_until = null
  where id = p_staff_id;

  insert into public.audit_logs (tenant_id, event_id, actor_id, actor_role, action, target_type, target_id, summary)
  values (v_staff.tenant_id, v_staff.event_id, auth.uid(), public.jwt_role(), 'reset_staff_pin', 'staff', p_staff_id,
          format('Mereset PIN staf %s', v_staff.name));

  return jsonb_build_object('id', p_staff_id, 'pin_display', p_pin);
end;
$$;

grant execute on function public.reset_staff_pin(uuid, text) to authenticated;
