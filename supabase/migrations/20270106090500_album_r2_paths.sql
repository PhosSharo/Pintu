-- =============================================================================
-- NERO · Live Wedding Album Cloudflare R2 Relative Key Support (`events/{event_id}/album/...`)
-- =============================================================================
-- Memperbarui `public.register_album_photo` agar menerima key objek Cloudflare R2
-- kanonis (`events/<event_id>/album/<photo_id>.<ext>` dan
-- `events/<event_id>/album/thumbs/<photo_id>.<ext>`) sambil tetap kompatibel
-- mundur dengan pola path lama (`<event_id>/<photo_id>.<ext>`).
-- =============================================================================

create or replace function public.register_album_photo(
  p_slug text,
  p_device_token text,
  p_photo_id uuid,
  p_storage_path text,
  p_thumb_path text,
  p_filter_used text,
  p_width int,
  p_height int,
  p_size_bytes int
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_device text := btrim(coalesce(p_device_token, ''));
  v_storage_path text := btrim(coalesce(p_storage_path, ''));
  v_thumb_path text := btrim(coalesce(p_thumb_path, ''));
  v_filter text := lower(btrim(coalesce(p_filter_used, 'original')));
  v_config public.album_configs%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_ent jsonb;
  v_participant public.album_participants%rowtype;
  v_current_count int := 0;
  v_event_total int := 0;
  v_max_album_photos int := 150;
  v_photo public.album_photos%rowtype;
  v_r2_photo_pattern text;
  v_r2_thumb_pattern text;
  v_legacy_photo_pattern text;
  v_legacy_thumb_pattern text;
  v_valid_r2_pair boolean := false;
  v_valid_legacy_pair boolean := false;
begin
  if v_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  if p_photo_id is null then
    return jsonb_build_object('ok', false, 'error', 'id_foto_tidak_valid');
  end if;

  if v_filter not in ('original', 'warm', 'mono', 'night') then
    return jsonb_build_object('ok', false, 'error', 'filter_tidak_valid');
  end if;

  if coalesce(p_width, 0) <= 0 or coalesce(p_height, 0) <= 0 then
    return jsonb_build_object('ok', false, 'error', 'dimensi_tidak_valid');
  end if;

  if coalesce(p_size_bytes, 0) <= 0 or p_size_bytes > 5242880 then
    return jsonb_build_object('ok', false, 'error', 'ukuran_terlalu_besar');
  end if;

  select * into v_config from public.album_configs c where c.slug = v_slug limit 1;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_event from public.events e where e.id = v_config.event_id for share;
  if not found or v_event.status <> 'aktif' then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  v_ent := public.resolve_event_entitlements_json(v_event.package_preset, v_event.entitlements);
  if not coalesce((v_ent->>'album')::boolean, false)
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'module_disabled');
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;
  if not found or v_tenant.status <> 'active' then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  v_max_album_photos := coalesce(v_event.max_album_photos, v_tenant.max_album_photos, 150);

  select * into v_participant
  from public.album_participants part
  where part.event_id = v_event.id and part.device_token = v_device
  for update;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'peserta_tidak_ditemukan');
  end if;

  if position('..' in v_storage_path) > 0
     or position('..' in v_thumb_path) > 0
     or left(v_storage_path, 1) = '/'
     or left(v_thumb_path, 1) = '/' then
    return jsonb_build_object('ok', false, 'error', 'path_tidak_valid');
  end if;

  v_r2_photo_pattern :=
    '^events/' || v_event.id::text || '/album/' || p_photo_id::text || '\.(webp|jpg|jpeg|png|avif)$';
  v_r2_thumb_pattern :=
    '^events/' || v_event.id::text || '/album/thumbs/' || p_photo_id::text || '\.(webp|jpg|jpeg|png|avif)$';
  v_legacy_photo_pattern :=
    '^' || v_event.id::text || '/' || p_photo_id::text || '\.(webp|jpg|jpeg|png|avif)$';
  v_legacy_thumb_pattern :=
    '^' || v_event.id::text || '/thumbs/' || p_photo_id::text || '\.(webp|jpg|jpeg|png|avif)$';

  v_valid_r2_pair := (v_storage_path ~* v_r2_photo_pattern) and (v_thumb_path ~* v_r2_thumb_pattern);
  v_valid_legacy_pair :=
    (v_storage_path ~* v_legacy_photo_pattern) and (v_thumb_path ~* v_legacy_thumb_pattern);

  if not (v_valid_r2_pair or v_valid_legacy_pair) then
    return jsonb_build_object('ok', false, 'error', 'path_tidak_valid');
  end if;

  select count(*)::int into v_event_total
  from public.album_photos p
  where p.event_id = v_event.id
    and p.moderation_status <> 'rejected';

  if v_event_total >= v_max_album_photos then
    return jsonb_build_object(
      'ok', false,
      'error', 'kuota_album_acara_penuh',
      'max_album_photos', v_max_album_photos,
      'total_photos', v_event_total
    );
  end if;

  select count(*)::int into v_current_count
  from public.album_photos p
  where p.participant_id = v_participant.id
    and p.moderation_status <> 'rejected';

  if v_current_count >= v_config.max_photos_per_guest then
    return jsonb_build_object(
      'ok', false,
      'error', 'kuota_penuh',
      'max_photos_per_guest', v_config.max_photos_per_guest,
      'photo_count', v_current_count
    );
  end if;

  begin
    insert into public.album_photos (
      id,
      event_id,
      participant_id,
      storage_path,
      thumb_path,
      filter_used,
      width,
      height,
      size_bytes,
      moderation_status
    ) values (
      p_photo_id,
      v_event.id,
      v_participant.id,
      v_storage_path,
      v_thumb_path,
      v_filter,
      p_width,
      p_height,
      p_size_bytes,
      'pending'
    )
    returning * into v_photo;
  exception when unique_violation then
    return jsonb_build_object('ok', false, 'error', 'foto_sudah_ada');
  end;

  return jsonb_build_object(
    'ok', true,
    'photo', jsonb_build_object(
      'id', v_photo.id,
      'event_id', v_photo.event_id,
      'participant_id', v_photo.participant_id,
      'participant_name', v_participant.display_name,
      'storage_path', v_photo.storage_path,
      'thumb_path', v_photo.thumb_path,
      'filter_used', v_photo.filter_used,
      'width', v_photo.width,
      'height', v_photo.height,
      'size_bytes', v_photo.size_bytes,
      'is_hidden', v_photo.is_hidden,
      'moderation_status', v_photo.moderation_status,
      'moderated_at', v_photo.moderated_at,
      'is_mine', true,
      'created_at', v_photo.created_at
    ),
    'photo_count', v_current_count + 1
  );
end;
$$;

revoke all on function public.register_album_photo(text, text, uuid, text, text, text, int, int, int) from public;
grant execute on function public.register_album_photo(text, text, uuid, text, text, text, int, int, int) to anon, authenticated;
