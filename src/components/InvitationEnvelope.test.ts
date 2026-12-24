import { afterEach, describe, expect, it, vi } from 'vitest'
import {
  canAutoOpenEnvelope,
  ENVELOPE_AUTO_OPEN_DELAY_MS,
  ENVELOPE_FLAP_CROSS_90_MS,
  ENVELOPE_UNMOUNT_MS,
  scheduleAutoOpenEnvelope,
  shouldSkipInvitationEnvelope,
} from './InvitationEnvelope'

const originalWindow = (globalThis as { window?: unknown }).window

function mockBrowserWindow(opts: { reducedMotion?: boolean; withRaf?: boolean } = {}) {
  const rafQueue = new Map<number, () => void>()
  let nextRafId = 1

  ;(globalThis as { window?: unknown }).window = {
    matchMedia: (query: string) => ({
      matches: Boolean(opts.reducedMotion && query.includes('prefers-reduced-motion')),
    }),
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

  return { flushRaf }
}

afterEach(() => {
  vi.useRealTimers()
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window
  } else {
    ;(globalThis as { window?: unknown }).window = originalWindow
  }
})

describe('InvitationEnvelope ready-gated automatic opening', () => {
  it('selalu memutar animasi amplop pada setiap muat/refresh layar (tanpa blokir sessionStorage)', () => {
    mockBrowserWindow({ reducedMotion: false })

    expect(shouldSkipInvitationEnvelope()).toBe(false)
    expect(shouldSkipInvitationEnvelope()).toBe(false)
  })

  it('langsung melewati amplop ketika prefers-reduced-motion: reduce aktif', () => {
    mockBrowserWindow({ reducedMotion: true })

    expect(shouldSkipInvitationEnvelope()).toBe(true)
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

    vi.advanceTimersByTime(ENVELOPE_AUTO_OPEN_DELAY_MS + 100)
    expect(onHoldDone).not.toHaveBeenCalled()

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
})
