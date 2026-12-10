import { describe, expect, it } from 'vitest'
import { greetTitle, greetingName } from './guests'

describe('greetTitle', () => {
  it('maps gendered titles to a spoken greeting', () => {
    expect(greetTitle('Bpk.')).toBe('Bapak')
    expect(greetTitle('Bapak')).toBe('Bapak')
    expect(greetTitle('Sdr.')).toBe('Bapak')
    expect(greetTitle('Ibu')).toBe('Ibu')
    expect(greetTitle('Sdri.')).toBe('Ibu')
    expect(greetTitle('bapak')).toBe('Bapak')
    expect(greetTitle('  Bpk  ')).toBe('Bapak')
  })

  it('falls back to a neutral greeting when the title is missing, combined, or ungendered', () => {
    expect(greetTitle(null)).toBe('Kak')
    expect(greetTitle(undefined)).toBe('Kak')
    expect(greetTitle('')).toBe('Kak')
    expect(greetTitle('Bpk./Ibu')).toBe('Kak')
    expect(greetTitle('Dr.')).toBe('Kak')
    expect(greetTitle('H.')).toBe('Kak')
    expect(greetTitle('Hj.')).toBe('Kak')
  })
})

describe('greetingName', () => {
  it('keeps the name untouched when the title is not repeated in it', () => {
    expect(greetingName({ title: 'Bpk.', name: 'Hendra Wijaya' })).toBe('Hendra Wijaya')
    expect(greetingName({ title: null, name: 'Hendra Wijaya' })).toBe('Hendra Wijaya')
  })

  it('drops a title duplicated inside the name', () => {
    expect(greetingName({ title: 'Bpk.', name: 'Bpk. Hendra Wijaya' })).toBe('Hendra Wijaya')
    expect(greetingName({ title: 'Ibu', name: 'Ibu Siti Aminah' })).toBe('Siti Aminah')
    expect(greetingName({ title: 'Bpk.', name: 'bpk. hendra' })).toBe('hendra')
  })

  it('never returns an empty greeting name', () => {
    expect(greetingName({ title: 'Bpk.', name: 'Bpk.' })).toBe('Bpk.')
  })
})
