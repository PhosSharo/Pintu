import { afterEach, describe, expect, it, vi } from 'vitest'
import {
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

describe('InvitationEnvelope automatic opening & venue-proof guards', () => {
  it('menyusun kunci sessionStorage pintu_invite_opened_<token> per token', () => {
    expect(invitationOpenedStorageKey('  Ab12Cd34  ')).toBe('pintu_invite_opened_Ab12Cd34')
  })

  it('membuka amplop secara otomatis setelah frame pertama + jeda ~550ms tanpa perlu klik', () => {
    vi.useFakeTimers()
    const { flushRaf } = mockBrowserWindow({ reducedMotion: false, withRaf: true })
    const onOpen = vi.fn()

    const cancel = scheduleAutoOpenEnvelope(onOpen)

    // Sebelum rAF selesai, belum terbuka
    vi.advanceTimersByTime(ENVELOPE_AUTO_OPEN_DELAY_MS + 100)
    expect(onOpen).not.toHaveBeenCalled()

    // Setelah frame pertama terlukis, menunggu tepat jeda singkat (~280ms)
    flushRaf()
    vi.advanceTimersByTime(ENVELOPE_AUTO_OPEN_DELAY_MS - 1)
    expect(onOpen).not.toHaveBeenCalled()

    vi.advanceTimersByTime(1)
    expect(onOpen).toHaveBeenCalledTimes(1)

    cancel()
  })

  it('membatalkan jadwal pembukaan otomatis dengan bersih saat di-cancel atau di-unmount', () => {
    vi.useFakeTimers()
    const { flushRaf } = mockBrowserWindow({ reducedMotion: false, withRaf: true })
    const onOpen = vi.fn()

    const cancelBeforeRaf = scheduleAutoOpenEnvelope(onOpen)
    cancelBeforeRaf()
    flushRaf()
    vi.advanceTimersByTime(ENVELOPE_AUTO_OPEN_DELAY_MS + 100)
    expect(onOpen).not.toHaveBeenCalled()

    const cancelDuringPause = scheduleAutoOpenEnvelope(onOpen)
    flushRaf()
    vi.advanceTimersByTime(100)
    cancelDuringPause()
    vi.advanceTimersByTime(ENVELOPE_AUTO_OPEN_DELAY_MS)
    expect(onOpen).not.toHaveBeenCalled()
  })

  it('menjaga urutan durasi pembukaan tenang & anggun (~1.84s setelah jeda ~550ms) dengan pergantian z-index tutup melewati 90°', () => {
    expect(ENVELOPE_AUTO_OPEN_DELAY_MS).toBeGreaterThanOrEqual(450)
    expect(ENVELOPE_AUTO_OPEN_DELAY_MS).toBeLessThanOrEqual(650)
    expect(ENVELOPE_FLAP_CROSS_90_MS).toBeGreaterThan(260)
    expect(ENVELOPE_FLAP_CROSS_90_MS).toBeLessThan(ENVELOPE_UNMOUNT_MS)
    expect(ENVELOPE_UNMOUNT_MS).toBeGreaterThanOrEqual(1600)
    expect(ENVELOPE_UNMOUNT_MS).toBeLessThanOrEqual(2200)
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
