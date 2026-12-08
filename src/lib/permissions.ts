/**
 * Manajemen izin peran di sisi tampilan.
 *
 * Sumber kebenaran tetap database (RLS & trigger). Helper ini hanya menyembunyikan
 * tombol yang pasti ditolak agar petugas tidak menekan sesuatu yang sia-sia.
 */
import { useMemo } from 'react'
import { useRole, roleLabel, type Role } from './session'

export type AppAction =
  | 'view_ringkasan'
  | 'view_tamu'
  | 'view_pintu'
  | 'view_denah'
  | 'view_meja'
  | 'view_rundown'
  | 'manage_rundown'
  | 'edit_guests'
  | 'delete_guests'
  | 'checkin_guest'
  | 'mark_tidak_hadir'
  | 'manage_seating'
  | 'edit_denah'
  | 'seated_tracking'
  | 'manage_staff'
  | 'manage_event'

const ROLE_PERMISSIONS: Record<Role, ReadonlySet<AppAction>> = {
  registration: new Set<AppAction>([
    'view_ringkasan',
    'view_tamu',
    'view_pintu',
    'view_rundown',
    'manage_rundown',
    'edit_guests',
    'checkin_guest',
    'mark_tidak_hadir',
  ]),
  usher: new Set<AppAction>([
    'view_ringkasan',
    'view_tamu',
    'view_pintu',
    'view_denah',
    'view_meja',
    'view_rundown',
    'manage_rundown',
    'edit_guests',
    'delete_guests',
    'checkin_guest',
    'mark_tidak_hadir',
    'manage_seating',
    'edit_denah',
    'seated_tracking',
  ]),
  customer_admin: new Set<AppAction>([
    'view_ringkasan',
    'view_tamu',
    'view_pintu',
    'view_denah',
    'view_meja',
    'view_rundown',
    'manage_rundown',
    'edit_guests',
    'delete_guests',
    'checkin_guest',
    'mark_tidak_hadir',
    'manage_seating',
    'edit_denah',
    'seated_tracking',
    'manage_staff',
    'manage_event',
  ]),
}

export function canDo(role: Role | null, action: AppAction): boolean {
  if (!role) return false
  return ROLE_PERMISSIONS[role].has(action)
}

/** Hook izin untuk layar: apakah peran aktif boleh melakukan sesuatu. */
export function useCan(action: AppAction): boolean {
  const role = useRole()
  return useMemo(() => canDo(role, action), [role, action])
}

export { roleLabel }
export type { Role }
