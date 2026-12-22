-- Undangan digital publik, RSVP, QR pass, dan layar sapa.

-- --------------------------------------------------------------------------- events
alter table public.events
  add column if not exists slug text,
  add column if not exists invitation_config jsonb not null default '{}'::jsonb;

alter table public.events
  add constraint events_invitation_config_is_object
  check (jsonb_typeof(invitation_config) = 'object');

create unique index if not exists events_slug_unique
  on public.events (lower(btrim(slug)))
  where slug is not null and btrim(slug) <> '';

-- --------------------------------------------------------------------------- guests
alter table public.guests
  add column if not exists invite_token text,
  add column if not exists phone_wa text,
  add column if not exists wa_sent_at timestamptz,
  add column if not exists rsvp_status text not null default 'pending',
  add column if not exists rsvp_pax integer,
  add column if not exists rsvp_note text,
  add column if not exists rsvp_at timestamptz,
  add column if not exists souvenir_claimed boolean not null default false,
  add column if not exists gift_note text;

alter table public.guests
  add constraint guests_rsvp_status_allowed
  check (rsvp_status in ('pending', 'attending', 'declined'));

alter table public.guests
  add constraint guests_invite_token_format
  check (invite_token is null or invite_token ~ '^[A-Za-z0-9_-]{8,12}$');

create unique index if not exists guests_invite_token_unique
  on public.guests (invite_token)
  where invite_token is not null;

create index if not exists guests_invite_token_idx on public.guests (invite_token);
create index if not exists guests_event_id_idx on public.guests (event_id);

-- Token undangan: 8 karakter URL-safe
create or replace function public.gen_invite_token()
returns text
language plpgsql
volatile
as $$
declare
  chars text := 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghjkmnpqrstuvwxyz23456789';
  out text := '';
  i int;
begin
  for i in 1..8 loop
    out := out || substr(chars, 1 + floor(random() * length(chars))::int, 1);
  end loop;
  return out;
end;
$$;

create or replace function public.guests_assign_invite_token()
returns trigger
language plpgsql
as $$
declare
  tries int := 0;
  tok text;
begin
  if new.invite_token is not null and btrim(new.invite_token) <> '' then
    return new;
  end if;
  loop
    tries := tries + 1;
    tok := public.gen_invite_token();
    exit when not exists (select 1 from public.guests g where g.invite_token = tok);
    if tries > 40 then
      raise exception 'could not generate unique invite_token';
    end if;
  end loop;
  new.invite_token := tok;
  return new;
end;
$$;

drop trigger if exists guests_assign_invite_token on public.guests;
create trigger guests_assign_invite_token
before insert on public.guests
for each row execute function public.guests_assign_invite_token();

-- Backfill tamu yang sudah ada
do $$
declare
  r record;
  tries int;
  tok text;
begin
  for r in select id from public.guests where invite_token is null loop
    tries := 0;
    loop
      tries := tries + 1;
      tok := public.gen_invite_token();
      exit when not exists (select 1 from public.guests g where g.invite_token = tok);
      if tries > 40 then
        raise exception 'backfill invite_token failed for guest %', r.id;
      end if;
    end loop;
    update public.guests set invite_token = tok where id = r.id;
  end loop;
end;
$$;

alter table public.guests alter column invite_token set not null;

-- --------------------------------------------------------------------------- RPC publik (tanpa sesi)
create or replace function public.fetch_public_invitation(p_token text)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_guest public.guests%rowtype;
  v_event public.events%rowtype;
  v_table_name text;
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
      'invitation_config', coalesce(v_event.invitation_config, '{}'::jsonb)
    )
  );
end;
$$;

create or replace function public.submit_public_rsvp(
  p_token text,
  p_status text,
  p_pax integer,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_guest public.guests%rowtype;
  v_event public.events%rowtype;
  v_pax int;
  v_note text;
begin
  if p_status not in ('attending', 'declined') then
    raise exception 'status RSVP tidak valid';
  end if;

  select * into v_guest
  from public.guests g
  where g.invite_token = btrim(p_token)
  for update;
  if not found then
    return jsonb_build_object('ok', false, 'error', 'undangan_tidak_ditemukan');
  end if;

  select * into v_event from public.events e where e.id = v_guest.event_id;
  if not found or v_event.status <> 'aktif' then
    return jsonb_build_object('ok', false, 'error', 'acara_tidak_aktif');
  end if;

  if not coalesce((v_event.module_flags->>'invitation')::boolean, false) then
    return jsonb_build_object('ok', false, 'error', 'undangan_nonaktif');
  end if;

  v_pax := case when p_status = 'attending' then greatest(1, least(coalesce(p_pax, 1), v_guest.people_invited)) else null end;
  v_note := nullif(btrim(coalesce(p_note, '')), '');

  update public.guests
  set
    rsvp_status = p_status,
    rsvp_pax = v_pax,
    rsvp_note = v_note,
    rsvp_at = now(),
    updated_at = now()
  where id = v_guest.id;

  return jsonb_build_object(
    'ok', true,
    'rsvp_status', p_status,
    'rsvp_pax', v_pax,
    'rsvp_note', v_note,
    'rsvp_at', now()
  );
end;
$$;

revoke all on function public.fetch_public_invitation(text) from public;
revoke all on function public.submit_public_rsvp(text, text, integer, text) from public;
grant execute on function public.fetch_public_invitation(text) to anon, authenticated;
grant execute on function public.submit_public_rsvp(text, text, integer, text) to anon, authenticated;

-- Layar sapa: baca kedatangan & nama tamu untuk acara dengan modul undangan aktif
create policy guests_sapa_select on public.guests
for select to anon
using (
  exists (
    select 1 from public.events e
    where e.id = event_id
      and e.status = 'aktif'
      and coalesce((e.module_flags->>'invitation')::boolean, false)
  )
);

create policy arrivals_sapa_select on public.arrivals
for select to anon
using (
  exists (
    select 1 from public.events e
    where e.id = event_id
      and e.status = 'aktif'
      and coalesce((e.module_flags->>'invitation')::boolean, false)
  )
);

create policy events_sapa_select on public.events
for select to anon
using (
  status = 'aktif'
  and coalesce((module_flags->>'invitation')::boolean, false)
);

create policy seat_tables_sapa_select on public.seat_tables
for select to anon
using (
  exists (
    select 1 from public.events e
    where e.id = event_id
      and e.status = 'aktif'
      and coalesce((e.module_flags->>'invitation')::boolean, false)
  )
);

create policy guest_tiers_sapa_select on public.guest_tiers
for select to anon
using (
  exists (
    select 1 from public.events e
    where e.id = event_id
      and e.status = 'aktif'
      and coalesce((e.module_flags->>'invitation')::boolean, false)
  )
);