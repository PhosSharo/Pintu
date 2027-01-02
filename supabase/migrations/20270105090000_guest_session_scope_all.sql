-- =============================================================================
-- Split Invitation End-to-End: Guest `session_scope` (`all` | `akad` | `resepsi`)
-- =============================================================================
-- 1. Menyelaraskan kolom `public.guests.session_scope` ke nilai kanonik
--    `'all' | 'akad' | 'resepsi'` dengan bawaan `'all'` (memigrasikan nilai lama
--    `'keduanya'` -> `'all'` secara idempoten).
-- 2. Menambahkan indeks `(event_id, session_scope)` untuk filter & agregasi cepat.
-- 3. Memperbarui RPC:
--    - `public.fetch_public_invitation(p_token, p_event_slug)`
--    - `public.apply_guest_merge_request(p_request_id, p_resolutions)`
-- 4. Menambahkan RPC `public.bulk_update_guests_session_scope` agar WO Admin dan
--    Portal Pengantin (termasuk paket Invitation-only: Lite, Signature, Exclusive)
--    dapat memperbarui sesi banyak tamu sekaligus secara aman & terisolasi.
-- =============================================================================

-- ---------------------------------------------------------------------------
-- 1. HELPER NORMALISASI NILAI SESI
-- ---------------------------------------------------------------------------
create or replace function public.normalize_guest_session_scope(p_raw text)
returns text
language sql
immutable
as $$
  select case lower(btrim(coalesce(p_raw, '')))
    when 'akad' then 'akad'
    when 'hanya akad' then 'akad'
    when 'akad nikah' then 'akad'
    when 'resepsi' then 'resepsi'
    when 'hanya resepsi' then 'resepsi'
    else 'all'
  end;
$$;

revoke all on function public.normalize_guest_session_scope(text) from public;
grant execute on function public.normalize_guest_session_scope(text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 2. KOLOM, BACKFILL, CONSTRAINT, & INDEKS `public.guests.session_scope`
-- ---------------------------------------------------------------------------
alter table public.guests
  add column if not exists session_scope text not null default 'all';

alter table public.guests
  drop constraint if exists guests_session_scope_allowed;

update public.guests
set session_scope = public.normalize_guest_session_scope(session_scope)
where session_scope is null
   or session_scope not in ('all', 'akad', 'resepsi');

alter table public.guests
  alter column session_scope set default 'all',
  alter column session_scope set not null;

alter table public.guests
  add constraint guests_session_scope_allowed
  check (session_scope in ('all', 'akad', 'resepsi'));

create index if not exists guests_event_session_scope_idx
  on public.guests (event_id, session_scope);

-- ---------------------------------------------------------------------------
-- 3. PERBARUI `fetch_public_invitation(p_token, p_event_slug)`
-- ---------------------------------------------------------------------------
create or replace function public.fetch_public_invitation(
  p_token text,
  p_event_slug text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_token text := btrim(coalesce(p_token, ''));
  v_expected_slug text := lower(btrim(coalesce(p_event_slug, '')));
  v_guest public.guests%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_ent jsonb;
  v_table_name text := null;
  v_album_slug text := null;
  v_allowed text[];
  v_requested_template text;
  v_effective_template text;
  v_max_assets integer;
begin
  if v_token = '' or v_expected_slug = '' then
    return null;
  end if;

  select * into v_guest
  from public.guests g
  where g.invite_token = v_token
  limit 1;
  if not found then
    return null;
  end if;

  select * into v_event from public.events e where e.id = v_guest.event_id;
  if not found or v_event.status <> 'aktif' then
    return null;
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return null;
  end if;

  if lower(coalesce(nullif(btrim(v_event.slug), ''), '')) <> v_expected_slug
     and lower(coalesce(nullif(btrim(v_event.portal_slug), ''), '')) <> v_expected_slug then
    return null;
  end if;

  v_ent := public.resolve_event_entitlements_json(v_event.package_preset, v_event.entitlements);

  if not coalesce((v_ent->>'invitation')::boolean, false)
     or not coalesce((v_event.module_flags->>'invitation')::boolean, false) then
    return jsonb_build_object(
      'error', 'module_disabled',
      'event', jsonb_build_object(
        'id', v_event.id,
        'name', v_event.name,
        'package_preset', v_event.package_preset,
        'entitlements', v_ent
      )
    );
  end if;

  v_allowed := public.allowed_templates_for_theme_tier(v_ent->>'theme_tier');
  v_max_assets := case
    when (v_ent ? 'max_assets') and v_ent->'max_assets' <> 'null'::jsonb
      then (v_ent->>'max_assets')::integer
    else 9999
  end;

  v_requested_template := case
    when v_event.invitation_template = 'sage-botanika' then 'ivory-editorial'
    else v_event.invitation_template
  end;

  if public.is_valid_invitation_template(v_requested_template)
     and (v_requested_template = any(v_allowed)) then
    v_effective_template := v_requested_template;
  elsif coalesce(array_length(v_allowed, 1), 0) > 0 then
    v_effective_template := v_allowed[1];
  else
    v_effective_template := 'ivory-editorial';
  end if;

  -- Only expose table assignment when Guestbook + Seating are enabled
  if v_guest.table_id is not null
     and coalesce((v_ent->>'guestbook')::boolean, false)
     and coalesce((v_ent->>'seating')::boolean, false) then
    select t.name into v_table_name from public.seat_tables t where t.id = v_guest.table_id;
  end if;

  -- Only expose Live Album link when Album is enabled
  if coalesce((v_ent->>'album')::boolean, false)
     and coalesce((v_event.module_flags->>'album')::boolean, false) then
    select nullif(btrim(c.slug), '') into v_album_slug
    from public.album_configs c
    where c.event_id = v_event.id
    limit 1;
  end if;

  return jsonb_build_object(
    'guest', jsonb_build_object(
      'id', v_guest.id,
      'title', v_guest.title,
      'name', v_guest.name,
      'people_invited', v_guest.people_invited,
      'invite_token', v_guest.invite_token,
      'session_scope', public.normalize_guest_session_scope(v_guest.session_scope),
      'rsvp_status', v_guest.rsvp_status,
      'rsvp_pax', v_guest.rsvp_pax,
      'rsvp_note', v_guest.rsvp_note,
      'rsvp_at', v_guest.rsvp_at,
      'table_name', v_table_name
    ),
    'event', jsonb_build_object(
      'id', v_event.id,
      'name', v_event.name,
      'date', v_event.date,
      'slug', v_event.slug,
      'portal_slug', v_event.portal_slug,
      'package_preset', v_event.package_preset,
      'entitlements', v_ent,
      'invitation_template', v_effective_template,
      'invitation_config', coalesce(v_event.invitation_config, '{}'::jsonb),
      'invitation_video_mode', 'embed_and_upload',
      'max_invitation_photos', v_max_assets,
      'welcome_backdrop_urls', coalesce(to_jsonb(v_event.welcome_backdrop_urls), '[]'::jsonb),
      'album_slug', v_album_slug
    )
  );
end;
$$;

revoke all on function public.fetch_public_invitation(text, text) from public;
grant execute on function public.fetch_public_invitation(text, text) to anon, authenticated;

-- ---------------------------------------------------------------------------
-- 4. PERBARUI `apply_guest_merge_request(p_request_id, p_resolutions)`
--    agar menyimpan `session_scope` saat insert maupun update.
-- ---------------------------------------------------------------------------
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
  v_has_session_scope boolean;
  v_session_scope text;
  v_category_id uuid;
  v_tier_id uuid;
  v_default_tier_id uuid;
  v_next_cat_sort int;
  v_inserted int := 0;
  v_updated int := 0;
  v_deleted int := 0;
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

    if v_decision = 'delete' then
      v_target_guest_id := null;
      begin
        v_target_guest_id := nullif(btrim(coalesce(v_item->>'targetGuestId', '')), '')::uuid;
      exception when invalid_text_representation then
        v_target_guest_id := null;
      end;

      if v_target_guest_id is not null then
        delete from public.guests g
        where g.id = v_target_guest_id
          and g.event_id = v_req.event_id;
        if found then
          v_deleted := v_deleted + 1;
        else
          v_skipped := v_skipped + 1;
        end if;
      else
        v_skipped := v_skipped + 1;
      end if;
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
    v_has_session_scope := (v_item ? 'sessionScope') or (v_item ? 'session_scope');
    v_session_scope := public.normalize_guest_session_scope(
      coalesce(v_item->>'sessionScope', v_item->>'session_scope')
    );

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
          session_scope = case when v_has_session_scope then v_session_scope else session_scope end,
          updated_at = now()
        where id = v_target_guest_id
          and event_id = v_req.event_id;

        v_updated := v_updated + 1;
      else
        v_skipped := v_skipped + 1;
      end if;
    elsif v_decision = 'insert' then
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
        phone_wa,
        session_scope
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
        v_phone_wa,
        v_session_scope
      );
      v_inserted := v_inserted + 1;
    else
      v_skipped := v_skipped + 1;
    end if;
  end loop;

  v_summary := jsonb_build_object(
    'inserted', v_inserted,
    'updated', v_updated,
    'deleted', v_deleted,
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
    format(
      'Menggabungkan pengajuan pengantin: %s baru, %s diperbarui, %s dihapus, %s dilewati',
      v_inserted,
      v_updated,
      v_deleted,
      v_skipped
    )
  );

  return jsonb_build_object(
    'ok', true,
    'inserted', v_inserted,
    'updated', v_updated,
    'deleted', v_deleted,
    'skipped', v_skipped
  );
end;
$$;

revoke all on function public.apply_guest_merge_request(uuid, jsonb) from public;
grant execute on function public.apply_guest_merge_request(uuid, jsonb) to authenticated;

-- ---------------------------------------------------------------------------
-- 5. RPC BULK UPDATE `session_scope` UNTUK WO ADMIN & PORTAL PENGANTIN
--    (Terbuka untuk seluruh tier paket undangan: Lite, Signature, Exclusive, Full Suite)
-- ---------------------------------------------------------------------------
create or replace function public.bulk_update_guests_session_scope(
  p_event_id uuid,
  p_guest_ids uuid[],
  p_session_scope text
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_scope text := lower(btrim(coalesce(p_session_scope, '')));
  v_updated integer := 0;
begin
  if p_event_id is null or coalesce(array_length(p_guest_ids, 1), 0) = 0 then
    return jsonb_build_object('ok', false, 'error', 'payload_tidak_valid');
  end if;

  if v_scope not in ('all', 'akad', 'resepsi') then
    return jsonb_build_object('ok', false, 'error', 'sesi_tidak_valid');
  end if;

  if not (
    (public.is_tenant_admin() and public.can_access_event(p_event_id))
    or public.is_event_couple(p_event_id)
  ) then
    return jsonb_build_object('ok', false, 'error', 'forbidden');
  end if;

  update public.guests
  set
    session_scope = v_scope,
    updated_at = now()
  where event_id = p_event_id
    and id = any(p_guest_ids);

  get diagnostics v_updated = row_count;

  return jsonb_build_object(
    'ok', true,
    'updated', v_updated,
    'session_scope', v_scope
  );
end;
$$;

revoke all on function public.bulk_update_guests_session_scope(uuid, uuid[], text) from public;
grant execute on function public.bulk_update_guests_session_scope(uuid, uuid[], text) to authenticated;
