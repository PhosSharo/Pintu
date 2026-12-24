import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  canAutoOpenEnvelope,
  ENVELOPE_AUTO_OPEN_DELAY_MS,
  ENVELOPE_FLAP_CROSS_90_MS,
  ENVELOPE_UNMOUNT_MS,
  invitationOpenedStorageKey,
  markInvitationEnvelopeOpened,
  scheduleAutoOpenEnvelope,
  shouldSkipInvitationEnvelope,
} from './InvitationEnvelope'

const originalWindow = (globalThis as { window?: unknown }).window

function mockBrowserWindow(
  opts: { reducedMotion?: boolean; throwStorage?: boolean; withRaf?: boolean } = {},
) {
  const store = new Map<string, string>()
  const rafQueue = new Map<number, () => void>()
  let nextRafId = 1

  const sessionStorage = opts.throwStorage
    ? {
        getItem: () => {
          throw new Error('blocked')
        },
        setItem: () => {
          throw new Error('blocked')
        },
      }
    : {
        getItem: (key: string) => store.get(key) ?? null,
        setItem: (key: string, val: string) => {
          store.set(key, val)
        },
      }

  ;(globalThis as { window?: unknown }).window = {
    matchMedia: (query: string) => ({
      matches: Boolean(opts.reducedMotion && query.includes('prefers-reduced-motion')),
    }),
    sessionStorage,
    setTimeout: globalThis.setTimeout.bind(globalThis),
    clearTimeout: globalThis.clearTimeout.bind(globalThis),
    ...(opts.withRaf
      ? {
          requestAnimationFrame: (cb: () => void) => {
            const id = nextRafId++
            rafQueue.set(id, cb)
            return id
          },
          cancelAnimationFrame: (id: number) => {
            rafQueue.delete(id)
          },
        }
      : {}),
  }

  const flushRaf = () => {
    const entries = [...rafQueue.values()]
    rafQueue.clear()
    for (const cb of entries) cb()
  }

  return { store, flushRaf }
}

afterEach(() => {
  vi.useRealTimers()
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window
  } else {
    ;(globalThis as { window?: unknown }).window = originalWindow
  }
})

describe('InvitationEnvelope ready-gated automatic opening & venue-proof guards', () => {
  it('menyusun kunci sessionStorage pintu_invite_opened_<token> per token', () => {
    expect(invitationOpenedStorageKey('  Ab12Cd34  ')).toBe('pintu_invite_opened_Ab12Cd34')
  })

  it('menahan amplop tetap tertutup sampai data undangan siap (ready) dan jeda tenang minimum selesai', () => {
    expect(canAutoOpenEnvelope({ phase: 'closed', ready: false, minHoldDone: false })).toBe(false)
    expect(canAutoOpenEnvelope({ phase: 'closed', ready: false, minHoldDone: true })).toBe(false)
    expect(canAutoOpenEnvelope({ phase: 'closed', ready: true, minHoldDone: false })).toBe(false)
    expect(canAutoOpenEnvelope({ phase: 'closed', ready: true, minHoldDone: true })).toBe(true)
    expect(
      canAutoOpenEnvelope({ phase: 'closed', ready: true, minHoldDone: true, failed: true }),
    ).toBe(false)
    expect(canAutoOpenEnvelope({ phase: 'opening', ready: true, minHoldDone: true })).toBe(false)
    expect(canAutoOpenEnvelope({ phase: 'open', ready: true, minHoldDone: true })).toBe(false)
  })

  it('menjadwalkan jeda tenang (~750ms) setelah frame pertama terlukis tanpa perlu klik', () => {
    vi.useFakeTimers()
    const { flushRaf } = mockBrowserWindow({ reducedMotion: false, withRaf: true })
    const onHoldDone = vi.fn()

    const cancel = scheduleAutoOpenEnvelope(onHoldDone)

    // Sebelum rAF selesai, jeda belum mulai
    vi.advanceTimersByTime(ENVELOPE_AUTO_OPEN_DELAY_MS + 100)
    expect(onHoldDone).not.toHaveBeenCalled()

    // Setelah frame pertama terlukis, menunggu tepat jeda tenang (~750ms)
    flushRaf()
    vi.advanceTimersByTime(ENVELOPE_AUTO_OPEN_DELAY_MS - 1)
    expect(onHoldDone).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(onHoldDone).toHaveBeenCalledTimes(1)

    cancel()
  })

  it('membatalkan jadwal pembukaan otomatis dengan bersih saat di-cancel atau di-unmount', () => {
    vi.useFakeTimers()
    const { flushRaf } = mockBrowserWindow({ reducedMotion: false, withRaf: true })
    const onHoldDone = vi.fn()

    const cancelBeforeRaf = scheduleAutoOpenEnvelope(onHoldDone)
    cancelBeforeRaf()
    flushRaf()
    vi.advanceTimersByTime(ENVELOPE_AUTO_OPEN_DELAY_MS + 100)
    expect(onHoldDone).not.toHaveBeenCalled()

    const cancelDuringHold = scheduleAutoOpenEnvelope(onHoldDone)
    flushRaf()
    vi.advanceTimersByTime(200)
    cancelDuringHold()
    vi.advanceTimersByTime(ENVELOPE_AUTO_OPEN_DELAY_MS)
    expect(onHoldDone).not.toHaveBeenCalled()
  })

  it('menjaga urutan durasi pembukaan lebih tenang & elegan (~2.55s setelah jeda ~750ms) dengan pergantian z-index tutup melewati 90°', () => {
    expect(ENVELOPE_AUTO_OPEN_DELAY_MS).toBeGreaterThanOrEqual(650)
    expect(ENVELOPE_AUTO_OPEN_DELAY_MS).toBeLessThanOrEqual(900)
    expect(ENVELOPE_FLAP_CROSS_90_MS).toBeGreaterThan(360)
    expect(ENVELOPE_FLAP_CROSS_90_MS).toBeLessThan(ENVELOPE_UNMOUNT_MS)
    expect(ENVELOPE_UNMOUNT_MS).toBeGreaterThanOrEqual(2200)
    expect(ENVELOPE_UNMOUNT_MS).toBeLessThanOrEqual(3000)
  })

  it('melewati animasi amplop pada kunjungan berikutnya di sesi sama (sessionStorage)', () => {
    const { store } = mockBrowserWindow({ reducedMotion: false })

    expect(shouldSkipInvitationEnvelope('tok-1')).toBe(false)
    markInvitationEnvelopeOpened('tok-1')

    expect(store.get('pintu_invite_opened_tok-1')).toBe('1')
    expect(shouldSkipInvitationEnvelope('tok-1')).toBe(true)
    expect(shouldSkipInvitationEnvelope('tok-2')).toBe(false)
  })

  it('langsung melewati amplop ketika prefers-reduced-motion: reduce aktif', () => {
    mockBrowserWindow({ reducedMotion: true })

    expect(shouldSkipInvitationEnvelope('tok-fresh')).toBe(true)
  })

  it('aman tanpa galat ketika sessionStorage diblokir browser privat', () => {
    mockBrowserWindow({ reducedMotion: false, throwStorage: true })

    expect(shouldSkipInvitationEnvelope('tok-1')).toBe(false)
    expect(() => markInvitationEnvelopeOpened('tok-1')).not.toThrow()
  })
})
