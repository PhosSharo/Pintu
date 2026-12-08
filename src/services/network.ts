/**
 * Deteksi status jaringan di balik antarmuka tipis agar dapat diganti
 * `@capacitor/network` saat aplikasi dibungkus Capacitor, tanpa mengubah layar.
 */

export type NetworkStatus = 'online' | 'offline'

type Listener = (status: NetworkStatus) => void

const listeners = new Set<Listener>()
let nativeSubscription: { remove: () => Promise<void> } | null = null
let current: NetworkStatus = typeof navigator !== 'undefined' && navigator.onLine === false ? 'offline' : 'online'

function emit(next: NetworkStatus) {
  if (next === current) return
  current = next
  for (const fn of listeners) fn(current)
}

if (typeof window !== 'undefined') {
  window.addEventListener('online', () => emit('online'))
  window.addEventListener('offline', () => emit('offline'))
}

export const network = {
  /** Status jaringan browser saat ini. */
  getStatus(): NetworkStatus {
    return current
  },

  /** Daftar ke perubahan status; mengembalikan fungsi pelepas. */
  subscribe(listener: Listener): () => void {
    listeners.add(listener)
    return () => {
      listeners.delete(listener)
    }
  },

  /**
   * Kaitkan adapter native Capacitor bila tersedia nanti:
   *   await network.attachNativeAdapter(NetworkPlugin)
   * Implementasi web memakai event `online`/`offline` bawaan peramban.
   */
  async attachNativeAdapter(adapter: {
    getStatus: () => Promise<{ connected: boolean }>
    addListener: (
      event: 'networkStatusChange',
      cb: (status: { connected: boolean }) => void,
    ) => Promise<{ remove: () => Promise<void> }>
  }): Promise<void> {
    if (nativeSubscription) await nativeSubscription.remove()
    const status = await adapter.getStatus()
    current = status.connected ? 'online' : 'offline'
    nativeSubscription = await adapter.addListener('networkStatusChange', (s) => {
      emit(s.connected ? 'online' : 'offline')
    })
  },
}
