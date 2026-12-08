/**
 * Konteks acara aktif di perangkat.
 *
 * Dimuat sebelum React dirender sehingga seluruh layar dapat membaca ID acara
 * secara sinkron. Tablet yang sudah dipasangkan hanya menyimpan metadata
 * non-rahasia (`tenant_id`, `event_id`, `event_name`) di penyimpanan perangkat;
 * sesi autentikasi tetap ditangani Supabase Auth.
 */
import { useSyncExternalStore } from 'react'
import { storage } from '../services/storage'
import type { PairedDevice } from './types'

const PAIRING_KEY = 'pintu:pairedDevice:v1'
const ADMIN_EVENT_KEY = 'pintu:adminEvent:v1'

let cached: PairedDevice | null = null
let cachedAdminEvent: PairedDevice | null = null
const listeners = new Set<() => void>()

function emit() {
  for (const fn of listeners) fn()
}

/** Dipanggil sekali saat aplikasi mulai, sebelum render pertama. */
export async function hydratePairedDevice(): Promise<void> {
  cached = await storage.getJson<PairedDevice>(PAIRING_KEY)
  cachedAdminEvent = await storage.getJson<PairedDevice>(ADMIN_EVENT_KEY)
  emit()
}

/**
 * Acara yang sedang dibuka admin di panelnya. Berbeda dari "pasangan tablet":
 * ini hanya penanda tampilan dan tidak memberi staf akses apa pun.
 */
export function getAdminEvent(): PairedDevice | null {
  return cachedAdminEvent
}

export async function setAdminEvent(device: PairedDevice | null): Promise<void> {
  cachedAdminEvent = device
  if (device) await storage.setJson(ADMIN_EVENT_KEY, device)
  else await storage.remove(ADMIN_EVENT_KEY)
  emit()
}

export function useAdminEvent(): PairedDevice | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => cachedAdminEvent,
    () => null,
  )
}

export function getPairedDevice(): PairedDevice | null {
  return cached
}

export async function setPairedDevice(device: PairedDevice | null): Promise<void> {
  cached = device
  if (device) await storage.setJson(PAIRING_KEY, device)
  else await storage.remove(PAIRING_KEY)
  emit()
}

export function usePairedDevice(): PairedDevice | null {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb)
      return () => listeners.delete(cb)
    },
    () => cached,
    () => null,
  )
}
