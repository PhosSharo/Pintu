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
}

const ROLE_LABEL: Record<Role, string> = {
  registration: 'Meja Registrasi',
  usher: 'Usher',
  customer_admin: 'Admin',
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
    role: role === 'registration' || role === 'usher' || role === 'customer_admin' ? role : null,
  }
}

let snapshot: AuthSnapshot = { ready: false, session: null, claims: readClaims(null) }
const listeners = new Set<() => void>()

function publish(next: AuthSnapshot) {
  snapshot = next
  for (const fn of listeners) fn()
}

let started = false

/** Mulai mendengarkan perubahan sesi; aman dipanggil berulang. */
export function startSessionListener(): void {
  if (started) return
  started = true
  const supabase = getSupabase()
  supabase.auth.getSession().then(({ data }) => {
    publish({ ready: true, session: data.session, claims: readClaims(data.session) })
  })
  supabase.auth.onAuthStateChange((_event, session) => {
    publish({ ready: true, session, claims: readClaims(session) })
  })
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

/** Sesi operasional: pelaku + acara yang sedang dikerjakan tablet ini. */
export function useSession(): ActiveSession | null {
  const { session, claims } = useAuth()
  if (!session || !claims.role) return null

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

export function useRole(): Role | null {
  return useAuth().claims.role
}

export function canAct(role: Role | null, required: Role): boolean {
  return roleRank(role) >= roleRank(required)
}

export async function signOut(): Promise<void> {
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
