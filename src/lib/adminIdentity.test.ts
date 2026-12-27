import { describe, expect, it } from 'vitest'
import {
  buildPhoneAuthEmail,
  formatIndonesianPhoneDisplay,
  isEmailIdentifier,
  normalizeIndonesianPhone,
  parseAdminIdentifier,
} from './adminIdentity'

describe('normalizeIndonesianPhone', () => {
  it('menormalkan berbagai format nomor HP Indonesia (08..., +62..., 62..., spasi/strip) ke 62...', () => {
    expect(normalizeIndonesianPhone('0812-3456-7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('+62 812 3456 7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('6281234567890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('0062 812-3456-7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('+62 0812 3456 7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('(0812) 3456.7890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('81234567890')).toBe('6281234567890')
    expect(normalizeIndonesianPhone('0812345678')).toBe('62812345678')
  })

  it('menolak email, teks berhuruf, nomor terlalu pendek, atau nomor terlalu panjang', () => {
    expect(normalizeIndonesianPhone('')).toBeNull()
    expect(normalizeIndonesianPhone('   ')).toBeNull()
    expect(normalizeIndonesianPhone('admin@layanan.id')).toBeNull()
    expect(normalizeIndonesianPhone('0812abc6789')).toBeNull()
    expect(normalizeIndonesianPhone('08123')).toBeNull()
    expect(normalizeIndonesianPhone('081234567890123456')).toBeNull()
    expect(normalizeIndonesianPhone('+1 415 555 0199')).toBeNull()
  })
})

describe('parseAdminIdentifier (deteksi Email vs Nomor HP)', () => {
  it('mengenali email dan menormalkannya ke huruf kecil', () => {
    expect(isEmailIdentifier('Admin@Layanan.ID')).toBe(true)
    expect(parseAdminIdentifier('  Admin@Layanan.ID  ')).toEqual({
      kind: 'email',
      email: 'admin@layanan.id',
    })
  })

  it('mengenali nomor HP Indonesia dan menormalkannya ke 62...', () => {
    expect(parseAdminIdentifier('0812-3456-7890')).toEqual({
      kind: 'phone',
      phone: '6281234567890',
    })
    expect(parseAdminIdentifier('+62 812 3456 7890')).toEqual({
      kind: 'phone',
      phone: '6281234567890',
    })
  })

  it('mengembalikan invalid untuk email rusak atau input acak', () => {
    expect(parseAdminIdentifier('')).toEqual({ kind: 'invalid' })
    expect(parseAdminIdentifier('bukan-email@')).toEqual({ kind: 'invalid' })
    expect(parseAdminIdentifier('halo dunia')).toEqual({ kind: 'invalid' })
  })

  it('menyusun email internal deterministik & format tampilan lokal', () => {
    expect(buildPhoneAuthEmail('6281234567890')).toBe('wa.6281234567890@pintu.local')
    expect(formatIndonesianPhoneDisplay('6281234567890')).toBe('0812-3456-7890')
    expect(formatIndonesianPhoneDisplay(null)).toBe('')
  })
})
