import { describe, expect, it } from 'vitest'
import { greetTitle, greetingAddress, greetingName } from './guests'

describe('greetTitle', () => {
  it('spells gendered titles out in full', () => {
    expect(greetTitle('Bpk.')).toBe('Bapak')
    expect(greetTitle('Bapak')).toBe('Bapak')
    expect(greetTitle('Sdr.')).toBe('Bapak')
    expect(greetTitle('Ibu')).toBe('Ibu')
    expect(greetTitle('Sdri.')).toBe('Ibu')
    expect(greetTitle('bapak')).toBe('Bapak')
    expect(greetTitle('  Bpk  ')).toBe('Bapak')
  })

  it('passes every other title through as written', () => {
    expect(greetTitle('Hj.')).toBe('Hj.')
    expect(greetTitle('H.')).toBe('H.')
    expect(greetTitle('Dr.')).toBe('Dr.')
    expect(greetTitle('Prof.')).toBe('Prof.')
    expect(greetTitle('Bpk./Ibu')).toBe('Bpk./Ibu')
    expect(greetTitle('Raden')).toBe('Raden')
  })

  it('returns null when the guest has no title', () => {
    expect(greetTitle(null)).toBeNull()
    expect(greetTitle(undefined)).toBeNull()
    expect(greetTitle('')).toBeNull()
    expect(greetTitle('   ')).toBeNull()
  })
})

describe('greetingName', () => {
  it('keeps the name untouched when the title is not repeated in it', () => {
    expect(greetingName({ title: 'Bpk.', name: 'Hendra Wijaya' })).toBe('Hendra Wijaya')
    expect(greetingName({ title: 'Hj.', name: 'Siti Aminah' })).toBe('Siti Aminah')
    expect(greetingName({ title: null, name: 'Hendra Wijaya' })).toBe('Hendra Wijaya')
  })

  it('drops a title duplicated inside the name', () => {
    expect(greetingName({ title: 'Bpk.', name: 'Bpk. Hendra Wijaya' })).toBe('Hendra Wijaya')
    expect(greetingName({ title: 'Ibu', name: 'Ibu Siti Aminah' })).toBe('Siti Aminah')
    expect(greetingName({ title: 'Hj.', name: 'Hj. Siti Aminah' })).toBe('Siti Aminah')
    expect(greetingName({ title: 'H.', name: 'H. Ahmad' })).toBe('Ahmad')
    expect(greetingName({ title: 'Bpk./Ibu', name: 'Bpk./Ibu Rudi' })).toBe('Rudi')
  })

  it('strips the duplicate in any letter case', () => {
    expect(greetingName({ title: 'Bpk.', name: 'bpk. hendra' })).toBe('hendra')
  })

  it('keeps title-like words that are part of the name itself', () => {
    expect(greetingName({ title: 'Hj.', name: 'Hj. Ibu Pertiwi' })).toBe('Ibu Pertiwi')
    expect(greetingName({ title: 'Bpk.', name: 'Bpk. Dr. Hendra' })).toBe('Dr. Hendra')
    expect(greetingName({ title: null, name: 'Hj. Siti' })).toBe('Hj. Siti')
  })

  it('never returns an empty greeting name', () => {
    expect(greetingName({ title: 'Bpk.', name: 'Bpk.' })).toBe('Bpk.')
  })
})

describe('greetingAddress', () => {
  it('greets a single guest by name', () => {
    expect(greetingAddress({ title: 'Bpk.', name: 'Hendra Wijaya' }, 1)).toBe('Bapak Hendra Wijaya')
    expect(greetingAddress({ title: 'Hj.', name: 'Siti Aminah' }, 1)).toBe('Hj. Siti Aminah')
  })

  it('greets a party as a family', () => {
    expect(greetingAddress({ title: 'Hj.', name: 'Ahmad Fauzi' }, 3)).toBe('Keluarga Hj. Ahmad Fauzi')
    expect(greetingAddress({ title: 'Bpk.', name: 'Hendra' }, 2)).toBe('Keluarga Bapak Hendra')
  })

  it('works without a title', () => {
    expect(greetingAddress({ title: null, name: 'Rudi Hartono' }, 1)).toBe('Rudi Hartono')
    expect(greetingAddress({ title: null, name: 'Rudi Hartono' }, 4)).toBe('Keluarga Rudi Hartono')
  })
})
