import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  computeRealtimeBackoffMs,
  isRealtimeFailureStatus,
  startManagedRealtimeChannel,
} from './realtimeReconnect'
import {
  isTransientAuthNetworkError,
  SESSION_REFRESH_BUFFER_SECONDS,
  shouldProactivelyRefreshSession,
} from './session'

describe('realtimeReconnect (CHANNEL_ERROR / TIMED_OUT / CLOSED backoff & resync)', () => {
  afterEach(() => {
    vi.useRealTimers()
    vi.restoreAllMocks()
  })

  it('menghitung backoff eksponensial dengan batas atas 30 detik dan mendeteksi status gagal', () => {
    expect(isRealtimeFailureStatus('CHANNEL_ERROR')).toBe(true)
    expect(isRealtimeFailureStatus('TIMED_OUT')).toBe(true)
    expect(isRealtimeFailureStatus('CLOSED')).toBe(true)
    expect(isRealtimeFailureStatus('SUBSCRIBED')).toBe(false)

    expect(computeRealtimeBackoffMs(0, 0)).toBe(1_000)
    expect(computeRealtimeBackoffMs(1, 0)).toBe(2_000)
    expect(computeRealtimeBackoffMs(2, 0)).toBe(4_000)
    expect(computeRealtimeBackoffMs(6, 0)).toBe(30_000)
    expect(computeRealtimeBackoffMs(0, 1)).toBe(1_250)
  })

  it('menyambung ulang dengan backoff setelah CHANNEL_ERROR / TIMED_OUT / CLOSED lalu memicu full resync saat SUBSCRIBED', () => {
    vi.useFakeTimers()
    vi.spyOn(Math, 'random').mockReturnValue(0)

    const callbacks: Array<(status: string) => void> = []
    const removeChannel = vi.fn().mockResolvedValue('ok')
    const createChannel = vi.fn(() => ({
      subscribe: (cb: (status: string) => void) => {
        callbacks.push(cb)
      },
    }))
    const onSubscribed = vi.fn()
    const onStatus = vi.fn()

    const handle = startManagedRealtimeChannel({
      supabase: {
        channel: vi.fn(),
        removeChannel,
      } as never,
      createChannel: createChannel as never,
      onStatus,
      onSubscribed,
    })

    // 1. Koneksi awal SUBSCRIBED (bukan reconnect)
    expect(createChannel).toHaveBeenCalledTimes(1)
    callbacks[0]('SUBSCRIBED')
    expect(onSubscribed).toHaveBeenLastCalledWith({ isReconnect: false })

    // 2. CHANNEL_ERROR -> hapus saluran mati & jadwalkan reconnect 1s
    callbacks[0]('CHANNEL_ERROR')
    expect(removeChannel).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(999)
    expect(createChannel).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(1)
    expect(createChannel).toHaveBeenCalledTimes(2)

    // 3. TIMED_OUT -> backoff naik menjadi 2s
    callbacks[1]('TIMED_OUT')
    expect(removeChannel).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1_999)
    expect(createChannel).toHaveBeenCalledTimes(2)
    vi.advanceTimersByTime(1)
    expect(createChannel).toHaveBeenCalledTimes(3)

    // 4. CLOSED tak terduga -> backoff naik menjadi 4s
    callbacks[2]('CLOSED')
    vi.advanceTimersByTime(4_000)
    expect(createChannel).toHaveBeenCalledTimes(4)

    // 5. Kembali SUBSCRIBED -> memicu resync penuh (`isReconnect: true`)
    callbacks[3]('SUBSCRIBED')
    expect(onSubscribed).toHaveBeenLastCalledWith({ isReconnect: true })

    // 6. Cleanup bersih tidak boleh memicu reconnect
    handle.dispose()
    callbacks[3]('CLOSED')
    vi.advanceTimersByTime(60_000)
    expect(createChannel).toHaveBeenCalledTimes(4)
  })
})

describe('session JWT refresh resilience (acara 4-8 jam & drop offline sesaat)', () => {
  it('memicu penyegaran proaktif ketika JWT mendekati atau melewati kedaluwarsa 1 jam', () => {
    const nowMs = Date.parse('2027-01-02T12:00:00.000Z')
    const nowSec = Math.floor(nowMs / 1000)

    // Masih 30 menit tersisa -> belum perlu refresh proaktif
    expect(
      shouldProactivelyRefreshSession(
        { expires_at: nowSec + 1800, refresh_token: 'rt-1' },
        nowMs,
      ),
    ).toBe(false)

    // Di dalam ambang 5 menit sebelum kedaluwarsa -> perlu refresh
    expect(
      shouldProactivelyRefreshSession(
        { expires_at: nowSec + SESSION_REFRESH_BUFFER_SECONDS - 10, refresh_token: 'rt-1' },
        nowMs,
      ),
    ).toBe(true)

    // Sudah melewati kedaluwarsa 1 jam saat tablet sempat offline -> wajib refresh saat online
    expect(
      shouldProactivelyRefreshSession(
        { expires_at: nowSec - 120, refresh_token: 'rt-1' },
        nowMs,
      ),
    ).toBe(true)

    // Tanpa refresh_token -> tidak bisa refresh
    expect(
      shouldProactivelyRefreshSession({ expires_at: nowSec - 10, refresh_token: '' }, nowMs),
    ).toBe(false)
  })

  it('membedakan gangguan jaringan sementara dari galat autentikasi permanen', () => {
    expect(isTransientAuthNetworkError({ name: 'AuthRetryableFetchError', message: 'Failed' })).toBe(
      true,
    )
    expect(isTransientAuthNetworkError(new TypeError('Failed to fetch'))).toBe(true)
    expect(isTransientAuthNetworkError({ status: 503, message: 'Service Unavailable' })).toBe(true)
    expect(
      isTransientAuthNetworkError({
        name: 'AuthApiError',
        status: 400,
        message: 'Invalid Refresh Token: Refresh Token Not Found',
      }),
    ).toBe(false)
  })
})
