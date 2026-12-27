-- =============================================================================
-- Kode Lisensi Vendor ringkas 8 karakter (`XXXX-XXXX`)
-- =============================================================================
-- 1. Memperbarui `public.generate_activation_code()` dari 24 karakter menjadi
--    format ringkas 8 karakter (`XXXX-XXXX`) dengan alfabet huruf besar/angka
--    tanpa karakter ambigu (`0/O/1/I/L`).
-- 2. Memperbarui `console_create_tenant` dan `console_issue_activation_code`
--    agar menormalkan pemisah (`-`/spasi) sebelum hashing SHA-256, sehingga
--    verifikasi di `redeem-activation` menerima baik kode ringkas 8 karakter
--    baru (`XXXX-XXXX`) maupun kode lama 16/24 karakter secara mulus.
-- =============================================================================

create or replace function public.generate_activation_code()
returns text
language plpgsql
volatile
set search_path = public, extensions, pg_temp
as $$
declare
  v_alphabet constant text := 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
  v_bytes bytea := extensions.gen_random_bytes(8);
  v_raw text := '';
  i integer;
begin
  for i in 0..7 loop
    v_raw := v_raw || substr(v_alphabet, (get_byte(v_bytes, i) % length(v_alphabet)) + 1, 1);
  end loop;
  return substr(v_raw, 1, 4) || '-' || substr(v_raw, 5, 4);
end;
$$;
revoke all on function public.generate_activation_code() from public;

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
  v_normalized text;
  v_hash text;
  v_tries integer := 0;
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

  loop
    v_tries := v_tries + 1;
    v_code := public.generate_activation_code();
    v_normalized := upper(regexp_replace(v_code, '[^A-Za-z0-9]', '', 'g'));
    v_hash := encode(extensions.digest(v_normalized, 'sha256'), 'hex');
    exit when not exists (select 1 from public.activation_codes c where c.code_hash = v_hash);
    if v_tries > 20 then
      raise exception 'Gagal menghasilkan kode lisensi unik.' using errcode = 'P0001';
    end if;
  end loop;

  insert into public.activation_codes (tenant_id, code_hash, code_display, label, max_redemptions, expires_at)
  values (
    v_tenant.id,
    v_hash,
    v_code,
    'Kode lisensi awal',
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
  v_normalized text;
  v_hash text;
  v_tries integer := 0;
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

  loop
    v_tries := v_tries + 1;
    v_code := public.generate_activation_code();
    v_normalized := upper(regexp_replace(v_code, '[^A-Za-z0-9]', '', 'g'));
    v_hash := encode(extensions.digest(v_normalized, 'sha256'), 'hex');
    exit when not exists (select 1 from public.activation_codes c where c.code_hash = v_hash);
    if v_tries > 20 then
      raise exception 'Gagal menghasilkan kode lisensi unik.' using errcode = 'P0001';
    end if;
  end loop;

  v_expires := now() + make_interval(days => p_valid_days);
  insert into public.activation_codes (tenant_id, code_hash, code_display, label, max_redemptions, expires_at)
  values (
    p_tenant_id,
    v_hash,
    v_code,
    'Kode lisensi terbitan konsol',
    1,
    v_expires
  );

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, summary, detail)
  values (
    auth.uid(), public.superadmin_email(), 'issue_activation_code', 'tenant', p_tenant_id, p_tenant_id,
    format('Menerbitkan kode lisensi baru untuk %s', v_tenant.name),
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

revoke all on function public.console_create_tenant(text, integer, integer) from public, anon;
revoke all on function public.console_issue_activation_code(uuid, integer) from public, anon;

grant execute on function public.console_create_tenant(text, integer, integer) to authenticated;
grant execute on function public.console_issue_activation_code(uuid, integer) to authenticated;
