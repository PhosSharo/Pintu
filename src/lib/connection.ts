/**
 * Koneksi langsung ke Supabase lalu disebarkan ke seluruh layar:
 * status online jaringan, status saluran Realtime, dan penanda "perlu muat ulang".
 *
 * Editan dijeda selama perangkat terputus. Begitu tersambung kembali, keadaan
 * acara dimuat ulang lebih dulu sebelum editan diizinkan lagi.
 */
import { useSyncExternalStore } from 'react'
import { network, type NetworkStatus } from '../services/network'
export type ConnectionState = 'online' | 'offline' | 'connecting'

interface ConnectionSnapshot {
  network: NetworkStatus
  realtime: 'subscribed' | 'connecting' | 'disconnected'
  /** Benar saat layar acara sedang membuka langganan saluran Realtime. */
  realtimeActive: boolean
  /** Naik setiap kali tersambung kembali — memicu muat ulang data. */
  reconnectSeq: number
}

let snap: ConnectionSnapshot = {
  network: network.getStatus(),
  realtime: 'connecting',
  realtimeActive: false,
  reconnectSeq: 0,
}

const listeners = new Set<() => void>()

function emit(next: Partial<ConnectionSnapshot>) {
  snap = { ...snap, ...next }
  for (const fn of listeners) fn()
}

network.subscribe((status) => {
  emit({ network: status })
  if (status === 'online') emit({ reconnectSeq: snap.reconnectSeq + 1 })
})

/** Tandai apakah saluran Realtime acara sedang aktif berlangganan. */
export function setRealtimeActive(active: boolean): void {
  if (snap.realtimeActive === active) return
  emit({ realtimeActive: active })
}

/** Dipanggil lapisan realtime saat status saluran berubah. */
export function reportChannelStatus(status: string): void {
  if (status === 'SUBSCRIBED') {
    const wasDown = snap.realtime !== 'subscribed'
    emit({ realtime: 'subscribed', ...(wasDown ? { reconnectSeq: snap.reconnectSeq + 1 } : {}) })
  } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
    emit({ realtime: 'disconnected' })
  } else {
    emit({ realtime: 'connecting' })
  }
}

export function isEditable(state: ConnectionSnapshot = snap): boolean {
  return state.network === 'online' && state.realtime !== 'disconnected'
}

/** Benar saat saluran Realtime aktif berlangganan sehingga mutasi cukup mengandalkan tambalan baris. */
export function isRealtimeSubscribed(): boolean {
  return snap.network === 'online' && snap.realtime === 'subscribed'
}

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export function useConnection(): ConnectionSnapshot {
  return useSyncExternalStore(subscribe, () => snap, () => snap)
}

/** Status ringkas untuk spanduk "Tidak ada koneksi". */
export function useConnectionState(): ConnectionState {
  const c = useConnection()
  if (c.network === 'offline' || c.realtime === 'disconnected') return 'offline'
  if (c.realtime !== 'subscribed') return 'connecting'
  return 'online'
}
