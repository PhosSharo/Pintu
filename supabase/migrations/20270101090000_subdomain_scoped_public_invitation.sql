-- =============================================================================
-- Isolasi Subdomain Acara pada Undangan Digital Publik (`fetch_public_invitation`)
-- =============================================================================
-- 1. Menyertakan `slug` dan `portal_slug` di payload `event` dari `fetch_public_invitation`.
-- 2. Menambahkan parameter opsional `p_event_slug text default null` agar saat undangan
--    dibuka lewat `{eventSlug}.neromoments.com`, token milik acara lain langsung ditolak
--    di tingkat database (kebocoran undangan lintas pernikahan mustahil terjadi).
-- =============================================================================

create or replace function public.fetch_public_invitation(
  p_token text,
  p_event_slug text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_guest public.guests%rowtype;
  v_event public.events%rowtype;
  v_tenant public.tenants%rowtype;
  v_table_name text;
  v_album_slug text := null;
  v_allowed text[];
  v_requested_template text;
  v_effective_template text;
  v_video_mode text;
  v_max_photos integer;
  v_expected_slug text;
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

  -- Penjaga isolasi subdomain acara: tolak token bila tidak cocok dengan slug subdomain aktif.
  v_expected_slug := lower(nullif(btrim(coalesce(p_event_slug, '')), ''));
  if v_expected_slug is not null then
    if lower(coalesce(nullif(btrim(v_event.slug), ''), '')) <> v_expected_slug
       and lower(coalesce(nullif(btrim(v_event.portal_slug), ''), '')) <> v_expected_slug then
      return null;
    end if;
  end if;

  if not coalesce((v_event.module_flags->>'invitation')::boolean, false) then
    return null;
  end if;

  select * into v_tenant from public.tenants t where t.id = v_event.tenant_id;

  v_allowed := coalesce(
    v_event.allowed_invitation_templates,
    v_tenant.allowed_invitation_templates,
    array['ivory-editorial', 'keraton-noir-25d']::text[]
  );
  v_video_mode := coalesce(v_event.invitation_video_mode, v_tenant.invitation_video_mode, 'embed');
  v_max_photos := coalesce(v_event.max_invitation_photos, v_tenant.max_invitation_photos, 8);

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
      'slug', v_event.slug,
      'portal_slug', v_event.portal_slug,
      'invitation_template', v_effective_template,
      'invitation_config', coalesce(v_event.invitation_config, '{}'::jsonb),
      'invitation_video_mode', v_video_mode,
      'max_invitation_photos', v_max_photos,
      'welcome_backdrop_urls', coalesce(to_jsonb(v_event.welcome_backdrop_urls), '[]'::jsonb),
      'album_slug', v_album_slug
    )
  );
end;
$$;

revoke all on function public.fetch_public_invitation(text, text) from public;
grant execute on function public.fetch_public_invitation(text, text) to anon, authenticated;
