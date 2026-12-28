/**
 * Sesi aplikasi diambil langsung dari sesi Supabase Auth.
 *
 * Klaim `tenant_id`, `event_id`, `staff_id`, dan `role` seluruhnya dibaca dari
 * `app_metadata` token sehingga Row Level Security, Realtime, dan penyegaran
 * token bekerja native tanpa JWT kustom di sisi klien.
 */
import { useSyncExternalStore } from 'react'
import type { Session } from '@supabase/supabase-js'
import { getSupabase } from './supabase'
import { formatIndonesianPhoneDisplay } from './adminIdentity'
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

/**
 * Tanyakan status Usher Utama ke database. Daftar staf tidak terbaca oleh
 * usher biasa (RLS admin saja), jadi status itu dibaca lewat fungsi yang aman.
 * Bila jaringan gagal, tata letak tetap terkunci (gagal ke arah aman).
 */
async function resolveLeadUsher(session: Session | null): Promise<boolean> {
  if (!session) return false
  try {
    const { data, error } = await getSupabase().rpc('is_lead_usher')
    if (error) return false
    return Boolean(data)
  } catch {
    return false
  }
}

async function publishSession(session: Session | null): Promise<void> {
  const seq = ++publishSeq
  const claims = readClaims(session)
  if (!session || claims.role !== 'usher' || !claims.staffId) {
    if (snapshot.ready && snapshot.session === null && session === null && !snapshot.isLeadUsher) {
      return
    }
    publish({ ready: true, session, claims, isLeadUsher: false })
    return
  }
  publish({ ready: false, session, claims, isLeadUsher: false })
  const isLeadUsher = await resolveLeadUsher(session)
  if (seq !== publishSeq) return
  publish({ ready: true, session, claims, isLeadUsher })
}

/** Mulai mendengarkan perubahan sesi; aman dipanggil berulang. */
export function startSessionListener(): void {
  if (started) return
  started = true
  const supabase = getSupabase()
  void supabase.auth
    .getSession()
    .then(({ data }) => void publishSession(data.session))
    .catch(() => void publishSession(null))
  supabase.auth.onAuthStateChange((_event, session) => void publishSession(session))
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
