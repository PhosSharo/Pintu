-- Kode aktivasi & Kode Acara dapat dilihat dan disalin ulang di Konsol Superadmin.
-- 1. Menambahkan kolom `code_display` pada `public.activation_codes` (nullable agar baris
--    hash-only lama tetap valid dan tampil sebagai "Kode lama (tidak tersimpan)").
-- 2. Memperbarui RPC `console_list_tenants`, `console_create_tenant`,
--    `console_issue_activation_code`, dan `console_list_events` agar mengembalikan
--    `activation_codes`, `redeemed_codes`, `event_codes`, serta `event_code`.

alter table public.activation_codes
  add column if not exists code_display text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'activation_codes_code_display_len'
  ) then
    alter table public.activation_codes
      add constraint activation_codes_code_display_len
      check (code_display is null or length(btrim(code_display)) between 8 and 32);
  end if;
end $$;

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
      'redeemed_codes', (
        select count(*) from public.activation_codes c
        where c.tenant_id = t.id
          and c.redemption_count > 0
      ),
      'activation_codes', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'id', c.id,
            'code_display', c.code_display,
            'expires_at', c.expires_at,
            'label', c.label,
            'created_at', c.created_at
          )
          order by c.created_at desc
        ), '[]'::jsonb)
        from public.activation_codes c
        where c.tenant_id = t.id
          and c.redemption_count = 0
          and (c.expires_at is null or c.expires_at > now())
      ),
      'event_codes', (
        select coalesce(jsonb_agg(
          jsonb_build_object(
            'id', e.id,
            'name', e.name,
            'date', e.date,
            'status', e.status,
            'event_code', e.event_code
          )
          order by e.status asc, e.created_at desc
        ), '[]'::jsonb)
        from public.events e
        where e.tenant_id = t.id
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
  insert into public.activation_codes (tenant_id, code_hash, code_display, label, max_redemptions, expires_at)
  values (
    v_tenant.id,
    encode(extensions.digest(v_code, 'sha256'), 'hex'),
    v_code,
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
  insert into public.activation_codes (tenant_id, code_hash, code_display, label, max_redemptions, expires_at)
  values (
    p_tenant_id,
    encode(extensions.digest(v_code, 'sha256'), 'hex'),
    v_code,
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
      'event_code', e.event_code,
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

revoke all on function public.console_list_tenants() from public, anon;
revoke all on function public.console_create_tenant(text, integer, integer) from public, anon;
revoke all on function public.console_issue_activation_code(uuid, integer) from public, anon;
revoke all on function public.console_list_events(uuid) from public, anon;

grant execute on function public.console_list_tenants() to authenticated;
grant execute on function public.console_create_tenant(text, integer, integer) to authenticated;
grant execute on function public.console_issue_activation_code(uuid, integer) to authenticated;
grant execute on function public.console_list_events(uuid) to authenticated;
