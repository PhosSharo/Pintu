import { describe, expect, it } from 'vitest'
import { applySentryBeforeSend, shouldDropBenignBrowserError } from './sentryFilter'

describe('sentryFilter (benign browser noise & surface tagging)', () => {
  it('menyaring ResizeObserver loop dan kegagalan jaringan luring', () => {
    expect(
      shouldDropBenignBrowserError({
        exception: {
          values: [{ type: 'Error', value: 'ResizeObserver loop limit exceeded' }],
        },
      }),
    ).toBe(true)

    expect(
      shouldDropBenignBrowserError({
        exception: {
          values: [
            {
              type: 'Error',
              value: 'ResizeObserver loop completed with undelivered notifications.',
            },
          ],
        },
      }),
    ).toBe(true)

    expect(
      shouldDropBenignBrowserError({
        exception: {
          values: [{ type: 'TypeError', value: 'Failed to fetch' }],
        },
      }),
    ).toBe(true)

    expect(
      shouldDropBenignBrowserError({
        exception: {
          values: [{ type: 'TypeError', value: 'Load failed' }],
        },
      }),
    ).toBe(true)

    expect(
      shouldDropBenignBrowserError({
        exception: {
          values: [{ type: 'TypeError', value: 'NetworkError when attempting to fetch resource.' }],
        },
      }),
    ).toBe(true)
  })

  it('meneruskan galat aplikasi nyata dan selalu menandai tag surface guest atau staff', () => {
    const guestEvent = applySentryBeforeSend(
      {
        exception: {
          values: [{ type: 'TypeError', value: "Cannot read properties of undefined (reading 'id')" }],
        },
        tags: { existing: '1' },
      },
      undefined,
      'guest',
    )
    expect(guestEvent).not.toBeNull()
    expect(guestEvent?.tags).toEqual({ existing: '1', surface: 'guest' })

    const staffEvent = applySentryBeforeSend(
      { message: 'Check-in RPC gagal tak terduga' },
      undefined,
      'staff',
    )
    expect(staffEvent).not.toBeNull()
    expect(staffEvent?.tags).toEqual({ surface: 'staff' })

    const dropped = applySentryBeforeSend(
      { message: 'TypeError: Load failed' },
      { originalException: new TypeError('Load failed') },
      'guest',
    )
    expect(dropped).toBeNull()
  })
})
