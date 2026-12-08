import { describe, expect, it } from 'vitest'
import { formatDate, formatDateShort, formatTime, initials, minutesSince, relativeTime } from './format'

describe('formatTime', () => {
  it('returns an empty string for missing or invalid values', () => {
    expect(formatTime(undefined)).toBe('')
    expect(formatTime(null)).toBe('')
    expect(formatTime('')).toBe('')
    expect(formatTime('bukan tanggal')).toBe('')
  })

  it('formats an ISO timestamp as local HH.MM', () => {
    const out = formatTime('2026-12-09T14:05:00')
    expect(out).toMatch(/14[.:]05/)
  })
})

describe('formatDate', () => {
  it('keeps an unparseable value instead of printing Invalid Date', () => {
    expect(formatDate('bukan tanggal')).toBe('bukan tanggal')
    expect(formatDate('')).toBe('')
  })

  it('reads a bare YYYY-MM-DD as a local date', () => {
    expect(formatDate('2026-12-09')).toContain('9')
    expect(formatDate('2026-12-09')).toContain('Desember')
  })

  it('offers a short variant for chips', () => {
    expect(formatDateShort('2026-12-09')).toContain('Des')
  })
})

describe('relativeTime', () => {
  const now = new Date('2026-12-09T18:00:00').getTime()

  it('reports minutes, hours and "baru saja"', () => {
    expect(relativeTime('2026-12-09T17:59:40', now)).toBe('baru saja')
    expect(relativeTime('2026-12-09T17:57:00', now)).toBe('3 mnt lalu')
    expect(relativeTime('2026-12-09T16:48:00', now)).toBe('1 j 12 mnt lalu')
    expect(relativeTime('2026-12-09T15:00:00', now)).toBe('3 jam lalu')
  })

  it('never goes negative when a device clock lags behind', () => {
    expect(minutesSince('2026-12-09T18:10:00', now)).toBe(0)
  })

  it('returns an empty string when the value is missing', () => {
    expect(relativeTime(undefined, now)).toBe('')
    expect(minutesSince(null)).toBeNull()
  })
})

describe('initials', () => {
  it('uses first and last meaningful words and skips punctuation', () => {
    expect(initials('Bpk. Hendra Wijaya')).toBe('HW')
    expect(initials('Dewi')).toBe('DE')
    expect(initials('   ')).toBe('')
  })
})
