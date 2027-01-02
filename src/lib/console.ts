/**
 * Klien Konsol Developer / Superadmin (Milestone 3).
 *
 * Sesi konsol memakai KLIEN SUPABASE TERPISAH dengan kunci penyimpanan sendiri
 * (`pintu:console-auth:v1`), sehingga masuk ke konsol tidak pernah memakai,
 * menimpa, atau membocorkan sesi pelanggan/staf — dan sebaliknya.
 *
 * Seluruh data lintas instansi dibaca lewat RPC `console_*` yang menolak setiap
 * pemanggil yang bukan superadmin (lihat migrasi M3). `service_role` tidak
 * pernah ada di peramban.
 */
import { createClient, type Session, type SupabaseClient } from '@supabase/supabase-js'
import { useSyncExternalStore } from 'react'
import { getSupabase, SUPABASE_ANON_KEY, SUPABASE_URL } from './supabase'
import { parseEdgeFunctionError } from './edgeError'
import { storage } from '../services/storage'
import type { EventEntitlements, PackagePreset } from './entitlements'

/* -------------------------------- Tipe data -------------------------------- */

export interface ConsoleIdentity {
  id: string
  email: string
  name: string
}

export interface ConsolePendingActivationCode {
  id: string
  code_display: string | null
  expires_at: string | null
  label: string | null
  created_at: string
}

export interface ConsoleTenantEventCode {
  id: string
  name: string
  date: string | null
  status: 'aktif' | 'arsip'
  event_code: string | null
  package_preset?: PackagePreset
  entitlements?: EventEntitlements
}

export interface ConsoleTenant {
  id: string
  name: string
  status: 'active' | 'suspended'
  max_events: number
  valid_until: string | null
  created_at: string
  allowed_invitation_templates?: string[]
  max_invitation_photos?: number
  max_album_photos?: number
  invitation_video_mode?: 'none' | 'embed' | 'embed_and_upload'
  used_events: number
  total_guests: number
  total_staff: number
  pending_codes: number
  redeemed_codes?: number
  last_activity_at: string | null
  activation_codes?: ConsolePendingActivationCode[]
  event_codes?: ConsoleTenantEventCode[]
}

export interface ModuleFlags {
  invitation: boolean
  album: boolean
  tips: boolean
}

export interface ConsoleEvent {
  id: string
  tenant_id: string
  tenant_name?: string
  name: string
  date: string | null
  slug?: string | null
  portal_slug?: string | null
  type: 'pernikahan' | 'acara_umum'
  status: 'aktif' | 'arsip'
  package_preset?: PackagePreset
  entitlements?: EventEntitlements
  module_flags: ModuleFlags
  wa_blast_quota?: number
  wa_blast_used?: number
  invitation_template?: string
  allowed_invitation_templates?: string[] | null
  max_invitation_photos?: number | null
  max_album_photos?: number | null
  invitation_video_mode?: 'none' | 'embed' | 'embed_and_upload' | null
  effective_allowed_invitation_templates?: string[]
  effective_max_invitation_photos?: number
  effective_max_album_photos?: number
  effective_invitation_video_mode?: 'none' | 'embed' | 'embed_and_upload'
  retention_days?: number | null
  expires_at?: string | null
  expires_at_manual?: boolean
  is_demo?: boolean
  updated_at: string
  guest_count: number
  arrived_count: number
  event_code?: string | null
}

export interface ConsoleUpdatedEventEntitlements {
  ok: true
  event_id: string
  package_preset: PackagePreset
  entitlements: EventEntitlements
  module_flags: ModuleFlags
  allowed_invitation_templates?: string[]
  invitation_video_mode?: 'none' | 'embed' | 'embed_and_upload'
  retention_days: number | null
  expires_at: string | null
  expires_at_manual: boolean
  updated_at: string
}

export interface ConsoleSupportRow {
  id: string
  tenant_id: string
  tenant_name: string
  event_id: string
  event_name: string
  reason: string
  superadmin_email: string
  started_at: string
  ended_at: string | null
}

/** Akun Admin EO sebagaimana dibaca dari `auth.users` oleh Edge Function. */
export interface ConsoleEoAdmin {
  user_id: string
  email: string
  name: string
  tenant_id: string
  tenant_name: string
  last_sign_in_at: string | null
  created_at: string | null
  is_self: boolean
}

export interface ConsoleEoAdminList {
  admins: ConsoleEoAdmin[]
  /** True bila daftar pengguna Auth terlalu besar dan tidak terbaca seluruhnya. */
  truncated: boolean
}

export interface ConsoleActivity {
  id: string
  action: string
  summary: string
  actor_email: string
  tenant_id: string | null
  tenant_name: string | null
  created_at: string
}

export interface ConsoleTemplateCatalogRow {
  template_id: string
  price_idr: number
  is_default_included: boolean
  updated_at?: string
}

export interface ConsoleTemplateCatalogResult {
  ok: boolean
  templates: ConsoleTemplateCatalogRow[]
  purchase_whatsapp_number: string
}

export interface ConsoleTemplatePurchaseRequest {
  id: string
  tenant_id: string
  tenant_name: string
  event_id: string
  event_name: string
  event_date: string | null
  template_id: string
  requested_price_idr: number
  requester_role: 'admin' | 'couple'
  requester_note: string | null
  status: 'pending' | 'approved' | 'rejected'
  reviewed_at: string | null
  created_at: string
}

export interface ConsoleCreatedTenant {
  tenant_id: string
  tenant_name: string
  activation_code: string
  code_expires_at: string
  max_events: number
  valid_until: string | null
}

export interface ConsoleIssuedCode {
  tenant_id: string
  activation_code: string
  code_expires_at: string
  revoked_count: number
}

export interface ConsoleRetentionPolicy {
  ok?: boolean
  default_retention_days: number
  retention_warning_days: number
  recalculated_events?: number
  updated_at: string | null
}

export interface ConsoleRetentionEvent {
  id: string
  tenant_id: string
  tenant_name: string
  name: string
  slug: string | null
  portal_slug: string | null
  date: string | null
  status: 'aktif' | 'arsip'
  retention_days: number | null
  effective_retention_days: number
  expires_at: string | null
  expires_at_manual: boolean
  is_demo: boolean
  media_purged_at: string | null
  created_at: string
  album_photo_count: number
  welcome_backdrop_count: number
}

export interface ConsolePurgeDryRunResult {
  ok: true
  dry_run: true
  event_id: string
  event_name: string
  object_count: number
  total_bytes: number
  sample_keys: string[]
  legacy_supabase_count: number
  legacy_supabase_bytes: number
  r2_object_count: number
  r2_total_bytes: number
  r2_configured: boolean
  ephemeral_auth_users_count?: number
}

export interface ConsolePurgeExecuteResult {
  ok: true
  dry_run: false
  event_id: string
  event_name: string
  deleted_r2_count: number
  deleted_r2_bytes: number
  deleted_supabase_count: number
  deleted_supabase_bytes: number
  deleted_total_count: number
  reclaimed_bytes: number
  deleted_album_photo_rows: number
  deleted_auth_users_count?: number
  failed_keys: string[]
  media_purged_at: string
  status: 'arsip'
}

/** Status Mode Dukungan yang disimpan di perangkat selama sesi berlangsung. */
export interface SupportSessionInfo {
  sessionId: string
  tenantId: string
  tenantName: string
  eventId: string
  eventName: string
  reason: string
  superadminEmail: string
  startedAt: string
}

export type { ActionResult } from '../data/mutations'
import type { ActionResult } from '../data/mutations'

/* ------------------------------ Klien konsol ------------------------------ */

const CONSOLE_STORAGE_KEY = 'pintu:console-auth:v1'
const SUPPORT_STORAGE_KEY = 'pintu:support:v1'

let consoleClient: SupabaseClient | null = null

/** Klien khusus konsol: penyimpanan sesi terpisah dari aplikasi pelanggan. */
export function getConsoleClient(): SupabaseClient {
  if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
    throw new Error('Supabase belum dikonfigurasi.')
  }
  if (!consoleClient) {
    consoleClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
        storageKey: CONSOLE_STORAGE_KEY,
      },
    })
  }
  return consoleClient
}

/* ------------------------------- Sesi konsol ------------------------------ */

interface ConsoleAuthSnapshot {
  ready: boolean
  session: Session | null
  identity: ConsoleIdentity | null
}

let authSnapshot: ConsoleAuthSnapshot = { ready: false, session: null, identity: null }
const authListeners = new Set<() => void>()

function publishAuth(next: ConsoleAuthSnapshot) {
  authSnapshot = next
  for (const fn of authListeners) fn()
}

let started = false

/** Mulai mendengarkan sesi konsol; aman dipanggil berulang. */
export function startConsoleSessionListener(): void {
  if (started) return
  started = true
  const client = getConsoleClient()

  const resolve = async (session: Session | null) => {
    if (!session) {
      publishAuth({ ready: true, session: null, identity: null })
      return
    }
    const identity = await fetchConsoleIdentity()
    // Sesi sah secara autentikasi tetapi bukan superadmin: jangan pernah
    // dibiarkan tersimpan di peramban.
    if (!identity) {
      await client.auth.signOut()
      publishAuth({ ready: true, session: null, identity: null })
      return
    }
    publishAuth({ ready: true, session, identity })
  }

  void client.auth.getSession().then(({ data }) => resolve(data.session))
  client.auth.onAuthStateChange((_event, session) => {
    void resolve(session)
  })
}

export function useConsoleAuth(): ConsoleAuthSnapshot {
  return useSyncExternalStore(
    (cb) => {
      authListeners.add(cb)
      return () => {
        authListeners.delete(cb)
      }
    },
    () => authSnapshot,
    () => authSnapshot,
  )
}

async function fetchConsoleIdentity(): Promise<ConsoleIdentity | null> {
  const { data, error } = await getConsoleClient().rpc('console_me')
  if (error || !data) return null
  const row = data as { is_superadmin?: boolean; id?: string; email?: string; name?: string }
  if (!row.is_superadmin || !row.id) return null
  return {
    id: row.id,
    email: row.email ?? '',
    name: row.name ?? row.email ?? 'Superadmin',
  }
}

/** Masuk konsol. Menolak dan langsung keluar bila akun bukan superadmin. */
export async function consoleSignIn(email: string, password: string): Promise<{ ok: boolean; message?: string }> {
  const client = getConsoleClient()
  const { error } = await client.auth.signInWithPassword({ email: email.trim(), password })
  if (error) {
    return {
      ok: false,
      message: error.message.toLowerCase().includes('invalid')
        ? 'Email atau kata sandi salah.'
        : error.message,
    }
  }

  const identity = await fetchConsoleIdentity()
  if (!identity) {
    await client.auth.signOut()
    return { ok: false, message: 'Akun ini tidak memiliki akses Konsol Developer.' }
  }
  publishAuth({ ready: true, session: (await client.auth.getSession()).data.session, identity })
  return { ok: true }
}

export async function consoleSignOut(): Promise<void> {
  await getConsoleClient().auth.signOut()
  publishAuth({ ready: true, session: null, identity: null })
}

/* ----------------------------- Pemanggil RPC ----------------------------- */

function messageOf(error: unknown, fallback: string): string {
  const text = (error as { message?: string } | null)?.message
  return text && text.trim().length > 0 ? text : fallback
}

async function rpc<T>(name: string, params: Record<string, unknown>, fallback: string): Promise<ActionResult<T>> {
  const { data, error } = await getConsoleClient().rpc(name, params)
  if (error) return { ok: false, code: 'CONSOLE_RPC_FAILED', message: messageOf(error, fallback) }
  return { ok: true, data: data as T }
}

export const consoleApi = {
  async listTenants(): Promise<ActionResult<ConsoleTenant[]>> {
    return rpc<ConsoleTenant[]>('console_list_tenants', {}, 'Daftar instansi tidak dapat dimuat.')
  },

  async createTenant(input: {
    name: string
    maxEvents: number
    validDays: number
  }): Promise<ActionResult<ConsoleCreatedTenant>> {
    return rpc<ConsoleCreatedTenant>(
      'console_create_tenant',
      { p_name: input.name.trim(), p_max_events: input.maxEvents, p_valid_days: input.validDays },
      'Instansi baru tidak dapat dibuat.',
    )
  },

  async issueActivationCode(tenantId: string, validDays = 30): Promise<ActionResult<ConsoleIssuedCode>> {
    return rpc<ConsoleIssuedCode>(
      'console_issue_activation_code',
      { p_tenant_id: tenantId, p_valid_days: validDays },
      'Kode aktivasi baru tidak dapat diterbitkan.',
    )
  },

  async revokeActivationCodes(tenantId: string): Promise<ActionResult<number>> {
    return rpc<number>(
      'console_revoke_activation_codes',
      { p_tenant_id: tenantId },
      'Kode aktivasi tidak dapat dicabut.',
    )
  },

  async setTenantStatus(tenantId: string, status: 'active' | 'suspended'): Promise<ActionResult<unknown>> {
    return rpc(
      'console_set_tenant_status',
      { p_tenant_id: tenantId, p_status: status },
      'Status instansi tidak dapat diubah.',
    )
  },

  async listEvents(tenantId: string): Promise<ActionResult<ConsoleEvent[]>> {
    return rpc<ConsoleEvent[]>('console_list_events', { p_tenant_id: tenantId }, 'Daftar acara tidak dapat dimuat.')
  },

  async listAllEvents(): Promise<ActionResult<ConsoleEvent[]>> {
    return rpc<ConsoleEvent[]>('console_list_all_events', {}, 'Daftar seluruh acara tidak dapat dimuat.')
  },

  async updateEventEntitlements(input: {
    eventId: string
    packagePreset: PackagePreset
    entitlements: EventEntitlements
    syncRetention?: boolean
  }): Promise<ActionResult<ConsoleUpdatedEventEntitlements>> {
    return rpc<ConsoleUpdatedEventEntitlements>(
      'console_update_event_entitlements',
      {
        p_event_id: input.eventId,
        p_package_preset: input.packagePreset,
        p_entitlements: input.entitlements,
        p_sync_retention: Boolean(input.syncRetention),
      },
      'Paket & modul acara tidak dapat diperbarui.',
    )
  },

  async createEvent(input: {
    tenantId: string
    name: string
    date?: string | null
    type?: 'pernikahan' | 'acara_umum'
    packagePreset: PackagePreset
    entitlements: EventEntitlements
    syncRetention?: boolean
  }): Promise<ActionResult<ConsoleEvent>> {
    return rpc<ConsoleEvent>(
      'console_create_event',
      {
        p_tenant_id: input.tenantId,
        p_name: input.name.trim(),
        p_date: input.date?.trim() || null,
        p_type: input.type ?? 'pernikahan',
        p_package_preset: input.packagePreset,
        p_entitlements: input.entitlements,
        p_sync_retention: input.syncRetention !== false,
      },
      'Acara baru tidak dapat dibuat.',
    )
  },

  async setModuleFlags(eventId: string, flags: ModuleFlags): Promise<ActionResult<unknown>> {
    return rpc(
      'console_set_module_flags',
      { p_event_id: eventId, p_flags: flags },
      'Modul acara tidak dapat diubah.',
    )
  },

  async setEventWaBlastQuota(
    eventId: string,
    quota: number,
  ): Promise<ActionResult<{ event_id: string; wa_blast_quota: number; wa_blast_used: number }>> {
    return rpc(
      'console_set_event_wa_blast_quota',
      { p_event_id: eventId, p_quota: quota },
      'Kuota Blast WA acara tidak dapat diperbarui.',
    )
  },

  async setTenantWaBlastQuota(
    tenantId: string,
    quota: number,
  ): Promise<ActionResult<{ tenant_id: string; wa_blast_quota: number; updated_events: number }>> {
    return rpc(
      'console_set_tenant_wa_blast_quota',
      { p_tenant_id: tenantId, p_quota: quota },
      'Kuota Blast WA instansi tidak dapat diperbarui.',
    )
  },

  async setTenantInvitationPlan(input: {
    tenantId: string
    allowedTemplates: string[]
    maxInvitationPhotos: number
    maxAlbumPhotos: number
    videoMode: 'none' | 'embed' | 'embed_and_upload'
  }): Promise<
    ActionResult<{
      tenant_id: string
      allowed_invitation_templates: string[]
      max_invitation_photos: number
      max_album_photos: number
      invitation_video_mode: 'none' | 'embed' | 'embed_and_upload'
    }>
  > {
    return rpc(
      'console_set_tenant_invitation_plan',
      {
        p_tenant_id: input.tenantId,
        p_allowed_templates: input.allowedTemplates,
        p_max_invitation_photos: input.maxInvitationPhotos,
        p_max_album_photos: input.maxAlbumPhotos,
        p_video_mode: input.videoMode,
      },
      'Paket undangan & kuota media instansi tidak dapat diperbarui.',
    )
  },

  async setEventInvitationPlan(input: {
    eventId: string
    allowedTemplates: string[] | null
    maxInvitationPhotos: number | null
    maxAlbumPhotos: number | null
    videoMode: 'none' | 'embed' | 'embed_and_upload' | null
  }): Promise<
    ActionResult<{
      event_id: string
      allowed_invitation_templates: string[] | null
      max_invitation_photos: number | null
      max_album_photos: number | null
      invitation_video_mode: 'none' | 'embed' | 'embed_and_upload' | null
      effective_allowed_invitation_templates: string[]
      effective_max_invitation_photos: number
      effective_max_album_photos: number
      effective_invitation_video_mode: 'none' | 'embed' | 'embed_and_upload'
    }>
  > {
    return rpc(
      'console_set_event_invitation_plan',
      {
        p_event_id: input.eventId,
        p_allowed_templates: input.allowedTemplates,
        p_max_invitation_photos: input.maxInvitationPhotos,
        p_max_album_photos: input.maxAlbumPhotos,
        p_video_mode: input.videoMode,
      },
      'Override paket undangan & kuota media acara tidak dapat diperbarui.',
    )
  },

  async listSupportSessions(): Promise<ActionResult<ConsoleSupportRow[]>> {
    return rpc<ConsoleSupportRow[]>(
      'console_list_support_sessions',
      { p_limit: 50 },
      'Riwayat Mode Dukungan tidak dapat dimuat.',
    )
  },

  async listRecentActivity(): Promise<ActionResult<ConsoleActivity[]>> {
    return rpc<ConsoleActivity[]>(
      'console_recent_activity',
      { p_limit: 50 },
      'Jejak aktivitas konsol tidak dapat dimuat.',
    )
  },

  async getTemplateCatalog(): Promise<ActionResult<ConsoleTemplateCatalogResult>> {
    return rpc<ConsoleTemplateCatalogResult>(
      'get_invitation_template_catalog',
      {},
      'Katalog & harga tema tidak dapat dimuat.',
    )
  },

  async updateTemplateCatalog(input: {
    templateId: string
    priceIdr: number
    isDefaultIncluded: boolean
  }): Promise<ActionResult<ConsoleTemplateCatalogRow>> {
    return rpc<ConsoleTemplateCatalogRow>(
      'console_update_template_catalog',
      {
        p_template_id: input.templateId,
        p_price_idr: input.priceIdr,
        p_is_default_included: input.isDefaultIncluded,
      },
      'Harga dan status katalog tema tidak dapat diperbarui.',
    )
  },

  async updatePlatformWhatsapp(
    whatsappNumber: string,
  ): Promise<ActionResult<{ ok: boolean; purchase_whatsapp_number: string }>> {
    return rpc<{ ok: boolean; purchase_whatsapp_number: string }>(
      'console_update_platform_whatsapp',
      { p_whatsapp_number: whatsappNumber },
      'Nomor WhatsApp konfirmasi pembelian tidak dapat diperbarui.',
    )
  },

  async listTemplateRequests(): Promise<ActionResult<ConsoleTemplatePurchaseRequest[]>> {
    return rpc<ConsoleTemplatePurchaseRequest[]>(
      'console_list_template_requests',
      {},
      'Antrean permintaan pembelian tema tidak dapat dimuat.',
    )
  },

  async reviewTemplateRequest(input: {
    requestId: string
    decision: 'approved' | 'rejected'
    scope?: 'event' | 'tenant'
  }): Promise<
    ActionResult<{
      ok: boolean
      request: ConsoleTemplatePurchaseRequest
      scope: 'event' | 'tenant'
    }>
  > {
    return rpc<{
      ok: boolean
      request: ConsoleTemplatePurchaseRequest
      scope: 'event' | 'tenant'
    }>(
      'console_review_template_request',
      {
        p_request_id: input.requestId,
        p_decision: input.decision,
        p_scope: input.scope ?? 'event',
      },
      'Permintaan pembelian tema tidak dapat diproses.',
    )
  },

  async getRetentionPolicy(): Promise<ActionResult<ConsoleRetentionPolicy>> {
    return rpc<ConsoleRetentionPolicy>(
      'get_media_retention_policy',
      {},
      'Kebijakan retensi media tidak dapat dimuat.',
    )
  },

  async updateRetentionPolicy(input: {
    defaultRetentionDays: number
    retentionWarningDays: number
    recalculateExisting?: boolean
  }): Promise<ActionResult<ConsoleRetentionPolicy>> {
    return rpc<ConsoleRetentionPolicy>(
      'console_update_retention_policy',
      {
        p_default_retention_days: input.defaultRetentionDays,
        p_retention_warning_days: input.retentionWarningDays,
        p_recalculate_existing: Boolean(input.recalculateExisting),
      },
      'Kebijakan retensi media tidak dapat diperbarui.',
    )
  },

  async listRetentionEvents(): Promise<ActionResult<ConsoleRetentionEvent[]>> {
    return rpc<ConsoleRetentionEvent[]>(
      'console_list_retention_events',
      {},
      'Daftar retensi acara tidak dapat dimuat.',
    )
  },

  async updateEventRetention(input: {
    eventId: string
    expiresAt?: string | null
    extendDays?: number | null
    isDemo?: boolean | null
    retentionDays?: number | null
    resetAuto?: boolean
  }): Promise<
    ActionResult<{
      ok: boolean
      id: string
      retention_days: number | null
      effective_retention_days: number
      expires_at: string | null
      expires_at_manual: boolean
      is_demo: boolean
      media_purged_at: string | null
    }>
  > {
    return rpc(
      'console_update_event_retention',
      {
        p_event_id: input.eventId,
        p_expires_at: input.expiresAt ?? null,
        p_extend_days: input.extendDays ?? null,
        p_is_demo: input.isDemo ?? null,
        p_retention_days: input.retentionDays ?? null,
        p_reset_auto: Boolean(input.resetAuto),
      },
      'Pengaturan retensi acara tidak dapat diperbarui.',
    )
  },
}

/* ------------------------------- Mode Dukungan ------------------------------ */

/** Panggil Edge Function dengan token sesi KONSOL (bukan token akun bayangan). */
async function invokeSupport<T>(body: Record<string, unknown>): Promise<ActionResult<T>> {
  const { data, error } = await getConsoleClient().functions.invoke('console-support', { body })
  if (error) {
    let message = 'Layanan Mode Dukungan tidak dapat dihubungi.'
    const context = (error as { context?: { body?: unknown } }).context
    const payload = context?.body
    if (payload && typeof payload === 'object' && typeof (payload as Record<string, unknown>).message === 'string') {
      message = (payload as Record<string, unknown>).message as string
    }
    return { ok: false, code: 'CONSOLE_FUNCTION_FAILED', message }
  }
  return { ok: true, data: data as T }
}

/** Bentuk respons mentah Edge Function (snake_case) sebelum dipetakan. */
interface SupportStartResponse {
  session_id: string
  tenant_id: string
  tenant_name: string
  event_id: string
  event_name: string
  reason: string
  superadmin_email: string
  started_at: string
  access_token: string
  refresh_token: string
}

/**
 * Masuk Mode Dukungan: sesi dicatat server-side, lalu aplikasi memakai sesi
 * akun bayangan yang dibatasi RLS. Banner peringatan akan tampil di atas layar
 * pelanggan sampai sesi ditutup.
 */
export async function startSupportMode(eventId: string, reason: string): Promise<ActionResult<SupportSessionInfo>> {
  const res = await invokeSupport<SupportStartResponse>({
    action: 'start',
    event_id: eventId,
    reason: reason.trim(),
  })
  if (!res.ok) return res

  const payload = res.data
  const { error } = await getSupabase().auth.setSession({
    access_token: payload.access_token,
    refresh_token: payload.refresh_token,
  })
  if (error) {
    // Jangan tinggalkan sesi dukungan terbuka tanpa sesi aplikasi.
    await invokeSupport({ action: 'end', session_id: payload.session_id })
    return { ok: false, code: 'SUPPORT_SESSION_FAILED', message: 'Sesi aplikasi untuk Mode Dukungan gagal dibuat.' }
  }

  const info: SupportSessionInfo = {
    sessionId: payload.session_id,
    tenantId: payload.tenant_id,
    tenantName: payload.tenant_name,
    eventId: payload.event_id,
    eventName: payload.event_name,
    reason: payload.reason,
    superadminEmail: payload.superadmin_email,
    startedAt: payload.started_at,
  }
  await storage.setJson(SUPPORT_STORAGE_KEY, info)
  supportSnapshot = info
  for (const fn of supportListeners) fn()
  return { ok: true, data: info }
}

/** Keluar dari Mode Dukungan: sesi server ditutup, sesi aplikasi dikeluarkan. */
export async function endSupportMode(): Promise<ActionResult<null>> {
  const info = supportSnapshot ?? (await storage.getJson<SupportSessionInfo>(SUPPORT_STORAGE_KEY))
  if (!info) return { ok: false, code: 'SUPPORT_NOT_FOUND', message: 'Tidak ada sesi dukungan yang aktif.' }

  const res = await invokeSupport<unknown>({ action: 'end', session_id: info.sessionId })
  // Sesi aplikasi selalu dikeluarkan; bila sesi server gagal ditutup, catatan
  // tetap tersedia di Konsol agar superadmin dapat mengakhirinya dari sana.
  await getSupabase().auth.signOut()
  await storage.remove(SUPPORT_STORAGE_KEY)
  supportSnapshot = null
  for (const fn of supportListeners) fn()

  if (!res.ok) {
    return res.message
      ? res
      : { ok: false, code: 'SUPPORT_END_FAILED', message: 'Sesi dukungan gagal ditutup di server.' }
  }
  return { ok: true, data: null }
}

/** Mengakhiri sesi dukungan lain langsung dari Konsol (pemulihan admin). */
export async function endSupportSessionFromConsole(sessionId: string): Promise<ActionResult<null>> {
  const res = await invokeSupport<unknown>({ action: 'end', session_id: sessionId })
  return res.ok ? { ok: true, data: null } : res as { ok: false; code: string; message: string }
}

/* ---------------------- Panggilan Edge Function konsol ---------------------- */

/** Panggil Edge Function dengan token sesi KONSOL, membawa pesan galat server apa adanya. */
async function invokeConsole<T>(name: string, body: Record<string, unknown>, fallback: string): Promise<ActionResult<T>> {
  const { data, error } = await getConsoleClient().functions.invoke(name, { body })
  if (error) {
    const parsed = await parseEdgeFunctionError(error)
    return {
      ok: false,
      code: parsed.code || 'CONSOLE_FUNCTION_FAILED',
      message: parsed.message || fallback,
    }
  }
  return { ok: true, data: data as T }
}

/** Cek ukuran (Dry Run) media acara di Cloudflare R2 & legacy Supabase Storage tanpa menghapus apa pun. */
export async function purgeEventMediaDryRun(
  eventId: string,
): Promise<ActionResult<ConsolePurgeDryRunResult>> {
  return invokeConsole<ConsolePurgeDryRunResult>(
    'purge-event-media',
    { event_id: eventId, dry_run: true },
    'Gagal memeriksa ukuran media acara.',
  )
}

/** Hapus media acara permanen di Cloudflare R2 & legacy Supabase Storage, lalu arsipkan acara. */
export async function purgeEventMediaExecute(
  eventId: string,
): Promise<ActionResult<ConsolePurgeExecuteResult>> {
  return invokeConsole<ConsolePurgeExecuteResult>(
    'purge-event-media',
    { event_id: eventId, dry_run: false },
    'Gagal menghapus media acara.',
  )
}

/* -------------------------- Instansi: ubah & hapus -------------------------- */

export interface ConsoleUpdatedTenant {
  id: string
  name: string
  max_events: number
  valid_until: string | null
  updated_at: string
}

export interface ConsoleDeletedTenant {
  tenant_name: string
  deleted_events: number
  deleted_guests: number
  deleted_accounts: number
  orphaned_accounts: number
}

/** "Ubah" instansi: nama, kuota acara, dan masa aktif sekaligus. */
export async function updateTenantDetails(input: {
  tenantId: string
  name: string
  maxEvents: number
  validUntil: string | null
}): Promise<ActionResult<ConsoleUpdatedTenant>> {
  return invokeConsole<{ tenant: ConsoleUpdatedTenant }>(
    'console-admin',
    {
      action: 'update_tenant',
      tenant_id: input.tenantId,
      name: input.name,
      max_events: input.maxEvents,
      valid_until: input.validUntil,
    },
    'Instansi tidak dapat diperbarui.',
  ).then((res) => (res.ok ? { ok: true, data: res.data.tenant } : res))
}

/**
 * "Hapus" instansi: data acara/tamu/denah/staf dihapus di database, lalu akun
 * auth milik instansi dihapus dari `auth.users` agar emailnya tidak menganggur.
 */
export async function deleteTenant(tenantId: string): Promise<ActionResult<ConsoleDeletedTenant>> {
  return invokeConsole<ConsoleDeletedTenant>(
    'console-admin',
    { action: 'delete_tenant', tenant_id: tenantId },
    'Instansi tidak dapat dihapus.',
  )
}

/* --------------------------- Akun Admin EO --------------------------- */

export async function listEoAdmins(tenantId?: string): Promise<ActionResult<ConsoleEoAdminList>> {
  return invokeConsole<ConsoleEoAdminList>(
    'console-admin',
    { action: 'list_eo_admins', tenant_id: tenantId ?? null },
    'Daftar Admin EO tidak dapat dimuat.',
  )
}

export async function createEoAdmin(input: {
  tenantId: string
  name: string
  email: string
  password: string
}): Promise<ActionResult<{ admin: ConsoleEoAdmin }>> {
  return invokeConsole<{ admin: ConsoleEoAdmin }>(
    'console-admin',
    {
      action: 'create_eo_admin',
      tenant_id: input.tenantId,
      name: input.name,
      email: input.email,
      password: input.password,
    },
    'Akun Admin EO tidak dapat dibuat.',
  )
}

export async function updateEoAdmin(input: {
  userId: string
  tenantId: string
  name: string
}): Promise<ActionResult<{ admin: ConsoleEoAdmin }>> {
  return invokeConsole<{ admin: ConsoleEoAdmin }>(
    'console-admin',
    { action: 'update_eo_admin', user_id: input.userId, tenant_id: input.tenantId, name: input.name },
    'Akun Admin EO tidak dapat diperbarui.',
  )
}

export async function resetEoAdminPassword(
  userId: string,
  password: string,
): Promise<ActionResult<null>> {
  const res = await invokeConsole<{ ok: true }>(
    'console-admin',
    { action: 'reset_eo_admin_password', user_id: userId, password },
    'Kata sandi tidak dapat diatur ulang.',
  )
  return res.ok ? { ok: true, data: null } : res
}

export async function deleteEoAdmin(userId: string): Promise<ActionResult<null>> {
  const res = await invokeConsole<{ ok: true }>(
    'console-admin',
    { action: 'delete_eo_admin', user_id: userId },
    'Akun Admin EO tidak dapat dihapus.',
  )
  return res.ok ? { ok: true, data: null } : res
}

/**
 * Kata sandi acak yang mudah dibacakan lewat telepon: hanya huruf/angka tanpa
 * pasangan mirip (0/O, 1/l/I), panjang 14, selalu memuat ketiga jenis karakter.
 */
export function generatePassword(length = 14): string {
  const letters = 'abcdefghjkmnpqrstuvwxyzABCDEFGHJKMNPQRSTUVWXYZ'
  const digits = '23456789'
  const symbols = '!@#$%*?'
  const all = letters + digits + symbols
  const pick = (pool: string) => {
    const buffer = new Uint32Array(1)
    crypto.getRandomValues(buffer)
    return pool[buffer[0] % pool.length]
  }
  const out = [pick(letters), pick(digits), pick(symbols)]
  while (out.length < length) out.push(pick(all))
  // Sebar karakter wajib agar tidak selalu di posisi awal.
  for (let i = out.length - 1; i > 0; i--) {
    const buffer = new Uint32Array(1)
    crypto.getRandomValues(buffer)
    const j = buffer[0] % (i + 1)
    ;[out[i], out[j]] = [out[j], out[i]]
  }
  return out.join('')
}

let supportSnapshot: SupportSessionInfo | null = null
const supportListeners = new Set<() => void>()

export function useSupportSession(): SupportSessionInfo | null {
  return useSyncExternalStore(
    (cb) => {
      supportListeners.add(cb)
      return () => {
        supportListeners.delete(cb)
      }
    },
    () => supportSnapshot,
    () => null,
  )
}

/**
 * Dipanggil sekali saat aplikasi mulai. Bila sesi aplikasi ternyata sesi
 * akun bayangan tetapi catatan dukungan hilang (mis. penyimpanan dibersihkan),
 * sesi tersebut diakhiri agar tidak ada akses admin tanpa banner.
 */
export async function syncSupportSession(): Promise<void> {
  supportSnapshot = await storage.getJson<SupportSessionInfo>(SUPPORT_STORAGE_KEY)

  const { data } = await getSupabase().auth.getSession()
  const meta = (data.session?.user.app_metadata ?? {}) as Record<string, unknown>
  const claimId = typeof meta.support_session_id === 'string' ? meta.support_session_id : null

  if (!claimId) {
    if (supportSnapshot) {
      // Catatan basi tanpa sesi bayangan aktif.
      await storage.remove(SUPPORT_STORAGE_KEY)
      supportSnapshot = null
    }
    return
  }

  if (supportSnapshot && supportSnapshot.sessionId === claimId) return

  // Sesi bayangan tanpa catatan dukungan: tidak ada alasan sah untuk dipakai.
  await getSupabase().auth.signOut()
  await storage.remove(SUPPORT_STORAGE_KEY)
  supportSnapshot = null
}

/* -------------------------------- Utilitas -------------------------------- */

/** Format tanggal ringkas berbahasa Indonesia, mis. "12 Jan 2027". */
export function formatConsoleDate(iso: string | null | undefined): string {
  if (!iso) return 'Tanpa batas'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Tanpa batas'
  return d.toLocaleDateString('id-ID', { day: '2-digit', month: 'short', year: 'numeric' })
}

/** Format tanggal + jam, mis. "12 Jan 2027 14.05". */
export function formatConsoleDateTime(iso: string | null | undefined): string {
  if (!iso) return 'Belum ada'
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return 'Belum ada'
  return d.toLocaleString('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  })
}

/** Nama modul acara dalam Bahasa Indonesia. */
export const MODULE_LABELS: { key: keyof ModuleFlags; label: string; hint: string }[] = [
  { key: 'invitation', label: 'Kartu QR & Layar Sapa', hint: 'Kartu Akses QR tamu & Layar Sapa' },
  { key: 'album', label: 'Album', hint: 'Galeri foto acara' },
  { key: 'tips', label: 'Tips', hint: 'Panduan & tips acara' },
]

/** Normalisasi nilai modul dari database menjadi tiga saklar boolean. */
export function normalizeModuleFlags(raw: unknown): ModuleFlags {
  const row = (raw ?? {}) as Record<string, unknown>
  return {
    invitation: Boolean(row.invitation),
    album: Boolean(row.album),
    tips: Boolean(row.tips),
  }
}

export type ConsoleTenantLifecycle = 'aktif' | 'belum_dipakai' | 'nonaktif'
export type ConsoleTenantStatusFilter = 'semua' | ConsoleTenantLifecycle

/** Kelompokkan kode aktivasi ke blok 4 karakter (`XXXX-XXXX-...`) agar mudah dibaca. */
export function formatActivationCode(raw: string): string {
  const clean = raw.trim().toUpperCase().replace(/[^A-Z0-9]/g, '')
  if (!clean) return ''
  return clean.match(/.{1,4}/g)?.join('-') ?? clean
}

/** Menyusun tautan aktivasi lisensi vendor (`/?aktivasi=XXXX-XXXX`). */
export function buildActivationLink(code: string | null | undefined, origin?: string): string {
  const cleanOrigin = (origin ?? '').replace(/\/+$/, '')
  const formatted = code ? formatActivationCode(code) : ''
  const query = formatted ? `?aktivasi=${encodeURIComponent(formatted)}` : '?aktivasi'
  return cleanOrigin ? `${cleanOrigin}/${query}` : `/${query}`
}

/** True bila `valid_until` terisi dan sudah melewati waktu sekarang. */
export function isTenantExpired(
  validUntil: string | null | undefined,
  nowMs: number = Date.now(),
): boolean {
  if (!validUntil) return false
  const ts = Date.parse(validUntil)
  if (Number.isNaN(ts)) return false
  return ts < nowMs
}

/**
 * Mengklasifikasikan status siklus hidup instansi untuk filter & lencana konsol:
 * - `nonaktif`: ditangguhkan (`suspended`) atau masa aktif berakhir (`Selesai`).
 * - `belum_dipakai`: aktif, memiliki kode aktivasi belum terpakai, dan belum digunakan.
 * - `aktif`: instansi aktif & sudah berjalan (atau tidak lagi menunggu aktivasi awal).
 */
export function getTenantLifecycleStatus(
  tenant: Pick<
    ConsoleTenant,
    'status' | 'valid_until' | 'pending_codes' | 'used_events' | 'redeemed_codes'
  >,
  nowMs: number = Date.now(),
): ConsoleTenantLifecycle {
  if (tenant.status === 'suspended' || isTenantExpired(tenant.valid_until, nowMs)) {
    return 'nonaktif'
  }
  const hasUsage = tenant.used_events > 0 || (tenant.redeemed_codes ?? 0) > 0
  if (tenant.pending_codes > 0 && !hasUsage) {
    return 'belum_dipakai'
  }
  return 'aktif'
}

/** Pencarian instan sisi klien pada nama instansi, kode aktivasi, nama acara, & Kode Acara. */
export function matchesConsoleTenantQuery(tenant: ConsoleTenant, rawQuery: string): boolean {
  const q = rawQuery.trim().toLowerCase()
  if (!q) return true
  if (tenant.name.toLowerCase().includes(q)) return true

  const qCompact = q.replace(/[^a-z0-9]/g, '')
  if (qCompact) {
    for (const c of tenant.activation_codes ?? []) {
      const display = (c.code_display ?? '').toLowerCase().replace(/[^a-z0-9]/g, '')
      if (display && display.includes(qCompact)) return true
    }
  }

  for (const ev of tenant.event_codes ?? []) {
    if (ev.name.toLowerCase().includes(q)) return true
    const evCode = (ev.event_code ?? '').toLowerCase()
    if (evCode && (evCode.includes(q) || (qCompact && evCode.includes(qCompact)))) return true
  }

  return false
}
