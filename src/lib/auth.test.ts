import { describe, expect, it, beforeEach } from 'vitest'
import {
  MAX_PIN_ATTEMPTS,
  canPerform,
  getActiveSession,
  getLockoutState,
  getTabletRole,
  loginWithPin,
  logoutStaff,
  unlockTabletRoleChange,
} from './auth'
import { hashPinSync } from './pinHash'
import type { StaffMember } from '../data/types'

function makeStaff(): StaffMember[] {
  const t = '2026-12-01T00:00:00.000Z'
  return [
    {
      id: 'st-reg',
      tenantId: 't1',
      eventId: 'ev1',
      name: 'Nadia Registrasi',
      role: 'registrasi',
      pinHash: hashPinSync('1111', 'ev1'),
      active: true,
      createdAt: t,
      updatedAt: t,
    },
    {
      id: 'st-ush',
      tenantId: 't1',
      eventId: 'ev1',
      name: 'Bima Usher',
      role: 'usher',
      pinHash: hashPinSync('2222', 'ev1'),
      active: true,
      createdAt: t,
      updatedAt: t,
    },
  ]
}

describe('PIN Login, Lockout, Kunci Peran Tablet & Izin Peran', () => {
  const adminHash = hashPinSync('9900', 'ev1')

  beforeEach(() => {
    unlockTabletRoleChange({ adminPin: '9900', adminPinHash: adminHash, eventId: 'ev1', nextRole: null })
  })

  it('menolak PIN milik peran seberang dengan pesan jelas (wrong_role)', () => {
    const res = loginWithPin({
      pin: '2222',
      expectedRole: 'registrasi',
      staffList: makeStaff(),
      eventId: 'ev1',
    })
    expect(res.ok).toBe(false)
    if (!res.ok) {
      expect(res.reason).toBe('wrong_role')
      expect(res.message).toContain('Usher')
      expect(res.message).toContain('Meja Registrasi')
    }
  })

  it('mengidentifikasi staf lewat PIN, mengunci peran tablet, memisahkan izin Registrasi vs Usher, dan mewajibkan PIN Admin untuk ganti peran', () => {
    const res = loginWithPin({
      pin: '1111',
      expectedRole: 'registrasi',
      staffList: makeStaff(),
      eventId: 'ev1',
    })
    expect(res.ok).toBe(true)
    expect(getActiveSession()?.staffName).toBe('Nadia Registrasi')
    expect(getTabletRole()).toBe('registrasi')

    // Meja Registrasi: mengelola check-in hadir/tidak hadir & menyetujui permintaan, tidak boleh mengubah denah/kursi
    expect(canPerform('view_pintu')).toBe(true)
    expect(canPerform('edit_guests')).toBe(true)
    expect(canPerform('checkin_guest')).toBe(true)
    expect(canPerform('mark_tidak_hadir')).toBe(true)
    expect(canPerform('resolve_guest_change')).toBe(true)
    expect(canPerform('view_denah')).toBe(false)
    expect(canPerform('manage_seating')).toBe(false)
    expect(canPerform('seated_tracking')).toBe(false)
    expect(canPerform('request_guest_change')).toBe(false)

    // Keluar staf: sesi bersih tetapi tablet tetap mengingat perannya
    logoutStaff()
    expect(getActiveSession()).toBeNull()
    expect(getTabletRole()).toBe('registrasi')

    // Gagal buka kunci peran bila PIN Admin salah
    const badUnlock = unlockTabletRoleChange({
      adminPin: '0000',
      adminPinHash: adminHash,
      eventId: 'ev1',
      nextRole: null,
    })
    expect(badUnlock.ok).toBe(false)
    expect(getTabletRole()).toBe('registrasi')

    // Berhasil buka kunci peran dengan PIN Admin lalu masuk sebagai Usher
    const okUnlock = unlockTabletRoleChange({
      adminPin: '9900',
      adminPinHash: adminHash,
      eventId: 'ev1',
      nextRole: null,
    })
    expect(okUnlock.ok).toBe(true)
    expect(getTabletRole()).toBeNull()

    const usherLogin = loginWithPin({
      pin: '2222',
      expectedRole: 'usher',
      staffList: makeStaff(),
      eventId: 'ev1',
    })
    expect(usherLogin.ok).toBe(true)
    expect(canPerform('view_denah')).toBe(true)
    expect(canPerform('view_meja')).toBe(true)
    expect(canPerform('view_tamu')).toBe(true)
    expect(canPerform('manage_seating')).toBe(true)
    expect(canPerform('seated_tracking')).toBe(true)
    expect(canPerform('request_guest_change')).toBe(true)
    // Usher tidak boleh menandai hadir / tidak hadir atau mengedit tamu secara langsung
    expect(canPerform('view_pintu')).toBe(false)
    expect(canPerform('checkin_guest')).toBe(false)
    expect(canPerform('mark_tidak_hadir')).toBe(false)
    expect(canPerform('edit_guests')).toBe(false)
    expect(canPerform('resolve_guest_change')).toBe(false)
  })

  it('mengunci layar sementara (lockout) setelah beberapa percobaan PIN salah berturut-turut', () => {
    const staff = makeStaff()
    for (let i = 0; i < MAX_PIN_ATTEMPTS; i++) {
      loginWithPin({ pin: '0000', expectedRole: 'usher', staffList: staff, eventId: 'ev1' })
    }
    expect(getLockoutState().lockedUntil).toBeGreaterThan(Date.now())

    const duringLock = loginWithPin({ pin: '2222', expectedRole: 'usher', staffList: staff, eventId: 'ev1' })
    expect(duringLock.ok).toBe(false)
    if (!duringLock.ok) {
      expect(duringLock.reason).toBe('locked')
    }
  })
})
