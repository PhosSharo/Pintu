import { useSyncExternalStore } from 'react'
import type { StaffMember, StaffRole } from '../data/types'
import { isValidPinFormat, verifyPinSync } from './pinHash'

/**
 * Manajemen sesi staf, kunci peran tablet, pembatas percobaan PIN salah (lockout),
 * dan sesi EO Admin (/admin) yang seluruhnya bekerja offline.
 */

export interface ActiveSession {
  staffId: string
  staffName: string
  role: StaffRole
  loggedInAt: string
}

interface LockoutState {
  wrongTries: number
  lockedUntil: number // epoch ms, 0 bila tidak terkunci
}

const SESSION_KEY = 'pintu:session:v3'
const TABLET_ROLE_KEY = 'pintu:tabletRole:v3'
const LOCKOUT_KEY = 'pintu:pinLockout:v3'
const ADMIN_SESSION_KEY = 'pintu:adminSession:v3'

export const MAX_PIN_ATTEMPTS = 5
export const PIN_LOCKOUT_MS = 30_000

const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

let memSession: ActiveSession | null = null
let memTabletRole: StaffRole | null = null
let memLockout: LockoutState = { wrongTries: 0, lockedUntil: 0 }
let memAdminAuthed = false

let cachedSessionRaw: string | null | undefined = undefined
let cachedSessionVal: ActiveSession | null = null

function readJson<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key)
    if (!raw) return fallback
    return JSON.parse(raw) as T
  } catch {
    return fallback
  }
}

function writeJson(key: string, val: unknown): void {
  try {
    if (val === null) localStorage.removeItem(key)
    else localStorage.setItem(key, JSON.stringify(val))
  } catch {
    /* abaikan bila mode privat memblokir localStorage */
  }
}

export function getActiveSession(): ActiveSession | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    if (raw !== cachedSessionRaw) {
      cachedSessionRaw = raw
      cachedSessionVal = raw ? (JSON.parse(raw) as ActiveSession) : null
    }
    return cachedSessionVal ?? memSession
  } catch {
    return memSession
  }
}

export function getCurrentActor(): {
  actorId: string
  actorName: string
  actorRole: StaffRole | 'admin'
} {
  if (isAdminAuthed() && isOnAdminRoute()) {
    return { actorId: 'eo-admin', actorName: 'Admin EO', actorRole: 'admin' }
  }
  const sess = getActiveSession()
  if (sess) {
    return { actorId: sess.staffId, actorName: sess.staffName, actorRole: sess.role }
  }
  if (isAdminAuthed()) {
    return { actorId: 'eo-admin', actorName: 'Admin EO', actorRole: 'admin' }
  }
  return { actorId: 'system', actorName: 'Sistem', actorRole: 'admin' }
}

export function isOnAdminRoute(): boolean {
  if (typeof location === 'undefined') return false
  const path = location.pathname.replace(/\/+$/, '')
  const hash = location.hash.replace(/^#\/?/, '').split('?')[0]
  return path === '/admin' || hash === 'admin'
}

export function getTabletRole(): StaffRole | null {
  try {
    const v = localStorage.getItem(TABLET_ROLE_KEY)
    if (v === 'registrasi' || v === 'usher') return v
  } catch {
    /* abaikan */
  }
  return memTabletRole
}

function setTabletRoleInternal(role: StaffRole | null): void {
  memTabletRole = role
  try {
    if (role === null) localStorage.removeItem(TABLET_ROLE_KEY)
    else localStorage.setItem(TABLET_ROLE_KEY, role)
  } catch {
    /* abaikan */
  }
  emit()
}

export function getLockoutState(): LockoutState {
  const s = readJson<LockoutState>(LOCKOUT_KEY, memLockout)
  if (s.lockedUntil > 0 && Date.now() >= s.lockedUntil) {
    const cleared = { wrongTries: 0, lockedUntil: 0 }
    memLockout = cleared
    writeJson(LOCKOUT_KEY, cleared)
    return cleared
  }
  return s
}

function recordWrongPin(): { lockedUntil: number; remainingTries: number } {
  const cur = getLockoutState()
  const nextTries = cur.wrongTries + 1
  if (nextTries >= MAX_PIN_ATTEMPTS) {
    const lockedUntil = Date.now() + PIN_LOCKOUT_MS
    const next = { wrongTries: 0, lockedUntil }
    memLockout = next
    writeJson(LOCKOUT_KEY, next)
    emit()
    return { lockedUntil, remainingTries: 0 }
  }
  const next = { wrongTries: nextTries, lockedUntil: 0 }
  memLockout = next
  writeJson(LOCKOUT_KEY, next)
  emit()
  return { lockedUntil: 0, remainingTries: MAX_PIN_ATTEMPTS - nextTries }
}

function resetWrongPin(): void {
  const cleared = { wrongTries: 0, lockedUntil: 0 }
  memLockout = cleared
  writeJson(LOCKOUT_KEY, cleared)
}

export type PinLoginResult =
  | { ok: true; session: ActiveSession }
  | {
      ok: false
      reason: 'invalid_format' | 'locked' | 'wrong_role' | 'wrong_pin'
      message: string
      lockedUntil?: number
    }

const ROLE_LABEL: Record<StaffRole, string> = {
  registrasi: 'Meja Registrasi',
  usher: 'Usher',
}

export function roleLabel(role: StaffRole): string {
  return ROLE_LABEL[role]
}

/**
 * Verifikasi PIN staf terhadap peran yang dipilih.
 * Bila PIN cocok dengan staf peran SEBERANG -> tolak dengan pesan jelas ("wrong_role").
 */
export function loginWithPin(params: {
  pin: string
  expectedRole: StaffRole
  staffList: StaffMember[]
  eventId: string
}): PinLoginResult {
  const { pin, expectedRole, staffList, eventId } = params
  const lock = getLockoutState()
  if (lock.lockedUntil > Date.now()) {
    const secs = Math.ceil((lock.lockedUntil - Date.now()) / 1000)
    return {
      ok: false,
      reason: 'locked',
      lockedUntil: lock.lockedUntil,
      message: `Terlalu banyak percobaan salah. Coba lagi dalam ${secs} detik.`,
    }
  }

  if (!isValidPinFormat(pin)) {
    return {
      ok: false,
      reason: 'invalid_format',
      message: 'PIN harus terdiri dari 4 sampai 6 angka.',
    }
  }

  const activeStaff = staffList.filter((s) => s.active)
  const matched = activeStaff.find((s) => verifyPinSync(pin, s.pinHash, eventId))

  if (!matched) {
    const res = recordWrongPin()
    if (res.lockedUntil > 0) {
      return {
        ok: false,
        reason: 'locked',
        lockedUntil: res.lockedUntil,
        message: `PIN salah ${MAX_PIN_ATTEMPTS} kali. Layar dikunci selama ${Math.ceil(PIN_LOCKOUT_MS / 1000)} detik.`,
      }
    }
    return {
      ok: false,
      reason: 'wrong_pin',
      message: `PIN tidak dikenali. Sisa ${res.remainingTries} percobaan sebelum dikunci sementara.`,
    }
  }

  if (matched.role !== expectedRole) {
    recordWrongPin()
    return {
      ok: false,
      reason: 'wrong_role',
      message: `PIN ini terdaftar untuk ${ROLE_LABEL[matched.role]}, bukan ${ROLE_LABEL[expectedRole]}. Gunakan PIN ${ROLE_LABEL[expectedRole]} atau minta Admin EO mengganti peran tablet.`,
    }
  }

  resetWrongPin()
  const session: ActiveSession = {
    staffId: matched.id,
    staffName: matched.name,
    role: matched.role,
    loggedInAt: new Date().toISOString(),
  }
  memSession = session
  cachedSessionRaw = undefined
  writeJson(SESSION_KEY, session)
  setTabletRoleInternal(matched.role)
  emit()
  return { ok: true, session }
}

/** Keluar dari sesi pengguna saat ini, tetapi tablet TETAP mengingat perannya. */
export function logoutStaff(): void {
  memSession = null
  cachedSessionRaw = undefined
  writeJson(SESSION_KEY, null)
  emit()
}

/** Mengubah atau melepas kunci peran tablet — WAJIB memakai PIN Admin EO. */
export function unlockTabletRoleChange(params: {
  adminPin: string
  adminPinHash: string | undefined
  eventId: string
  nextRole?: StaffRole | null
}): { ok: true } | { ok: false; message: string } {
  const { adminPin, adminPinHash, eventId, nextRole = null } = params
  const lock = getLockoutState()
  if (lock.lockedUntil > Date.now()) {
    const secs = Math.ceil((lock.lockedUntil - Date.now()) / 1000)
    return { ok: false, message: `Terlalu banyak percobaan salah. Tunggu ${secs} detik.` }
  }
  if (!adminPinHash || !verifyPinSync(adminPin, adminPinHash, eventId)) {
    const res = recordWrongPin()
    if (res.lockedUntil > 0) {
      return { ok: false, message: `PIN Admin salah ${MAX_PIN_ATTEMPTS} kali. Dikunci 30 detik.` }
    }
    return { ok: false, message: `PIN Admin EO salah. Sisa ${res.remainingTries} percobaan.` }
  }
  resetWrongPin()
  memSession = null
  cachedSessionRaw = undefined
  writeJson(SESSION_KEY, null)
  setTabletRoleInternal(nextRole)
  return { ok: true }
}

/* ------------------------------ Sesi Admin EO ------------------------------ */

export function isAdminAuthed(): boolean {
  try {
    if (sessionStorage.getItem(ADMIN_SESSION_KEY) === 'true') return true
  } catch {
    /* abaikan */
  }
  return memAdminAuthed
}

export function loginAdminWithPin(params: {
  pin: string
  adminPinHash: string | undefined
  eventId: string
}): { ok: true } | { ok: false; message: string } {
  const { pin, adminPinHash, eventId } = params
  const lock = getLockoutState()
  if (lock.lockedUntil > Date.now()) {
    const secs = Math.ceil((lock.lockedUntil - Date.now()) / 1000)
    return { ok: false, message: `Terkunci sementara. Tunggu ${secs} detik.` }
  }
  if (!isValidPinFormat(pin)) {
    return { ok: false, message: 'PIN Admin harus 4 sampai 6 angka.' }
  }
  if (!adminPinHash || !verifyPinSync(pin, adminPinHash, eventId)) {
    const res = recordWrongPin()
    if (res.lockedUntil > 0) {
      return { ok: false, message: `PIN Admin salah ${MAX_PIN_ATTEMPTS} kali. Dikunci 30 detik.` }
    }
    return { ok: false, message: `PIN Admin EO salah. Sisa ${res.remainingTries} percobaan.` }
  }
  resetWrongPin()
  memAdminAuthed = true
  try {
    sessionStorage.setItem(ADMIN_SESSION_KEY, 'true')
  } catch {
    /* abaikan */
  }
  emit()
  return { ok: true }
}

export function logoutAdmin(): void {
  memAdminAuthed = false
  try {
    sessionStorage.removeItem(ADMIN_SESSION_KEY)
  } catch {
    /* abaikan */
  }
  emit()
}

/* ------------------------- Penjaga Akses Berdasarkan Peran ------------------------- */

export type AppAction =
  | 'view_ringkasan'
  | 'view_tamu'
  | 'view_pintu'
  | 'view_denah'
  | 'view_meja'
  | 'view_rundown'
  | 'manage_rundown'
  | 'edit_guests'
  | 'checkin_guest'
  | 'mark_tidak_hadir'
  | 'request_guest_change'
  | 'resolve_guest_change'
  | 'manage_seating'
  | 'edit_denah'
  | 'seated_tracking'
  | 'manage_staff'
  | 'manage_event'

const ROLE_PERMISSIONS: Record<StaffRole, ReadonlySet<AppAction>> = {
  registrasi: new Set<AppAction>([
    'view_ringkasan',
    'view_tamu',
    'view_pintu',
    'view_rundown',
    'manage_rundown',
    'edit_guests',
    'checkin_guest',
    'mark_tidak_hadir',
    'resolve_guest_change',
  ]),
  usher: new Set<AppAction>([
    'view_ringkasan',
    'view_tamu',
    'view_denah',
    'view_meja',
    'view_rundown',
    'manage_rundown',
    'request_guest_change',
    'manage_seating',
    'edit_denah',
    'seated_tracking',
  ]),
}

export function canPerform(action: AppAction, roleOverride?: StaffRole | 'admin' | null): boolean {
  const actorRole = roleOverride !== undefined ? roleOverride : getCurrentActor().actorRole
  if (!actorRole) return false
  if (actorRole === 'admin') return true
  return ROLE_PERMISSIONS[actorRole].has(action)
}

export function assertPermission(action: AppAction, customMessage?: string): void {
  if (!canPerform(action)) {
    throw new Error(customMessage || 'Akses ditolak: peran Anda tidak diizinkan melakukan tindakan ini.')
  }
}

/* -------------------------------- React Hooks -------------------------------- */

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  const onStorage = () => {
    cachedSessionRaw = undefined
    cb()
  }
  window.addEventListener('storage', onStorage)
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', onStorage)
  }
}

export function useSession(): ActiveSession | null {
  return useSyncExternalStore(subscribe, getActiveSession)
}

export function useTabletRole(): StaffRole | null {
  return useSyncExternalStore(subscribe, getTabletRole)
}

export function useAdminAuthed(): boolean {
  return useSyncExternalStore(subscribe, isAdminAuthed)
}
