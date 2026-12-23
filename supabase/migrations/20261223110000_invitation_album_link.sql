-- =============================================================================
-- Album Acara (V1) — Milestone 5: Tautan Album Aman di Kartu Akses Tamu (/i/:token)
-- =============================================================================
-- Memperbarui `fetch_public_invitation(p_token)` secara backwards-compatible
-- agar mengembalikan `event.album_slug` HANYA ketika:
--   1. `events.status = 'aktif'`
--   2. `events.module_flags->>'album' = 'true'`
--   3. Baris `public.album_configs` sudah dibuat untuk acara tersebut.
-- Tabel `album_configs` tetap terkunci dari `anon`.
-- =============================================================================

create or replace function public.fetch_public_invitation(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_guest public.guests%rowtype;
  v_event public.events%rowtype;
  v_table_name text;
  v_album_slug text := null;
begin
  select * into v_guest
  from public.guests g
  where g.invite_token = btrim(p_token)
  limit 1;
  if not found then
    return null;
  end if;

  select * into v_event from public.events e where e.id = v_guest.event_id;
  if not found or v_event.status <> 'aktif' then
    return null;
  end if;

  if not coalesce((v_event.module_flags->>'invitation')::boolean, false) then
    return null;
  end if;

  if v_guest.table_id is not null then
    select t.name into v_table_name from public.seat_tables t where t.id = v_guest.table_id;
  end if;

  if coalesce((v_event.module_flags->>'album')::boolean, false) then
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
      'invitation_config', coalesce(v_event.invitation_config, '{}'::jsonb),
      'album_slug', v_album_slug
    )
  );
end;
$$;

revoke all on function public.fetch_public_invitation(text) from public;
grant execute on function public.fetch_public_invitation(text) to anon, authenticated;
