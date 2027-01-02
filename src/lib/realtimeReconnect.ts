/**
 * Pengelola langganan saluran Supabase Realtime tahan-banting untuk acara 4–8 jam.
 *
 * - Menangani `CHANNEL_ERROR`, `TIMED_OUT`, dan `CLOSED` tak terduga dengan
 *   pembersihan saluran mati + penyambungan ulang exponential backoff + jitter.
 * - Memicu sinkronisasi penuh (`onSubscribed({ isReconnect })`) saat kembali `SUBSCRIBED`.
 * - Langsung memangkas waktu tunggu backoff saat Wi-Fi kembali `online` atau layar tablet
 *   bangun (`visibilitychange` -> `visible`).
 */
import type { RealtimeChannel, SupabaseClient } from '@supabase/supabase-js'
import { network } from '../services/network'

export const REALTIME_BACKOFF_BASE_MS = 1_000
export const REALTIME_BACKOFF_MAX_MS = 30_000

export function isRealtimeFailureStatus(status: string): boolean {
  return status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED'
}

/**
 * Menghitung jeda reconnect exponential backoff (1s -> 2s -> 4s -> 8s -> 16s -> 30s)
 * dengan jitter positif 0–25% agar puluhan tablet ballroom tidak menyerbu server serempak.
 */
export function computeRealtimeBackoffMs(attempt: number, randomValue = Math.random()): number {
  const safeAttempt = Math.max(0, Math.floor(attempt))
  const exp = Math.min(REALTIME_BACKOFF_MAX_MS, REALTIME_BACKOFF_BASE_MS * 2 ** safeAttempt)
  const clampedRand = Math.max(0, Math.min(1, Number.isFinite(randomValue) ? randomValue : 0))
  const jitter = Math.round(exp * 0.25 * clampedRand)
  return Math.min(REALTIME_BACKOFF_MAX_MS + Math.round(REALTIME_BACKOFF_MAX_MS * 0.25), exp + jitter)
}

export interface ManagedRealtimeChannelOptions {
  supabase: Pick<SupabaseClient, 'channel' | 'removeChannel'>
  /** Membuat & memasang seluruh handler `.on(...)` pada instance channel baru. */
  createChannel: () => RealtimeChannel
  /** Dipanggil setiap perubahan status saluran (`SUBSCRIBED`, `CHANNEL_ERROR`, dll.). */
  onStatus?: (status: string) => void
  /** Dipanggil setiap `SUBSCRIBED` tercapai; `isReconnect` bernilai `true` setelah putus. */
  onSubscribed?: (meta: { isReconnect: boolean }) => void
}

export interface ManagedRealtimeHandle {
  /** Memaksa percobaan ulang segera (mis. saat jaringan kembali online). */
  reconnectNow: () => void
  /** Menutup saluran secara bersih tanpa memicu reconnect. */
  dispose: () => void
}

export function startManagedRealtimeChannel(
  opts: ManagedRealtimeChannelOptions,
): ManagedRealtimeHandle {
  let disposed = false
  let activeChannel: RealtimeChannel | null = null
  let retryTimer: ReturnType<typeof globalThis.setTimeout> | null = null
  let attempt = 0
  let hasSubscribedOnce = false
  let needsResync = false
  let disconnected = false

  const clearRetryTimer = () => {
    if (retryTimer !== null) {
      globalThis.clearTimeout(retryTimer)
      retryTimer = null
    }
  }

  const teardownChannel = (channel: RealtimeChannel | null) => {
    if (!channel) return
    if (activeChannel === channel) {
      activeChannel = null
    }
    try {
      void opts.supabase.removeChannel(channel)
    } catch {
      /* abaikan galat pembersihan saluran */
    }
  }

  const scheduleReconnect = () => {
    if (disposed || retryTimer !== null) return
    const delayMs = computeRealtimeBackoffMs(attempt)
    attempt += 1
    retryTimer = globalThis.setTimeout(() => {
      retryTimer = null
      if (!disposed) connect()
    }, delayMs)
  }

  const connect = () => {
    if (disposed) return
    clearRetryTimer()
    if (activeChannel) {
      teardownChannel(activeChannel)
    }

    const channel = opts.createChannel()
    activeChannel = channel

    channel.subscribe((status: string) => {
      // Abaikan callback terlambat dari saluran lama atau setelah cleanup.
      if (disposed || activeChannel !== channel) return
      opts.onStatus?.(status)

      if (status === 'SUBSCRIBED') {
        const isReconnect = hasSubscribedOnce || needsResync
        hasSubscribedOnce = true
        needsResync = false
        disconnected = false
        attempt = 0
        clearRetryTimer()
        opts.onSubscribed?.({ isReconnect })
        return
      }

      if (isRealtimeFailureStatus(status)) {
        needsResync = true
        disconnected = true
        teardownChannel(channel)
        scheduleReconnect()
      }
    })
  }

  const reconnectNow = () => {
    if (disposed) return
    if (!disconnected && activeChannel && retryTimer === null) return
    attempt = 0
    clearRetryTimer()
    connect()
  }

  const unsubNetwork = network.subscribe((status) => {
    if (status === 'online') reconnectNow()
  })

  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
      reconnectNow()
    }
  }
  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', onVisibilityChange)
  }

  connect()

  return {
    reconnectNow,
    dispose() {
      if (disposed) return
      disposed = true
      clearRetryTimer()
      unsubNetwork()
      if (typeof document !== 'undefined') {
        document.removeEventListener('visibilitychange', onVisibilityChange)
      }
      teardownChannel(activeChannel)
    },
  }
}
