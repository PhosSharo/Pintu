-- =============================================================================
-- Reserve `"media"` (and full Cloudflare Worker reserved subdomain set) on
-- `public.events` (`slug` & `portal_slug`)
-- =============================================================================
-- 1. Adds `CHECK` constraint `events_reserved_slug_check` (`NOT VALID` so
--    existing rows are never broken) blocking all 17 reserved subdomains on
--    both `public.events.slug` and `public.events.portal_slug` (allowing NULL).
-- 2. Syncs `gen_event_slug`, `resolve_unique_event_slug`, `gen_portal_slug`,
--    and `resolve_unique_portal_slug` so `BEFORE INSERT` triggers never emit a
--    reserved subdomain that would violate `events_reserved_slug_check`.
-- =============================================================================

do $$
begin
  if not exists (
    select 1
    from pg_constraint
    where conname = 'events_reserved_slug_check'
      and conrelid = 'public.events'::regclass
  ) then
    alter table public.events
      add constraint events_reserved_slug_check
      check (
        (
          slug is null
          or lower(btrim(slug)) not in (
            'www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'media',
            'static', 'i', 'a', 'sapa', 'cdn', 'assets', 'docs', 'status', 'support'
          )
        )
        and (
          portal_slug is null
          or lower(btrim(portal_slug)) not in (
            'www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'media',
            'static', 'i', 'a', 'sapa', 'cdn', 'assets', 'docs', 'status', 'support'
          )
        )
      ) not valid;
  end if;
end $$;

create or replace function public.gen_event_slug(p_name text)
returns text
language plpgsql
immutable
set search_path = public, pg_temp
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
     or v_clean in (
       'www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'media',
       'static', 'i', 'a', 'sapa', 'cdn', 'assets', 'docs', 'status', 'support'
     ) then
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
     or v_base in (
       'www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'media',
       'static', 'i', 'a', 'sapa', 'cdn', 'assets', 'docs', 'status', 'support'
     ) then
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

create or replace function public.gen_portal_slug(p_name text)
returns text
language plpgsql
immutable
set search_path = public, pg_temp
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
     or v_clean in (
       'www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'media',
       'static', 'i', 'a', 'sapa', 'cdn', 'assets', 'docs', 'status', 'support'
     ) then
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
     or v_base in (
       'www', 'app', 'admin', 'api', 'bride', 'console', 'mail', 'media',
       'static', 'i', 'a', 'sapa', 'cdn', 'assets', 'docs', 'status', 'support'
     ) then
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
