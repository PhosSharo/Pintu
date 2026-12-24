import { afterEach, describe, expect, it } from 'vitest'
import {
  invitationOpenedStorageKey,
  markInvitationEnvelopeOpened,
  shouldSkipInvitationEnvelope,
} from './InvitationEnvelope'

const originalWindow = (globalThis as { window?: unknown }).window

function mockBrowserWindow(opts: { reducedMotion?: boolean; throwStorage?: boolean } = {}) {
  const store = new Map<string, string>()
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
  }
  return store
}

afterEach(() => {
  if (originalWindow === undefined) {
    delete (globalThis as { window?: unknown }).window
  } else {
    ;(globalThis as { window?: unknown }).window = originalWindow
  }
})

describe('InvitationEnvelope venue-proof guards', () => {
  it('menyusun kunci sessionStorage pintu_invite_opened_<token> per token', () => {
    expect(invitationOpenedStorageKey('  Ab12Cd34  ')).toBe('pintu_invite_opened_Ab12Cd34')
  })

  it('menampilkan amplop pada kunjungan pertama lalu langsung membuka kartu QR pada kunjungan berikutnya di sesi sama', () => {
    const store = mockBrowserWindow({ reducedMotion: false })

    expect(shouldSkipInvitationEnvelope('tok-1')).toBe(false)
    markInvitationEnvelopeOpened('tok-1')

    expect(store.get('pintu_invite_opened_tok-1')).toBe('1')
    expect(shouldSkipInvitationEnvelope('tok-1')).toBe(true)
    // Token tamu lain di sesi sama tetap mendapat amplop tertutup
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
