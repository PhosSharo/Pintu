/**
 * Manajemen izin peran di sisi tampilan.
 *
 * Sumber kebenaran tetap database (RLS & trigger). Helper ini hanya menyembunyikan
 * tombol yang pasti ditolak agar petugas tidak menekan sesuatu yang sia-sia.
 */
import { useMemo } from 'react'
import { useIsLeadUsher, useRole, roleLabel, type Role } from './session'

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
  | 'print_denah'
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
    'seated_tracking',
    'print_denah',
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
    'print_denah',
    'seated_tracking',
    'manage_staff',
    'manage_event',
  ]),
  couple: new Set<AppAction>([]),
}

export function canDo(role: Role | null, action: AppAction): boolean {
  if (!role) return false
  return ROLE_PERMISSIONS[role].has(action)
}

/** Hook izin untuk layar: apakah peran aktif boleh melakukan sesuatu. */
export function useCan(action: AppAction): boolean {
  const role = useRole()
  const isLeadUsher = useIsLeadUsher()
  return useMemo(() => {
    // Tata letak Denah punya syarat tambahan: Usher Utama, bukan usher mana pun.
    if (action === 'edit_denah') return role === 'customer_admin' || (role === 'usher' && isLeadUsher)
    return canDo(role, action)
  }, [role, action, isLeadUsher])
}

/** Benar bila layar boleh menampilkan kendali tata letak denah. */
export function useCanEditLayout(): boolean {
  return useCan('edit_denah')
}

export { roleLabel }
export type { Role }
