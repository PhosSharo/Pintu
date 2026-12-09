-- Hitung jumlah staf aktif per peran untuk acara tertentu tanpa membocorkan nama/PIN.
-- Dipakai layar PIN tablet (`LoginGate`) dan pemilih petugas (`StaffSwitcherSheet`)
-- agar tidak menampilkan "Belum ada petugas" saat staf sebenarnya sudah terdaftar.
create or replace function public.event_staff_counts(p_event_id uuid)
returns jsonb
language sql
stable
security definer
set search_path = public, pg_temp
as $$
  select jsonb_build_object(
    'registration', coalesce(count(*) filter (where role = 'registration' and active), 0)::integer,
    'usher', coalesce(count(*) filter (where role = 'usher' and active), 0)::integer
  )
  from public.staff_members
  where event_id = p_event_id
$$;

grant execute on function public.event_staff_counts(uuid) to anon, authenticated;
