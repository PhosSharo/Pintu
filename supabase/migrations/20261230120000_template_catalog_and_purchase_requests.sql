-- =============================================================================
-- Phase 5: Per-Template Pricing Catalog, Platform Purchase WhatsApp Setting,
-- & Hybrid Console/WhatsApp Purchase Request Queue
-- =============================================================================
-- 1. `public.invitation_template_catalog`:
--    - Harga per tema (`price_idr`) dan status bawaan (`is_default_included`).
--    - Seed awal:
--      * `ivory-editorial`: 0 IDR, is_default_included = true
--      * `keraton-noir-25d`: 0 IDR, is_default_included = true
--      * `palembang-papercut`: 250000 IDR, is_default_included = false
-- 2. `public.platform_settings`:
--    - Menyimpan pengaturan platform seperti `purchase_whatsapp_number`
--      untuk tombol 1-ketuk Konfirmasi via WhatsApp.
-- 3. `public.invitation_template_requests`:
--    - Antrean permintaan pembelian tema dari Admin EO maupun Pengantin.
-- 4. RPC `SECURITY DEFINER`:
--    - `get_invitation_template_catalog()`
--    - `request_invitation_template_purchase(p_event_id, p_template_id, p_note)`
--    - `get_event_template_requests(p_event_id)`
--    - `console_list_template_requests()`
--    - `console_review_template_request(p_request_id, p_decision, p_scope)`
--    - `console_update_template_catalog(p_template_id, p_price_idr, p_is_default_included)`
--    - `console_update_platform_whatsapp(p_whatsapp_number)`
-- 5. Pesan galat Bahasa Indonesia yang bersih tanpa istilah tier Basic/Premium.
-- =============================================================================

-- ------------------------------------------------ 1. TABEL KATALOG TEMA
create table if not exists public.invitation_template_catalog (
  template_id text primary key check (public.is_valid_invitation_template(template_id)),
  price_idr integer not null default 0 check (price_idr >= 0 and price_idr <= 100000000),
  is_default_included boolean not null default true,
  updated_at timestamptz not null default now()
);

alter table public.invitation_template_catalog enable row level security;

drop policy if exists invitation_template_catalog_select on public.invitation_template_catalog;
create policy invitation_template_catalog_select
  on public.invitation_template_catalog
  for select
  to authenticated
  using (true);

insert into public.invitation_template_catalog (template_id, price_idr, is_default_included)
values
  ('ivory-editorial', 0, true),
  ('keraton-noir-25d', 0, true),
  ('palembang-papercut', 250000, false)
on conflict (template_id) do nothing;

-- ------------------------------------------------ 2. PENGATURAN PLATFORM (WA KONFIRMASI)
create table if not exists public.platform_settings (
  key text primary key,
  value text not null default '',
  updated_at timestamptz not null default now()
);

alter table public.platform_settings enable row level security;

insert into public.platform_settings (key, value)
values ('purchase_whatsapp_number', '')
on conflict (key) do nothing;

-- ------------------------------------------------ 3. ANTREAN PERMINTAAN PEMBELIAN TEMA
create table if not exists public.invitation_template_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  template_id text not null check (public.is_valid_invitation_template(template_id)),
  requested_price_idr integer not null default 0 check (requested_price_idr >= 0),
  requester_role text not null check (requester_role in ('admin', 'couple')),
  requester_note text null,
  status text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_at timestamptz null,
  created_at timestamptz not null default now()
);

create index if not exists idx_invitation_template_requests_event
  on public.invitation_template_requests (event_id, template_id, created_at desc);

create index if not exists idx_invitation_template_requests_status
  on public.invitation_template_requests (status, created_at desc);

alter table public.invitation_template_requests enable row level security;

drop policy if exists invitation_template_requests_select on public.invitation_template_requests;
create policy invitation_template_requests_select
  on public.invitation_template_requests
  for select
  to authenticated
  using (
    public.is_superadmin()
    or public.is_event_couple(event_id)
    or public.can_access_event(event_id)
  );

-- ------------------------------------------------ 4. HELPER ARRAY UNIK TEMPLATE
create or replace function public.append_unique_invitation_template(
  p_existing text[],
  p_template_id text
)
returns text[]
language sql
immutable
as $$
  select coalesce(
    (
      select array_agg(distinct item order by item)
      from unnest(coalesce(p_existing, '{}'::text[]) || array[p_template_id]::text[]) as item
      where item is not null and public.is_valid_invitation_template(item)
    ),
    array[p_template_id]::text[]
  )
$$;

-- ------------------------------------------------ 5. RPC BACA KATALOG + WA PLATFORM
create or replace function public.get_invitation_template_catalog()
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_templates jsonb;
  v_wa text;
begin
  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'template_id', c.template_id,
        'price_idr', c.price_idr,
        'is_default_included', c.is_default_included,
        'updated_at', c.updated_at
      )
      order by
        case c.template_id
          when 'ivory-editorial' then 1
          when 'keraton-noir-25d' then 2
          when 'palembang-papercut' then 3
          else 99
        end
    ),
    '[]'::jsonb
  )
  into v_templates
  from public.invitation_template_catalog c;

  select nullif(btrim(ps.value), '')
  into v_wa
  from public.platform_settings ps
  where ps.key = 'purchase_whatsapp_number'
  limit 1;

  return jsonb_build_object(
    'ok', true,
    'templates', v_templates,
    'purchase_whatsapp_number', coalesce(v_wa, '')
  );
end;
$$;

-- ------------------------------------------------ 6. RPC AJUKAN PEMBELIAN TEMA (ADMIN & PENGANTIN)
create or replace function public.request_invitation_template_purchase(
  p_event_id uuid,
  p_template_id text,
  p_note text default null
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_template text := btrim(coalesce(p_template_id, ''));
  v_note text := nullif(left(btrim(coalesce(p_note, '')), 400), '');
  v_role text;
  v_allowed text[];
  v_price integer := 0;
  v_default_included boolean := false;
  v_existing public.invitation_template_requests%rowtype;
  v_created public.invitation_template_requests%rowtype;
begin
  if p_event_id is null then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan', 'message', 'Acara tidak ditemukan.');
  end if;

  if not public.is_valid_invitation_template(v_template) then
    return jsonb_build_object('ok', false, 'error', 'tema_tidak_valid', 'message', 'Tema undangan tidak dikenali.');
  end if;

  if public.is_event_couple(p_event_id) then
    v_role := 'couple';
  elsif public.is_superadmin() or (public.is_tenant_admin() and public.can_access_event(p_event_id)) then
    v_role := 'admin';
  else
    return jsonb_build_object('ok', false, 'error', 'forbidden', 'message', 'Anda tidak memiliki izin mengajukan pembelian tema untuk acara ini.');
  end if;

  select * into v_event from public.events where id = p_event_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan', 'message', 'Acara tidak ditemukan.');
  end if;

  select * into v_tenant from public.tenants where id = v_event.tenant_id;

  v_allowed := coalesce(
    v_event.allowed_invitation_templates,
    v_tenant.allowed_invitation_templates,
    array['ivory-editorial', 'keraton-noir-25d']::text[]
  );

  if v_template = any(v_allowed) then
    return jsonb_build_object(
      'ok', false,
      'error', 'sudah_terbuka',
      'message', 'Tema ini sudah terbuka dan dapat langsung digunakan pada acara Anda.'
    );
  end if;

  select c.price_idr, c.is_default_included
  into v_price, v_default_included
  from public.invitation_template_catalog c
  where c.template_id = v_template;

  v_price := coalesce(v_price, 0);

  -- Jika sudah ada permintaan berstatus pending untuk acara & tema yang sama, perbarui catatan & kembalikan
  select * into v_existing
  from public.invitation_template_requests r
  where r.event_id = p_event_id
    and r.template_id = v_template
    and r.status = 'pending'
  order by r.created_at desc
  limit 1;

  if found then
    if v_note is not null then
      update public.invitation_template_requests
      set requester_note = v_note
      where id = v_existing.id
      returning * into v_existing;
    end if;

    return jsonb_build_object(
      'ok', true,
      'already_pending', true,
      'request', jsonb_build_object(
        'id', v_existing.id,
        'tenant_id', v_existing.tenant_id,
        'event_id', v_existing.event_id,
        'template_id', v_existing.template_id,
        'requested_price_idr', v_existing.requested_price_idr,
        'requester_role', v_existing.requester_role,
        'requester_note', v_existing.requester_note,
        'status', v_existing.status,
        'reviewed_at', v_existing.reviewed_at,
        'created_at', v_existing.created_at
      )
    );
  end if;

  insert into public.invitation_template_requests (
    tenant_id,
    event_id,
    template_id,
    requested_price_idr,
    requester_role,
    requester_note,
    status
  ) values (
    v_event.tenant_id,
    v_event.id,
    v_template,
    v_price,
    v_role,
    v_note,
    'pending'
  )
  returning * into v_created;

  return jsonb_build_object(
    'ok', true,
    'already_pending', false,
    'request', jsonb_build_object(
      'id', v_created.id,
      'tenant_id', v_created.tenant_id,
      'event_id', v_created.event_id,
      'template_id', v_created.template_id,
      'requested_price_idr', v_created.requested_price_idr,
      'requester_role', v_created.requester_role,
      'requester_note', v_created.requester_note,
      'status', v_created.status,
      'reviewed_at', v_created.reviewed_at,
      'created_at', v_created.created_at
    )
  );
end;
$$;

-- ------------------------------------------------ 7. RPC STATUS PERMINTAAN PER ACARA
create or replace function public.get_event_template_requests(p_event_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_rows jsonb;
begin
  if p_event_id is null then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan');
  end if;

  if not (
    public.is_superadmin()
    or public.is_event_couple(p_event_id)
    or public.can_access_event(p_event_id)
  ) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select coalesce(
    jsonb_agg(
      jsonb_build_object(
        'id', r.id,
        'tenant_id', r.tenant_id,
        'event_id', r.event_id,
        'template_id', r.template_id,
        'requested_price_idr', r.requested_price_idr,
        'requester_role', r.requester_role,
        'requester_note', r.requester_note,
        'status', r.status,
        'reviewed_at', r.reviewed_at,
        'created_at', r.created_at
      )
      order by r.created_at desc
    ),
    '[]'::jsonb
  )
  into v_rows
  from public.invitation_template_requests r
  where r.event_id = p_event_id;

  return jsonb_build_object('ok', true, 'requests', v_rows);
end;
$$;

-- ------------------------------------------------ 8. RPC KONSOL: ANTREAN PERMINTAAN
create or replace function public.console_list_template_requests()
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
      'id', r.id,
      'tenant_id', r.tenant_id,
      'tenant_name', t.name,
      'event_id', r.event_id,
      'event_name', e.name,
      'event_date', e.date,
      'template_id', r.template_id,
      'requested_price_idr', r.requested_price_idr,
      'requester_role', r.requester_role,
      'requester_note', r.requester_note,
      'status', r.status,
      'reviewed_at', r.reviewed_at,
      'created_at', r.created_at
    )
    from public.invitation_template_requests r
    join public.tenants t on t.id = r.tenant_id
    join public.events e on e.id = r.event_id
    order by
      case when r.status = 'pending' then 0 else 1 end asc,
      r.created_at desc
    limit 100;
end;
$$;

-- ------------------------------------------------ 9. RPC KONSOL: SETUJUI / TOLAK PERMINTAAN
create or replace function public.console_review_template_request(
  p_request_id uuid,
  p_decision text,
  p_scope text default 'event'
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_req public.invitation_template_requests%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_decision text := lower(btrim(coalesce(p_decision, '')));
  v_scope text := lower(btrim(coalesce(p_scope, 'event')));
  v_next_templates text[];
begin
  perform public.require_superadmin();

  if v_decision not in ('approved', 'rejected') then
    raise exception 'Keputusan tidak valid (gunakan approved atau rejected).' using errcode = 'P0001';
  end if;

  if v_scope not in ('event', 'tenant') then
    v_scope := 'event';
  end if;

  select * into v_req
  from public.invitation_template_requests
  where id = p_request_id
  for update;

  if not found then
    raise exception 'Permintaan pembelian tema tidak ditemukan.' using errcode = 'P0001';
  end if;

  select * into v_event from public.events where id = v_req.event_id;
  select * into v_tenant from public.tenants where id = v_req.tenant_id;

  if v_decision = 'approved' then
    if v_scope = 'tenant' then
      v_next_templates := public.append_unique_invitation_template(
        v_tenant.allowed_invitation_templates,
        v_req.template_id
      );

      update public.tenants
      set allowed_invitation_templates = v_next_templates
      where id = v_req.tenant_id;

      -- Pastikan acara yang memiliki override eksplisit di instansi ini juga terbuka
      update public.events
      set allowed_invitation_templates = public.append_unique_invitation_template(
        allowed_invitation_templates,
        v_req.template_id
      )
      where tenant_id = v_req.tenant_id
        and allowed_invitation_templates is not null;

      update public.invitation_template_requests
      set status = 'approved', reviewed_at = now()
      where tenant_id = v_req.tenant_id
        and template_id = v_req.template_id
        and (id = v_req.id or status = 'pending');
    else
      v_next_templates := public.append_unique_invitation_template(
        coalesce(
          v_event.allowed_invitation_templates,
          v_tenant.allowed_invitation_templates,
          array['ivory-editorial', 'keraton-noir-25d']::text[]
        ),
        v_req.template_id
      );

      update public.events
      set allowed_invitation_templates = v_next_templates
      where id = v_req.event_id;

      update public.invitation_template_requests
      set status = 'approved', reviewed_at = now()
      where event_id = v_req.event_id
        and template_id = v_req.template_id
        and (id = v_req.id or status = 'pending');
    end if;

    insert into public.audit_logs
      (tenant_id, event_id, action, target_type, target_id, summary)
    values (
      v_req.tenant_id,
      v_req.event_id,
      'approve_invitation_template',
      'event',
      v_req.event_id,
      format('Membuka akses tema %s (%s)', v_req.template_id, case when v_scope = 'tenant' then 'seluruh instansi' else 'khusus acara' end)
    );

    insert into public.console_audit_logs
      (actor_id, actor_email, action, target_type, target_id, tenant_id, event_id, summary, detail)
    values (
      auth.uid(),
      public.superadmin_email(),
      'approve_template_request',
      'template_request',
      v_req.id,
      v_req.tenant_id,
      v_req.event_id,
      format(
        'Menyetujui tema %s untuk %s — %s (%s)',
        v_req.template_id,
        coalesce(v_tenant.name, 'Instansi'),
        coalesce(v_event.name, 'Acara'),
        case when v_scope = 'tenant' then 'seluruh instansi' else 'khusus acara' end
      ),
      jsonb_build_object(
        'template_id', v_req.template_id,
        'requested_price_idr', v_req.requested_price_idr,
        'scope', v_scope
      )
    );
  else
    update public.invitation_template_requests
    set status = 'rejected', reviewed_at = now()
    where id = v_req.id;

    insert into public.console_audit_logs
      (actor_id, actor_email, action, target_type, target_id, tenant_id, event_id, summary, detail)
    values (
      auth.uid(),
      public.superadmin_email(),
      'reject_template_request',
      'template_request',
      v_req.id,
      v_req.tenant_id,
      v_req.event_id,
      format(
        'Menolak permintaan tema %s untuk %s — %s',
        v_req.template_id,
        coalesce(v_tenant.name, 'Instansi'),
        coalesce(v_event.name, 'Acara')
      ),
      jsonb_build_object(
        'template_id', v_req.template_id,
        'requested_price_idr', v_req.requested_price_idr
      )
    );
  end if;

  select * into v_req from public.invitation_template_requests where id = p_request_id;

  return jsonb_build_object(
    'ok', true,
    'request', jsonb_build_object(
      'id', v_req.id,
      'tenant_id', v_req.tenant_id,
      'event_id', v_req.event_id,
      'template_id', v_req.template_id,
      'requested_price_idr', v_req.requested_price_idr,
      'requester_role', v_req.requester_role,
      'requester_note', v_req.requester_note,
      'status', v_req.status,
      'reviewed_at', v_req.reviewed_at,
      'created_at', v_req.created_at
    ),
    'scope', v_scope
  );
end;
$$;

-- ------------------------------------------------ 10. RPC KONSOL: EDIT KATALOG & HARGA TEMA
create or replace function public.console_update_template_catalog(
  p_template_id text,
  p_price_idr integer,
  p_is_default_included boolean
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_template text := btrim(coalesce(p_template_id, ''));
  v_prev_included boolean := false;
  v_row public.invitation_template_catalog%rowtype;
begin
  perform public.require_superadmin();

  if not public.is_valid_invitation_template(v_template) then
    raise exception 'Tema undangan tidak dikenali.' using errcode = 'P0001';
  end if;

  if p_price_idr is null or p_price_idr < 0 or p_price_idr > 100000000 then
    raise exception 'Harga tema harus antara Rp 0 hingga Rp 100.000.000.' using errcode = 'P0001';
  end if;

  select c.is_default_included into v_prev_included
  from public.invitation_template_catalog c
  where c.template_id = v_template;

  insert into public.invitation_template_catalog (template_id, price_idr, is_default_included, updated_at)
  values (v_template, p_price_idr, coalesce(p_is_default_included, false), now())
  on conflict (template_id) do update
  set
    price_idr = excluded.price_idr,
    is_default_included = excluded.is_default_included,
    updated_at = now()
  returning * into v_row;

  -- Bila tema baru ditandai "Termasuk Bawaan", buka juga pada daftar bawaan instansi
  if v_row.is_default_included and not coalesce(v_prev_included, false) then
    update public.tenants
    set allowed_invitation_templates = public.append_unique_invitation_template(
      allowed_invitation_templates,
      v_template
    )
    where not (v_template = any(allowed_invitation_templates));
  end if;

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, summary, detail)
  values (
    auth.uid(),
    public.superadmin_email(),
    'update_template_catalog',
    'template_catalog',
    null,
    format(
      'Memperbarui katalog tema %s (Rp %s, bawaan: %s)',
      v_row.template_id,
      v_row.price_idr,
      case when v_row.is_default_included then 'ya' else 'tidak' end
    ),
    jsonb_build_object(
      'template_id', v_row.template_id,
      'price_idr', v_row.price_idr,
      'is_default_included', v_row.is_default_included
    )
  );

  return jsonb_build_object(
    'template_id', v_row.template_id,
    'price_idr', v_row.price_idr,
    'is_default_included', v_row.is_default_included,
    'updated_at', v_row.updated_at
  );
end;
$$;

-- ------------------------------------------------ 11. RPC KONSOL: NOMOR WHATSAPP KONFIRMASI
create or replace function public.console_update_platform_whatsapp(
  p_whatsapp_number text
)
returns jsonb
language plpgsql
volatile
security definer
set search_path = public, pg_temp
as $$
declare
  v_digits text := regexp_replace(coalesce(p_whatsapp_number, ''), '[^0-9]+', '', 'g');
begin
  perform public.require_superadmin();

  if left(v_digits, 1) = '0' then
    v_digits := '62' || substr(v_digits, 2);
  end if;

  if v_digits <> '' and (length(v_digits) < 9 or length(v_digits) > 16) then
    raise exception 'Nomor WhatsApp harus terdiri dari 9 hingga 16 digit.' using errcode = 'P0001';
  end if;

  insert into public.platform_settings (key, value, updated_at)
  values ('purchase_whatsapp_number', v_digits, now())
  on conflict (key) do update
  set value = excluded.value, updated_at = now();

  insert into public.console_audit_logs
    (actor_id, actor_email, action, target_type, target_id, summary, detail)
  values (
    auth.uid(),
    public.superadmin_email(),
    'update_platform_whatsapp',
    'platform_settings',
    null,
    case
      when v_digits = '' then 'Mengosongkan nomor WhatsApp konfirmasi pembelian NERO'
      else format('Memperbarui nomor WhatsApp konfirmasi pembelian NERO (%s)', v_digits)
    end,
    jsonb_build_object('purchase_whatsapp_number', v_digits)
  );

  return jsonb_build_object(
    'ok', true,
    'purchase_whatsapp_number', v_digits
  );
end;
$$;

-- ------------------------------------------------ 12. PERBARUI PESAN GUARD & STUDIO RPC (TANPA ISTILAH PAKET BASIC/PREMIUM)
create or replace function public.couple_update_invitation_studio(
  p_event_id uuid,
  p_invitation_template text,
  p_invitation_config jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_template text := btrim(coalesce(p_invitation_template, ''));
  v_config jsonb := coalesce(p_invitation_config, '{}'::jsonb);
  v_allowed text[];
  v_max_photos integer;
  v_video_mode text;
  v_photo_count integer;
  v_new_video_uploaded text;
  v_old_video_uploaded text;
  v_new_video_embed text;
  v_old_video_embed text;
begin
  if p_event_id is null then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan', 'message', 'Acara tidak ditemukan.');
  end if;

  if not (
    public.is_superadmin()
    or public.is_event_couple(p_event_id)
    or (public.is_tenant_admin() and public.can_access_event(p_event_id))
  ) then
    return jsonb_build_object('ok', false, 'error', 'forbidden', 'message', 'Anda tidak memiliki izin mengubah undangan acara ini.');
  end if;

  if jsonb_typeof(v_config) <> 'object' then
    return jsonb_build_object('ok', false, 'error', 'invalid_config', 'message', 'Format konfigurasi undangan tidak valid.');
  end if;

  select * into v_event from public.events where id = p_event_id;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan', 'message', 'Acara tidak ditemukan.');
  end if;

  select * into v_tenant from public.tenants where id = v_event.tenant_id;

  v_allowed := coalesce(
    v_event.allowed_invitation_templates,
    v_tenant.allowed_invitation_templates,
    array['ivory-editorial', 'keraton-noir-25d']::text[]
  );
  v_max_photos := coalesce(v_event.max_invitation_photos, v_tenant.max_invitation_photos, 8);
  v_video_mode := coalesce(v_event.invitation_video_mode, v_tenant.invitation_video_mode, 'embed');

  if v_template = '' then
    v_template := v_event.invitation_template;
  end if;
  if v_template = 'sage-botanika' then
    v_template := 'ivory-editorial';
  end if;

  if not public.is_valid_invitation_template(v_template) then
    return jsonb_build_object('ok', false, 'error', 'template_tidak_valid', 'message', 'Tema undangan tidak dikenali.');
  end if;

  if not (v_template = any(v_allowed)) then
    return jsonb_build_object(
      'ok', false,
      'error', 'template_terkunci',
      'message', 'Tema undangan ini belum dibuka untuk acara Anda. Ajukan pembelian tema melalui Katalog Tema untuk mempublikasikannya.'
    );
  end if;

  v_photo_count := public.count_invitation_config_photos(v_config);
  if v_photo_count > v_max_photos then
    return jsonb_build_object(
      'ok', false,
      'error', 'kuota_foto_penuh',
      'message', format('Jumlah foto galeri (%s foto) melebihi kuota acara (%s foto).', v_photo_count, v_max_photos),
      'max_invitation_photos', v_max_photos
    );
  end if;

  v_new_video_uploaded := nullif(btrim(coalesce(v_config->'video'->>'uploadedUrl', '')), '');
  v_old_video_uploaded := nullif(btrim(coalesce(v_event.invitation_config->'video'->>'uploadedUrl', '')), '');
  if v_new_video_uploaded is not null
     and v_new_video_uploaded is distinct from v_old_video_uploaded
     and v_video_mode <> 'embed_and_upload' then
    return jsonb_build_object(
      'ok', false,
      'error', 'video_upload_terkunci',
      'message', 'Unggah video langsung belum diaktifkan untuk acara ini.'
    );
  end if;

  v_new_video_embed := nullif(btrim(coalesce(v_config->'video'->>'embedUrl', '')), '');
  v_old_video_embed := nullif(btrim(coalesce(v_event.invitation_config->'video'->>'embedUrl', '')), '');
  if v_new_video_embed is not null
     and v_new_video_embed is distinct from v_old_video_embed
     and v_video_mode = 'none' then
    return jsonb_build_object(
      'ok', false,
      'error', 'video_nonaktif',
      'message', 'Fitur video undangan sedang dinonaktifkan untuk acara ini.'
    );
  end if;

  update public.events
  set
    invitation_template = v_template,
    invitation_config = v_config,
    updated_at = now()
  where id = p_event_id
  returning * into v_event;

  return jsonb_build_object(
    'ok', true,
    'invitation_template', v_event.invitation_template,
    'invitation_config', v_event.invitation_config,
    'updated_at', v_event.updated_at
  );
end;
$$;

-- ------------------------------------------------ 13. HAK EKSEKUSI RPC
revoke all on function public.append_unique_invitation_template(text[], text) from public, anon, authenticated;
revoke all on function public.get_invitation_template_catalog() from public, anon;
revoke all on function public.request_invitation_template_purchase(uuid, text, text) from public, anon;
revoke all on function public.get_event_template_requests(uuid) from public, anon;
revoke all on function public.console_list_template_requests() from public, anon;
revoke all on function public.console_review_template_request(uuid, text, text) from public, anon;
revoke all on function public.console_update_template_catalog(text, integer, boolean) from public, anon;
revoke all on function public.console_update_platform_whatsapp(text) from public, anon;

grant execute on function public.get_invitation_template_catalog() to authenticated;
grant execute on function public.request_invitation_template_purchase(uuid, text, text) to authenticated;
grant execute on function public.get_event_template_requests(uuid) to authenticated;
grant execute on function public.console_list_template_requests() to authenticated;
grant execute on function public.console_review_template_request(uuid, text, text) to authenticated;
grant execute on function public.console_update_template_catalog(text, integer, boolean) to authenticated;
grant execute on function public.console_update_platform_whatsapp(text) to authenticated;
