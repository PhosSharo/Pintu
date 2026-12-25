/**
 * Alur "Kode Acara" (Event Pass) untuk kru WO & zero-config provisioning acara.
 *
 * Prinsip:
 * - Satu input `Kode Acara` atau satu tautan `/?kode=<KODE>` menyelesaikan
 *   autentikasi, pengikatan perangkat ke acara, dan pendaratan langsung ke Pintu.
 * - Ramah multi-tablet: banyak tablet dapat memakai kode yang sama secara
 *   bersamaan (sesi independen diterbitkan Edge Function `crew-login`).
 * - Pergantian acara (`switchEventSession`) memutus sesi & pasangan aktif secara
 *   bersih tanpa menyentuh penyimpanan luring lain (token album, preset cetak,
 *   IndexedDB, atau sesi konsol).
 */
import type { QueryClient } from '@tanstack/react-query'
import { getSupabase } from './supabase'
import { formatDate } from './format'
import { signOut } from './session'
import { setAdminEvent, setPairedDevice } from '../data/device'
import { normalizeAlbumSlug } from '../features/album/slug'
import type { EventType, InvitationConfig, ModuleFlags } from '../data/types'
import type { AlbumFilterId, AlbumRevealMode } from '../features/album/types'

export const EVENT_CODE_MIN_LEN = 4
export const EVENT_CODE_MAX_LEN = 24

/** Alfabet bebas karakter ambigu (tanpa 0/O/1/I/L) agar mudah dibaca & diketik kru. */
const EVENT_CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789'

const EVENT_PREFIX_RE =
  /^\s*(the\s+wedding\s+of|wedding\s+of|resepsi\s+pernikahan|resepsi\s+keluarga|resepsi|pernikahan|akad\s+nikah|walimatul\s+ursy|keluarga|acara)\s+/i

const LOGIN_TIMEOUT_MS = 12_000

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

/**
 * Mengurai `Kode Acara` dari URL auto-entry (`/?kode=ARMANDO26` atau `#/?kode=...`).
 * Mengembalikan `null` bila parameter tidak ada atau kurang dari panjang minimal.
 */
export function parseCrewCodeFromLocation(search = '', hash = ''): string | null {
  const readFromQuery = (rawQuery: string): string | null => {
    const cleaned = rawQuery.startsWith('?') ? rawQuery.slice(1) : rawQuery
    if (!cleaned) return null
    const params = new URLSearchParams(cleaned)
    const raw = params.get('kode') ?? params.get('code') ?? ''
    const normalized = normalizeEventCode(raw)
    return normalized.length >= EVENT_CODE_MIN_LEN ? normalized : null
  }

  const fromSearch = readFromQuery(search)
  if (fromSearch) return fromSearch

  const qIdx = hash.indexOf('?')
  if (qIdx >= 0) {
    return readFromQuery(hash.slice(qIdx + 1))
  }
  return null
}

/** Menyusun tautan kru 1-ketuk (`https://host/?kode=ARMANDO26`). */
export function buildCrewAccessUrl(eventCode: string, origin?: string): string {
  const normalized = normalizeEventCode(eventCode)
  if (!normalized) return ''
  const cleanOrigin = (origin ?? '').replace(/\/+$/, '')
  return cleanOrigin
    ? `${cleanOrigin}/?kode=${encodeURIComponent(normalized)}`
    : `/?kode=${encodeURIComponent(normalized)}`
}

/**
 * Menghapus parameter `?kode=` / `?code=` dari bilah alamat tanpa memuat ulang
 * halaman, supaya muat ulang atau tombol `Ganti Acara` tidak langsung masuk ulang.
 */
export function stripCrewCodeFromUrl(): void {
  if (typeof window === 'undefined' || typeof window.history?.replaceState !== 'function') return
  try {
    const url = new URL(window.location.href)
    let changed = false
    if (url.searchParams.has('kode')) {
      url.searchParams.delete('kode')
      changed = true
    }
    if (url.searchParams.has('code')) {
      url.searchParams.delete('code')
      changed = true
    }
    if (url.hash.includes('?')) {
      const [hashPath, hashQuery] = url.hash.split('?')
      const hashParams = new URLSearchParams(hashQuery)
      if (hashParams.has('kode') || hashParams.has('code')) {
        hashParams.delete('kode')
        hashParams.delete('code')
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

export interface ZeroConfigEventDefaults {
  name: string
  date: string | null
  type: EventType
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

export interface CrewEntryResult {
  ok: boolean
  message?: string
  lockedForSeconds?: number
  eventId?: string
  tenantId?: string
  eventName?: string
  eventCode?: string
}

/**
 * Masuk langsung ke acara menggunakan `Kode Acara` dalam satu langkah:
 * memverifikasi kode di server, memasang sesi Supabase yang terkunci ke acara
 * tersebut (RLS native), mengikat metadata perangkat, dan siap mendarat di Pintu.
 */
export async function enterEventWithCode(rawCode: string): Promise<CrewEntryResult> {
  const code = normalizeEventCode(rawCode)
  if (code.length < EVENT_CODE_MIN_LEN) {
    return { ok: false, message: 'Kode Acara minimal 4 karakter huruf atau angka.' }
  }

  const supabase = getSupabase()
  let timedOut = false
  let timeoutId: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timeoutId = setTimeout(() => {
      timedOut = true
      reject(new Error('timeout'))
    }, LOGIN_TIMEOUT_MS)
  })

  let data: unknown
  let error: unknown
  try {
    const res = await Promise.race([
      supabase.functions.invoke('crew-login', {
        body: { event_code: code },
      }),
      timeout,
    ])
    data = res.data
    error = res.error
  } catch {
    return {
      ok: false,
      message: timedOut
        ? 'Server tidak merespons. Periksa sambungan internet lalu coba lagi.'
        : 'Gagal menghubungi server. Periksa sambungan internet lalu coba lagi.',
    }
  } finally {
    if (timeoutId !== undefined) clearTimeout(timeoutId)
  }

  if (error) {
    let message = 'Kode Acara tidak ditemukan. Periksa kembali kode dari koordinator acara.'
    let lockedForSeconds: number | undefined
    const context = (error as { context?: { body?: unknown; json?: () => Promise<unknown> } }).context
    const body = context?.body
    if (body && typeof body === 'object') {
      const record = body as Record<string, unknown>
      if (typeof record.message === 'string') message = record.message
      if (typeof record.locked_for_seconds === 'number') lockedForSeconds = record.locked_for_seconds
    } else if (typeof context?.json === 'function') {
      try {
        const parsed = (await context.json()) as Record<string, unknown>
        if (typeof parsed.message === 'string') message = parsed.message
        if (typeof parsed.locked_for_seconds === 'number') lockedForSeconds = parsed.locked_for_seconds
      } catch {
        /* pakai pesan bawaan */
      }
    }
    return { ok: false, message, lockedForSeconds }
  }

  const payload = (data ?? {}) as {
    access_token?: string
    refresh_token?: string
    event_id?: string
    tenant_id?: string
    event_name?: string
    event_code?: string
  }

  if (!payload.access_token || !payload.refresh_token || !payload.event_id || !payload.tenant_id) {
    return { ok: false, message: 'Respons server tidak lengkap. Coba lagi.' }
  }

  const { error: sessionError } = await supabase.auth.setSession({
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
  })
  if (sessionError) {
    return { ok: false, message: sessionError.message }
  }

  const eventName = payload.event_name ?? ''
  const eventCode = normalizeEventCode(payload.event_code ?? code)

  await setAdminEvent(null)
  await setPairedDevice({
    tenantId: payload.tenant_id,
    eventId: payload.event_id,
    eventName,
    eventCode,
    authMode: 'event_code',
  })

  return {
    ok: true,
    eventId: payload.event_id,
    tenantId: payload.tenant_id,
    eventName,
    eventCode,
  }
}

/**
 * Putuskan perangkat dari acara aktif dengan aman dan kembali ke layar `Kode Acara`.
 * Hanya membersihkan sesi & cache acara aktif; data luring lain (token perangkat
 * album, preset cetak QR, IndexedDB, sesi konsol) tetap utuh.
 */
export async function switchEventSession(queryClient?: Pick<QueryClient, 'removeQueries'>): Promise<void> {
  stripCrewCodeFromUrl()
  await setPairedDevice(null)
  await setAdminEvent(null)
  try {
    await signOut()
  } catch {
    /* tetap lanjut keluar layar walau luring */
  }
  queryClient?.removeQueries({ queryKey: ['event'] })
  if (typeof location !== 'undefined') {
    location.hash = '/'
  }
}
