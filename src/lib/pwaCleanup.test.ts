import { describe, expect, it, vi } from 'vitest'
import {
  isPublicGuestSwExcludedRoute,
  unregisterLegacyServiceWorkersQuietly,
} from './pwaCleanup'

describe('pwaCleanup — Staff-only Service Worker policy', () => {
  it('menandai rute publik tamu (invitation & album) sebagai bebas SW, namun mempertahankan Staff & Layar Sapa', () => {
    expect(isPublicGuestSwExcludedRoute({ kind: 'invitation' })).toBe(true)
    expect(isPublicGuestSwExcludedRoute({ kind: 'album' })).toBe(true)

    expect(isPublicGuestSwExcludedRoute(null)).toBe(false)
    expect(isPublicGuestSwExcludedRoute({ kind: 'sapa' })).toBe(false)
    expect(isPublicGuestSwExcludedRoute({ kind: 'album-wall' })).toBe(false)
  })

  it('mencabut Service Worker lama secara senyap tanpa memanggil update() atau melempar galat', async () => {
    const unregisterA = vi.fn().mockResolvedValue(true)
    const unregisterB = vi.fn().mockRejectedValue(new Error('already removed'))
    const updateSpy = vi.fn()

    const count = await unregisterLegacyServiceWorkersQuietly({
      getRegistrations: async () => [
        { unregister: unregisterA, update: updateSpy } as { unregister: () => Promise<boolean> },
        { unregister: unregisterB, update: updateSpy } as { unregister: () => Promise<boolean> },
      ],
    })

    expect(count).toBe(1)
    expect(unregisterA).toHaveBeenCalledTimes(1)
    expect(unregisterB).toHaveBeenCalledTimes(1)
    expect(updateSpy).not.toHaveBeenCalled()
  })

  it('aman saat browser tidak mendukung Service Worker atau tidak memiliki registrasi aktif', async () => {
    expect(await unregisterLegacyServiceWorkersQuietly(null)).toBe(0)
    expect(
      await unregisterLegacyServiceWorkersQuietly({
        getRegistrations: async () => [],
      }),
    ).toBe(0)
  })
})
