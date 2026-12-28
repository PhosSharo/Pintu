-- =============================================================================
-- NERO · Album Acara: Batas Kuota Tamu 5 Foto & Foto Asli Tanpa Filter Film
--
-- 1. Menurunkan batas maksimal kuota foto per tamu (`album_configs.max_photos_per_guest`)
--    dari 20 (maks 200) menjadi bawaan 5 (rentang 1..5).
-- 2. Menyamakan seluruh acara eksisting yang kuotanya > 5 menjadi 5 foto/tamu dan
--    menyetel `default_filter = 'original'` (Asli).
-- 3. Memperbarui `ensure_event_album_config()` agar acara baru otomatis dibuat
--    dengan kuota 5 foto/tamu dan mode foto Asli (`'original'`).
-- =============================================================================

update public.album_configs
set
  max_photos_per_guest = least(greatest(max_photos_per_guest, 1), 5),
  default_filter = 'original'
where max_photos_per_guest > 5
   or max_photos_per_guest < 1
   or default_filter <> 'original';

alter table public.album_configs
  alter column max_photos_per_guest set default 5,
  alter column default_filter set default 'original';

alter table public.album_configs
  drop constraint if exists album_configs_max_photos_range;

alter table public.album_configs
  add constraint album_configs_max_photos_range
    check (max_photos_per_guest >= 1 and max_photos_per_guest <= 5);

create or replace function public.ensure_event_album_config(
  p_event_id uuid,
  p_name text
)
returns text
language plpgsql
security definer
set search_path = public, pg_temp
as $$
declare
  v_existing text;
  v_base text;
  v_candidate text;
  v_n int := 1;
  v_alphabet constant text := 'abcdefghjkmnpqrstuvwxyz23456789';
  v_rand text;
  v_i int;
begin
  select c.slug into v_existing
  from public.album_configs c
  where c.event_id = p_event_id
  limit 1;

  if v_existing is not null then
    return v_existing;
  end if;

  v_base := public.gen_album_slug(p_name);
  v_candidate := v_base;

  while exists (select 1 from public.album_configs c where c.slug = v_candidate) loop
    v_n := v_n + 1;
    if v_n <= 20 then
      v_candidate := left(v_base, 74) || '-' || v_n::text;
    else
      v_rand := '';
      for v_i in 1..4 loop
        v_rand := v_rand || substr(v_alphabet, 1 + floor(random() * length(v_alphabet))::int, 1);
      end loop;
      v_candidate := left(v_base, 74) || '-' || v_rand;
    end if;
  end loop;

  insert into public.album_configs (
    event_id,
    slug,
    reveal_mode,
    reveal_at,
    max_photos_per_guest,
    default_filter,
    guest_can_view_all
  ) values (
    p_event_id,
    v_candidate,
    'live',
    null,
    5,
    'original',
    true
  )
  on conflict (event_id) do nothing;

  return v_candidate;
end;
$$;
