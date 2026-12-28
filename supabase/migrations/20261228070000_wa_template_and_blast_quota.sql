-- =============================================================================
-- Phase 1.1: Template Pesan WhatsApp & Arsitektur Siap Kuota Blast WA
-- =============================================================================
-- 1. `public.events`:
--    - `wa_invite_template text null` (template pesan undangan WA kustom per acara)
--    - `wa_blast_quota integer not null default 0 check (wa_blast_quota >= 0)`
--    - `wa_blast_used integer not null default 0 check (wa_blast_used >= 0)`
-- 2. `public.guests`:
--    - `wa_invite_status text not null default 'unsent'`
--      check in ('unsent', 'sent_manual', 'queued', 'sent_blast', 'failed')
--    - `wa_sent_at timestamptz null` (idempoten, backfill 'sent_manual')
-- 3. Trigger `guard_event_update()`:
--    - Superadmin / sistem: penuh.
--    - Admin instansi: boleh mengubah `wa_invite_template`, dilarang mengubah
--      `wa_blast_quota` / `wa_blast_used`.
--    - Staf non-admin: dilarang mengubah konfigurasi acara termasuk template & kuota.
-- 4. RPC Konsol Superadmin:
--    - Perbarui `console_list_events(uuid)` agar menyertakan `wa_blast_quota` & `wa_blast_used`.
--    - Tambah `console_set_event_wa_blast_quota(uuid, integer)`.
--    - Tambah `console_set_tenant_wa_blast_quota(uuid, integer)`.
-- =============================================================================

-- -------------------------------------------------- 1. KOLOM EVENTS
alter table public.events
  add column if not exists wa_invite_template text null,
  add column if not exists wa_blast_quota integer not null default 0,
  add column if not exists wa_blast_used integer not null default 0;

do $$
begin
  alter table public.events
    add constraint events_wa_blast_quota_nonneg check (wa_blast_quota >= 0);
exception when duplicate_object then null;
end $$;

do $$
begin
  alter table public.events
    add constraint events_wa_blast_used_nonneg check (wa_blast_used >= 0);
exception when duplicate_object then null;
end $$;

-- -------------------------------------------------- 2. KOLOM GUESTS
alter table public.guests
  add column if not exists wa_invite_status text not null default 'unsent',
  add column if not exists wa_sent_at timestamptz null;

do $$
begin
  alter table public.guests
    add constraint guests_wa_invite_status_allowed
    check (wa_invite_status in ('unsent', 'sent_manual', 'queued', 'sent_blast', 'failed'));
exception when duplicate_object then null;
end $$;

-- Backfill tamu yang sudah pernah dikirim WA sebelum kolom `wa_invite_status` ada.
update public.guests
set wa_invite_status = 'sent_manual'
where wa_sent_at is not null
  and wa_invite_status = 'unsent';

-- -------------------------------------------------- 3. PENJAGA UPDATE EVENTS
create or replace function public.guard_event_update()
returns trigger
language plpgsql
as $$
begin
  if public.is_superadmin() or current_user in ('postgres', 'supabase_admin') then
    return new;
  end if;

  if public.is_tenant_admin() then
    if (new.wa_blast_quota, new.wa_blast_used)
       is distinct from (old.wa_blast_quota, old.wa_blast_used) then
      raise exception 'Kuota Blast WA hanya dapat diatur oleh Superadmin.' using errcode = 'P0001';
    end if;
    return new;
  end if;

  if (
    new.name,
    new.date,
    new.type,
    new.status,
    new.module_flags,
    new.event_code,
    new.slug,
    new.invitation_config,
    new.wa_invite_template,
    new.wa_blast_quota,
    new.wa_blast_used
  ) is distinct from (
    old.name,
    old.date,
    old.type,
    old.status,
    old.module_flags,
    old.event_code,
    old.slug,
    old.invitation_config,
    old.wa_invite_template,
    old.wa_blast_quota,
    old.wa_blast_used
  ) then
    raise exception 'Hanya admin yang dapat mengubah konfigurasi acara.' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

-- -------------------------------------------------- 4. RPC KONSOL SUPERADMIN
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
      'wa_blast_quota', e.wa_blast_quota,
      'wa_blast_used', e.wa_blast_used,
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

create or replace function public.console_set_event_wa_blast_quota(
  p_event_id uuid,
  p_quota integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
begin
  perform public.require_superadmin();

  select * into v_event from public.events where id = p_event_id;
  if not found then
    raise exception 'Acara tidak ditemukan.' using errcode = 'P0001';
  end if;

  if p_quota is null or p_quota < 0 or p_quota > 100000 then
    raise exception 'Kuota Blast WA harus antara 0 hingga 100.000 tamu.' using errcode = 'P0001';
  end if;

  update public.events
  set wa_blast_quota = p_quota
  where id = p_event_id
  returning * into v_event;

  insert into public.audit_logs
    (tenant_id, event_id, action, target_type, target_id, summary)
  values (
    v_event.tenant_id,
    p_event_id,
    'update_wa_blast_quota',
    'event',
    p_event_id,
    format('Mengatur Kuota Blast WA acara menjadi %s tamu', p_quota)
  );

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, event_id, summary, detail)
  values (
    auth.uid(),
    public.superadmin_email(),
    'update_wa_blast_quota',
    'event',
    p_event_id,
    v_event.tenant_id,
    p_event_id,
    format('Mengatur Kuota Blast WA acara %s menjadi %s tamu', v_event.name, p_quota),
    jsonb_build_object('wa_blast_quota', p_quota, 'wa_blast_used', v_event.wa_blast_used)
  );

  return jsonb_build_object(
    'event_id', p_event_id,
    'wa_blast_quota', v_event.wa_blast_quota,
    'wa_blast_used', v_event.wa_blast_used
  );
end;
$$;

create or replace function public.console_set_tenant_wa_blast_quota(
  p_tenant_id uuid,
  p_quota integer
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_tenant public.tenants%rowtype;
  v_updated integer := 0;
begin
  perform public.require_superadmin();

  select * into v_tenant from public.tenants where id = p_tenant_id;
  if not found then
    raise exception 'Instansi tidak ditemukan.' using errcode = 'P0001';
  end if;

  if p_quota is null or p_quota < 0 or p_quota > 100000 then
    raise exception 'Kuota Blast WA harus antara 0 hingga 100.000 tamu.' using errcode = 'P0001';
  end if;

  update public.events
  set wa_blast_quota = p_quota
  where tenant_id = p_tenant_id
    and status = 'aktif';
  get diagnostics v_updated = row_count;

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, tenant_id, summary, detail)
  values (
    auth.uid(),
    public.superadmin_email(),
    'update_tenant_wa_blast_quota',
    'tenant',
    p_tenant_id,
    p_tenant_id,
    format('Mengatur Kuota Blast WA %s (%s acara aktif) menjadi %s tamu', v_tenant.name, v_updated, p_quota),
    jsonb_build_object('wa_blast_quota', p_quota, 'updated_events', v_updated)
  );

  return jsonb_build_object(
    'tenant_id', p_tenant_id,
    'wa_blast_quota', p_quota,
    'updated_events', v_updated
  );
end;
$$;

revoke all on function public.console_list_events(uuid) from public, anon;
revoke all on function public.console_set_event_wa_blast_quota(uuid, integer) from public, anon;
revoke all on function public.console_set_tenant_wa_blast_quota(uuid, integer) from public, anon;

grant execute on function public.console_list_events(uuid) to authenticated;
grant execute on function public.console_set_event_wa_blast_quota(uuid, integer) to authenticated;
grant execute on function public.console_set_tenant_wa_blast_quota(uuid, integer) to authenticated;
