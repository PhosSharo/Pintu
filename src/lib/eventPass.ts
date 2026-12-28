/**
 * Alur "Kode Acara" (Event Pass) untuk kru WO & zero-config provisioning acara.
 *
 * Prinsip:
 * - Satu input `Kode Acara` atau satu tautan `/?acara=<KODE>` (serta tautan lama
 *   `/?kode=<KODE>` non-aktivasi) menyelesaikan autentikasi, pengikatan perangkat
 *   ke acara, dan pendaratan langsung ke Pintu.
 * - Parameter aktivasi vendor (`/?aktivasi=<KODE>` dan tautan lama `/#/aktivasi?kode=...`)
 *   dipisahkan ketat sehingga tidak pernah dicegat ke `crew-login`.
 * - Ramah multi-tablet: banyak tablet dapat memakai kode yang sama secara
 *   bersamaan (sesi independen diterbitkan Edge Function `crew-login`).
 * - Pergantian acara (`switchEventSession`) memutus sesi & pasangan aktif secara
 *   bersih tanpa menyentuh penyimpanan luring lain (token album, preset cetak,
 *   IndexedDB, atau sesi konsol).
 */
import { useSyncExternalStore } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { getSupabase, SUPABASE_AUTH_STORAGE_KEY } from './supabase'
import { parseEdgeFunctionError, type ParsedEdgeError } from './edgeError'
import { formatDate } from './format'
import { getAuthSnapshot, signOut } from './session'
import { setAdminEvent, setPairedDevice } from '../data/device'
import { readLocalSync } from '../services/storage'
import { normalizeAlbumSlug } from '../features/album/slug'
import { generateEventSlug } from './invitationUrl'
import type { EventType, InvitationConfig, ModuleFlags } from '../data/types'
import type { AlbumFilterId, AlbumRevealMode } from '../features/album/types'

export const EVENT_CODE_MIN_LEN = 4
export const EVENT_CODE_MAX_LEN = 24

/** Alfabet bebas karakter ambigu (tanpa 0/O/1/I/L) agar mudah dibaca & diketik kru. */
const EVENT_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

const EVENT_PREFIX_RE =
  /^\s*(the\s+wedding\s+of|wedding\s+of|resepsi\s+pernikahan|resepsi\s+keluarga|resepsi|pernikahan|akad\s+nikah|walimatul\s+ursy|keluarga|acara)\s+/i

export const PAIR_TIMEOUT_MS = 8_000
const LOCAL_SIGNOUT_GUARD_MS = 1_500
const SESSION_PROBE_GUARD_MS = 400
const AUTH_STORAGE_KEY = SUPABASE_AUTH_STORAGE_KEY || 'pintu:auth:v1'

export const DEFAULT_PAIR_ERROR_MESSAGE =
  'Gagal memasangkan perangkat ke acara. Periksa Kode Acara atau sambungan internet lalu coba lagi.'

/**
 * Menormalkan input `Kode Acara`: huruf besar, bebas diakritik/spasi/tanda hubung,
 * maksimal 24 karakter alfanumerik (mis. " armando-26 " -> "ARMANDO26").
 */
export function normalizeEventCode(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[^A-Z0-9]+/g, '')
    .slice(0, EVENT_CODE_MAX_LEN)
}

export function isValidEventCodeFormat(raw: string): boolean {
  const clean = normalizeEventCode(raw)
  return clean.length >= EVENT_CODE_MIN_LEN && clean.length <= EVENT_CODE_MAX_LEN
}

function randomAlphabetString(length: number): string {
  let out = ''
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const buf = new Uint32Array(length)
    crypto.getRandomValues(buf)
    for (let i = 0; i < length; i++) {
      out += EVENT_CODE_ALPHABET[buf[i] % EVENT_CODE_ALPHABET.length]
    }
    return out
  }
  for (let i = 0; i < length; i++) {
    out += EVENT_CODE_ALPHABET[Math.floor(Math.random() * EVENT_CODE_ALPHABET.length)]
  }
  return out
}

/**
 * Menghasilkan kandidat `Kode Acara` 6–8 karakter yang mudah dibaca kru
 * (mis. "Resepsi Armando & Citra", "2026-08-15" -> "ARMA26K7").
 * Server tetap memeriksa keunikan dan mengulang bila terjadi bentrok.
 */
export function generateEventCode(
  eventName: string,
  eventDate?: string | null,
  randomSuffix?: string,
): string {
  const stripped = eventName
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(EVENT_PREFIX_RE, '')
    .trim()

  const firstWord = (stripped.match(/[A-Za-z0-9]+/)?.[0] ?? '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
  const prefix = firstWord.slice(0, 4)

  const yearMatch = eventDate?.trim().match(/^(\d{4})/)
  const yearTwo = yearMatch ? yearMatch[1].slice(2) : String(new Date().getFullYear()).slice(2)

  if (prefix.length >= 3) {
    const suffix = randomSuffix
      ? normalizeEventCode(randomSuffix).slice(0, 2).padEnd(2, 'K')
      : randomAlphabetString(2)
    return `${prefix}${yearTwo}${suffix}`
  }

  return randomSuffix
    ? normalizeEventCode(randomSuffix).slice(0, 6).padEnd(6, 'K')
    : randomAlphabetString(6)
}

function cleanQueryString(raw: string): string {
  return raw.startsWith('?') ? raw.slice(1) : raw
}

function splitHashParts(hash: string): { route: string; query: string } {
  const withoutHash = hash.replace(/^#/, '')
  const qIdx = withoutHash.indexOf('?')
  const rawRoute = qIdx >= 0 ? withoutHash.slice(0, qIdx) : withoutHash
  const query = qIdx >= 0 ? withoutHash.slice(qIdx + 1) : ''
  return {
    route: rawRoute.replace(/^\/+/, '').replace(/\/+$/, '').toLowerCase(),
    query,
  }
}

/** Format kode lisensi vendor menjadi blok 4 karakter (`XXXX-XXXX` atau kode lama 16/24 karakter). */
export function formatLicenseCodeInput(raw: string): string {
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!clean) return ''
  return clean.match(/.{1,4}/g)?.join('-') ?? clean
}

/**
 * Menentukan apakah URL saat ini adalah rute aktivasi vendor:
 * - Standar baru: `/?aktivasi=<KODE>` atau `/?aktivasi`
 * - Kompatibilitas lama: `/#/aktivasi?kode=<KODE>`, `#/aktivasi`, atau `#/onboarding`
 */
export function isActivationLocation(search = '', hash = ''): boolean {
  const searchParams = new URLSearchParams(cleanQueryString(search))
  if (searchParams.has('aktivasi')) return true

  const { route } = splitHashParts(hash)
  if (route === 'aktivasi' || route === 'onboarding' || route.includes('aktivasi')) {
    return true
  }
  return false
}

/**
 * Mengurai Kode Lisensi vendor dari URL aktivasi (`/?aktivasi=<KODE>` atau
 * tautan lama `/#/aktivasi?kode=<KODE>`). Mengembalikan `null` jika kode kosong.
 */
export function parseActivationCodeFromLocation(search = '', hash = ''): string | null {
  const searchParams = new URLSearchParams(cleanQueryString(search))
  const fromSearch = searchParams.get('aktivasi')
  if (fromSearch !== null) {
    const formatted = formatLicenseCodeInput(fromSearch)
    return formatted || null
  }

  if (!isActivationLocation(search, hash)) return null

  const { query } = splitHashParts(hash)
  if (query) {
    const hashParams = new URLSearchParams(query)
    const fromHash =
      hashParams.get('aktivasi') ?? hashParams.get('kode') ?? hashParams.get('code') ?? ''
    const formatted = formatLicenseCodeInput(fromHash)
    if (formatted) return formatted
  }

  // Kasus tepi: `?kode=...` digabung dengan `#/aktivasi`
  const fallbackSearch = searchParams.get('kode') ?? searchParams.get('code') ?? ''
  const formattedFallback = formatLicenseCodeInput(fallbackSearch)
  return formattedFallback || null
}

/**
 * Mengurai `Kode Acara` kru dari URL auto-entry:
 * - Utama: `/?acara=ARMANDO26` (atau `#/?acara=...`)
 * - Kompatibilitas lama: `/?kode=ARMANDO26` / `/?code=...` HANYA bila `?aktivasi=`
 *   tidak ada DAN `hash` tidak mengandung `aktivasi`.
 *
 * Mengembalikan `null` untuk semua URL aktivasi vendor agar tidak pernah
 * memicu `crew-login`.
 */
export function parseCrewCodeFromLocation(search = '', hash = ''): string | null {
  if (isActivationLocation(search, hash)) return null

  const readParam = (rawQuery: string, keys: readonly string[]): string | null => {
    const cleaned = cleanQueryString(rawQuery)
    if (!cleaned) return null
    const params = new URLSearchParams(cleaned)
    for (const key of keys) {
      const raw = params.get(key)
      if (!raw) continue
      const normalized = normalizeEventCode(raw)
      if (normalized.length >= EVENT_CODE_MIN_LEN) return normalized
    }
    return null
  }

  const { query: hashQuery } = splitHashParts(hash)

  // Prioritaskan parameter baru `?acara=` pada search maupun hash
  const fromAcara = readParam(search, ['acara']) ?? readParam(hashQuery, ['acara'])
  if (fromAcara) return fromAcara

  // Kompatibilitas tautan kru lama `?kode=` / `?code=` (sudah dijamin bukan aktivasi)
  return readParam(search, ['kode', 'code']) ?? readParam(hashQuery, ['kode', 'code'])
}

/** Menyusun tautan kru 1-ketuk (`https://host/?acara=ARMANDO26`). */
export function buildCrewAccessUrl(eventCode: string, origin?: string): string {
  const normalized = normalizeEventCode(eventCode)
  if (!normalized) return ''
  const cleanOrigin = (origin ?? '').replace(/\/+$/, '')
  return cleanOrigin
    ? `${cleanOrigin}/?acara=${encodeURIComponent(normalized)}`
    : `/?acara=${encodeURIComponent(normalized)}`
}

/**
 * Menghapus parameter kode kru (`?acara=`, `?kode=`, `?code=`) dari bilah alamat
 * tanpa memuat ulang halaman, supaya muat ulang atau tombol `Ganti Acara` tidak
 * langsung masuk ulang. Tidak pernah menyentuh parameter `?aktivasi=`.
 */
export function stripCrewCodeFromUrl(): void {
  if (typeof window === 'undefined' || typeof window.history?.replaceState !== 'function') return
  try {
    const url = new URL(window.location.href)
    if (isActivationLocation(url.search, url.hash)) return

    let changed = false
    for (const key of ['acara', 'kode', 'code']) {
      if (url.searchParams.has(key)) {
        url.searchParams.delete(key)
        changed = true
      }
    }
    if (url.hash.includes('?')) {
      const [hashPath, hashQuery] = url.hash.split('?')
      const hashParams = new URLSearchParams(hashQuery)
      let hashChanged = false
      for (const key of ['acara', 'kode', 'code']) {
        if (hashParams.has(key)) {
          hashParams.delete(key)
          hashChanged = true
        }
      }
      if (hashChanged) {
        const nextQuery = hashParams.toString()
        url.hash = nextQuery ? `${hashPath}?${nextQuery}` : hashPath
        changed = true
      }
    }
    if (changed) {
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    }
  } catch {
    /* abaikan jika URL tidak dapat dimodifikasi */
  }
}

/**
 * Menghapus parameter aktivasi (`?aktivasi=` dan `#/aktivasi?...`) dari URL
 * setelah aktivasi selesai atau saat pengguna kembali ke layar Kode Acara.
 */
export function stripActivationCodeFromUrl(nextHash?: string): void {
  if (typeof window === 'undefined' || typeof window.history?.replaceState !== 'function') return
  try {
    const url = new URL(window.location.href)
    let changed = false
    if (url.searchParams.has('aktivasi')) {
      url.searchParams.delete('aktivasi')
      changed = true
    }
    const { route } = splitHashParts(url.hash)
    if (route === 'aktivasi' || route === 'onboarding' || route.includes('aktivasi')) {
      url.hash = nextHash ?? ''
      changed = true
    } else if (nextHash !== undefined && url.hash !== nextHash) {
      url.hash = nextHash
      changed = true
    }
    if (changed) {
      window.history.replaceState(window.history.state, '', `${url.pathname}${url.search}${url.hash}`)
    }
  } catch {
    /* abaikan jika URL tidak dapat dimodifikasi */
  }
}

export interface ZeroConfigEventDefaults {
  name: string
  date: string | null
  type: EventType
  slug: string
  eventCode: string
  albumSlug: string
  moduleFlags: ModuleFlags
  invitationConfig: InvitationConfig
  albumDefaults: {
    revealMode: AlbumRevealMode
    revealAt: string | null
    maxPhotosPerGuest: number
    defaultFilter: AlbumFilterId
    guestCanViewAll: boolean
  }
}

/**
 * Menyusun nilai bawaan siap pakai saat admin membuat acara baru:
 * - Kode Acara permanen
 * - Slug Album Acara bersih & modul Album + Kartu QR langsung aktif
 * - Reveal album langsung terbuka (`live`), kuota 20 foto/tamu, filter hangat
 */
export function buildZeroConfigEventDefaults(input: {
  name: string
  date?: string | null
  type?: EventType
  randomSuffix?: string
}): ZeroConfigEventDefaults {
  const cleanName = input.name.trim()
  const cleanDate = input.date?.trim() ? input.date.trim() : null
  const type: EventType = input.type ?? 'pernikahan'
  const slug = generateEventSlug(cleanName)
  const eventCode = generateEventCode(cleanName, cleanDate, input.randomSuffix)
  const albumSlug = normalizeAlbumSlug(cleanName) || 'album-acara'
  const formattedDate = cleanDate ? formatDate(cleanDate) : ''

  const invitationConfig: InvitationConfig = {}
  if (cleanName) invitationConfig.coupleNames = cleanName
  if (formattedDate) invitationConfig.eventDate = formattedDate

  return {
    name: cleanName,
    date: cleanDate,
    type,
    slug,
    eventCode,
    albumSlug,
    moduleFlags: {
      invitation: true,
      album: true,
      tips: false,
    },
    invitationConfig,
    albumDefaults: {
      revealMode: 'live',
      revealAt: null,
      maxPhotosPerGuest: 20,
      defaultFilter: 'warm',
      guestCanViewAll: true,
    },
  }
}

export type CrewEntryErrorCode =
  | 'invalid_format'
  | 'code_not_found'
  | 'rate_limited'
  | 'event_archived'
  | 'tenant_suspended'
  | 'auth_config_error'
  | 'function_not_found'
  | 'server_error'
  | 'network_error'
  | 'aborted'

export interface CrewEntryResult {
  ok: boolean
  errorCode?: CrewEntryErrorCode
  message?: string
  lockedForSeconds?: number
  eventId?: string
  tenantId?: string
  eventName?: string
  eventCode?: string
  registrationStaffCount?: number
  usherStaffCount?: number
  adminPinEnabled?: boolean
}

export interface StaffRoleAvailability {
  registration: number
  usher: number
  hasAnyStaff: boolean
  canSelectRegistration: boolean
  canSelectUsher: boolean
}

/**
 * Mengevaluasi ketersediaan peran pada Gerbang Peran & PIN setelah pemasangan:
 * peran dengan 0 petugas dinonaktifkan agar tidak ada yang bisa melewati PIN.
 */
export function evaluateRoleAvailability(
  counts: { registration: number; usher: number } | null | undefined,
): StaffRoleAvailability {
  const registration = Math.max(0, Math.floor(counts?.registration ?? 0))
  const usher = Math.max(0, Math.floor(counts?.usher ?? 0))
  return {
    registration,
    usher,
    hasAnyStaff: registration > 0 || usher > 0,
    canSelectRegistration: registration > 0,
    canSelectUsher: usher > 0,
  }
}

/**
 * Memetakan galat Edge Function `crew-login` secara jujur:
 * HANYA menampilkan "Kode Acara tidak ditemukan" bila server secara eksplisit
 * mengembalikan `code_not_found` / `invalid_code`. Galat konfigurasi JWT (401),
 * fungsi belum terpasang (404 tanpa kode), 429, 500, atau jaringan ditampilkan
 * apa adanya agar bug server tidak pernah menyamar sebagai kode salah.
 */
export function mapCrewLoginError(parsed: ParsedEdgeError): {
  errorCode: CrewEntryErrorCode
  message: string
  lockedForSeconds?: number
} {
  if (parsed.isNetworkError) {
    return {
      errorCode: 'network_error',
      message: 'Gagal menghubungi server. Periksa sambungan internet lalu coba lagi.',
    }
  }

  const code = (parsed.code ?? '').toLowerCase()
  const rawMsg = parsed.message

  if (code === 'code_not_found' || code === 'invalid_code') {
    return {
      errorCode: 'code_not_found',
      message: rawMsg ?? 'Kode Acara tidak ditemukan. Periksa kembali kode dari koordinator acara.',
    }
  }

  if (code === 'invalid_format') {
    return {
      errorCode: 'invalid_format',
      message: rawMsg ?? 'Kode Acara minimal 4 karakter huruf atau angka.',
    }
  }

  if (code === 'rate_limited' || parsed.status === 429 || parsed.lockedForSeconds) {
    return {
      errorCode: 'rate_limited',
      message: rawMsg ?? 'Terlalu banyak percobaan salah. Tunggu sebentar lalu coba lagi.',
      lockedForSeconds: parsed.lockedForSeconds,
    }
  }

  if (code === 'event_archived') {
    return {
      errorCode: 'event_archived',
      message: rawMsg ?? 'Acara ini sudah diarsipkan dan tidak lagi menerima akses kru.',
    }
  }

  if (code === 'tenant_suspended') {
    return {
      errorCode: 'tenant_suspended',
      message: rawMsg ?? 'Akun penyelenggara sedang tidak aktif. Hubungi koordinator acara.',
    }
  }

  // Kompatibilitas respons lama `crew-login` sebelum field `code` ditambahkan:
  // hanya anggap kode tidak ditemukan bila pesan server eksplisit menyebut "Kode Acara tidak ditemukan".
  if (rawMsg && /kode acara tidak ditemukan/i.test(rawMsg)) {
    return { errorCode: 'code_not_found', message: rawMsg }
  }

  if (parsed.status === 401 || (rawMsg && /invalid jwt|missing authorization/i.test(rawMsg))) {
    return {
      errorCode: 'auth_config_error',
      message:
        'Layanan masuk kru menolak otorisasi server (401). Hubungi pengelola untuk memperbarui konfigurasi crew-login.',
    }
  }

  if (parsed.status === 403) {
    return {
      errorCode: 'tenant_suspended',
      message: rawMsg ?? 'Akses ke acara ini sedang dibatasi. Hubungi koordinator acara.',
    }
  }

  if (parsed.status === 404 || code === 'not_found') {
    return {
      errorCode: 'function_not_found',
      message: 'Layanan masuk kru belum tersedia di server (404). Hubungi pengelola sistem.',
    }
  }

  if (parsed.status !== null && parsed.status >= 500) {
    return {
      errorCode: 'server_error',
      message:
        rawMsg ??
        `Terjadi gangguan pada server saat membuka acara (${parsed.status}). Coba lagi sebentar lagi.`,
    }
  }

  return {
    errorCode: 'server_error',
    message: rawMsg ?? 'Gagal memverifikasi Kode Acara karena gangguan server. Coba lagi sebentar lagi.',
  }
}

export interface CrewEntryOptions {
  signal?: AbortSignal
  timeoutMs?: number
}

function raceWithTimeoutAndAbort<T>(
  promise: Promise<T>,
  timeoutMs: number,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Dibatalkan', 'AbortError'))
  }
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  let onAbort: (() => void) | undefined

  const guard = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => reject(new Error('timeout')), timeoutMs)
    if (signal) {
      onAbort = () => reject(new DOMException('Dibatalkan', 'AbortError'))
      signal.addEventListener('abort', onAbort, { once: true })
    }
  })

  return Promise.race([promise, guard]).finally(() => {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
    if (signal && onAbort) signal.removeEventListener('abort', onAbort)
  })
}

async function runWithTimeoutGuard<T>(task: () => Promise<T>, guardMs: number): Promise<T | null> {
  let timerId: ReturnType<typeof setTimeout> | undefined
  try {
    return await Promise.race([
      Promise.resolve()
        .then(task)
        .catch(() => null),
      new Promise<null>((resolve) => {
        timerId = setTimeout(() => resolve(null), guardMs)
      }),
    ])
  } catch {
    return null
  } finally {
    if (timerId !== undefined) clearTimeout(timerId)
  }
}

/**
 * Memeriksa apakah perangkat benar-benar memiliki sesi Supabase aktif/tersimpan
 * tanpa memicu auth-lock GoTrue pada tablet bersih saat cold-boot.
 */
async function hasExistingAuthSession(
  supabase: ReturnType<typeof getSupabase>,
): Promise<boolean> {
  const auth = getAuthSnapshot()
  if (auth.session) return true
  if (auth.ready) return false

  // Di peramban (cold-boot sebelum listener selesai), cukup cek kunci penyimpanan lokal.
  if (typeof localStorage !== 'undefined') {
    const stored = readLocalSync(AUTH_STORAGE_KEY)
    return Boolean(stored && stored !== 'null')
  }

  // Fallback lingkungan non-peramban (mis. unit test Node) bila tersedia `auth.getSession`.
  const getSessionFn = (supabase.auth as { getSession?: () => Promise<{ data?: { session?: unknown } }> })
    ?.getSession
  if (typeof getSessionFn === 'function') {
    const res = await runWithTimeoutGuard(() => getSessionFn.call(supabase.auth), SESSION_PROBE_GUARD_MS)
    return Boolean(res?.data?.session)
  }

  return false
}

/**
 * Memasangkan perangkat ke acara menggunakan `Kode Acara` (Pair-First):
 * memvalidasi kode di server dan mengambil jumlah petugas aktif per peran,
 * lalu menyimpan ikatan perangkat lokal agar tablet mendarat di layar
 * **Gerbang Peran & PIN** (`Meja Registrasi` | `Usher`) — TIDAK menerbitkan
 * sesi kru generik langsung ke `Pintu`.
 */
export async function enterEventWithCode(
  rawCode: string,
  options?: CrewEntryOptions,
): Promise<CrewEntryResult> {
  const code = normalizeEventCode(rawCode)
  if (code.length < EVENT_CODE_MIN_LEN) {
    return {
      ok: false,
      errorCode: 'invalid_format',
      message: 'Kode Acara minimal 4 karakter huruf atau angka.',
    }
  }

  const timeoutMs = options?.timeoutMs ?? PAIR_TIMEOUT_MS
  const signal = options?.signal
  const supabase = getSupabase()

  let data: unknown
  let error: unknown
  try {
    const res = await raceWithTimeoutAndAbort(
      supabase.functions.invoke('crew-login', {
        body: { event_code: code, mode: 'pair' },
      }),
      timeoutMs,
      signal,
    )
    data = res.data
    error = res.error
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      return { ok: false, errorCode: 'aborted', message: 'Proses pemasangan dibatalkan.' }
    }
    const isTimeout = err instanceof Error && err.message === 'timeout'
    return {
      ok: false,
      errorCode: 'network_error',
      message: isTimeout
        ? 'Server tidak merespons tepat waktu. Periksa sambungan internet lalu coba lagi.'
        : 'Gagal menghubungi server. Periksa sambungan internet lalu coba lagi.',
    }
  }

  if (error) {
    const parsed = await parseEdgeFunctionError(error)
    const mapped = mapCrewLoginError(parsed)
    return {
      ok: false,
      errorCode: mapped.errorCode,
      message: mapped.message,
      lockedForSeconds: mapped.lockedForSeconds,
    }
  }

  const payload = (data ?? {}) as {
    event_id?: string
    tenant_id?: string
    event_name?: string
    event_code?: string
    registration_staff_count?: number
    usher_staff_count?: number
    admin_pin_enabled?: boolean
  }

  if (!payload.event_id || !payload.tenant_id) {
    return { ok: false, errorCode: 'server_error', message: 'Respons server tidak lengkap. Coba lagi.' }
  }

  if (signal?.aborted) {
    return { ok: false, errorCode: 'aborted', message: 'Proses pemasangan dibatalkan.' }
  }

  const eventName = payload.event_name ?? ''
  const eventCode = normalizeEventCode(payload.event_code ?? code)
  const registrationStaffCount =
    typeof payload.registration_staff_count === 'number'
      ? Math.max(0, Math.floor(payload.registration_staff_count))
      : undefined
  const usherStaffCount =
    typeof payload.usher_staff_count === 'number'
      ? Math.max(0, Math.floor(payload.usher_staff_count))
      : undefined
  const adminPinEnabled =
    typeof payload.admin_pin_enabled === 'boolean' ? payload.admin_pin_enabled : undefined

  // Pasangkan perangkat dalam mode Gerbang Peran & PIN; hanya bersihkan sesi lokal
  // bila sesi lama benar-benar ada agar tablet baru tidak pernah tertahan oleh
  // lock/network `auth.signOut()` saat cold-boot.
  await setAdminEvent(null)
  if (await hasExistingAuthSession(supabase)) {
    await runWithTimeoutGuard(() => signOut({ scope: 'local' }), LOCAL_SIGNOUT_GUARD_MS)
  }
  await setPairedDevice({
    tenantId: payload.tenant_id,
    eventId: payload.event_id,
    eventName,
    eventCode,
    authMode: 'pin',
  })

  return {
    ok: true,
    eventId: payload.event_id,
    tenantId: payload.tenant_id,
    eventName,
    eventCode,
    registrationStaffCount,
    usherStaffCount,
    adminPinEnabled,
  }
}

export const pairEventWithCode = enterEventWithCode

export interface CrewPairingRunResult {
  ok: boolean
  result: CrewEntryResult
  /** Kode yang tetap terisi di kolom Kode Acara saat gagal/timeout agar 1-ketuk Coba Lagi. */
  prefilledCode: string
  /** Pesan galat ramah pengguna (null bila pemasangan berhasil). */
  errorMessage: string | null
  lockedForSeconds: number
  /** Status tunggu auto-entry yang selalu false setelah handler selesai. */
  autoEntering: false
  /** Kode URL yang sudah selesai diproses (selalu null setelah selesai). */
  pendingUrlCode: null
}

/**
 * Handler pemasangan terpadu yang dipakai bersama oleh auto-entry tautan
 * (`/?acara=<KODE>`) dan pengiriman manual formulir `Kode Acara`:
 * - Menegakkan batas waktu ketat (`PAIR_TIMEOUT_MS` = 8 detik).
 * - TIDAK menghapus parameter `?acara=` dari URL sampai pemasangan benar-benar selesai.
 * - Pada galat/timeout, selalu mengosongkan status muat (`autoEntering: false`,
 *   `pendingUrlCode: null`) dan mempertahankan `prefilledCode` untuk 1-ketuk `Coba Lagi`.
 */
export async function runCrewEventPairing(
  rawCode: string,
  deps?: {
    pairFn?: (code: string, options?: CrewEntryOptions) => Promise<CrewEntryResult>
    stripUrl?: () => void
    timeoutMs?: number
    queryClient?: {
      removeQueries: (filters: { queryKey: readonly unknown[] }) => void
      setQueryData: (queryKey: readonly unknown[], data: unknown) => unknown
    }
  },
): Promise<CrewPairingRunResult> {
  const normalized = normalizeEventCode(rawCode)
  const pairFn = deps?.pairFn ?? pairEventWithCode
  const stripUrl = deps?.stripUrl ?? stripCrewCodeFromUrl
  const timeoutMs = deps?.timeoutMs ?? PAIR_TIMEOUT_MS

  let result: CrewEntryResult
  try {
    result = await pairFn(normalized, { timeoutMs })
  } catch {
    result = {
      ok: false,
      errorCode: 'network_error',
      message: 'Gagal menghubungkan perangkat. Periksa sambungan internet lalu coba lagi.',
    }
  }

  stripUrl()

  if (!result.ok) {
    return {
      ok: false,
      result,
      prefilledCode: normalized,
      errorMessage: result.message ?? DEFAULT_PAIR_ERROR_MESSAGE,
      lockedForSeconds: result.lockedForSeconds ?? 0,
      autoEntering: false,
      pendingUrlCode: null,
    }
  }

  deps?.queryClient?.removeQueries({ queryKey: ['event'] })
  if (
    result.eventId &&
    result.registrationStaffCount !== undefined &&
    result.usherStaffCount !== undefined
  ) {
    deps?.queryClient?.setQueryData(['event', result.eventId, 'staff-counts'], {
      registration: result.registrationStaffCount,
      usher: result.usherStaffCount,
    })
  }

  return {
    ok: true,
    result,
    prefilledCode: '',
    errorMessage: null,
    lockedForSeconds: 0,
    autoEntering: false,
    pendingUrlCode: null,
  }
}

export type AdminEntryContext = 'front_door' | 'paired_event'

export interface AdminPortalPresentation {
  context: AdminEntryContext
  showActivationTab: boolean
  activeTab: 'masuk' | 'aktivasi'
  eyebrow: string
}

/**
 * Menentukan tampilan formulir Portal Admin berdasarkan konteks masuk:
 * - Tautan aktivasi (`/?aktivasi=...`) atau pintu depan bersih (`front_door`
 *   tanpa `device_binding`, tanpa sesi staf aktif, dan bukan perpindahan dalam
 *   aplikasi): tampilkan kontrol 2 tab `Masuk | Aktivasi`.
 * - Konteks acara terpasang (`paired_event`), perangkat yang masih memiliki
 *   `device_binding`, sesi petugas aktif, atau perpindahan dari dalam aplikasi
 *   (`Lupa PIN?` / `Masuk Admin` dari Layar Petugas / `#/admin` saat bertugas):
 *   sembunyikan tab `Aktivasi` sepenuhnya agar hanya tampil `Masuk Admin`.
 */
export function resolveAdminPortalPresentation(params: {
  context: AdminEntryContext
  hasPairedDevice?: boolean
  hasActiveStaffSession?: boolean
  isInAppSwitch?: boolean
  requestedTab?: 'masuk' | 'aktivasi'
  isActivationLink?: boolean
}): AdminPortalPresentation {
  if (params.isActivationLink) {
    return {
      context: 'front_door',
      showActivationTab: true,
      activeTab: 'aktivasi',
      eyebrow: 'PORTAL ADMIN / VENDOR',
    }
  }
  const inEventContext =
    params.context === 'paired_event' ||
    Boolean(params.hasPairedDevice) ||
    Boolean(params.hasActiveStaffSession) ||
    Boolean(params.isInAppSwitch)
  if (inEventContext) {
    return {
      context: 'paired_event',
      showActivationTab: false,
      activeTab: 'masuk',
      eyebrow: 'MASUK ADMIN',
    }
  }
  return {
    context: 'front_door',
    showActivationTab: true,
    activeTab: params.requestedTab === 'aktivasi' ? 'aktivasi' : 'masuk',
    eyebrow: 'PORTAL ADMIN / VENDOR',
  }
}

export type UnauthenticatedDestination =
  | 'crew_code_entry'
  | 'paired_role_gate'
  | 'front_door_admin_portal'
  | 'paired_event_admin_login'

/**
 * Resolusi murni layar pintu depan saat belum ada sesi aktif:
 * - Tautan aktivasi selalu mendarat di portal pintu depan tab Aktivasi.
 * - Saat tidak ada `device_binding`, layar baku adalah `MASUK KE ACARA` dan
 *   `← Kembali` dari Portal Admin selalu pulang ke `MASUK KE ACARA`.
 * - Saat perangkat terpasang ke acara, layar baku adalah `Pilih peran` dan
 *   `← Kembali` dari `Masuk Admin` pulang ke `Pilih peran`.
 */
export function resolveUnauthenticatedView(params: {
  hasPairedDevice: boolean
  frontDoorView: 'crew' | 'admin'
  isActivationLink?: boolean
  isAdminRoute?: boolean
}): UnauthenticatedDestination {
  if (params.isActivationLink) return 'front_door_admin_portal'
  if (params.isAdminRoute || params.frontDoorView === 'admin') {
    return params.hasPairedDevice ? 'paired_event_admin_login' : 'front_door_admin_portal'
  }
  return params.hasPairedDevice ? 'paired_role_gate' : 'crew_code_entry'
}

let resettingToFrontDoor = false
const resetListeners = new Set<() => void>()

function setResettingToFrontDoor(next: boolean): void {
  if (resettingToFrontDoor === next) return
  resettingToFrontDoor = next
  for (const fn of resetListeners) fn()
}

export function useResettingToFrontDoor(): boolean {
  return useSyncExternalStore(
    (cb) => {
      resetListeners.add(cb)
      return () => {
        resetListeners.delete(cb)
      }
    },
    () => resettingToFrontDoor,
    () => false,
  )
}

function resetLocationToFrontDoor(): void {
  if (typeof window === 'undefined') return
  try {
    if (typeof window.history?.replaceState === 'function') {
      const url = new URL(window.location.href)
      const path = url.pathname.replace(/\/+$/, '')
      const nextPath = path === '/admin' ? '/' : url.pathname || '/'
      window.history.replaceState(window.history.state, '', nextPath)
    } else if (typeof location !== 'undefined') {
      location.hash = ''
    }
    if (typeof window.dispatchEvent === 'function' && typeof Event === 'function') {
      window.dispatchEvent(new Event('popstate'))
    }
  } catch {
    if (typeof location !== 'undefined') {
      location.hash = ''
    }
  }
}

/**
 * Keluar total ke pintu depan `MASUK KE ACARA` (`Keluar dari akun` & `Ganti Acara`):
 * membersihkan sesi Supabase, `device_binding` (pasangan tablet & acara admin),
 * cache acara, serta parameter/hash `#/admin` sehingga tidak ada state acara
 * lama yang tertinggal saat pengguna kembali ke layar masuk.
 */
export async function signOutToFrontDoor(
  queryClient?: Pick<QueryClient, 'removeQueries'>,
): Promise<void> {
  setResettingToFrontDoor(true)
  try {
    stripCrewCodeFromUrl()
    stripActivationCodeFromUrl('')
    await setPairedDevice(null)
    await setAdminEvent(null)
    queryClient?.removeQueries({ queryKey: ['event'] })
    resetLocationToFrontDoor()
    try {
      await signOut()
    } catch {
      /* tetap lanjut keluar layar walau luring */
    }
    resetLocationToFrontDoor()
  } finally {
    setResettingToFrontDoor(false)
  }
}

/**
 * Putuskan perangkat dari acara aktif dengan aman dan kembali ke layar `MASUK KE ACARA`.
 * Hanya membersihkan sesi & pasangan acara aktif; data luring lain (token perangkat
 * album, preset cetak QR, IndexedDB, sesi konsol) tetap utuh.
 */
export async function switchEventSession(
  queryClient?: Pick<QueryClient, 'removeQueries'>,
): Promise<void> {
  await signOutToFrontDoor(queryClient)
}
