/**
 * Sesi aplikasi diambil langsung dari sesi Supabase Auth.
 *
 * Klaim `tenant_id`, `event_id`, `staff_id`, dan `role` seluruhnya dibaca dari
 * `app_metadata` token sehingga Row Level Security, Realtime, dan penyegaran
 * token bekerja native tanpa JWT kustom di sisi klien.
 */
import { useSyncExternalStore } from 'react'
import type { AuthChangeEvent, Session } from '@supabase/supabase-js'
import { getSupabase } from './supabase'
import { formatIndonesianPhoneDisplay } from './adminIdentity'
import { network } from '../services/network'
import type { ActiveSession, Role, TenantStatus } from '../data/types'

export type { Role } from '../data/types'

export interface SessionClaims {
  tenantId: string | null
  eventId: string | null
  staffId: string | null
  role: Role | null
}

export interface AuthSnapshot {
  ready: boolean
  session: Session | null
  claims: SessionClaims
  /**
   * Hasil `public.is_lead_usher()` untuk sesi ini. Admin selalu boleh mengubah
   * tata letak lewat perannya; nilai ini khusus membuka kunci untuk usher.
   */
  isLeadUsher: boolean
}

const ROLE_LABEL: Record<Role, string> = {
  registration: 'Meja Registrasi',
  usher: 'Usher',
  customer_admin: 'Admin',
  couple: 'Pengantin',
}

export function roleLabel(role: Role): string {
  return ROLE_LABEL[role]
}

export const roleRank = (role: Role | null | undefined): number =>
  role === 'customer_admin' ? 3 : role === 'usher' ? 2 : role === 'registration' ? 1 : 0

export function readClaims(session: Session | null): SessionClaims {
  const meta = (session?.user?.app_metadata ?? {}) as Record<string, unknown>
  const role = meta.role
  return {
    tenantId: typeof meta.tenant_id === 'string' ? meta.tenant_id : null,
    eventId: typeof meta.event_id === 'string' ? meta.event_id : null,
    staffId: typeof meta.staff_id === 'string' ? meta.staff_id : null,
    role:
      role === 'registration' || role === 'usher' || role === 'customer_admin' || role === 'couple'
        ? role
        : null,
  }
}

function buildActiveSession(session: Session | null, claims: SessionClaims): ActiveSession | null {
  // Akun pengantin (`couple`) terisolasi penuh ke Couple Portal dan tidak pernah
  // membentuk sesi operasional tablet / Panel Admin.
  if (!session || !claims.role || claims.role === 'couple') return null
  const meta = (session.user.app_metadata ?? {}) as Record<string, unknown>
  const staffName = typeof meta.staff_name === 'string' ? meta.staff_name : ''
  return {
    staffId: claims.staffId,
    staffName: staffName || (claims.role === 'customer_admin' ? 'Admin' : 'Petugas'),
    role: claims.role,
    eventId: claims.eventId ?? '',
    tenantId: claims.tenantId ?? '',
  }
}

let snapshot: AuthSnapshot = { ready: false, session: null, claims: readClaims(null), isLeadUsher: false }
let activeSessionSnapshot: ActiveSession | null = null
const listeners = new Set<() => void>()

function publish(next: AuthSnapshot) {
  snapshot = next
  activeSessionSnapshot = buildActiveSession(next.session, next.claims)
  for (const fn of listeners) fn()
}

/** Membaca potret autentikasi mutakhir secara sinkron tanpa mengakuisisi lock GoTrue. */
export function getAuthSnapshot(): AuthSnapshot {
  return snapshot
}

let started = false
let publishSeq = 0
let refreshInFlight: Promise<void> | null = null

/** Ambang proaktif penyegaran JWT (5 menit sebelum kedaluwarsa 1 jam). */
export const SESSION_REFRESH_BUFFER_SECONDS = 5 * 60

export function shouldProactivelyRefreshSession(
  session: Pick<Session, 'expires_at' | 'refresh_token'> | null | undefined,
  nowMs = Date.now(),
  bufferSeconds = SESSION_REFRESH_BUFFER_SECONDS,
): boolean {
  if (!session || !session.refresh_token) return false
  const expiresAtSec = typeof session.expires_at === 'number' ? session.expires_at : 0
  if (!expiresAtSec) return true
  return expiresAtSec * 1000 <= nowMs + bufferSeconds * 1000
}

export function isTransientAuthNetworkError(err: unknown): boolean {
  if (!err) return false
  const obj = typeof err === 'object' ? (err as { name?: unknown; message?: unknown; status?: unknown }) : null
  const name = typeof obj?.name === 'string' ? obj.name : ''
  const msg =
    err instanceof Error
      ? err.message
      : typeof obj?.message === 'string'
        ? obj.message
        : typeof err === 'string'
          ? err
          : ''
  if (name === 'AuthRetryableFetchError') return true
  if (typeof obj?.status === 'number' && (obj.status === 0 || obj.status >= 500)) return true
  return /failed to fetch|load failed|networkerror|network request failed|offline|timeout|timed out|abort/i.test(
    msg,
  )
}

function isSameOperationalPrincipal(a: Session | null, b: Session | null): boolean {
  if (!a || !b) return false
  if (a.user?.id !== b.user?.id) return false
  const aClaims = readClaims(a)
  const bClaims = readClaims(b)
  return (
    aClaims.role === bClaims.role &&
    aClaims.staffId === bClaims.staffId &&
    aClaims.eventId === bClaims.eventId
  )
}

function syncRealtimeAuthToken(session: Session | null): void {
  if (!session?.access_token) return
  try {
    void getSupabase().realtime.setAuth(session.access_token)
  } catch {
    /* abaikan jika realtime belum aktif */
  }
}

/**
 * Tanyakan status Usher Utama ke database. Daftar staf tidak terbaca oleh
 * usher biasa (RLS admin saja), jadi status itu dibaca lewat fungsi yang aman.
 * Mengembalikan `null` saat gangguan jaringan sementara agar refresh token 1-jam
 * tidak mengunci Usher Utama di tengah acara.
 */
async function resolveLeadUsher(session: Session | null): Promise<boolean | null> {
  if (!session) return false
  try {
    const { data, error } = await getSupabase().rpc('is_lead_usher')
    if (error) {
      return isTransientAuthNetworkError(error) ? null : false
    }
    return Boolean(data)
  } catch (err) {
    return isTransientAuthNetworkError(err) ? null : false
  }
}

async function publishSession(
  session: Session | null,
  event?: AuthChangeEvent | 'INIT',
): Promise<void> {
  const seq = ++publishSeq
  const claims = readClaims(session)
  if (session) {
    syncRealtimeAuthToken(session)
  }

  if (!session || claims.role !== 'usher' || !claims.staffId) {
    if (snapshot.ready && snapshot.session === null && session === null && !snapshot.isLeadUsher) {
      return
    }
    publish({ ready: true, session, claims, isLeadUsher: false })
    return
  }

  const sameUser = snapshot.ready && isSameOperationalPrincipal(snapshot.session, session)
  if (sameUser) {
    // Saat TOKEN_REFRESHED per-jam atau fokus ulang pada usher yang sama:
    // JANGAN ubah `ready: false` (mencegah layar berkedip / terlempar keluar dari Denah/Pintu)
    // dan pertahankan status `isLeadUsher` hingga RPC verifikasi selesai.
    publish({ ready: true, session, claims, isLeadUsher: snapshot.isLeadUsher })
    if (event === 'TOKEN_REFRESHED' && network.getStatus() === 'offline') {
      return
    }
    const nextLead = await resolveLeadUsher(session)
    if (seq !== publishSeq) return
    if (nextLead !== null && nextLead !== snapshot.isLeadUsher) {
      publish({ ready: true, session, claims, isLeadUsher: nextLead })
    }
    return
  }

  publish({ ready: false, session, claims, isLeadUsher: false })
  const isLeadUsher = await resolveLeadUsher(session)
  if (seq !== publishSeq) return
  publish({ ready: true, session, claims, isLeadUsher: Boolean(isLeadUsher) })
}

/**
 * Menyegarkan JWT Supabase secara aman saat tablet baru kembali online atau bangun dari sleep
 * setelah melewati batas kedaluwarsa 1 jam, tanpa menendang petugas ke layar login bila
 * jaringan masih tidak stabil (retryable network error).
 */
async function refreshSessionOnReconnect(): Promise<void> {
  if (network.getStatus() === 'offline') return
  const current = snapshot.session
  if (!shouldProactivelyRefreshSession(current)) return
  if (refreshInFlight) return refreshInFlight

  const supabase = getSupabase()
  refreshInFlight = (async () => {
    const delays = [0, 1_200, 3_000]
    for (const delay of delays) {
      if (delay > 0) {
        await new Promise<void>((resolve) => globalThis.setTimeout(resolve, delay))
      }
      if (network.getStatus() === 'offline') return
      try {
        const { data, error } = await supabase.auth.refreshSession()
        if (!error && data.session) {
          syncRealtimeAuthToken(data.session)
          await publishSession(data.session, 'TOKEN_REFRESHED')
          return
        }
        if (error && !isTransientAuthNetworkError(error)) {
          // Galat permanen (mis. refresh token dicabut); biarkan onAuthStateChange menanganinya.
          return
        }
      } catch (err) {
        if (!isTransientAuthNetworkError(err)) return
      }
    }
  })().finally(() => {
    refreshInFlight = null
  })

  return refreshInFlight
}

/** Mulai mendengarkan perubahan sesi; aman dipanggil berulang. */
export function startSessionListener(): void {
  if (started) return
  started = true
  const supabase = getSupabase()

  void supabase.auth
    .getSession()
    .then(({ data, error }) => {
      if (error && isTransientAuthNetworkError(error) && snapshot.session) {
        return
      }
      void publishSession(data.session, 'INIT')
      if (data.session && shouldProactivelyRefreshSession(data.session)) {
        void refreshSessionOnReconnect()
      }
    })
    .catch((err) => {
      if (isTransientAuthNetworkError(err) && snapshot.session) return
      void publishSession(null, 'INIT')
    })

  supabase.auth.onAuthStateChange((event, session) => {
    // Jangan pernah menghapus sesi aktif hanya karena event sementara saat tablet offline.
    if (!session && event !== 'SIGNED_OUT' && network.getStatus() === 'offline' && snapshot.session) {
      return
    }
    void publishSession(session, event)
  })

  // Saat Wi-Fi ballroom kembali online atau tablet bangun dari sleep, segera segarkan
  // JWT yang hampir/sudah melewati batas 1 jam tanpa menendang usher ke layar masuk.
  network.subscribe((status) => {
    if (status === 'online') {
      void refreshSessionOnReconnect()
    }
  })

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible' && network.getStatus() === 'online') {
        void refreshSessionOnReconnect()
      }
    })
  }
}

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

export function useAuth(): AuthSnapshot {
  return useSyncExternalStore(subscribe, () => snapshot, () => snapshot)
}

/** Sesi operasional: pelaku + acara yang sedang dikerjakan tablet ini (referensi stabil). */
export function useSession(): ActiveSession | null {
  return useSyncExternalStore(
    subscribe,
    () => activeSessionSnapshot,
    () => null,
  )
}

export function useRole(): Role | null {
  return useAuth().claims.role
}

/**
 * Label akun yang aman ditampilkan. Sesi PIN memakai akun bayangan
 * (`admin.<tenant>@pintu.local`, `staf.<id>@pintu.local`), jadi alamat email
 * seperti itu tidak pernah layak muncul di layar sebagai "nama pengguna".
 */
export function accountLabel(session: Session | null, fallback = 'Admin'): string {
  if (!session) return fallback
  const meta = (session.user.app_metadata ?? {}) as Record<string, unknown>
  const name = typeof meta.staff_name === 'string' ? meta.staff_name.trim() : ''
  if (name) return name
  const email = (session.user.email ?? '').trim()
  if (email && !email.toLowerCase().endsWith('@pintu.local')) return email
  const metaPhone = typeof meta.phone === 'string' ? meta.phone.trim() : ''
  if (metaPhone) {
    const formatted = formatIndonesianPhoneDisplay(metaPhone)
    if (formatted) return formatted
  }
  const waMatch = email.toLowerCase().match(/^wa\.(62\d{8,13})@pintu\.local$/)
  if (waMatch) {
    const formatted = formatIndonesianPhoneDisplay(waMatch[1])
    if (formatted) return formatted
  }
  return fallback
}

/** Benar bila sesi ini berhak mengubah tata letak denah (admin atau Usher Utama). */
export function useIsLeadUsher(): boolean {
  return useAuth().isLeadUsher
}

export function canAct(role: Role | null, required: Role): boolean {
  return roleRank(role) >= roleRank(required)
}

export async function signOut(options?: { scope?: 'global' | 'local' | 'others' }): Promise<void> {
  if (options) {
    await getSupabase().auth.signOut(options)
    return
  }
  await getSupabase().auth.signOut()
}

/** Informasi instansi untuk layar yang menampilkan status akun (dipakai M2). */
export async function fetchTenantInfo(): Promise<
  { name: string; status: TenantStatus; maxEvents: number; validUntil: string | null } | null
> {
  const supabase = getSupabase()
  const { data, error } = await supabase
    .from('tenants')
    .select('name, status, max_events, valid_until')
    .maybeSingle()
  if (error || !data) return null
  return {
    name: String(data.name),
    status: data.status === 'suspended' ? 'suspended' : 'active',
    maxEvents: Number(data.max_events ?? 1),
    validUntil: (data.valid_until as string | null) ?? null,
  }
}
