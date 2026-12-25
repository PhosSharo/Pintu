/**
 * Skrip aktivasi perangkat: kode aktivasi, login admin, dan pemasangan tablet.
 *
 * Tidak ada kode yang menduplikasi logika bisnis — semuanya memanggil
 * `lib/onboarding.ts`, `lib/session.ts`, dan penyimpanan perangkat.
 */
import { useAuth, signOut } from './session'
import { setAdminEvent, setPairedDevice } from '../data/device'
import type { PairedDevice } from '../data/types'

/** Apakah sesi aktif adalah admin (boleh membuka panel admin). */
export function useIsAdmin(): boolean {
  return useAuth().claims.role === 'customer_admin'
}

/** Apakah sesi aktif adalah staf tablet (registration / usher). */
export function useIsStaff(): boolean {
  const role = useAuth().claims.role
  return role === 'registration' || role === 'usher'
}

/**
 * Pasangkan tablet ini ke acara untuk para staf, lalu KELUAR dari sesi admin.
 * Hanya metadata non-privileged yang disimpan; token admin tidak ditinggalkan.
 */
export async function pairDeviceToEvent(device: PairedDevice): Promise<void> {
  await setPairedDevice({ ...device, authMode: device.authMode ?? 'pin' })
  // Penanda satu kali agar layar sukses tampil setelah sesi admin ditutup.
  try {
    sessionStorage.setItem(PAIR_NOTICE_KEY, device.eventName)
  } catch {
    /* abaikan bila penyimpanan sesi diblokir */
  }
  await signOut()
}

const PAIR_NOTICE_KEY = 'pintu:pairNotice:v1'

export function takePairNotice(): string | null {
  try {
    const value = sessionStorage.getItem(PAIR_NOTICE_KEY)
    if (value) sessionStorage.removeItem(PAIR_NOTICE_KEY)
    return value
  } catch {
    return null
  }
}

/** Lepas perangkat dari acara (harus dipicu admin). */
export async function unpairDevice(): Promise<void> {
  await setPairedDevice(null)
  await setAdminEvent(null)
  await signOut()
}
