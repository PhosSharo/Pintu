import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { NAV_SPECS } from '../components/AppChrome'
import { storage } from '../services/storage'
import { getAdminEvent, getPairedDevice, hydratePairedDevice, setAdminEvent, setPairedDevice } from '../data/device'
import {
  PAIR_TIMEOUT_MS,
  buildCrewAccessUrl,
  buildZeroConfigEventDefaults,
  enterEventWithCode,
  evaluateRoleAvailability,
  formatLicenseCodeInput,
  generateEventCode,
  isActivationLocation,
  isValidEventCodeFormat,
  mapCrewLoginError,
  normalizeEventCode,
  pairEventWithCode,
  parseActivationCodeFromLocation,
  parseCrewCodeFromLocation,
  resolveAdminPortalPresentation,
  resolveUnauthenticatedView,
  runCrewEventPairing,
  signOutToFrontDoor,
  stripActivationCodeFromUrl,
  stripCrewCodeFromUrl,
  switchEventSession,
} from './eventPass'

type InvokeHandler = (
  fnName: string,
  opts?: { body?: unknown },
) => Promise<{ data: unknown; error: unknown }>

let mockInvoke: InvokeHandler | null = null
const mockSetSession = vi.fn(async () => ({ error: null }))
const mockSignOut = vi.fn(async (_opts?: { scope?: string }) => ({ error: null }))
const mockGetSession = vi.fn<() => Promise<{ data: { session: unknown }; error: null }>>(async () => ({
  data: { session: null },
  error: null,
}))

vi.mock('./supabase', () => ({
  SUPABASE_URL: 'https://test.supabase.local',
  SUPABASE_ANON_KEY: 'test-anon-key',
  SUPABASE_AUTH_STORAGE_KEY: 'pintu:auth:v1',
  isSupabaseConfigured: true,
  getSupabase: () => ({
    functions: {
      invoke: (fnName: string, opts?: { body?: unknown }) => {
        if (!mockInvoke) {
          return Promise.resolve({ data: null, error: { message: 'mock belum disetel' } })
        }
        return mockInvoke(fnName, opts)
      },
    },
    auth: {
      getSession: mockGetSession,
      setSession: mockSetSession,
      signOut: mockSignOut,
    },
  }),
}))

function createMemoryStorage() {
  const map = new Map<string, string>()
  return {
    map,
    adapter: {
      async get(key: string) {
        return map.get(key) ?? null
      },
      async set(key: string, value: string) {
        map.set(key, value)
      },
      async remove(key: string) {
        map.delete(key)
      },
    },
  }
}

describe('normalizeEventCode & validasi Kode Acara', () => {
  it('mengubah input menjadi huruf besar alfanumerik tanpa spasi, strip, atau diakritik', () => {
    expect(normalizeEventCode('  armando-26  ')).toBe('ARMANDO26')
    expect(normalizeEventCode('shf 26 k9!')).toBe('SHF26K9')
    expect(normalizeEventCode('Réné_2026')).toBe('RENE2026')
    expect(normalizeEventCode('   ---   ')).toBe('')
  })

  it('memvalidasi panjang minimal 4 karakter dan memotong maksimal 24 karakter', () => {
    expect(isValidEventCodeFormat('AB1')).toBe(false)
    expect(isValidEventCodeFormat('AB12')).toBe(true)
    expect(isValidEventCodeFormat('ARMANDO26')).toBe(true)

    const longCode = normalizeEventCode('A'.repeat(40))
    expect(longCode).toHaveLength(24)
    expect(isValidEventCodeFormat(longCode)).toBe(true)
  })

  it('menghasilkan Kode Acara yang mudah dibaca dengan awalan nama acara & tahun', () => {
    expect(generateEventCode('Resepsi Armando & Citra', '2026-08-15', 'K7')).toBe('ARMA26K7')
    expect(generateEventCode('Pernikahan Shefa & Adel', '2027-05-24', 'M4')).toBe('SHEF27M4')
    expect(generateEventCode('The Wedding of Maya & Dimas', '2026-11-01', 'P9')).toBe('MAYA26P9')

    const fallback = generateEventCode('!!!', '2026-08-15', 'X7M4P9')
    expect(fallback).toBe('X7M4P9')
    expect(isValidEventCodeFormat(fallback)).toBe(true)
  })
})

describe('parseCrewCodeFromLocation, pemisahan ?aktivasi= vs ?acara=, & strip URL', () => {
  it('memicu auto-login kru dari ?acara=... dan tautan lama non-aktivasi ?kode=... / ?code=...', () => {
    expect(parseCrewCodeFromLocation('?acara=armando26')).toBe('ARMANDO26')
    expect(parseCrewCodeFromLocation('?foo=1&acara=%20shf-26k%20')).toBe('SHF26K')
    expect(parseCrewCodeFromLocation('', '#/?acara=aruna26')).toBe('ARUNA26')
    expect(parseCrewCodeFromLocation('?kode=armando26')).toBe('ARMANDO26')
    expect(parseCrewCodeFromLocation('?code=bima26')).toBe('BIMA26')
    expect(parseCrewCodeFromLocation('', '#/?kode=aruna26')).toBe('ARUNA26')
    expect(parseCrewCodeFromLocation('', '#/pintu?kode=shefa26')).toBe('SHEFA26')
  })

  it('TIDAK PERNAH memicu crew eventCode auto-login untuk ?aktivasi=... maupun tautan lama /#/aktivasi?kode=...', () => {
    // Format baru ?aktivasi=XXXX-XXXX (8 karakter) dan format lama 24 karakter
    expect(parseCrewCodeFromLocation('?aktivasi=W3WS-E2NF')).toBeNull()
    expect(parseCrewCodeFromLocation('?aktivasi=W3WSE2NF')).toBeNull()
    expect(parseCrewCodeFromLocation('?aktivasi=')).toBeNull()
    expect(parseCrewCodeFromLocation('?aktivasi=W3WS-E2NF&kode=ARMA26K7')).toBeNull()
    expect(parseCrewCodeFromLocation('?aktivasi=W3WS-E2NF&acara=ARMA26K7')).toBeNull()

    // Format lama /#/aktivasi?kode=... tidak boleh dicegat ke crew-login
    expect(
      parseCrewCodeFromLocation('', '#/aktivasi?kode=W3WS-E2NF-TMCY-CVWW-DS9P-GDTX'),
    ).toBeNull()
    expect(parseCrewCodeFromLocation('', '#/aktivasi?kode=W3WS-E2NF')).toBeNull()
    expect(parseCrewCodeFromLocation('', '#/onboarding?kode=W3WS-E2NF')).toBeNull()
    expect(parseCrewCodeFromLocation('?kode=ARMA26K7', '#/aktivasi')).toBeNull()

    // Sementara itu, parser aktivasi mengenali dan mengekstrak kode lisensi dengan tepat
    expect(isActivationLocation('?aktivasi=W3WS-E2NF', '')).toBe(true)
    expect(isActivationLocation('?aktivasi', '')).toBe(true)
    expect(isActivationLocation('', '#/aktivasi?kode=W3WS-E2NF')).toBe(true)
    expect(isActivationLocation('?acara=ARMA26K7', '')).toBe(false)
    expect(isActivationLocation('?kode=ARMA26K7', '')).toBe(false)

    expect(parseActivationCodeFromLocation('?aktivasi=w3wse2nf', '')).toBe('W3WS-E2NF')
    expect(parseActivationCodeFromLocation('?aktivasi=W3WS-E2NF', '')).toBe('W3WS-E2NF')
    expect(parseActivationCodeFromLocation('?aktivasi=', '')).toBeNull()
    expect(
      parseActivationCodeFromLocation('', '#/aktivasi?kode=W3WS-E2NF-TMCY-CVWW-DS9P-GDTX'),
    ).toBe('W3WS-E2NF-TMCY-CVWW-DS9P-GDTX')
    expect(parseActivationCodeFromLocation('', '#/aktivasi?kode=w3ws-e2nf')).toBe('W3WS-E2NF')
    expect(formatLicenseCodeInput(' w3ws e2nf ')).toBe('W3WS-E2NF')
  })

  it('mengembalikan null untuk kode kosong atau terlalu pendek', () => {
    expect(parseCrewCodeFromLocation('')).toBeNull()
    expect(parseCrewCodeFromLocation('?acara=ab')).toBeNull()
    expect(parseCrewCodeFromLocation('?kode=ab')).toBeNull()
    expect(parseCrewCodeFromLocation('?other=armando26')).toBeNull()
  })

  it('menyusun tautan kru 1-ketuk (?acara=...) yang dapat diparsing balik dengan akurat', () => {
    const url = buildCrewAccessUrl(' armando-26 ', 'https://pintu.id/')
    expect(url).toBe('https://pintu.id/?acara=ARMANDO26')

    const parsed = new URL(url)
    expect(parseCrewCodeFromLocation(parsed.search, parsed.hash)).toBe('ARMANDO26')
    expect(isActivationLocation(parsed.search, parsed.hash)).toBe(false)
    expect(buildCrewAccessUrl('shf26k')).toBe('/?acara=SHF26K')
    expect(buildCrewAccessUrl('   ')).toBe('')
  })

  it('menghapus parameter ?acara / ?kode dari URL tanpa menyentuh parameter lain atau ?aktivasi', () => {
    const replaceState = vi.fn()
    const prevWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {
      location: { href: 'https://pintu.id/?acara=ARMANDO26&ref=wa#/pintu' },
      history: { state: { a: 1 }, replaceState },
    }
    try {
      stripCrewCodeFromUrl()
      expect(replaceState).toHaveBeenCalledWith({ a: 1 }, '', '/?ref=wa#/pintu')

      // Jangan hapus apa pun saat berada di tautan aktivasi
      replaceState.mockClear()
      ;(globalThis as { window?: unknown }).window = {
        location: { href: 'https://pintu.id/?aktivasi=W3WS-E2NF' },
        history: { state: null, replaceState },
      }
      stripCrewCodeFromUrl()
      expect(replaceState).not.toHaveBeenCalled()

      // stripActivationCodeFromUrl membersihkan ?aktivasi dan mengarahkan hash tujuan
      stripActivationCodeFromUrl('#/admin')
      expect(replaceState).toHaveBeenCalledWith(null, '', '/#/admin')
    } finally {
      if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window
      else (globalThis as { window?: unknown }).window = prevWindow
    }
  })
})

describe('buildZeroConfigEventDefaults (provisioning otomatis saat buat acara)', () => {
  it('mengaktifkan Kartu QR & Album Acara, mengisi slug bersih, Kode Acara, dan default album live/20', () => {
    const defaults = buildZeroConfigEventDefaults({
      name: '  Resepsi Shefa & Adel  ',
      date: '2026-08-15',
      randomSuffix: 'K7',
    })

    expect(defaults.name).toBe('Resepsi Shefa & Adel')
    expect(defaults.date).toBe('2026-08-15')
    expect(defaults.type).toBe('pernikahan')
    expect(defaults.eventCode).toBe('SHEF26K7')
    expect(defaults.albumSlug).toBe('resepsi-shefa-adel')
    expect(defaults.moduleFlags).toEqual({
      invitation: true,
      album: true,
      tips: false,
    })
    expect(defaults.albumDefaults).toEqual({
      revealMode: 'live',
      revealAt: null,
      maxPhotosPerGuest: 20,
      defaultFilter: 'warm',
      guestCanViewAll: true,
    })
    expect(defaults.invitationConfig.coupleNames).toBe('Resepsi Shefa & Adel')
    expect(defaults.invitationConfig.eventDate).toContain('2026')
  })

  it('menyediakan fallback slug aman ketika nama acara tidak memuat huruf/angka', () => {
    const defaults = buildZeroConfigEventDefaults({
      name: '!!!',
      type: 'acara_umum',
      randomSuffix: 'M7P4K9',
    })
    expect(defaults.type).toBe('acara_umum')
    expect(defaults.albumSlug).toBe('album-acara')
    expect(defaults.eventCode).toBe('M7P4K9')
    expect(defaults.date).toBeNull()
  })
})

describe('enterEventWithCode & switchEventSession (handoff sesi & ganti acara)', () => {
  let mem: ReturnType<typeof createMemoryStorage>

  beforeEach(async () => {
    mem = createMemoryStorage()
    storage.attachNativeAdapter(mem.adapter)
    await hydratePairedDevice()
    mockInvoke = null
    mockSetSession.mockClear()
    mockSignOut.mockReset()
    mockSignOut.mockImplementation(async () => ({ error: null }))
    mockGetSession.mockReset()
    mockGetSession.mockImplementation(async () => ({ data: { session: null }, error: null }))
  })

  afterEach(() => {
    vi.useRealTimers()
    mockInvoke = null
  })

  it('memvalidasi Kode Acara secara pair-first (tanpa sesi Pintu langsung) dan membersihkan sesi lama dengan scope local hanya bila sesi ada', async () => {
    await setAdminEvent({
      tenantId: 'tn-old',
      eventId: 'ev-old',
      eventName: 'Acara Lama',
      eventCode: 'LAMA26K1',
    })
    mockGetSession.mockResolvedValueOnce({
      data: { session: { access_token: 'old-session-token' } },
      error: null,
    })

    mockInvoke = async (fnName, opts) => {
      expect(fnName).toBe('crew-login')
      expect(opts?.body).toEqual({ event_code: 'ARMANDO26', mode: 'pair' })
      return {
        data: {
          mode: 'pair',
          event_id: 'ev-123',
          tenant_id: 'tn-456',
          event_name: 'Armando & Citra',
          event_code: 'ARMANDO26',
          registration_staff_count: 2,
          usher_staff_count: 1,
          admin_pin_enabled: true,
        },
        error: null,
      }
    }

    const res = await enterEventWithCode(' armando-26 ')
    expect(res).toEqual({
      ok: true,
      eventId: 'ev-123',
      tenantId: 'tn-456',
      eventName: 'Armando & Citra',
      eventCode: 'ARMANDO26',
      registrationStaffCount: 2,
      usherStaffCount: 1,
      adminPinEnabled: true,
    })
    expect(mockSetSession).not.toHaveBeenCalled()
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(getAdminEvent()).toBeNull()
    expect(getPairedDevice()).toEqual({
      tenantId: 'tn-456',
      eventId: 'ev-123',
      eventName: 'Armando & Citra',
      eventCode: 'ARMANDO26',
      authMode: 'pin',
    })
  })

  it('pairEventWithCode selesai langsung tanpa memanggil atau tertahan pada signOut ketika belum ada sesi aktif', async () => {
    // Jika signOut sampai dipanggil saat tidak ada sesi, promise yang tak pernah selesai ini akan membekukan tes.
    mockSignOut.mockImplementation(() => new Promise(() => {}))
    mockGetSession.mockResolvedValueOnce({ data: { session: null }, error: null })

    mockInvoke = async (fnName, opts) => {
      expect(fnName).toBe('crew-login')
      expect(opts?.body).toEqual({ event_code: 'SHEF26SU', mode: 'pair' })
      return {
        data: {
          mode: 'pair',
          event_id: 'ev-shef',
          tenant_id: 'tn-shef',
          event_name: 'Resepsi Shefa & Adel',
          event_code: 'SHEF26SU',
          registration_staff_count: 1,
          usher_staff_count: 2,
          admin_pin_enabled: false,
        },
        error: null,
      }
    }

    const res = await pairEventWithCode('SHEF26SU')
    expect(res.ok).toBe(true)
    expect(res.eventCode).toBe('SHEF26SU')
    expect(mockSignOut).not.toHaveBeenCalled()
    expect(getPairedDevice()).toEqual({
      tenantId: 'tn-shef',
      eventId: 'ev-shef',
      eventName: 'Resepsi Shefa & Adel',
      eventCode: 'SHEF26SU',
      authMode: 'pin',
    })
  })

  it('pairEventWithCode tidak menggantung meski signOut({ scope: local }) macet saat membersihkan sesi lama', async () => {
    vi.useFakeTimers()
    mockGetSession.mockResolvedValueOnce({
      data: { session: { access_token: 'stale-jwt' } },
      error: null,
    })
    mockSignOut.mockImplementation(() => new Promise(() => {}))

    mockInvoke = async () => ({
      data: {
        mode: 'pair',
        event_id: 'ev-shef',
        tenant_id: 'tn-shef',
        event_name: 'Resepsi Shefa & Adel',
        event_code: 'SHEF26SU',
        registration_staff_count: 1,
        usher_staff_count: 1,
      },
      error: null,
    })

    const pairingPromise = pairEventWithCode('SHEF26SU')
    await vi.advanceTimersByTimeAsync(1_600)
    const res = await pairingPromise

    expect(res.ok).toBe(true)
    expect(mockSignOut).toHaveBeenCalledWith({ scope: 'local' })
    expect(getPairedDevice()?.eventCode).toBe('SHEF26SU')
  })

  it('acara dengan 0 petugas tetap memasangkan perangkat ke Gerbang Peran & PIN dan tidak pernah melewati PIN ke Pintu', async () => {
    mockInvoke = async (fnName, opts) => {
      expect(fnName).toBe('crew-login')
      expect(opts?.body).toEqual({ event_code: 'SHEF26DG', mode: 'pair' })
      return {
        data: {
          mode: 'pair',
          event_id: 'ev-zero',
          tenant_id: 'tn-zero',
          event_name: 'Resepsi Shefa & Adel',
          event_code: 'SHEF26DG',
          registration_staff_count: 0,
          usher_staff_count: 0,
          admin_pin_enabled: false,
        },
        error: null,
      }
    }

    const res = await pairEventWithCode('shef26dg')
    expect(res).toEqual({
      ok: true,
      eventId: 'ev-zero',
      tenantId: 'tn-zero',
      eventName: 'Resepsi Shefa & Adel',
      eventCode: 'SHEF26DG',
      registrationStaffCount: 0,
      usherStaffCount: 0,
      adminPinEnabled: false,
    })
    expect(mockSetSession).not.toHaveBeenCalled()
    expect(getPairedDevice()).toEqual({
      tenantId: 'tn-zero',
      eventId: 'ev-zero',
      eventName: 'Resepsi Shefa & Adel',
      eventCode: 'SHEF26DG',
      authMode: 'pin',
    })

    const availability = evaluateRoleAvailability({
      registration: res.registrationStaffCount ?? 0,
      usher: res.usherStaffCount ?? 0,
    })
    expect(availability).toEqual({
      registration: 0,
      usher: 0,
      hasAnyStaff: false,
      canSelectRegistration: false,
      canSelectUsher: false,
    })
  })

  it('menolak kode pendek sebelum memanggil jaringan dan meneruskan pesan galat server', async () => {
    const shortRes = await enterEventWithCode('AB')
    expect(shortRes.ok).toBe(false)
    expect(mockSetSession).not.toHaveBeenCalled()

    mockInvoke = async () => ({
      data: null,
      error: {
        context: {
          body: {
            message: 'Terlalu banyak percobaan salah.',
            locked_for_seconds: 45,
          },
        },
      },
    })
    const lockedRes = await enterEventWithCode('SALAH99')
    expect(lockedRes).toEqual({
      ok: false,
      errorCode: 'rate_limited',
      message: 'Terlalu banyak percobaan salah.',
      lockedForSeconds: 45,
    })
  })

  it('membedakan secara tegas code_not_found vs galat server/JWT/jaringan (termasuk Fetch Response ReadableStream)', async () => {
    // 1. Kode benar-benar tidak ditemukan (Response asli dengan body ReadableStream)
    mockInvoke = async () => ({
      data: null,
      error: {
        name: 'FunctionsHttpError',
        context: new Response(
          JSON.stringify({
            code: 'code_not_found',
            message: 'Kode Acara tidak ditemukan. Periksa kembali kode dari koordinator acara.',
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        ),
      },
    })
    const notFoundRes = await enterEventWithCode('SHEF267W')
    expect(notFoundRes.ok).toBe(false)
    expect(notFoundRes.errorCode).toBe('code_not_found')
    expect(notFoundRes.message).toContain('Kode Acara tidak ditemukan')

    // 2. Gateway 401 Invalid JWT TIDAK boleh menyamar sebagai "Kode Acara tidak ditemukan"
    mockInvoke = async () => ({
      data: null,
      error: {
        name: 'FunctionsHttpError',
        context: new Response(JSON.stringify({ code: 401, message: 'Invalid JWT' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        }),
      },
    })
    const jwtErrRes = await enterEventWithCode('SHEF267W')
    expect(jwtErrRes.ok).toBe(false)
    expect(jwtErrRes.errorCode).toBe('auth_config_error')
    expect(jwtErrRes.message).not.toMatch(/kode acara tidak ditemukan/i)
    expect(jwtErrRes.message).toContain('401')

    // 3. Server 500 TIDAK boleh menyamar sebagai "Kode Acara tidak ditemukan"
    mockInvoke = async () => ({
      data: null,
      error: {
        name: 'FunctionsHttpError',
        context: new Response(
          JSON.stringify({ code: 'server_error', message: 'Gagal mengaktifkan sesi tablet. Coba lagi.' }),
          { status: 500, headers: { 'Content-Type': 'application/json' } },
        ),
      },
    })
    const serverErrRes = await enterEventWithCode('SHEF267W')
    expect(serverErrRes.ok).toBe(false)
    expect(serverErrRes.errorCode).toBe('server_error')
    expect(serverErrRes.message).toBe('Gagal mengaktifkan sesi tablet. Coba lagi.')

    // 4. Galat jaringan / FunctionsFetchError
    mockInvoke = async () => ({
      data: null,
      error: {
        name: 'FunctionsFetchError',
        message: 'Failed to send a request to the Edge Function',
      },
    })
    const netErrRes = await enterEventWithCode('SHEF267W')
    expect(netErrRes.ok).toBe(false)
    expect(netErrRes.errorCode).toBe('network_error')
    expect(netErrRes.message).toMatch(/sambungan internet/i)

    // 5. Pemetaan murni untuk 404 tanpa code_not_found (fungsi belum terpasang)
    const missingFn = mapCrewLoginError({
      status: 404,
      code: 'NOT_FOUND',
      message: 'Requested function was not found',
      isNetworkError: false,
    })
    expect(missingFn.errorCode).toBe('function_not_found')
    expect(missingFn.message).toContain('404')
  })

  it('berhenti bersih lewat timeout / AbortSignal bila jaringan macet agar tidak pernah menggantung', async () => {
    mockInvoke = () => new Promise(() => {})

    const timedOut = await enterEventWithCode('ARMA26K7', { timeoutMs: 25 })
    expect(timedOut.ok).toBe(false)
    expect(timedOut.message).toMatch(/tidak merespons/i)

    const controller = new AbortController()
    const pending = enterEventWithCode('ARMA26K7', {
      signal: controller.signal,
      timeoutMs: 5000,
    })
    controller.abort()
    const aborted = await pending
    expect(aborted.ok).toBe(false)
    expect(aborted.message).toMatch(/dibatalkan/i)
  })

  it('runCrewEventPairing (auto-entry ?acara=...) mempertahankan kode terisi dan selalu membersihkan loading saat timeout atau galat', async () => {
    expect(PAIR_TIMEOUT_MS).toBe(8_000)

    // 1. Timeout pada auto-entry: ?acara= TIDAK dihapus sebelum selesai, loading selalu bersih, kode tetap SHEF26SU
    let resolveDeferred: ((val: { data: unknown; error: unknown }) => void) | null = null
    mockInvoke = () =>
      new Promise((resolve) => {
        resolveDeferred = resolve
      })

    const stripOnTimeout = vi.fn()
    const timeoutRunPromise = runCrewEventPairing(' shef26su ', {
      timeoutMs: 30,
      stripUrl: stripOnTimeout,
    })

    // Selama masih berjalan, parameter URL tidak boleh dihapus lebih awal
    expect(stripOnTimeout).not.toHaveBeenCalled()

    const timeoutOutcome = await timeoutRunPromise
    expect(stripOnTimeout).toHaveBeenCalledTimes(1)
    expect(timeoutOutcome.ok).toBe(false)
    expect(timeoutOutcome.autoEntering).toBe(false)
    expect(timeoutOutcome.pendingUrlCode).toBeNull()
    expect(timeoutOutcome.prefilledCode).toBe('SHEF26SU')
    expect(timeoutOutcome.errorMessage).toMatch(/tidak merespons/i)
    expect(resolveDeferred).not.toBeNull()

    // 2. Galat server (mis. 404 code_not_found / exception tak terduga): loading selalu bersih & kode tetap terisi
    mockInvoke = async () => ({
      data: null,
      error: {
        name: 'FunctionsHttpError',
        context: new Response(
          JSON.stringify({
            code: 'code_not_found',
            message: 'Kode Acara tidak ditemukan. Periksa kembali kode dari koordinator acara.',
          }),
          { status: 404, headers: { 'Content-Type': 'application/json' } },
        ),
      },
    })
    const stripOnError = vi.fn()
    const errorOutcome = await runCrewEventPairing('SHEF26SU', { stripUrl: stripOnError })
    expect(stripOnError).toHaveBeenCalledTimes(1)
    expect(errorOutcome.ok).toBe(false)
    expect(errorOutcome.autoEntering).toBe(false)
    expect(errorOutcome.pendingUrlCode).toBeNull()
    expect(errorOutcome.prefilledCode).toBe('SHEF26SU')
    expect(errorOutcome.errorMessage).toContain('Kode Acara tidak ditemukan')

    // 3. Exception tak terduga dari pairFn tetap ditangani aman tanpa macet
    const stripOnThrow = vi.fn()
    const throwOutcome = await runCrewEventPairing('SHEF26SU', {
      pairFn: async () => {
        throw new Error('network exploded')
      },
      stripUrl: stripOnThrow,
    })
    expect(stripOnThrow).toHaveBeenCalledTimes(1)
    expect(throwOutcome.ok).toBe(false)
    expect(throwOutcome.autoEntering).toBe(false)
    expect(throwOutcome.pendingUrlCode).toBeNull()
    expect(throwOutcome.prefilledCode).toBe('SHEF26SU')
    expect(throwOutcome.errorMessage).toMatch(/sambungan internet/i)

    // 4. Sukses: stripUrl hanya dipanggil setelah pairing selesai, cache acara dibersihkan & jumlah staf dipriming
    const removeQueries = vi.fn()
    const setQueryData = vi.fn()
    const stripOnSuccess = vi.fn()
    mockInvoke = async () => {
      // Pastikan stripUrl belum dipanggil saat request masih berjalan
      expect(stripOnSuccess).not.toHaveBeenCalled()
      return {
        data: {
          mode: 'pair',
          event_id: 'ev-shef',
          tenant_id: 'tn-shef',
          event_name: 'Resepsi Shefa & Adel',
          event_code: 'SHEF26SU',
          registration_staff_count: 2,
          usher_staff_count: 3,
        },
        error: null,
      }
    }
    const successOutcome = await runCrewEventPairing('SHEF26SU', {
      stripUrl: stripOnSuccess,
      queryClient: { removeQueries, setQueryData },
    })
    expect(stripOnSuccess).toHaveBeenCalledTimes(1)
    expect(successOutcome.ok).toBe(true)
    expect(successOutcome.autoEntering).toBe(false)
    expect(successOutcome.pendingUrlCode).toBeNull()
    expect(successOutcome.errorMessage).toBeNull()
    expect(removeQueries).toHaveBeenCalledWith({ queryKey: ['event'] })
    expect(setQueryData).toHaveBeenCalledWith(['event', 'ev-shef', 'staff-counts'], {
      registration: 2,
      usher: 3,
    })
  })

  it('Ganti Acara membersihkan sesi, pasangan aktif, & cache acara tanpa merusak data luring lain', async () => {
    await storage.set('pintu_album_device:shefa-adel:anon', 'keep-album-token')
    await setPairedDevice({
      tenantId: 'tn-1',
      eventId: 'ev-1',
      eventName: 'Shefa & Adel',
      eventCode: 'SHEF26K7',
      authMode: 'event_code',
    })
    await setAdminEvent({
      tenantId: 'tn-1',
      eventId: 'ev-1',
      eventName: 'Shefa & Adel',
      eventCode: 'SHEF26K7',
    })

    const removeQueries = vi.fn()
    await switchEventSession({ removeQueries })

    expect(getPairedDevice()).toBeNull()
    expect(getAdminEvent()).toBeNull()
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(removeQueries).toHaveBeenCalledWith({ queryKey: ['event'] })
    // Penyimpanan luring lain tidak ikut terhapus
    expect(await storage.get('pintu_album_device:shefa-adel:anon')).toBe('keep-album-token')
  })

  it('Keluar dari akun (signOutToFrontDoor) membersihkan device_binding, sesi, & URL #/admin sehingga mendarat di MASUK KE ACARA', async () => {
    await setPairedDevice({
      tenantId: 'tn-1',
      eventId: 'ev-1',
      eventName: 'Shefa & Adel',
      eventCode: 'SHEF26DG',
      authMode: 'pin',
    })
    await setAdminEvent({
      tenantId: 'tn-1',
      eventId: 'ev-1',
      eventName: 'Shefa & Adel',
      eventCode: 'SHEF26DG',
    })

    const replaceState = vi.fn()
    const dispatchEvent = vi.fn()
    const prevWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {
      location: { href: 'https://pintu.id/#/admin' },
      history: { state: null, replaceState },
      dispatchEvent,
    }

    const removeQueries = vi.fn()
    try {
      await signOutToFrontDoor({ removeQueries })
    } finally {
      if (prevWindow === undefined) delete (globalThis as { window?: unknown }).window
      else (globalThis as { window?: unknown }).window = prevWindow
    }

    expect(getPairedDevice()).toBeNull()
    expect(getAdminEvent()).toBeNull()
    expect(mockSignOut).toHaveBeenCalledTimes(1)
    expect(removeQueries).toHaveBeenCalledWith({ queryKey: ['event'] })
    expect(replaceState).toHaveBeenCalledWith(null, '', '/')

    // Setelah Keluar dari akun, pintu depan mendarat di MASUK KE ACARA (bukan Pilih peran)
    const landed = resolveUnauthenticatedView({
      hasPairedDevice: Boolean(getPairedDevice()),
      frontDoorView: 'crew',
    })
    expect(landed).toBe('crew_code_entry')

    // Membuka Portal Admin / Vendor lalu menekan ← Kembali tetap kembali ke MASUK KE ACARA
    const inPortal = resolveUnauthenticatedView({
      hasPairedDevice: Boolean(getPairedDevice()),
      frontDoorView: 'admin',
    })
    expect(inPortal).toBe('front_door_admin_portal')
    const afterBack = resolveUnauthenticatedView({
      hasPairedDevice: Boolean(getPairedDevice()),
      frontDoorView: 'crew',
    })
    expect(afterBack).toBe('crew_code_entry')
  })
})

describe('konteks Masuk Admin vs Portal Admin / Vendor (scope tab Aktivasi)', () => {
  it('menyembunyikan tab Aktivasi saat Masuk Admin dibuka dari dalam acara terpasang', () => {
    const pairedLogin = resolveAdminPortalPresentation({
      context: 'paired_event',
      requestedTab: 'masuk',
    })
    expect(pairedLogin).toEqual({
      context: 'paired_event',
      showActivationTab: false,
      activeTab: 'masuk',
      eyebrow: 'MASUK ADMIN',
    })

    // Sekalipun tab aktivasi diminta, konteks acara terpasang tetap mengunci ke Masuk Admin
    const forcedMasuk = resolveAdminPortalPresentation({
      context: 'paired_event',
      requestedTab: 'aktivasi',
    })
    expect(forcedMasuk.showActivationTab).toBe(false)
    expect(forcedMasuk.activeTab).toBe('masuk')

    // Dari layar Pilih peran -> Masuk Admin -> ← Kembali pulang ke Pilih peran
    expect(
      resolveUnauthenticatedView({ hasPairedDevice: true, frontDoorView: 'admin' }),
    ).toBe('paired_event_admin_login')
    expect(
      resolveUnauthenticatedView({ hasPairedDevice: true, frontDoorView: 'crew' }),
    ).toBe('paired_role_gate')
  })

  it('TIDAK PERNAH menampilkan tab Aktivasi saat Lupa PIN? atau Masuk Admin dibuka dari sesi petugas aktif (meski device_binding kosong)', () => {
    // Petugas aktif di Layar Petugas (sesi registration/usher) tanpa device_binding
    // mengakses #/admin atau Lupa PIN? -> harus tetap terkunci ke Masuk Admin saja
    const fromActiveStaffSession = resolveAdminPortalPresentation({
      context: 'front_door',
      hasPairedDevice: false,
      hasActiveStaffSession: true,
      requestedTab: 'masuk',
    })
    expect(fromActiveStaffSession).toEqual({
      context: 'paired_event',
      showActivationTab: false,
      activeTab: 'masuk',
      eyebrow: 'MASUK ADMIN',
    })

    // Perpindahan dalam aplikasi (isInAppSwitch, mis. Lupa PIN? / StaffSwitcherSheet)
    // tidak pernah menampilkan Aktivasi walau requestedTab='aktivasi'
    const fromInAppSwitch = resolveAdminPortalPresentation({
      context: 'front_door',
      hasPairedDevice: false,
      isInAppSwitch: true,
      requestedTab: 'aktivasi',
    })
    expect(fromInAppSwitch.showActivationTab).toBe(false)
    expect(fromInAppSwitch.activeTab).toBe('masuk')
    expect(fromInAppSwitch.eyebrow).toBe('MASUK ADMIN')

    // Perangkat yang masih memiliki pairedDevice tidak pernah menampilkan Aktivasi
    // tanpa tautan ?aktivasi= eksplisit
    const withPairedBinding = resolveAdminPortalPresentation({
      context: 'front_door',
      hasPairedDevice: true,
      requestedTab: 'aktivasi',
    })
    expect(withPairedBinding.showActivationTab).toBe(false)
    expect(withPairedBinding.activeTab).toBe('masuk')
  })

  it('menampilkan kontrol Masuk | Aktivasi pada Portal Admin / Vendor di pintu depan dan tautan ?aktivasi=', () => {
    const frontDoorMasuk = resolveAdminPortalPresentation({
      context: 'front_door',
      requestedTab: 'masuk',
    })
    expect(frontDoorMasuk).toEqual({
      context: 'front_door',
      showActivationTab: true,
      activeTab: 'masuk',
      eyebrow: 'PORTAL ADMIN / VENDOR',
    })

    const frontDoorAktivasi = resolveAdminPortalPresentation({
      context: 'front_door',
      requestedTab: 'aktivasi',
    })
    expect(frontDoorAktivasi.showActivationTab).toBe(true)
    expect(frontDoorAktivasi.activeTab).toBe('aktivasi')

    // Tautan ?aktivasi=... selalu membuka tab Aktivasi meski perangkat sempat terpasang
    const viaLink = resolveAdminPortalPresentation({
      context: 'paired_event',
      requestedTab: 'masuk',
      isActivationLink: true,
    })
    expect(viaLink).toEqual({
      context: 'front_door',
      showActivationTab: true,
      activeTab: 'aktivasi',
      eyebrow: 'PORTAL ADMIN / VENDOR',
    })
    expect(
      resolveUnauthenticatedView({
        hasPairedDevice: true,
        frontDoorView: 'crew',
        isActivationLink: true,
      }),
    ).toBe('front_door_admin_portal')
  })
})

describe('evaluateRoleAvailability (ketersediaan peran 0 vs >0 petugas)', () => {
  it('menonaktifkan peran dengan 0 petugas dan mengaktifkan peran yang memiliki petugas', () => {
    expect(evaluateRoleAvailability({ registration: 0, usher: 0 })).toEqual({
      registration: 0,
      usher: 0,
      hasAnyStaff: false,
      canSelectRegistration: false,
      canSelectUsher: false,
    })
    expect(evaluateRoleAvailability({ registration: 2, usher: 0 })).toEqual({
      registration: 2,
      usher: 0,
      hasAnyStaff: true,
      canSelectRegistration: true,
      canSelectUsher: false,
    })
    expect(evaluateRoleAvailability({ registration: 0, usher: 3 })).toEqual({
      registration: 0,
      usher: 3,
      hasAnyStaff: true,
      canSelectRegistration: false,
      canSelectUsher: true,
    })
    expect(evaluateRoleAvailability({ registration: 2, usher: 3 })).toEqual({
      registration: 2,
      usher: 3,
      hasAnyStaff: true,
      canSelectRegistration: true,
      canSelectUsher: true,
    })
    expect(evaluateRoleAvailability(null)).toEqual({
      registration: 0,
      usher: 0,
      hasAnyStaff: false,
      canSelectRegistration: false,
      canSelectUsher: false,
    })
    expect(evaluateRoleAvailability({ registration: -2, usher: 1.9 })).toEqual({
      registration: 0,
      usher: 1,
      hasAnyStaff: true,
      canSelectRegistration: false,
      canSelectUsher: true,
    })
  })
})

describe('6 tab ruang kerja utama tetap utuh', () => {
  it('mempertahankan Pintu, Tamu, Meja, Denah, Rundown, dan Ringkasan tanpa penggabungan/penghapusan', () => {
    const ids = NAV_SPECS.map((t) => t.id)
    expect(ids).toHaveLength(6)
    expect(new Set(ids)).toEqual(new Set(['pintu', 'tamu', 'meja', 'denah', 'rundown', 'ringkasan']))
  })
})
