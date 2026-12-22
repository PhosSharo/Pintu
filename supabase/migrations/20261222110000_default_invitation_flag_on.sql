-- Default modul Kartu Akses QR & Layar Sapa (module_flags.invitation) menjadi aktif
-- untuk acara baru sekaligus mengaktifkan acara lama yang belum menyalakannya.

alter table public.events
  alter column module_flags
  set default '{"invitation": true, "album": false, "tips": false}'::jsonb;

-- Nonaktifkan sementara trigger penjaga admin karena migrasi berjalan tanpa sesi JWT.
alter table public.events disable trigger events_guard_update;

update public.events
set module_flags = jsonb_set(
  coalesce(module_flags, '{"album": false, "tips": false}'::jsonb),
  '{invitation}',
  'true'::jsonb,
  true
)
where coalesce((module_flags->>'invitation')::boolean, false) = false;

alter table public.events enable trigger events_guard_update;
