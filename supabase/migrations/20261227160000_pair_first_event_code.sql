-- =============================================================================
-- Pair-First Event Code (`Kode Acara` -> Gerbang Peran & PIN)
-- =============================================================================
-- 1. Memperkaya `verify_event_code` agar langsung mengembalikan jumlah petugas
--    aktif per peran (`registration_staff_count`, `usher_staff_count`) serta
--    status `admin_pin_enabled` saat memasangkan tablet lewat `Kode Acara`.
-- 2. Menyediakan RPC aman `tenant_admin_pin_enabled(p_tenant_id uuid)` (boolean
--    saja, tanpa hash/PIN) untuk tablet terpasang sebelum sesi staf dimulai.
-- =============================================================================

create or replace function public.tenant_admin_pin_enabled(p_tenant_id uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select exists (
    select 1 from public.admin_pins ap
    where ap.tenant_id = p_tenant_id
      and ap.enabled = true
  )
$$;

grant execute on function public.tenant_admin_pin_enabled(uuid) to anon, authenticated;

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
  v_reg_count integer := 0;
  v_usher_count integer := 0;
  v_admin_pin_enabled boolean := false;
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

  select
    coalesce(count(*) filter (where s.role = 'registration' and s.active), 0)::integer,
    coalesce(count(*) filter (where s.role = 'usher' and s.active), 0)::integer
    into v_reg_count, v_usher_count
  from public.staff_members s
  where s.event_id = v_event.id;

  select exists (
    select 1 from public.admin_pins ap
    where ap.tenant_id = v_event.tenant_id
      and ap.enabled = true
  ) into v_admin_pin_enabled;

  return jsonb_build_object(
    'status', 'ok',
    'event_id', v_event.id,
    'tenant_id', v_event.tenant_id,
    'event_name', v_event.name,
    'event_date', v_event.date,
    'event_code', v_event.event_code,
    'registration_staff_count', v_reg_count,
    'usher_staff_count', v_usher_count,
    'admin_pin_enabled', v_admin_pin_enabled
  );
end;
$$;

revoke all on function public.verify_event_code(text, text) from public, anon, authenticated;
grant execute on function public.verify_event_code(text, text) to service_role;
