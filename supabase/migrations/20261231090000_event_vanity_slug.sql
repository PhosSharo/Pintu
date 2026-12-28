-- =============================================================================
-- Personalized Vanity Invitation URLs: `public.events.slug`
-- =============================================================================
-- 1. Memastikan kolom `public.events.slug` tersedia (huruf kecil alfanumerik +
--    tanda hubung, mis. `zhaky-paul` / `adi-suci`) dengan indeks unik.
-- 2. Auto-generate slug bersih dari nama pasangan/acara setiap kali acara baru
--    dibuat (trigger `events_02b_assign_slug` berjalan sebelum `portal_slug`).
-- 3. Backfill idempoten bagi seluruh acara lama yang belum memiliki `slug`
--    (memprioritaskan `portal_slug` bila valid agar subdomain undangan & portal
--    pengantin selaras secara otomatis).
-- =============================================================================

alter table public.events
  add column if not exists slug text;

create unique index if not exists events_slug_unique
  on public.events (lower(btrim(slug)))
  where slug is not null and btrim(slug) <> '';

-- Pembangkit slug pasangan bersih dari nama acara (mis. "Resepsi Adi & Suci" -> "adi-suci").
create or replace function public.gen_event_slug(p_name text)
returns text
language plpgsql
immutable
as $$
declare
  v_clean text;
  v_prev text;
  v_iter int := 0;
begin
  v_clean := lower(coalesce(p_name, ''));
  -- Buang awalan umum acara secara beruntun agar slug menonjolkan nama pasangan.
  while v_iter < 4 loop
    v_iter := v_iter + 1;
    v_prev := v_clean;
    v_clean := regexp_replace(
      v_clean,
      '^\s*(the\s+wedding\s+of|wedding\s+of|resepsi\s+pernikahan|resepsi\s+keluarga|resepsi|pernikahan|akad\s+nikah|walimatul\s+ursy|keluarga|acara)\s+',
      '',
      'i'
    );
    exit when v_clean = v_prev;
  end loop;

  v_clean := regexp_replace(v_clean, '[^a-z0-9]+', '-', 'g');
  v_clean := regexp_replace(v_clean, '^-+|-+$', '', 'g');
  v_clean := left(v_clean, 56);
  v_clean := regexp_replace(v_clean, '-+$', '', 'g');

  if v_clean = '' or length(v_clean) < 2
     or v_clean in ('www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'static', 'i', 'a', 'sapa') then
    return 'acara-pengantin';
  end if;
  return v_clean;
end;
$$;

create or replace function public.resolve_unique_event_slug(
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
     or v_base in ('www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'static', 'i', 'a', 'sapa') then
    v_base := public.gen_event_slug(p_fallback_name);
  end if;

  v_candidate := v_base;
  while exists (
    select 1
    from public.events e
    where lower(btrim(e.slug)) = v_candidate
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

create or replace function public.events_assign_slug()
returns trigger
language plpgsql
set search_path = public, pg_temp
as $$
declare
  v_preferred text;
begin
  v_preferred := coalesce(
    nullif(btrim(new.slug), ''),
    nullif(btrim(new.portal_slug), '')
  );
  new.slug := public.resolve_unique_event_slug(v_preferred, new.name, new.id);
  return new;
end;
$$;

drop trigger if exists events_02b_assign_slug on public.events;
create trigger events_02b_assign_slug
  before insert on public.events
  for each row execute function public.events_assign_slug();

-- Backfill & normalisasi seluruh acara lama secara idempoten.
alter table public.events disable trigger events_guard_update;

do $$
declare
  v_ev record;
  v_album_slug text;
  v_slug text;
begin
  for v_ev in
    select id, name, slug, portal_slug
    from public.events
    where slug is null
       or btrim(slug) = ''
       or slug !~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
       or length(slug) < 2
       or length(slug) > 64
       or lower(btrim(slug)) in ('www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'static', 'i', 'a', 'sapa')
    order by created_at asc
  loop
    select c.slug into v_album_slug
    from public.album_configs c
    where c.event_id = v_ev.id
    limit 1;

    v_slug := public.resolve_unique_event_slug(
      coalesce(
        nullif(btrim(v_ev.slug), ''),
        nullif(btrim(v_ev.portal_slug), ''),
        nullif(btrim(v_album_slug), ''),
        public.gen_event_slug(v_ev.name)
      ),
      v_ev.name,
      v_ev.id
    );

    update public.events
    set slug = v_slug
    where id = v_ev.id;
  end loop;
end $$;

alter table public.events enable trigger events_guard_update;

do $$
begin
  alter table public.events
    add constraint events_slug_format
    check (
      slug is null
      or (
        slug ~ '^[a-z0-9]+(?:-[a-z0-9]+)*$'
        and length(slug) between 2 and 64
        and slug not in ('www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'static', 'i', 'a', 'sapa')
      )
    );
exception when duplicate_object then null;
end $$;
