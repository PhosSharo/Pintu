-- =============================================================================
-- Phase 3: Couple Portal (`couple` role), Guest Merge Requests, Wish Replies,
-- and Couple Photo Management
-- =============================================================================
-- 1. `public.events.portal_slug`:
--    - Slug URL-safe unik untuk Couple Portal (`<slug>.nero.com/bride` & `/bride/:slug`).
--    - Auto-backfill bersih dari nama acara / slug album untuk acara yang sudah ada.
--    - Trigger `events_03_assign_portal_slug` otomatis mengisi slug untuk acara baru.
-- 2. Peran `couple` (terisolasi KETAT ke SATU `event_id`):
--    - Helper `public.is_event_couple(p_event_id uuid)` dan tabel
--      `public.event_couple_accounts` (mendukung login Email atau Nomor HP).
--    - `couple` memiliki `role_rank = 0`, sehingga otomatis DIBLOKIR dari seluruh
--      tabel & RPC staf/admin (`staff_members`, `audit_logs`, `seat_tables`,
--      `chairs`, `floor_blocks`, `rundown_items`, mutasi `guests`, dll.).
--    - `couple` hanya mendapat akses BACA terbatas pada `events`, `guests`,
--      `guest_categories`, `guest_tiers`, `event_wishes` (approved), `album_configs`,
--      `album_participants`, dan `album_photos` (approved) untuk `event_id`-nya.
--    - RPC publik `fetch_couple_portal_public_info(p_slug text)` untuk halaman
--      Login Pengantin tanpa membocorkan data sensitif.
-- 3. `public.guest_merge_requests` + Realtime + RPC Admin:
--    - Pengantin hanya dapat SELECT & INSERT pengajuan merge (tidak pernah mutasi
--      `public.guests` langsung).
--    - RPC Admin `apply_guest_merge_request(p_request_id uuid, p_resolutions jsonb)`
--      secara atomik menambah tamu baru & memperbarui tamu lama sambil MENJAGA
--      `checked_in_at`, `attendance_status`, `table_id`, `area_id`, `invite_token`,
--      `wa_invite_status`, dan `rsvp_*`.
--    - RPC Admin `reject_guest_merge_request(p_request_id uuid, p_reason text)`.
-- 4. Balasan Pengantin di `public.event_wishes` & Kelola Foto Mempelai:
--    - `couple_reply` + `couple_replied_at` pada `event_wishes` + RPC `reply_to_event_wish`.
--    - RPC `update_couple_event_photos` + policy Storage terbatas pada folder
--      `<event_id>/welcome/...` dan `<event_id>/cover.(webp|jpg|jpeg)`.
-- =============================================================================

-- ------------------------------------------ 1. EVENTS.PORTAL_SLUG
alter table public.events
  add column if not exists portal_slug text;

do $$
begin
  alter table public.events
    add constraint events_portal_slug_format
    check (
      portal_slug is null
      or (
        portal_slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
        and length(portal_slug) between 2 and 64
        and portal_slug not in ('www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'static')
      )
    );
exception when duplicate_object then null;
end $$;

create unique index if not exists events_portal_slug_unique
  on public.events (lower(btrim(portal_slug)))
  where portal_slug is not null and btrim(portal_slug) <> '';

create or replace function public.gen_portal_slug(p_name text)
returns text
language plpgsql
immutable
as $$
declare
  v_clean text;
begin
  v_clean := lower(coalesce(p_name, ''));
  -- Buang awalan umum acara agar slug langsung menonjolkan nama pengantin.
  v_clean := regexp_replace(
    v_clean,
    '^\s*(the\s+wedding\s+of|wedding\s+of|resepsi\s+pernikahan|resepsi\s+keluarga|resepsi|pernikahan|akad\s+nikah|walimatul\s+ursy|keluarga|acara)\s+',
    '',
    'i'
  );
  v_clean := regexp_replace(v_clean, '[^a-z0-9]+', '-', 'g');
  v_clean := regexp_replace(v_clean, '^-+|-+$', '', 'g');
  v_clean := left(v_clean, 56);
  v_clean := regexp_replace(v_clean, '-+$', '', 'g');

  if v_clean = '' or length(v_clean) < 2
     or v_clean in ('www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'static') then
    return 'acara-pengantin';
  end if;
  return v_clean;
end;
$$;

create or replace function public.resolve_unique_portal_slug(
  p_preferred text,
  p_fallback_name text,
  p_exclude_event_id uuid default null
)
returns text
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_base text;
  v_candidate text;
  v_suffix int := 1;
begin
  v_base := lower(regexp_replace(coalesce(p_preferred, ''), '[^a-z0-9]+', '-', 'g'));
  v_base := regexp_replace(v_base, '^-+|-+$', '', 'g');
  v_base := left(v_base, 56);
  v_base := regexp_replace(v_base, '-+$', '', 'g');

  if v_base = '' or length(v_base) < 2
     or v_base in ('www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'static') then
    v_base := public.gen_portal_slug(p_fallback_name);
  end if;

  v_candidate := v_base;
  while exists (
    select 1
    from public.events e
    where lower(btrim(e.portal_slug)) = v_candidate
      and (p_exclude_event_id is null or e.id <> p_exclude_event_id)
  ) loop
    v_suffix := v_suffix + 1;
    v_candidate := left(v_base, 58) || '-' || v_suffix::text;
    if v_suffix > 200 then
      v_candidate := left(v_base, 50) || '-' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 6);
      exit;
    end if;
  end loop;

  return v_candidate;
end;
$$;

create or replace function public.events_assign_portal_slug()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
begin
  if new.portal_slug is not null and btrim(new.portal_slug) <> '' then
    new.portal_slug := public.resolve_unique_portal_slug(new.portal_slug, new.name, new.id);
    return new;
  end if;
  new.portal_slug := public.resolve_unique_portal_slug(new.slug, new.name, new.id);
  return new;
end;
$$;

drop trigger if exists events_03_assign_portal_slug on public.events;
create trigger events_03_assign_portal_slug
  before insert on public.events
  for each row execute function public.events_assign_portal_slug();

-- Backfill acara yang sudah ada secara bersih & idempoten.
alter table public.events disable trigger events_guard_update;

do $$
declare
  v_ev record;
  v_album_slug text;
  v_slug text;
begin
  for v_ev in
    select id, name, slug
    from public.events
    where portal_slug is null or btrim(portal_slug) = ''
    order by created_at asc
  loop
    select c.slug into v_album_slug
    from public.album_configs c
    where c.event_id = v_ev.id
    limit 1;

    v_slug := public.resolve_unique_portal_slug(
      coalesce(nullif(btrim(v_ev.slug), ''), nullif(btrim(v_album_slug), ''), public.gen_portal_slug(v_ev.name)),
      v_ev.name,
      v_ev.id
    );

    update public.events
    set portal_slug = v_slug
    where id = v_ev.id;
  end loop;
end $$;

alter table public.events enable trigger events_guard_update;

-- Perbarui `guard_event_update()` agar `customer_admin` boleh memperbarui `portal_slug`
-- sedangkan non-admin (staf/couple) tetap diblokir dari perubahan langsung kolom konfigurasi.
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
    new.portal_slug,
    new.invitation_config,
    new.wa_invite_template,
    new.wa_blast_quota,
    new.wa_blast_used,
    new.welcome_backdrop_urls,
    new.welcome_slideshow_seconds
  ) is distinct from (
    old.name,
    old.date,
    old.type,
    old.status,
    old.module_flags,
    old.event_code,
    old.slug,
    old.portal_slug,
    old.invitation_config,
    old.wa_invite_template,
    old.wa_blast_quota,
    old.wa_blast_used,
    old.welcome_backdrop_urls,
    old.welcome_slideshow_seconds
  ) then
    raise exception 'Hanya admin yang dapat mengubah konfigurasi acara.' using errcode = 'P0001';
  end if;

  return new;
end;
$$;

-- ------------------------------------------ 2. PERAN COUPLE & AKUN PENGANTIN
create or replace function public.is_event_couple(p_event_id uuid)
returns boolean
language sql
stable
as $$
  select public.jwt_role() = 'couple'
     and public.jwt_event_id() is not null
     and public.jwt_event_id() = p_event_id
     and public.can_access_event(p_event_id)
$$;

create table if not exists public.event_couple_accounts (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null unique references public.events(id) on delete cascade,
  auth_user_id uuid not null unique references auth.users(id) on delete cascade,
  auth_email text not null,
  contact_email text null,
  phone text null,
  display_name text not null default '',
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint event_couple_accounts_phone_format
    check (phone is null or phone ~ '^62[0-9]{8,13}$')
);

create index if not exists event_couple_accounts_tenant_idx
  on public.event_couple_accounts (tenant_id, event_id);

create index if not exists event_couple_accounts_phone_idx
  on public.event_couple_accounts (event_id, phone)
  where phone is not null;

drop trigger if exists event_couple_accounts_touch on public.event_couple_accounts;
create trigger event_couple_accounts_touch
  before update on public.event_couple_accounts
  for each row execute function public.touch_updated_at();

alter table public.event_couple_accounts enable row level security;
revoke all on public.event_couple_accounts from anon;
grant select on public.event_couple_accounts to authenticated;

drop policy if exists event_couple_accounts_admin_select on public.event_couple_accounts;
create policy event_couple_accounts_admin_select on public.event_couple_accounts
  for select to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

drop policy if exists event_couple_accounts_couple_select on public.event_couple_accounts;
create policy event_couple_accounts_couple_select on public.event_couple_accounts
  for select to authenticated
  using (public.is_event_couple(event_id) and auth_user_id = auth.uid());

-- Akses BACA khusus peran `couple` (terisolasi ketat ke satu event_id, NOL mutasi pada `guests`).
drop policy if exists guests_couple_select on public.guests;
create policy guests_couple_select on public.guests
  for select to authenticated
  using (public.is_event_couple(event_id));

drop policy if exists guest_categories_couple_select on public.guest_categories;
create policy guest_categories_couple_select on public.guest_categories
  for select to authenticated
  using (public.is_event_couple(event_id));

drop policy if exists guest_tiers_couple_select on public.guest_tiers;
create policy guest_tiers_couple_select on public.guest_tiers
  for select to authenticated
  using (public.is_event_couple(event_id));

drop policy if exists event_wishes_couple_select on public.event_wishes;
create policy event_wishes_couple_select on public.event_wishes
  for select to authenticated
  using (public.is_event_couple(event_id) and moderation_status = 'approved');

drop policy if exists album_configs_couple_select on public.album_configs;
create policy album_configs_couple_select on public.album_configs
  for select to authenticated
  using (public.is_event_couple(event_id));

drop policy if exists album_participants_couple_select on public.album_participants;
create policy album_participants_couple_select on public.album_participants
  for select to authenticated
  using (public.is_event_couple(event_id));

drop policy if exists album_photos_couple_select on public.album_photos;
create policy album_photos_couple_select on public.album_photos
  for select to authenticated
  using (
    public.is_event_couple(event_id)
    and moderation_status = 'approved'
    and is_hidden = false
  );

-- RPC Publik: info non-sensitif untuk layar Login Pengantin berdasarkan slug
create or replace function public.fetch_couple_portal_public_info(p_slug text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_event public.events%rowtype;
  v_account public.event_couple_accounts%rowtype;
  v_has_account boolean := false;
begin
  if v_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'portal_tidak_ditemukan');
  end if;

  select * into v_event
  from public.events e
  where lower(btrim(e.portal_slug)) = v_slug
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'portal_tidak_ditemukan');
  end if;

  select * into v_account
  from public.event_couple_accounts a
  where a.event_id = v_event.id
  limit 1;
  v_has_account := found;

  return jsonb_build_object(
    'ok', true,
    'event_id', v_event.id,
    'event_name', v_event.name,
    'couple_names', nullif(btrim(coalesce(v_event.invitation_config->>'coupleNames', '')), ''),
    'event_date', v_event.date,
    'portal_slug', v_event.portal_slug,
    'event_status', v_event.status,
    'has_couple_account', v_has_account,
    'couple_active', case when v_has_account then v_account.active else false end
  );
end;
$$;

-- ------------------------------------------ 3. GUEST MERGE REQUESTS
create table if not exists public.guest_merge_requests (
  id uuid primary key default gen_random_uuid(),
  tenant_id uuid not null references public.tenants(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  submitted_by uuid not null default auth.uid(),
  status text not null default 'pending' check (status in ('pending', 'merged', 'rejected')),
  note text null,
  rows jsonb not null,
  merge_summary jsonb null,
  created_at timestamptz not null default now(),
  reviewed_at timestamptz null,
  reviewed_by uuid null,
  constraint guest_merge_requests_rows_is_array check (jsonb_typeof(rows) = 'array'),
  constraint guest_merge_requests_note_len check (note is null or length(note) <= 300)
);

create index if not exists guest_merge_requests_event_status_idx
  on public.guest_merge_requests (event_id, status, created_at desc);

drop trigger if exists guest_merge_requests_fill_scope on public.guest_merge_requests;
create trigger guest_merge_requests_fill_scope
  before insert on public.guest_merge_requests
  for each row execute function public.fill_row_scope();

drop trigger if exists guest_merge_requests_scope on public.guest_merge_requests;
create trigger guest_merge_requests_scope
  before insert or update on public.guest_merge_requests
  for each row execute function public.enforce_row_scope();

alter table public.guest_merge_requests enable row level security;
alter table public.guest_merge_requests replica identity full;

revoke all on public.guest_merge_requests from anon;
grant select, insert, update, delete on public.guest_merge_requests to authenticated;

drop policy if exists guest_merge_requests_couple_select on public.guest_merge_requests;
drop policy if exists guest_merge_requests_couple_insert on public.guest_merge_requests;
drop policy if exists guest_merge_requests_admin_select on public.guest_merge_requests;
drop policy if exists guest_merge_requests_admin_update on public.guest_merge_requests;
drop policy if exists guest_merge_requests_admin_delete on public.guest_merge_requests;

-- Pengantin: hanya bisa melihat & mengajukan permintaan merge untuk acaranya sendiri.
create policy guest_merge_requests_couple_select on public.guest_merge_requests
  for select to authenticated
  using (public.is_event_couple(event_id));

create policy guest_merge_requests_couple_insert on public.guest_merge_requests
  for insert to authenticated
  with check (
    public.is_event_couple(event_id)
    and status = 'pending'
    and submitted_by = auth.uid()
  );

-- Admin WO: melihat, meninjau, menggabungkan, atau menolak pengajuan acara miliknya.
create policy guest_merge_requests_admin_select on public.guest_merge_requests
  for select to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

create policy guest_merge_requests_admin_update on public.guest_merge_requests
  for update to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin())
  with check (public.can_access_event(event_id) and public.is_tenant_admin());

create policy guest_merge_requests_admin_delete on public.guest_merge_requests
  for delete to authenticated
  using (public.can_access_event(event_id) and public.is_tenant_admin());

do $$
begin
  alter publication supabase_realtime add table public.guest_merge_requests;
exception when duplicate_object then null;
end $$;

-- RPC Admin: gabungkan pengajuan tamu secara atomik sambil menjaga data hari-H tamu lama
create or replace function public.apply_guest_merge_request(
  p_request_id uuid,
  p_resolutions jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req public.guest_merge_requests%rowtype;
  v_item jsonb;
  v_decision text;
  v_target_guest_id uuid;
  v_name text;
  v_title text;
  v_pax int;
  v_cat_name text;
  v_tier_name text;
  v_phone_wa text;
  v_category_id uuid;
  v_tier_id uuid;
  v_default_tier_id uuid;
  v_next_cat_sort int;
  v_inserted int := 0;
  v_updated int := 0;
  v_skipped int := 0;
  v_summary jsonb;
begin
  if not public.is_tenant_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if p_request_id is null or p_resolutions is null or jsonb_typeof(p_resolutions) <> 'array' then
    return jsonb_build_object('ok', false, 'error', 'payload_tidak_valid');
  end if;

  select * into v_req
  from public.guest_merge_requests r
  where r.id = p_request_id
  for update;

  if not found or not public.can_access_event(v_req.event_id) then
    return jsonb_build_object('ok', false, 'error', 'pengajuan_tidak_ditemukan');
  end if;

  if v_req.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'pengajuan_sudah_diproses');
  end if;

  -- Tipe bawaan acara sebagai fallback aman.
  select t.id into v_default_tier_id
  from public.guest_tiers t
  where t.event_id = v_req.event_id
  order by t.is_default desc, t.sort_order asc
  limit 1;

  for v_item in select * from jsonb_array_elements(p_resolutions)
  loop
    v_decision := lower(btrim(coalesce(v_item->>'decision', 'insert')));
    if v_decision = 'skip' then
      v_skipped := v_skipped + 1;
      continue;
    end if;

    v_name := btrim(coalesce(v_item->>'name', ''));
    if v_name = '' then
      v_skipped := v_skipped + 1;
      continue;
    end if;
    v_name := left(v_name, 160);
    v_title := nullif(btrim(coalesce(v_item->>'title', '')), '');
    v_pax := greatest(1, least(999, coalesce(nullif(v_item->>'pax', '')::int, 1)));
    v_cat_name := nullif(btrim(coalesce(v_item->>'category', '')), '');
    v_tier_name := nullif(btrim(coalesce(v_item->>'tier', '')), '');
    v_phone_wa := nullif(btrim(coalesce(v_item->>'phoneWa', '')), '');

    -- Selesaikan kategori (buat baru dengan warna sage bawaan bila belum ada).
    v_category_id := null;
    if v_cat_name is not null then
      select c.id into v_category_id
      from public.guest_categories c
      where c.event_id = v_req.event_id
        and lower(btrim(c.name)) = lower(v_cat_name)
      limit 1;

      if v_category_id is null then
        select coalesce(max(sort_order), -1) + 1 into v_next_cat_sort
        from public.guest_categories
        where event_id = v_req.event_id;

        insert into public.guest_categories (tenant_id, event_id, name, color, sort_order)
        values (v_req.tenant_id, v_req.event_id, left(v_cat_name, 60), '#2F6F55', v_next_cat_sort)
        on conflict (event_id, lower(btrim(name))) do update set name = excluded.name
        returning id into v_category_id;
      end if;
    end if;

    -- Selesaikan tipe (fallback ke tipe bawaan acara).
    v_tier_id := v_default_tier_id;
    if v_tier_name is not null then
      select coalesce(
        (
          select t.id
          from public.guest_tiers t
          where t.event_id = v_req.event_id
            and lower(btrim(t.name)) = lower(v_tier_name)
          limit 1
        ),
        v_default_tier_id
      ) into v_tier_id;
    end if;

    if v_decision = 'update' then
      v_target_guest_id := null;
      begin
        v_target_guest_id := nullif(btrim(coalesce(v_item->>'targetGuestId', '')), '')::uuid;
      exception when invalid_text_representation then
        v_target_guest_id := null;
      end;

      if v_target_guest_id is not null and exists (
        select 1 from public.guests g
        where g.id = v_target_guest_id and g.event_id = v_req.event_id
      ) then
        -- Pertahankan checked_in_at, attendance_status, table_id, area_id,
        -- invite_token, wa_invite_status, wa_sent_at, rsvp_*, souvenir_claimed.
        update public.guests
        set
          name = v_name,
          title = v_title,
          people_invited = v_pax,
          category_id = coalesce(v_category_id, category_id),
          tier_id = coalesce(v_tier_id, tier_id),
          phone_wa = coalesce(v_phone_wa, phone_wa),
          updated_at = now()
        where id = v_target_guest_id
          and event_id = v_req.event_id;

        v_updated := v_updated + 1;
      else
        v_skipped := v_skipped + 1;
      end if;
    else
      insert into public.guests (
        tenant_id,
        event_id,
        title,
        name,
        people_invited,
        category_id,
        tier_id,
        table_id,
        attendance_status,
        note,
        phone_wa
      ) values (
        v_req.tenant_id,
        v_req.event_id,
        v_title,
        v_name,
        v_pax,
        v_category_id,
        v_tier_id,
        null,
        'belum_hadir',
        '',
        v_phone_wa
      );
      v_inserted := v_inserted + 1;
    end if;
  end loop;

  v_summary := jsonb_build_object(
    'inserted', v_inserted,
    'updated', v_updated,
    'skipped', v_skipped
  );

  update public.guest_merge_requests
  set
    status = 'merged',
    merge_summary = v_summary,
    reviewed_at = now(),
    reviewed_by = auth.uid()
  where id = v_req.id;

  insert into public.audit_logs (
    tenant_id, event_id, actor_id, actor_name, actor_role, action, target_type, target_id, summary
  ) values (
    v_req.tenant_id,
    v_req.event_id,
    auth.uid(),
    'Admin',
    public.jwt_role(),
    'merge_couple_guests',
    'guest_merge_request',
    v_req.id,
    format('Menggabungkan pengajuan pengantin: %s baru, %s diperbarui, %s dilewati', v_inserted, v_updated, v_skipped)
  );

  return jsonb_build_object(
    'ok', true,
    'inserted', v_inserted,
    'updated', v_updated,
    'skipped', v_skipped
  );
end;
$$;

-- RPC Admin: tolak pengajuan merge
create or replace function public.reject_guest_merge_request(
  p_request_id uuid,
  p_reason text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_req public.guest_merge_requests%rowtype;
  v_reason text := nullif(btrim(coalesce(p_reason, '')), '');
begin
  if not public.is_tenant_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select * into v_req
  from public.guest_merge_requests r
  where r.id = p_request_id
  for update;

  if not found or not public.can_access_event(v_req.event_id) then
    return jsonb_build_object('ok', false, 'error', 'pengajuan_tidak_ditemukan');
  end if;

  if v_req.status <> 'pending' then
    return jsonb_build_object('ok', false, 'error', 'pengajuan_sudah_diproses');
  end if;

  update public.guest_merge_requests
  set
    status = 'rejected',
    merge_summary = case
      when v_reason is not null then jsonb_build_object('reason', left(v_reason, 240))
      else '{}'::jsonb
    end,
    reviewed_at = now(),
    reviewed_by = auth.uid()
  where id = v_req.id;

  return jsonb_build_object('ok', true, 'id', v_req.id);
end;
$$;

-- ------------------------------------------ 4. BALASAN PENGANTIN DI EVENT WISHES
alter table public.event_wishes
  add column if not exists couple_reply text null,
  add column if not exists couple_replied_at timestamptz null;

do $$
begin
  alter table public.event_wishes
    add constraint event_wishes_couple_reply_len
    check (couple_reply is null or length(btrim(couple_reply)) <= 280);
exception when duplicate_object then null;
end $$;

-- Perbarui `fetch_public_wishes`, `list_event_wishes_for_admin`, `moderate_event_wish`
-- agar ikut mengembalikan `couple_reply` & `couple_replied_at`.
create or replace function public.fetch_public_wishes(
  p_event_id uuid default null,
  p_album_slug text default null,
  p_invite_token text default null,
  p_limit int default 50
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_id uuid := p_event_id;
  v_slug text := lower(btrim(coalesce(p_album_slug, '')));
  v_token text := btrim(coalesce(p_invite_token, ''));
  v_limit int := greatest(1, least(coalesce(p_limit, 50), 100));
  v_event public.events%rowtype;
  v_items jsonb := '[]'::jsonb;
begin
  if v_event_id is null and v_slug <> '' then
    select c.event_id into v_event_id
    from public.album_configs c
    where c.slug = v_slug
    limit 1;
  end if;

  if v_event_id is null and v_token <> '' then
    select g.event_id into v_event_id
    from public.guests g
    where g.invite_token = v_token
    limit 1;
  end if;

  if v_event_id is null then
    return jsonb_build_object('ok', true, 'items', '[]'::jsonb);
  end if;

  select * into v_event
  from public.events e
  where e.id = v_event_id;

  if not found
     or v_event.status <> 'aktif'
     or not (
       coalesce((v_event.module_flags->>'invitation')::boolean, false)
       or coalesce((v_event.module_flags->>'album')::boolean, false)
     ) then
    return jsonb_build_object('ok', true, 'items', '[]'::jsonb);
  end if;

  select coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', w.id,
          'event_id', w.event_id,
          'guest_id', w.guest_id,
          'author_name', w.author_name,
          'message', w.message,
          'moderation_status', w.moderation_status,
          'created_at', w.created_at,
          'moderated_at', w.moderated_at,
          'couple_reply', w.couple_reply,
          'couple_replied_at', w.couple_replied_at
        )
        order by w.created_at desc, w.id desc
      )
      from (
        select *
        from public.event_wishes ew
        where ew.event_id = v_event_id
          and ew.moderation_status = 'approved'
        order by ew.created_at desc, ew.id desc
        limit v_limit
      ) w
    ),
    '[]'::jsonb
  ) into v_items;

  return jsonb_build_object('ok', true, 'items', v_items);
end;
$$;

create or replace function public.list_event_wishes_for_admin(
  p_event_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_items jsonb := '[]'::jsonb;
begin
  if not public.is_tenant_admin() or not public.can_access_event(p_event_id) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select coalesce(
    (
      select jsonb_agg(
        jsonb_build_object(
          'id', w.id,
          'event_id', w.event_id,
          'guest_id', w.guest_id,
          'author_name', w.author_name,
          'message', w.message,
          'moderation_status', w.moderation_status,
          'created_at', w.created_at,
          'moderated_at', w.moderated_at,
          'couple_reply', w.couple_reply,
          'couple_replied_at', w.couple_replied_at
        )
        order by w.created_at desc, w.id desc
      )
      from public.event_wishes w
      where w.event_id = p_event_id
    ),
    '[]'::jsonb
  ) into v_items;

  return jsonb_build_object('ok', true, 'items', v_items);
end;
$$;

create or replace function public.moderate_event_wish(
  p_wish_id uuid,
  p_status text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_status text := lower(btrim(coalesce(p_status, '')));
  v_wish public.event_wishes%rowtype;
begin
  if not public.is_tenant_admin() then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if v_status not in ('pending', 'approved', 'rejected') then
    return jsonb_build_object('ok', false, 'error', 'status_tidak_valid');
  end if;

  select * into v_wish
  from public.event_wishes w
  where w.id = p_wish_id;

  if not found or not public.can_access_event(v_wish.event_id) then
    return jsonb_build_object('ok', false, 'error', 'ucapan_tidak_ditemukan');
  end if;

  update public.event_wishes
  set
    moderation_status = v_status,
    moderated_at = case when v_status = 'pending' then null else now() end
  where id = p_wish_id
  returning * into v_wish;

  return jsonb_build_object(
    'ok', true,
    'wish', jsonb_build_object(
      'id', v_wish.id,
      'event_id', v_wish.event_id,
      'guest_id', v_wish.guest_id,
      'author_name', v_wish.author_name,
      'message', v_wish.message,
      'moderation_status', v_wish.moderation_status,
      'created_at', v_wish.created_at,
      'moderated_at', v_wish.moderated_at,
      'couple_reply', v_wish.couple_reply,
      'couple_replied_at', v_wish.couple_replied_at
    )
  );
end;
$$;

-- RPC Pengantin & Admin: membalas ucapan tamu
create or replace function public.reply_to_event_wish(
  p_wish_id uuid,
  p_reply text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_wish public.event_wishes%rowtype;
  v_clean text := btrim(coalesce(p_reply, ''));
begin
  if p_wish_id is null then
    return jsonb_build_object('ok', false, 'error', 'ucapan_tidak_ditemukan');
  end if;

  if length(v_clean) > 280 then
    return jsonb_build_object('ok', false, 'error', 'balasan_terlalu_panjang');
  end if;

  select * into v_wish
  from public.event_wishes w
  where w.id = p_wish_id;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'ucapan_tidak_ditemukan');
  end if;

  if not (
    public.is_event_couple(v_wish.event_id)
    or (public.is_tenant_admin() and public.can_access_event(v_wish.event_id))
  ) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  if public.is_event_couple(v_wish.event_id) and v_wish.moderation_status <> 'approved' then
    return jsonb_build_object('ok', false, 'error', 'ucapan_tidak_ditemukan');
  end if;

  update public.event_wishes
  set
    couple_reply = nullif(v_clean, ''),
    couple_replied_at = case when v_clean = '' then null else now() end
  where id = v_wish.id
  returning * into v_wish;

  return jsonb_build_object(
    'ok', true,
    'wish', jsonb_build_object(
      'id', v_wish.id,
      'event_id', v_wish.event_id,
      'guest_id', v_wish.guest_id,
      'author_name', v_wish.author_name,
      'message', v_wish.message,
      'moderation_status', v_wish.moderation_status,
      'created_at', v_wish.created_at,
      'moderated_at', v_wish.moderated_at,
      'couple_reply', v_wish.couple_reply,
      'couple_replied_at', v_wish.couple_replied_at
    )
  );
end;
$$;

-- ------------------------------------------ 5. FOTO MEMPELAI (STORAGE & RPC)
create or replace function public.can_couple_album_storage_path(p_object_name text)
returns boolean
language plpgsql
stable
security definer
set search_path = public, pg_temp
as $$
declare
  v_event_id_text text;
  v_event_id uuid;
begin
  if public.jwt_role() <> 'couple' then
    return false;
  end if;

  if p_object_name is null
     or left(p_object_name, 1) = '/'
     or position('..' in p_object_name) > 0 then
    return false;
  end if;

  -- Pengantin hanya boleh mengakses foto latar TV (`welcome/...`) dan sampul (`cover.*`)
  -- milik acaranya sendiri; foto unggahan pengunjung tidak dapat diubah/dihapus.
  if p_object_name !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/(welcome/[A-Za-z0-9_-]+|cover)\.(webp|jpg|jpeg)$' then
    return false;
  end if;

  v_event_id_text := split_part(p_object_name, '/', 1);
  begin
    v_event_id := v_event_id_text::uuid;
  exception when invalid_text_representation then
    return false;
  end;

  return public.is_event_couple(v_event_id);
end;
$$;

drop policy if exists album_photos_storage_couple_select on storage.objects;
drop policy if exists album_photos_storage_couple_insert on storage.objects;
drop policy if exists album_photos_storage_couple_update on storage.objects;
drop policy if exists album_photos_storage_couple_delete on storage.objects;

create policy album_photos_storage_couple_select on storage.objects
  for select to authenticated
  using (bucket_id = 'album-photos' and public.can_couple_album_storage_path(name));

create policy album_photos_storage_couple_insert on storage.objects
  for insert to authenticated
  with check (bucket_id = 'album-photos' and public.can_couple_album_storage_path(name));

create policy album_photos_storage_couple_update on storage.objects
  for update to authenticated
  using (bucket_id = 'album-photos' and public.can_couple_album_storage_path(name))
  with check (bucket_id = 'album-photos' and public.can_couple_album_storage_path(name));

create policy album_photos_storage_couple_delete on storage.objects
  for delete to authenticated
  using (bucket_id = 'album-photos' and public.can_couple_album_storage_path(name));

-- RPC aman bagi pengantin (dan admin) untuk memperbarui foto latar Layar Sapa TV & foto sampul acara.
create or replace function public.update_couple_event_photos(
  p_event_id uuid,
  p_backdrop_urls text[] default null,
  p_slideshow_seconds int default null,
  p_album_cover_path text default null,
  p_clear_cover boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_event public.events%rowtype;
  v_clean_urls text[];
  v_sec int;
  v_cover text;
  v_prefix text;
begin
  if p_event_id is null then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan');
  end if;

  if not (
    public.is_event_couple(p_event_id)
    or (public.is_tenant_admin() and public.can_access_event(p_event_id))
  ) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  select * into v_event
  from public.events e
  where e.id = p_event_id;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_ditemukan');
  end if;

  v_clean_urls := v_event.welcome_backdrop_urls;
  if p_backdrop_urls is not null then
    select coalesce(array_agg(u), '{}'::text[])
    into v_clean_urls
    from (
      select btrim(x) as u
      from unnest(p_backdrop_urls) as x
      where btrim(coalesce(x, '')) <> ''
      limit 8
    ) s;
  end if;

  v_sec := v_event.welcome_slideshow_seconds;
  if p_slideshow_seconds is not null then
    v_sec := greatest(3, least(60, p_slideshow_seconds));
  end if;

  update public.events
  set
    welcome_backdrop_urls = v_clean_urls,
    welcome_slideshow_seconds = v_sec,
    updated_at = now()
  where id = p_event_id
  returning * into v_event;

  if p_clear_cover then
    update public.album_configs
    set cover_path = null, updated_at = now()
    where event_id = p_event_id;
  elsif p_album_cover_path is not null then
    v_cover := btrim(p_album_cover_path);
    v_prefix := p_event_id::text || '/';
    if v_cover <> ''
       and left(v_cover, length(v_prefix)) = v_prefix
       and position('..' in v_cover) = 0
       and v_cover !~* '^https?://' then
      update public.album_configs
      set cover_path = v_cover, updated_at = now()
      where event_id = p_event_id;
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'welcome_backdrop_urls', coalesce(to_jsonb(v_event.welcome_backdrop_urls), '[]'::jsonb),
    'welcome_slideshow_seconds', v_event.welcome_slideshow_seconds
  );
end;
$$;

-- ------------------------------------------ 6. HAK EKSEKUSI RPC
revoke all on function public.fetch_couple_portal_public_info(text) from public;
revoke all on function public.apply_guest_merge_request(uuid, jsonb) from public, anon;
revoke all on function public.reject_guest_merge_request(uuid, text) from public, anon;
revoke all on function public.reply_to_event_wish(uuid, text) from public, anon;
revoke all on function public.update_couple_event_photos(uuid, text[], int, text, boolean) from public, anon;

grant execute on function public.fetch_couple_portal_public_info(text) to anon, authenticated;
grant execute on function public.apply_guest_merge_request(uuid, jsonb) to authenticated;
grant execute on function public.reject_guest_merge_request(uuid, text) to authenticated;
grant execute on function public.reply_to_event_wish(uuid, text) to authenticated;
grant execute on function public.update_couple_event_photos(uuid, text[], int, text, boolean) to authenticated;
