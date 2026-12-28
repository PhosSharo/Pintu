-- =============================================================================
-- Support Gated Guest Deletion via Couple Merge Requests
-- =============================================================================
-- Memperbarui RPC `public.apply_guest_merge_request(p_request_id, p_resolutions)`
-- agar mendukung keputusan `'delete'` ketika pengantin mengajukan penghapusan
-- tamu dari Portal Pengantin dan Admin WO menyetujuinya saat Tinjauan Merge.
-- - Pengantin tetap TIDAK pernah memutasi `public.guests` secara langsung.
-- - Penghapusan hanya dieksekusi setelah Admin WO meninjau & menyetujui merge.
-- - Ringkasan `merge_summary` & `audit_logs` mencatat jumlah `deleted`.
-- =============================================================================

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
