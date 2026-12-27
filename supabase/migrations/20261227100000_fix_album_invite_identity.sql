-- Memperbaiki isolasi identitas tamu undangan vs sesi anonim di Album Acara:
-- 1. Saat `p_invite_token` valid untuk `v_event.id`, selesaikan / ikat peserta
--    secara ketat berdasarkan `(event_id, guest_id)` terlebih dahulu.
-- 2. Saat anonim (tanpa invite valid), selesaikan / ikat peserta secara ketat
--    berdasarkan `(event_id, device_token)` dengan `guest_id IS NULL`.
-- 3. Sinkronkan `device_token` pada baris peserta tamu undangan yang ditemukan
--    (jika belum dipakai baris lain di acara yang sama) agar unggah, Foto Saya,
--    dan hapus foto sendiri tetap bekerja di perangkat baru atau setelah reset.

create index if not exists album_participants_event_guest_idx
  on public.album_participants (event_id, guest_id)
  where guest_id is not null;

create or replace function public.fetch_public_album(
  p_slug text,
  p_device_token text default null,
  p_invite_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_device text := nullif(btrim(coalesce(p_device_token, '')), '');
  v_invite text := nullif(btrim(coalesce(p_invite_token, '')), '');
  v_config public.album_configs%rowtype;
  v_event public.events%rowtype;
  v_is_revealed boolean;
  v_total_photos int := 0;
  v_participant_count int := 0;
  v_participant public.album_participants%rowtype;
  v_has_participant boolean := false;
  v_participant_photo_count int := 0;
  v_prefill_name text := null;
  v_guest_id uuid := null;
begin
  if v_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_config
  from public.album_configs c
  where c.slug = v_slug
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_event
  from public.events e
  where e.id = v_config.event_id;

  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  v_is_revealed := public.album_is_revealed(v_config.reveal_mode, v_config.reveal_at);

  select count(*)::int into v_total_photos
  from public.album_photos p
  where p.event_id = v_event.id and p.is_hidden = false;

  select count(*)::int into v_participant_count
  from public.album_participants part
  where part.event_id = v_event.id;

  if v_invite is not null then
    select g.id, nullif(btrim(g.name), '') into v_guest_id, v_prefill_name
    from public.guests g
    where g.event_id = v_event.id and g.invite_token = v_invite
    limit 1;
  end if;

  if v_guest_id is not null then
    select * into v_participant
    from public.album_participants part
    where part.event_id = v_event.id and part.guest_id = v_guest_id
    order by part.created_at asc
    limit 1;

    if found then
      if v_device is not null
         and v_participant.device_token <> v_device
         and not exists (
           select 1 from public.album_participants other
           where other.event_id = v_event.id
             and other.device_token = v_device
             and other.id <> v_participant.id
         ) then
        update public.album_participants
        set device_token = v_device
        where id = v_participant.id
        returning * into v_participant;
      end if;

      v_has_participant := true;
      select count(*)::int into v_participant_photo_count
      from public.album_photos p
      where p.participant_id = v_participant.id;
    end if;
  elsif v_device is not null then
    select * into v_participant
    from public.album_participants part
    where part.event_id = v_event.id
      and part.device_token = v_device
      and part.guest_id is null
    limit 1;

    if found then
      v_has_participant := true;
      select count(*)::int into v_participant_photo_count
      from public.album_photos p
      where p.participant_id = v_participant.id;
    end if;
  end if;

  return jsonb_build_object(
    'ok', true,
    'config', jsonb_build_object(
      'event_id', v_config.event_id,
      'slug', v_config.slug,
      'cover_path', v_config.cover_path,
      'reveal_mode', v_config.reveal_mode,
      'reveal_at', v_config.reveal_at,
      'max_photos_per_guest', v_config.max_photos_per_guest,
      'default_filter', v_config.default_filter,
      'guest_can_view_all', v_config.guest_can_view_all,
      'created_at', v_config.created_at,
      'updated_at', v_config.updated_at
    ),
    'event', jsonb_build_object(
      'id', v_event.id,
      'name', v_event.name,
      'date', v_event.date,
      'couple_names', nullif(btrim(coalesce(v_event.invitation_config->>'coupleNames', '')), '')
    ),
    'is_revealed', v_is_revealed,
    'total_photos', v_total_photos,
    'participant_count', v_participant_count,
    'participant', case
      when v_has_participant then jsonb_build_object(
        'id', v_participant.id,
        'event_id', v_participant.event_id,
        'display_name', v_participant.display_name,
        'guest_id', v_participant.guest_id,
        'photo_count', v_participant_photo_count,
        'created_at', v_participant.created_at
      )
      else null
    end,
    'prefill_guest_name', v_prefill_name
  );
end;
$$;

create or replace function public.join_public_album(
  p_slug text,
  p_display_name text,
  p_device_token text,
  p_invite_token text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_slug text := lower(btrim(coalesce(p_slug, '')));
  v_name text := btrim(coalesce(p_display_name, ''));
  v_device text := btrim(coalesce(p_device_token, ''));
  v_invite text := nullif(btrim(coalesce(p_invite_token, '')), '');
  v_config public.album_configs%rowtype;
  v_event public.events%rowtype;
  v_guest_id uuid := null;
  v_participant public.album_participants%rowtype;
  v_photo_count int := 0;
  v_device_owner_id uuid := null;
begin
  if v_slug = '' then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  if length(v_name) < 1 or length(v_name) > 60 then
    return jsonb_build_object('ok', false, 'error', 'nama_tidak_valid');
  end if;

  if length(v_device) < 1 or length(v_device) > 128 then
    return jsonb_build_object('ok', false, 'error', 'perangkat_tidak_valid');
  end if;

  select * into v_config
  from public.album_configs c
  where c.slug = v_slug
  limit 1;

  if not found then
    return jsonb_build_object('ok', false, 'error', 'album_tidak_ditemukan');
  end if;

  select * into v_event
  from public.events e
  where e.id = v_config.event_id;

  if not found
     or v_event.status <> 'aktif'
     or not coalesce((v_event.module_flags->>'album')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'album_nonaktif');
  end if;

  if v_invite is not null then
    select g.id into v_guest_id
    from public.guests g
    where g.event_id = v_event.id and g.invite_token = v_invite
    limit 1;
  end if;

  if v_guest_id is not null then
    -- Jalur undangan: ikat ketat pada (event_id, guest_id).
    select * into v_participant
    from public.album_participants part
    where part.event_id = v_event.id and part.guest_id = v_guest_id
    order by part.created_at asc
    limit 1;

    if found then
      select part.id into v_device_owner_id
      from public.album_participants part
      where part.event_id = v_event.id
        and part.device_token = v_device
        and part.id <> v_participant.id
      limit 1;

      update public.album_participants
      set device_token = case when v_device_owner_id is null then v_device else device_token end,
          display_name = v_name
      where id = v_participant.id
      returning * into v_participant;
    else
      select part.id into v_device_owner_id
      from public.album_participants part
      where part.event_id = v_event.id and part.device_token = v_device
      limit 1;

      if v_device_owner_id is not null then
        -- Token perangkat dipakai baris lain: jangan pernah menimpa identitas peserta lain.
        return jsonb_build_object('ok', false, 'error', 'perangkat_tidak_valid');
      end if;

      insert into public.album_participants (event_id, device_token, display_name, guest_id)
      values (v_event.id, v_device, v_name, v_guest_id)
      returning * into v_participant;
    end if;
  else
    -- Jalur anonim: ikat ketat pada (event_id, device_token) dengan guest_id IS NULL.
    select * into v_participant
    from public.album_participants part
    where part.event_id = v_event.id
      and part.device_token = v_device
      and part.guest_id is null
    limit 1;

    if found then
      update public.album_participants
      set display_name = v_name
      where id = v_participant.id
      returning * into v_participant;
    else
      if exists (
        select 1 from public.album_participants part
        where part.event_id = v_event.id and part.device_token = v_device
      ) then
        return jsonb_build_object('ok', false, 'error', 'perangkat_tidak_valid');
      end if;

      insert into public.album_participants (event_id, device_token, display_name, guest_id)
      values (v_event.id, v_device, v_name, null)
      returning * into v_participant;
    end if;
  end if;

  select count(*)::int into v_photo_count
  from public.album_photos p
  where p.participant_id = v_participant.id;

  return jsonb_build_object(
    'ok', true,
    'participant', jsonb_build_object(
      'id', v_participant.id,
      'event_id', v_participant.event_id,
      'display_name', v_participant.display_name,
      'guest_id', v_participant.guest_id,
      'photo_count', v_photo_count,
      'created_at', v_participant.created_at
    ),
    'photo_count', v_photo_count
  );
end;
$$;

revoke all on function public.fetch_public_album(text, text, text) from public;
revoke all on function public.join_public_album(text, text, text, text) from public;
grant execute on function public.fetch_public_album(text, text, text) to anon, authenticated;
grant execute on function public.join_public_album(text, text, text, text) to anon, authenticated;
