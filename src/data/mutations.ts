/**
 * Semua pemanggilan tulis ke Postgres melewati berkas ini.
 *
 * Prinsip:
 * - Peran tetap ditegakkan RLS & trigger di database; klien hanya menyediakan
 *   pesan yang manusiawi.
 * - Bentrokan integritas (kursi terisi, sesi kalah balapan) dikembalikan sebagai
 *   hasil bertipe, bukan lemparan galat mentah.
 */
import { getSupabase } from '../lib/supabase'
import { isRealtimeSubscribed } from '../lib/connection'
import { readSnapshot, patchSnapshot } from './cache'
import { requestResync } from './refresh'
import { isOptimisticId, optimisticPatch, optimisticSeat, optimisticUnseat } from './optimistic'
import { reseat } from './realtime-patch'
import { planTableSeating, slotsOfGuest } from './seating'
import { mapEvent, type EventSnapshot } from './queries'
import { broadcastGuestCheckIn } from './wishes'
import { fullName } from '../lib/guests'
import { buildZeroConfigEventDefaults, normalizeEventCode } from '../lib/eventPass'
import { normalizePortalSlug } from '../lib/coupleRouting'
import { normalizeEventSlug } from '../lib/invitationUrl'
import { normalizeGuestSessionScope } from '../lib/guestSession'
import { clampGuestHeadcount, validateGuestWrite } from '../lib/qrPipeline'
import { syncInvitationConfigWithEvent } from '../features/invitation/schema'
import type {
  AttendanceStatus,
  Chair,
  ChairKind,
  EventRecord,
  EventStatus,
  EventType,
  InvitationConfig,
  ModuleFlags,
  FloorBlock,
  FloorBlockKind,
  FloorElementType,
  SeatTable,
  Guest,
  GuestInput,
  GuestSessionScope,
  RundownInput,
  RundownRoleTarget,
  RundownStatus,
  SeatedState,
  StaffMember,
  TableShape,
} from './types'

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; code: string; message: string }

const guestInviteFields = (
  patch: Partial<
    Pick<
      Guest,
      | 'inviteToken'
      | 'phoneWa'
      | 'sessionScope'
      | 'waInviteStatus'
      | 'waSentAt'
      | 'rsvpStatus'
      | 'rsvpPax'
      | 'rsvpNote'
      | 'rsvpAt'
      | 'souvenirClaimed'
      | 'giftNote'
    >
  > = {},
): Pick<
  Guest,
  | 'inviteToken'
  | 'phoneWa'
  | 'sessionScope'
  | 'waInviteStatus'
  | 'waSentAt'
  | 'rsvpStatus'
  | 'rsvpPax'
  | 'rsvpNote'
  | 'rsvpAt'
  | 'souvenirClaimed'
  | 'giftNote'
> => ({
  inviteToken: '',
  phoneWa: null,
  sessionScope: 'all',
  waInviteStatus: 'unsent',
  waSentAt: null,
  rsvpStatus: 'pending',
  rsvpPax: null,
  rsvpNote: null,
  rsvpAt: null,
  souvenirClaimed: false,
  giftNote: null,
  ...patch,
})

export const SEAT_TAKEN_MESSAGE = 'Kursi sudah terisi oleh tamu lain. Silakan pilih kursi lain.'

export function mapError(error: { message?: string | null; code?: string | null } | null): {
  code: string
  message: string
} {
  const raw = (error?.message ?? 'Terjadi kesalahan.').trim()
  if (raw.includes('KURSI_TERISI')) return { code: 'SEAT_TAKEN', message: SEAT_TAKEN_MESSAGE }
  if (raw.includes('masih dipakai')) return { code: 'CATEGORY_IN_USE', message: raw }
  if (raw.includes('Minimal harus ada satu kategori')) return { code: 'LAST_CATEGORY', message: raw }
  if (raw.includes('Minimal harus ada satu tipe')) return { code: 'LAST_TIER', message: raw }
  if (raw.includes('Batas jumlah acara')) return { code: 'QUOTA', message: raw }
  if (raw.includes('Masa aktif akun')) {
    return { code: 'EXPIRED', message: 'Masa aktif akun telah berakhir. Hubungi admin layanan untuk memperpanjang.' }
  }
  if (raw.includes('PIN tersebut sudah dipakai')) return { code: 'PIN_TAKEN', message: raw }
  if (error?.code === '23505' || raw.includes('duplicate key')) {
    return { code: 'DUPLICATE', message: 'Data dengan nama yang sama sudah ada.' }
  }
  if (
    error?.code === '42501' ||
    raw.toLowerCase().includes('row-level security') ||
    raw.toLowerCase().includes('permission denied')
  ) {
    return { code: 'FORBIDDEN', message: 'Peran Anda tidak diizinkan melakukan tindakan ini.' }
  }
  return { code: error?.code ?? 'UNKNOWN', message: raw }
}

function fail<T = undefined>(error: { message?: string | null; code?: string | null } | null): ActionResult<T> {
  const mapped = mapError(error)
  return { ok: false, code: mapped.code, message: mapped.message }
}

/**
 * Hasil sukses standar: minta penyegaran (digabung) lalu kembalikan data.
 * Layar sudah berubah lebih dulu lewat tambalan optimistis di `actions.ts`,
 * jadi ini hanya memastikan kebenaran akhir dari server.
 */
function done<T>(data: T): ActionResult<T> {
  requestResync()
  return { ok: true, data }
}

/**
 * Hasil sukses jalur cepat (check-in / dudukan / tamu): saat saluran Realtime
 * aktif, baris yang berubah langsung ditambal per baris tanpa memicu muat ulang
 * penuh 1.500+ tamu. Bila Realtime tidak aktif, jatuh ke rekonsiliasi tertunda.
 */
function doneLive<T>(data: T): ActionResult<T> {
  if (!isRealtimeSubscribed()) requestResync()
  return { ok: true, data }
}

/* ------------------------------ Acara & konfigurasi ------------------------------ */

export async function updateEvent(
  eventId: string,
  patch: Partial<{
    name: string
    date: string | null
    slug: string | null
    portalSlug: string | null
    type: EventType
    status: EventStatus
    seatedTrackingEnabled: boolean
    moduleFlags: ModuleFlags
    invitationTemplate: string
    invitationConfig: InvitationConfig
    waInviteTemplate: string | null
    welcomeBackdropUrls: string[]
    welcomeSlideshowSeconds: number
  }>,
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.name !== undefined) body.name = patch.name.trim()
  if (patch.date !== undefined) body.date = patch.date || null
  const normalizedSlug =
    patch.slug === undefined
      ? undefined
      : patch.slug && normalizeEventSlug(patch.slug)
        ? normalizeEventSlug(patch.slug)
        : null
  if (normalizedSlug !== undefined) body.slug = normalizedSlug
  const normalizedPortalSlug =
    patch.portalSlug === undefined
      ? undefined
      : patch.portalSlug && normalizePortalSlug(patch.portalSlug)
        ? normalizePortalSlug(patch.portalSlug)
        : null
  if (normalizedPortalSlug !== undefined) body.portal_slug = normalizedPortalSlug
  if (patch.type !== undefined) body.type = patch.type
  if (patch.status !== undefined) body.status = patch.status
  if (patch.seatedTrackingEnabled !== undefined) body.seated_tracking_enabled = patch.seatedTrackingEnabled
  if (patch.moduleFlags !== undefined) body.module_flags = patch.moduleFlags
  if (patch.invitationTemplate !== undefined) body.invitation_template = patch.invitationTemplate.trim()
  let syncedInvitationConfig = patch.invitationConfig
  if (
    syncedInvitationConfig === undefined &&
    (patch.name !== undefined || patch.date !== undefined)
  ) {
    const snapEvent = readSnapshot()?.event
    let prevEvent:
      | {
          name: string
          date: string | null
          invitationTemplate: string
          invitationConfig: InvitationConfig
          welcomeBackdropUrls: string[]
        }
      | null =
      snapEvent && snapEvent.id === eventId
        ? {
            name: snapEvent.name,
            date: snapEvent.date,
            invitationTemplate: snapEvent.invitationTemplate,
            invitationConfig: snapEvent.invitationConfig,
            welcomeBackdropUrls: snapEvent.welcomeBackdropUrls,
          }
        : null

    if (!prevEvent) {
      const { data: row } = await getSupabase()
        .from('events')
        .select('name, date, invitation_template, invitation_config, welcome_backdrop_urls')
        .eq('id', eventId)
        .maybeSingle()
      if (row) {
        const mapped = mapEvent({
          ...row,
          id: eventId,
          tenant_id: '',
          created_at: '',
          updated_at: '',
        })
        prevEvent = {
          name: mapped.name,
          date: mapped.date,
          invitationTemplate: mapped.invitationTemplate,
          invitationConfig: mapped.invitationConfig,
          welcomeBackdropUrls: mapped.welcomeBackdropUrls,
        }
      }
    }

    if (prevEvent) {
      const nextName = patch.name !== undefined ? patch.name.trim() : prevEvent.name
      const nextDate = patch.date !== undefined ? patch.date || null : prevEvent.date
      if (nextName !== prevEvent.name || nextDate !== prevEvent.date) {
        syncedInvitationConfig = syncInvitationConfigWithEvent(prevEvent.invitationConfig, {
          prevEventName: prevEvent.name,
          prevEventDate: prevEvent.date,
          nextEventName: nextName,
          nextEventDate: nextDate,
          welcomeBackdropUrls: prevEvent.welcomeBackdropUrls,
          templateId: prevEvent.invitationTemplate,
        })
      }
    }
  }
  if (syncedInvitationConfig !== undefined) body.invitation_config = syncedInvitationConfig
  const normalizedWaTemplate =
    patch.waInviteTemplate === undefined
      ? undefined
      : patch.waInviteTemplate && patch.waInviteTemplate.trim().length > 0
        ? patch.waInviteTemplate
        : null
  if (normalizedWaTemplate !== undefined) body.wa_invite_template = normalizedWaTemplate
  const normalizedBackdrops =
    patch.welcomeBackdropUrls === undefined
      ? undefined
      : patch.welcomeBackdropUrls
          .map((u) => u.trim())
          .filter(Boolean)
          .slice(0, 8)
  if (normalizedBackdrops !== undefined) body.welcome_backdrop_urls = normalizedBackdrops
  const normalizedSlideshowSeconds =
    patch.welcomeSlideshowSeconds === undefined
      ? undefined
      : Math.max(3, Math.min(60, Math.round(patch.welcomeSlideshowSeconds)))
  if (normalizedSlideshowSeconds !== undefined) {
    body.welcome_slideshow_seconds = normalizedSlideshowSeconds
  }
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('events').update(body).eq('id', eventId)
  if (error) return fail(error)
  optimisticPatch((snapshot) => ({
    ...snapshot,
    event: {
      ...snapshot.event,
      ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
      ...(patch.date !== undefined ? { date: patch.date || null } : {}),
      ...(normalizedSlug !== undefined ? { slug: normalizedSlug } : {}),
      ...(normalizedPortalSlug !== undefined ? { portalSlug: normalizedPortalSlug } : {}),
      ...(patch.type !== undefined ? { type: patch.type } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.seatedTrackingEnabled !== undefined
        ? { seatedTrackingEnabled: patch.seatedTrackingEnabled }
        : {}),
      ...(patch.moduleFlags !== undefined ? { moduleFlags: patch.moduleFlags } : {}),
      ...(patch.invitationTemplate !== undefined
        ? { invitationTemplate: patch.invitationTemplate.trim() }
        : {}),
      ...(syncedInvitationConfig !== undefined
        ? { invitationConfig: syncedInvitationConfig }
        : {}),
      ...(normalizedWaTemplate !== undefined ? { waInviteTemplate: normalizedWaTemplate } : {}),
      ...(normalizedBackdrops !== undefined ? { welcomeBackdropUrls: normalizedBackdrops } : {}),
      ...(normalizedSlideshowSeconds !== undefined
        ? { welcomeSlideshowSeconds: normalizedSlideshowSeconds }
        : {}),
    },
  }))
  return done(undefined)
}

export async function createEvent(input: {
  name: string
  date?: string | null
  type?: EventType
  slug?: string | null
  invitationEnabled?: boolean
  albumEnabled?: boolean
  eventCode?: string
}): Promise<ActionResult<{ id: string; event: EventRecord }>> {
  const defaults = buildZeroConfigEventDefaults({
    name: input.name,
    date: input.date,
    type: input.type,
  })
  const candidateCode = input.eventCode ? normalizeEventCode(input.eventCode) : defaults.eventCode
  const candidateSlug =
    input.slug && normalizeEventSlug(input.slug)
      ? normalizeEventSlug(input.slug)
      : defaults.slug

  const basePayload = {
    name: defaults.name,
    date: defaults.date,
    type: defaults.type,
    event_code: candidateCode || defaults.eventCode,
    module_flags: {
      invitation: input.invitationEnabled ?? defaults.moduleFlags.invitation,
      album: input.albumEnabled ?? defaults.moduleFlags.album,
      tips: defaults.moduleFlags.tips,
    },
    invitation_config: defaults.invitationConfig,
  }

  let { data, error } = await getSupabase()
    .from('events')
    .insert({
      ...basePayload,
      slug: candidateSlug,
    })
    .select('*')
    .single()

  // Fallback kompatibilitas bila migrasi trigger auto-unique slug belum di-push ke DB.
  if (error && error.code === '23505' && /events_slug_unique|\bslug\b/i.test(error.message ?? '')) {
    const suffix = (candidateCode || defaults.eventCode).slice(-4).toLowerCase()
    const fallbackSlug = `${candidateSlug.slice(0, 58)}-${suffix}`
    const retry = await getSupabase()
      .from('events')
      .insert({
        ...basePayload,
        slug: fallbackSlug,
      })
      .select('*')
      .single()
    data = retry.data
    error = retry.error
  }

  if (error) return fail(error)
  const event = mapEvent(data as Record<string, unknown>)
  return done({ id: event.id, event })
}

/* -------------------------------- Kategori tamu -------------------------------- */

async function nextSortOrder(
  table: 'guest_categories' | 'guest_tiers' | 'rundown_items' | 'rooms',
  eventId: string,
): Promise<number> {
  const { data } = await getSupabase()
    .from(table)
    .select('sort_order')
    .eq('event_id', eventId)
    .order('sort_order', { ascending: false })
    .limit(1)
  return (data?.[0]?.sort_order ?? -1) + 1
}

export async function addCategory(eventId: string, name: string, color: string): Promise<ActionResult<{ id: string }>> {
  const cleanName = name.trim()
  const sortOrder = await nextSortOrder('guest_categories', eventId)
  const { data, error } = await getSupabase()
    .from('guest_categories')
    .insert({ event_id: eventId, name: cleanName, color, sort_order: sortOrder })
    .select('id')
    .single()
  if (error) return fail(error)
  const createdId = String(data.id)
  optimisticPatch((snapshot) => {
    if (snapshot.event.id !== eventId || snapshot.categories.some((c) => c.id === createdId)) {
      return snapshot
    }
    return {
      ...snapshot,
      categories: [
        ...snapshot.categories,
        {
          id: createdId,
          eventId,
          name: cleanName,
          color,
          sortOrder,
          isVip: false,
        },
      ],
    }
  })
  return done({ id: createdId })
}

export async function updateCategory(
  categoryId: string,
  patch: { name?: string; color?: string; sortOrder?: number },
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.name !== undefined) body.name = patch.name.trim()
  if (patch.color !== undefined) body.color = patch.color
  if (patch.sortOrder !== undefined) body.sort_order = patch.sortOrder
  const { error } = await getSupabase().from('guest_categories').update(body).eq('id', categoryId)
  return error ? fail(error) : done(undefined)
}

export async function reorderCategories(ordered: { id: string; sortOrder: number }[]): Promise<ActionResult> {
  const supabase = getSupabase()
  const results = await Promise.all(
    ordered.map((item) => supabase.from('guest_categories').update({ sort_order: item.sortOrder }).eq('id', item.id)),
  )
  const failed = results.find((r) => r.error)
  return failed?.error ? fail(failed.error) : done(undefined)
}

export async function deleteCategory(categoryId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('guest_categories').delete().eq('id', categoryId)
  return error ? fail(error) : done(undefined)
}

/** Pindahkan seluruh tamu ke kategori lain sebelum kategori lama dihapus. */
export async function reassignCategoryGuests(fromId: string, toId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('guests').update({ category_id: toId }).eq('category_id', fromId)
  return error ? fail(error) : done(undefined)
}

/* ---------------------------------- Tipe tamu ---------------------------------- */

export async function addTier(
  eventId: string,
  name: string,
  color: string,
): Promise<ActionResult<{ id: string }>> {
  const sortOrder = await nextSortOrder('guest_tiers', eventId)
  const { data, error } = await getSupabase()
    .from('guest_tiers')
    .insert({ event_id: eventId, name: name.trim(), color, sort_order: sortOrder })
    .select('id')
    .single()
  if (error) return fail(error)
  return done({ id: String(data.id) })
}

export async function updateTier(
  tierId: string,
  patch: { name?: string; color?: string; isDefault?: boolean; isPriority?: boolean },
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.name !== undefined) body.name = patch.name.trim()
  if (patch.color !== undefined) body.color = patch.color
  if (patch.isDefault !== undefined) body.is_default = patch.isDefault
  if (patch.isPriority !== undefined) body.is_priority = patch.isPriority
  const { error } = await getSupabase().from('guest_tiers').update(body).eq('id', tierId)
  return error ? fail(error) : done(undefined)
}

export async function reorderTiers(ordered: { id: string; sortOrder: number }[]): Promise<ActionResult> {
  const supabase = getSupabase()
  const results = await Promise.all(
    ordered.map((item) => supabase.from('guest_tiers').update({ sort_order: item.sortOrder }).eq('id', item.id)),
  )
  const failed = results.find((r) => r.error)
  return failed?.error ? fail(failed.error) : done(undefined)
}

export async function deleteTier(tierId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('guest_tiers').delete().eq('id', tierId)
  return error ? fail(error) : done(undefined)
}

/** Pindahkan seluruh tamu ke tipe lain sebelum tipe lama dihapus. */
export async function reassignTierGuests(fromId: string, toId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('guests').update({ tier_id: toId }).eq('tier_id', fromId)
  return error ? fail(error) : done(undefined)
}

/* ------------------------------------- Tamu ------------------------------------- */

export async function saveGuest(
  eventId: string,
  input: GuestInput,
  id?: string,
): Promise<ActionResult<{ id: string }>> {
  const beforeSnap = readSnapshot()
  const validCategoryIds =
    beforeSnap && beforeSnap.event.id === eventId && beforeSnap.categories.length > 0
      ? new Set(beforeSnap.categories.map((c) => c.id))
      : undefined
  const validated = validateGuestWrite(input, { validCategoryIds })
  if (!validated.ok) {
    return { ok: false, code: validated.code, message: validated.message }
  }
  const clean = validated.data
  const prevGuest = id ? beforeSnap?.guests.find((g) => g.id === id) : undefined
  const peopleInvited = clean.peopleInvited
  const trimmedTitle = clean.title
  const trimmedName = clean.name
  const categoryId = clean.categoryId
  const tierId = clean.tierId
  const tableId = clean.tableId
  const areaId = clean.areaId
  const trimmedNote = clean.note
  const phoneWa = clean.phoneWa
  const hasExplicitSessionScope = input.sessionScope !== undefined
  const sessionScope: GuestSessionScope = clean.sessionScope

  const body: Record<string, unknown> = {
    event_id: eventId,
    title: trimmedTitle,
    name: trimmedName,
    people_invited: peopleInvited,
    category_id: categoryId,
    tier_id: tierId,
    table_id: tableId,
    area_id: areaId,
    note: trimmedNote,
  }
  if (phoneWa !== undefined) body.phone_wa = phoneWa
  if (hasExplicitSessionScope || !id) body.session_scope = sessionScope
  const supabase = getSupabase()
  let guestId = id
  let createdInviteToken = ''
  const now = new Date().toISOString()

  if (guestId) {
    let { error } = await supabase.from('guests').update(body).eq('id', guestId)
    if (
      error &&
      body.session_scope === 'all' &&
      /guests_session_scope_allowed/i.test(error.message ?? '')
    ) {
      const retry = await supabase
        .from('guests')
        .update({ ...body, session_scope: 'keduanya' })
        .eq('id', guestId)
      error = retry.error
    }
    if (error) return fail(error)
  } else {
    let { data, error } = await supabase
      .from('guests')
      .insert({ ...body, attendance_status: 'belum_hadir' })
      .select('id, invite_token')
      .single()
    if (
      error &&
      body.session_scope === 'all' &&
      /guests_session_scope_allowed/i.test(error.message ?? '')
    ) {
      const retry = await supabase
        .from('guests')
        .insert({ ...body, session_scope: 'keduanya', attendance_status: 'belum_hadir' })
        .select('id, invite_token')
        .single()
      data = retry.data
      error = retry.error
    }
    if (error || !data) return fail(error)
    guestId = String(data.id)
    createdInviteToken = typeof data.invite_token === 'string' ? data.invite_token : ''
  }

  // Perbarui potret cache segera agar semua layar (Tamu, Meja, Denah) sinkron tanpa refresh manual.
  optimisticPatch((snapshot) => {
    const cat = categoryId ? snapshot.categories.find((c) => c.id === categoryId) : undefined
    const tier = tierId ? snapshot.tiers.find((t) => t.id === tierId) : undefined
    const exists = snapshot.guests.some((g) => g.id === guestId)
    if (exists) {
      return {
        ...snapshot,
        guests: snapshot.guests.map((g) =>
          g.id === guestId
            ? {
                ...g,
                title: trimmedTitle,
                name: trimmedName,
                peopleInvited,
                categoryId,
                category: cat?.name,
                categoryColor: cat?.color,
                tierId,
                tier: tier?.name,
                tierColor: tier?.color,
                tierIsPriority: Boolean(tier?.isPriority),
                tableId,
                areaId,
                isVip: Boolean(cat?.isVip) || Boolean(tier?.isPriority),
                note: trimmedNote,
                ...(phoneWa !== undefined ? { phoneWa } : {}),
                ...(hasExplicitSessionScope ? { sessionScope } : {}),
                updatedAt: now,
              }
            : g,
        ),
      }
    }
    const createdGuest: Guest = {
      id: guestId,
      eventId,
      title: trimmedTitle,
      name: trimmedName,
      peopleInvited,
      categoryId,
      category: cat?.name,
      categoryColor: cat?.color,
      tierId,
      tier: tier?.name,
      tierColor: tier?.color,
      tierIsPriority: Boolean(tier?.isPriority),
      tableId,
      areaId,
      isVip: Boolean(cat?.isVip) || Boolean(tier?.isPriority),
      attendanceStatus: 'belum_hadir',
      note: trimmedNote,
      isWalkIn: false,
      ...guestInviteFields({
        ...(createdInviteToken ? { inviteToken: createdInviteToken } : {}),
        ...(phoneWa !== undefined ? { phoneWa } : {}),
        sessionScope,
      }),
      createdAt: now,
      updatedAt: now,
      chairIds: [],
      seatedState: 'untracked',
    }
    return { ...snapshot, guests: [...snapshot.guests, createdGuest] }
  })

  // Selaraskan `chair_occupancy` dengan meja yang dipilih di Tambah/Ubah Tamu,
  // memakai perencanaan kursi yang sama seperti tab Meja agar Denah langsung terisi.
  const prevTableId = prevGuest?.tableId ?? null
  const snap = readSnapshot()
  const existingSlots = snap ? slotsOfGuest(snap.chairs, guestId) : []

  if (tableId === null) {
    if (id && existingSlots.length > 0) {
      const opt = optimisticUnseat(guestId)
      const relRes = await releaseGuestSeats(guestId)
      if (!relRes.ok) opt.undo()
    }
  } else if (snap) {
    const chairsOfTable = snap.chairs.filter((c) => c.tableId === tableId)
    const existingOnTarget = existingSlots.filter((s) => s.chair.tableId === tableId)

    if (!id || tableId !== prevTableId || existingOnTarget.length === 0) {
      const plan = planTableSeating(chairsOfTable, guestId, peopleInvited)
      if (plan.choices.length > 0) {
        const entries: SeatEntry[] = plan.choices.map((c) => ({
          chairId: c.chairId,
          slotIndex: c.slotIndex,
          seatedState: plan.seatedState,
        }))
        const opt = optimisticSeat({ guestId, tableId, entries })
        const seatRes = await assignGuestSeats(guestId, entries, tableId)
        if (!seatRes.ok) opt.undo()
      } else if (existingSlots.length > 0 && tableId !== prevTableId) {
        // Pindah ke meja penuh / belum berkursi: lepas kursi meja sebelumnya, tetap simpan table_id baru.
        const opt = optimisticSeat({ guestId, tableId, entries: [] })
        const seatRes = await assignGuestSeats(guestId, [], tableId)
        if (!seatRes.ok) opt.undo()
      }
    } else if (prevGuest && prevGuest.peopleInvited !== peopleInvited && existingOnTarget.length > 0) {
      const keptEntries: SeatEntry[] = existingOnTarget.slice(0, peopleInvited).map((s) => ({
        chairId: s.chair.id,
        slotIndex: s.slotIndex,
        seatedState: s.slot.seatedState,
      }))
      let nextEntries = keptEntries
      if (peopleInvited > existingOnTarget.length) {
        const extra = planTableSeating(chairsOfTable, guestId, peopleInvited - existingOnTarget.length)
        if (extra.choices.length > 0) {
          nextEntries = [
            ...keptEntries,
            ...extra.choices.map((c) => ({
              chairId: c.chairId,
              slotIndex: c.slotIndex,
              seatedState: extra.seatedState,
            })),
          ]
        }
      }
      if (
        nextEntries.length !== existingSlots.length ||
        peopleInvited < existingSlots.length
      ) {
        const opt = optimisticSeat({ guestId, tableId, entries: nextEntries })
        const seatRes = await assignGuestSeats(guestId, nextEntries, tableId)
        if (!seatRes.ok) opt.undo()
      }
    }
  }

  return doneLive({ id: guestId })
}

export async function bulkUpdateGuestsSessionScope(
  eventId: string,
  guestIds: readonly string[],
  sessionScope: GuestSessionScope,
): Promise<ActionResult<{ updated: number; sessionScope: GuestSessionScope }>> {
  const uniqueIds = Array.from(new Set(guestIds.map((id) => id.trim()).filter(Boolean)))
  const cleanScope = normalizeGuestSessionScope(sessionScope)
  if (!eventId || uniqueIds.length === 0) {
    return { ok: true, data: { updated: 0, sessionScope: cleanScope } }
  }

  const now = new Date().toISOString()
  const idSet = new Set(uniqueIds)
  const optimistic = optimisticPatch((snapshot) => ({
    ...snapshot,
    guests: snapshot.guests.map((g) =>
      idSet.has(g.id) ? { ...g, sessionScope: cleanScope, updatedAt: now } : g,
    ),
  }))

  const supabase = getSupabase()
  const rpcRes = await supabase.rpc('bulk_update_guests_session_scope', {
    p_event_id: eventId,
    p_guest_ids: uniqueIds,
    p_session_scope: cleanScope,
  })

  if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
    const root = rpcRes.data as Record<string, unknown>
    if (root.ok) {
      const updatedNum = Number(root.updated)
      return done({
        updated: Number.isFinite(updatedNum) ? updatedNum : uniqueIds.length,
        sessionScope: cleanScope,
      })
    }
    optimistic.undo()
    const code = typeof root.error === 'string' ? root.error : 'UNKNOWN'
    return {
      ok: false,
      code,
      message:
        code === 'forbidden'
          ? 'Peran Anda tidak diizinkan mengubah sesi tamu pada acara ini.'
          : 'Gagal memperbarui sesi tamu terpilih.',
    }
  }

  const rpcErrMsg = rpcRes.error?.message ?? ''
  if (
    rpcRes.error &&
    !/bulk_update_guests_session_scope|Could not find the function/i.test(rpcErrMsg)
  ) {
    optimistic.undo()
    return fail(rpcRes.error)
  }

  // Fallback langsung bila migrasi RPC belum di-push ke DB
  let { error } = await supabase
    .from('guests')
    .update({ session_scope: cleanScope })
    .eq('event_id', eventId)
    .in('id', uniqueIds)

  if (
    error &&
    cleanScope === 'all' &&
    /guests_session_scope_allowed/i.test(error.message ?? '')
  ) {
    const retry = await supabase
      .from('guests')
      .update({ session_scope: 'keduanya' })
      .eq('event_id', eventId)
      .in('id', uniqueIds)
    error = retry.error
  }

  if (error) {
    optimistic.undo()
    return fail(error)
  }
  return done({ updated: uniqueIds.length, sessionScope: cleanScope })
}

export async function markWaSent(guestId: string): Promise<ActionResult> {
  const now = new Date().toISOString()
  const optimistic = optimisticPatch((snapshot) => ({
    ...snapshot,
    guests: snapshot.guests.map((g) =>
      g.id === guestId
        ? { ...g, waInviteStatus: 'sent_manual', waSentAt: now, updatedAt: now }
        : g,
    ),
  }))

  let { error } = await getSupabase()
    .from('guests')
    .update({ wa_sent_at: now, wa_invite_status: 'sent_manual' })
    .eq('id', guestId)

  // Kompatibilitas mundur sementara bila migrasi `wa_invite_status` belum di-push ke DB.
  if (error && /wa_invite_status/i.test(error.message ?? '')) {
    const fallback = await getSupabase().from('guests').update({ wa_sent_at: now }).eq('id', guestId)
    error = fallback.error
  }

  if (error) {
    optimistic.undo()
    return fail(error)
  }
  return done(undefined)
}

export async function unmarkWaSent(guestId: string): Promise<ActionResult> {
  const now = new Date().toISOString()
  const optimistic = optimisticPatch((snapshot) => ({
    ...snapshot,
    guests: snapshot.guests.map((g) =>
      g.id === guestId
        ? { ...g, waInviteStatus: 'unsent', waSentAt: null, updatedAt: now }
        : g,
    ),
  }))

  let { error } = await getSupabase()
    .from('guests')
    .update({ wa_sent_at: null, wa_invite_status: 'unsent' })
    .eq('id', guestId)

  // Kompatibilitas mundur sementara bila migrasi `wa_invite_status` belum di-push ke DB.
  if (error && /wa_invite_status/i.test(error.message ?? '')) {
    const fallback = await getSupabase().from('guests').update({ wa_sent_at: null }).eq('id', guestId)
    error = fallback.error
  }

  if (error) {
    optimistic.undo()
    return fail(error)
  }
  return done(undefined)
}

export async function updateGuestGift(
  guestId: string,
  patch: { souvenirClaimed?: boolean; giftNote?: string | null },
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.souvenirClaimed !== undefined) body.souvenir_claimed = patch.souvenirClaimed
  if (patch.giftNote !== undefined) {
    body.gift_note =
      typeof patch.giftNote === 'string' && patch.giftNote.trim() ? patch.giftNote.trim() : null
  }
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('guests').update(body).eq('id', guestId)
  if (error) return fail(error)
  optimisticPatch((snapshot) => ({
    ...snapshot,
    guests: snapshot.guests.map((g) =>
      g.id === guestId
        ? {
            ...g,
            souvenirClaimed: patch.souvenirClaimed ?? g.souvenirClaimed,
            giftNote:
              patch.giftNote === undefined
                ? g.giftNote
                : patch.giftNote?.trim()
                  ? patch.giftNote.trim()
                  : null,
          }
        : g,
    ),
  }))
  return done(undefined)
}

export async function deleteGuest(guestId: string): Promise<ActionResult> {
  const optimistic = optimisticPatch((snapshot) => {
    const guests = snapshot.guests.filter((g) => g.id !== guestId)
    if (guests.length === snapshot.guests.length) return snapshot
    const occupancy = snapshot.occupancy.filter((o) => o.guestId !== guestId)
    const arrivals = snapshot.arrivals.filter((a) => a.guestId !== guestId)
    return reseat({ ...snapshot, guests, occupancy, arrivals })
  })
  const { error } = await getSupabase().from('guests').delete().eq('id', guestId)
  if (error) {
    optimistic.undo()
    return fail(error)
  }
  return done(undefined)
}

/**
 * Hapus seluruh tamu satu acara sebelum impor mode "Ganti Semua".
 *
 * `chair_occupancy`, `arrivals`, dan `guests.table_id` ikut terhapus lewat
 * cascade / karena baris tamunya hilang, jadi tidak ada kursi yatim. Pengosongan
 * ditambal ke potret lebih dulu agar tampilan tidak sempat menampilkan tamu
 * hantu selagi baris baru ditulis.
 */
export async function deleteAllGuests(eventId: string): Promise<ActionResult<{ deleted: number }>> {
  const optimistic = optimisticPatch((snapshot) => {
    if (snapshot.guests.length === 0) return snapshot
    return reseat({ ...snapshot, guests: [], occupancy: [], arrivals: [] })
  })
  const { error } = await getSupabase().from('guests').delete().eq('event_id', eventId)
  if (error) {
    optimistic.undo()
    return fail(error)
  }
  return done({ deleted: 0 })
}

export interface GuestCheckInResult {
  status: 'checked_in' | 'already_checked_in'
  guestName: string
  arrivalId?: string
  people: number
  confirmedAt: string
  confirmedBy: string
}

/**
 * Penjaga dedup in-flight tingkat klien untuk `checkInGuest(..., add = false)`:
 * jika dua pemindaian/ketukan untuk tamu yang sama masuk serentak sebelum RPC
 * pertama selesai, panggilan kedua menunggu hasil pertama dan mengembalikan
 * `already_checked_in` dengan stempel waktu asli tanpa mengirim tulis ganda.
 */
const inFlightCheckIns = new Map<string, Promise<ActionResult<GuestCheckInResult>>>()

function resolveExistingConfirmedAt(guestId: string): string | null {
  const snap = readSnapshot()
  if (!snap) return null
  let earliest: string | null = null
  for (const a of snap.arrivals) {
    if (a.guestId !== guestId || isOptimisticId(a.id)) continue
    if (!earliest || a.arrivedAt < earliest) earliest = a.arrivedAt
  }
  if (earliest) return earliest
  const guest = snap.guests.find((g) => g.id === guestId)
  return guest?.checkedInAt ?? null
}

/**
 * Check-in idempoten dengan aturan first-write-wins:
 * - Bila tamu sudah tercatat hadir di server (`add = false`), mengembalikan
 *   `already_checked_in` beserta stempel waktu asli tanpa menimpa data atau
 *   memicu siaran Layar Sapa ganda.
 * - TIDAK pernah memicu muat ulang penuh (`requestResync`): cache lokal sudah
 *   direkonsiliasi langsung dari respons RPC dan perangkat lain ditambal per baris
 *   lewat Supabase Realtime.
 */
export async function checkInGuest(
  guestId: string,
  people: number,
  add = false,
): Promise<ActionResult<GuestCheckInResult>> {
  const safePeople = clampGuestHeadcount(people)

  if (!add) {
    const existing = inFlightCheckIns.get(guestId)
    if (existing) {
      const first = await existing
      if (first.ok) {
        return {
          ok: true,
          data: {
            ...first.data,
            status: 'already_checked_in',
          },
        }
      }
      // Jika panggilan pertama gagal karena jaringan, lanjutkan percobaan ulang baru.
    }
  }

  const run = async (): Promise<ActionResult<GuestCheckInResult>> => {
    const { data, error } = await getSupabase().rpc('check_in_guest', {
      p_guest_id: guestId,
      p_people: safePeople,
      p_add: add,
    })
    if (error) return fail(error)
    const row = (data ?? {}) as Record<string, unknown>
    const status: GuestCheckInResult['status'] =
      row.status === 'already_checked_in' ? 'already_checked_in' : 'checked_in'
    const rawConfirmedAt =
      typeof row.confirmed_at === 'string' && row.confirmed_at.trim()
        ? row.confirmed_at.trim()
        : null
    const confirmedAt =
      rawConfirmedAt ??
      (status === 'already_checked_in' ? resolveExistingConfirmedAt(guestId) : null) ??
      new Date().toISOString()
    const rawPeople = Number(row.people)
    const resolvedPeople = Number.isFinite(rawPeople) && rawPeople > 0 ? Math.round(rawPeople) : safePeople

    return {
      ok: true,
      data: {
        status,
        guestName: String(row.guest_name ?? ''),
        arrivalId: row.arrival_id ? String(row.arrival_id) : undefined,
        people: resolvedPeople,
        confirmedAt,
        confirmedBy: String(row.confirmed_by ?? ''),
      },
    }
  }

  if (add) {
    return run()
  }

  const promise = run()
  inFlightCheckIns.set(guestId, promise)
  try {
    return await promise
  } finally {
    if (inFlightCheckIns.get(guestId) === promise) {
      inFlightCheckIns.delete(guestId)
    }
  }
}

export async function undoArrival(arrivalId: string): Promise<ActionResult> {
  const { error } = await getSupabase().rpc('undo_arrival', { p_arrival_id: arrivalId })
  return error ? fail(error) : doneLive(undefined)
}

export async function updateArrivalPeople(
  arrivalId: string,
  peopleArrived: number,
): Promise<ActionResult<{ id: string; peopleArrived: number }>> {
  const safePeople = clampGuestHeadcount(peopleArrived)
  const { error } = await getSupabase()
    .from('arrivals')
    .update({ people_arrived: safePeople })
    .eq('id', arrivalId)
  return error ? fail(error) : doneLive({ id: arrivalId, peopleArrived: safePeople })
}

/**
 * Menandai tamu tidak hadir. Kursi sengaja DIPERTAHANKAN supaya tampil merah
 * di Denah dan Usher dapat mengalihkannya.
 */
export async function markGuestTidakHadir(guestId: string): Promise<ActionResult> {
  const supabase = getSupabase()
  const { error } = await supabase
    .from('guests')
    .update({ attendance_status: 'tidak_hadir' as AttendanceStatus })
    .eq('id', guestId)
  if (error) return fail(error)
  const arrivalError = (await supabase.from('arrivals').delete().eq('guest_id', guestId)).error
  if (arrivalError) return fail(arrivalError)
  // Bersihkan penanda duduk agar tamu yang tidak hadir tidak tertinggal berstatus duduk/pergi.
  await supabase
    .from('chair_occupancy')
    .update({ seated_state: 'untracked', seated_updated_at: null })
    .eq('guest_id', guestId)
  return doneLive(undefined)
}

export async function restoreGuestFromTidakHadir(guestId: string): Promise<ActionResult> {
  const { error } = await getSupabase()
    .from('guests')
    .update({ attendance_status: 'belum_hadir' as AttendanceStatus })
    .eq('id', guestId)
  return error ? fail(error) : doneLive(undefined)
}

export async function addWalkIn(input: {
  eventId: string
  title?: string
  name: string
  people: number
  categoryId?: string | null
  tierId?: string | null
  tableId?: string | null
}): Promise<ActionResult<{ id: string }>> {
  const created = await saveGuest(input.eventId, {
    title: input.title,
    name: input.name,
    peopleInvited: Math.max(1, Math.round(input.people) || 1),
    categoryId: input.categoryId ?? null,
    tierId: input.tierId ?? '',
    tableId: input.tableId ?? null,
    note: 'Tamu walk-in',
  })
  if (!created.ok) return created

  const supabase = getSupabase()
  const { error } = await supabase
    .from('guests')
    .update({ is_walk_in: true, attendance_status: 'hadir' })
    .eq('id', created.data.id)
  if (error) return fail(error)

  const checked = await checkInGuest(created.data.id, Math.max(1, input.people), true)
  if (!checked.ok) return checked

  const now = new Date().toISOString()
  const people = Math.max(1, Math.round(input.people) || 1)
  optimisticPatch((snapshot) => {
    const cat = input.categoryId ? snapshot.categories.find((c) => c.id === input.categoryId) : undefined
    const tier = input.tierId ? snapshot.tiers.find((t) => t.id === input.tierId) : undefined
    const existing = snapshot.guests.some((g) => g.id === created.data.id)
    const guests = existing
      ? snapshot.guests.map((g) =>
          g.id === created.data.id
            ? { ...g, isWalkIn: true, attendanceStatus: 'hadir' as const, updatedAt: now }
            : g,
        )
      : [
          ...snapshot.guests,
          {
            id: created.data.id,
            eventId: input.eventId,
            title: input.title?.trim() || null,
            name: input.name.trim(),
            peopleInvited: people,
            categoryId: input.categoryId ?? null,
            category: cat?.name,
            categoryColor: cat?.color,
            tierId: input.tierId ?? null,
            tier: tier?.name,
            tierColor: tier?.color,
            tierIsPriority: Boolean(tier?.isPriority),
            tableId: input.tableId ?? null,
            areaId: null,
            isVip: Boolean(cat?.isVip) || Boolean(tier?.isPriority),
            attendanceStatus: 'hadir' as const,
            note: 'Tamu walk-in',
            isWalkIn: true,
            ...guestInviteFields(),
            createdAt: now,
            updatedAt: now,
            chairIds: [],
            seatedState: 'untracked' as const,
          },
        ]
    const arrivalId = checked.data.arrivalId
    const arrivals =
      arrivalId && !snapshot.arrivals.some((a) => a.id === arrivalId)
        ? [
            {
              id: arrivalId,
              eventId: input.eventId,
              guestId: created.data.id,
              peopleArrived: checked.data.people,
              arrivedAt: checked.data.confirmedAt,
              createdByName: checked.data.confirmedBy,
            },
            ...snapshot.arrivals,
          ]
        : snapshot.arrivals
    return { ...snapshot, guests, arrivals }
  })

  if (checked.data.status === 'checked_in') {
    const snap = readSnapshot()
    const tableName =
      input.tableId && snap ? (snap.tables.find((t) => t.id === input.tableId)?.name ?? null) : null
    const cat = input.categoryId && snap ? snap.categories.find((c) => c.id === input.categoryId) : undefined
    const tier = input.tierId && snap ? snap.tiers.find((t) => t.id === input.tierId) : undefined
    void broadcastGuestCheckIn(input.eventId, {
      id: checked.data.arrivalId ?? `${created.data.id}:${Date.now()}`,
      guestId: created.data.id,
      name: fullName({ title: input.title?.trim() || null, name: input.name.trim() }),
      tableName,
      isVip: Boolean(cat?.isVip) || Boolean(tier?.isPriority),
    })
  }

  return created
}

/* -------------------------------- Penempatan kursi -------------------------------- */

export interface SeatEntry {
  chairId: string
  slotIndex: number
  seatedState?: SeatedState
}

/** Tempatkan tamu ke sejumlah dudukan; konflik ditegakkan database. */
export async function assignGuestSeats(
  guestId: string,
  entries: SeatEntry[],
  tableId: string | null,
  opts?: { releaseGuest?: boolean },
): Promise<ActionResult<{ chairIds: string[] }>> {
  const { data, error } = await getSupabase().rpc('apply_seat_assignments', {
    p_guest_id: guestId,
    p_entries: entries.map((e) => ({
      chair_id: e.chairId,
      slot_index: e.slotIndex,
      seated_state: e.seatedState ?? 'untracked',
    })),
    p_table_id: tableId,
    p_release_guest: opts?.releaseGuest ?? true,
  })
  if (error) return fail(error)
  return done({ chairIds: ((data as Record<string, unknown>).chair_ids as string[]) ?? [] })
}

/** Menukar dudukan dua tamu sekaligus (dipakai fitur tukar tempat). */
export async function swapGuestSeats(
  a: { guestId: string; entries: SeatEntry[] },
  b: { guestId: string; entries: SeatEntry[] },
): Promise<ActionResult> {
  const { error } = await getSupabase().rpc('swap_guest_seats', {
    p_guest_a: a.guestId,
    p_entries_a: a.entries.map((e) => ({
      chair_id: e.chairId,
      slot_index: e.slotIndex,
      seated_state: e.seatedState ?? 'untracked',
    })),
    p_guest_b: b.guestId,
    p_entries_b: b.entries.map((e) => ({
      chair_id: e.chairId,
      slot_index: e.slotIndex,
      seated_state: e.seatedState ?? 'untracked',
    })),
  })
  return error ? fail(error) : done(undefined)
}

export async function releaseGuestSeats(guestId: string): Promise<ActionResult> {
  const supabase = getSupabase()
  const { error } = await supabase.from('chair_occupancy').delete().eq('guest_id', guestId)
  if (error) return fail(error)
  const { error: tableError } = await supabase.from('guests').update({ table_id: null }).eq('id', guestId)
  return tableError ? fail(tableError) : done(undefined)
}

export async function setChairSeatedState(
  chairId: string,
  state: SeatedState,
  slotIndex?: number | null,
): Promise<ActionResult> {
  const { error } = await getSupabase().rpc('set_seated_state', {
    p_chair_id: chairId,
    p_state: state,
    p_slot_index: slotIndex ?? null,
  })
  return error ? fail(error) : doneLive(undefined)
}

/* --------------------------------- Meja & kursi --------------------------------- */

export interface NewTableRow {
  eventId: string
  roomId: string | null
  name: string
  capacity: number
  shape: TableShape
  x: number
  y: number
  width: number
  height: number
  rotation?: number
}

export async function createTablesBatch(
  rows: NewTableRow[],
): Promise<ActionResult<{ ids: string[] }>> {
  if (rows.length === 0) return { ok: true, data: { ids: [] } }
  const { data, error } = await getSupabase()
    .from('seat_tables')
    .insert(
      rows.map((r) => ({
        event_id: r.eventId,
        room_id: r.roomId,
        name: r.name.trim(),
        capacity: Math.max(0, Math.round(r.capacity)),
        shape: r.shape,
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        rotation: r.rotation ?? 0,
      })),
    )
    .select('id')
  if (error) return fail(error)
  return { ok: true, data: { ids: (data ?? []).map((r) => String(r.id)) } }
}

export async function createTable(input: {
  eventId: string
  roomId: string | null
  name: string
  capacity: number
  shape: TableShape
  x: number
  y: number
  width: number
  height: number
  rotation?: number
  chairIds?: string[]
}): Promise<ActionResult<{ id: string }>> {
  const { data, error } = await getSupabase()
    .from('seat_tables')
    .insert({
      event_id: input.eventId,
      room_id: input.roomId,
      name: input.name.trim(),
      capacity: Math.max(0, Math.round(input.capacity)),
      shape: input.shape,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      rotation: input.rotation ?? 0,
    })
    .select('id')
    .single()
  if (error) return fail(error)

  if (input.chairIds?.length) {
    const { error: attachError } = await getSupabase()
      .from('chairs')
      .update({ table_id: String(data.id), room_id: input.roomId })
      .in('id', input.chairIds)
    if (attachError) return fail(attachError)
  }
  return { ok: true, data: { id: String(data.id) } }
}

export async function updateTable(
  tableId: string,
  patch: Partial<{
    name: string
    capacity: number
    shape: TableShape
    roomId: string | null
    x: number
    y: number
    width: number
    height: number
    rotation: number
    locked: boolean
  }>,
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.name !== undefined) body.name = patch.name.trim()
  if (patch.capacity !== undefined) body.capacity = Math.max(0, Math.round(patch.capacity))
  if (patch.shape !== undefined) body.shape = patch.shape
  if (patch.roomId !== undefined) body.room_id = patch.roomId
  if (patch.x !== undefined) body.x = patch.x
  if (patch.y !== undefined) body.y = patch.y
  if (patch.width !== undefined) body.width = patch.width
  if (patch.height !== undefined) body.height = patch.height
  if (patch.rotation !== undefined) body.rotation = patch.rotation
  if (patch.locked !== undefined) body.locked = patch.locked
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('seat_tables').update(body).eq('id', tableId)
  return error ? fail(error) : done(undefined)
}

export async function deleteTable(tableId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('seat_tables').delete().eq('id', tableId)
  return error ? fail(error) : done(undefined)
}

export interface NewChairRow {
  eventId: string
  roomId: string | null
  tableId: string | null
  label: string
  kind: ChairKind
  seatCount: number
  x: number
  y: number
  width: number
  height: number
  rotation?: number
}

function buildOptimisticChair(row: NewChairRow, id: string, now: string): Chair {
  const seatCount = Math.max(1, Math.round(row.seatCount))
  return {
    id,
    eventId: row.eventId,
    roomId: row.roomId ?? null,
    tableId: row.tableId ?? null,
    label: row.label,
    kind: row.kind,
    seatCount,
    x: row.x,
    y: row.y,
    width: row.width,
    height: row.height,
    rotation: row.rotation ?? 0,
    locked: false,
    createdAt: now,
    updatedAt: now,
    slots: Array.from({ length: seatCount }, () => ({
      guestId: null,
      seatedState: 'untracked' as const,
    })),
    guestId: null,
    seatedState: 'untracked' as const,
  }
}

export async function createChairs(
  rows: NewChairRow[],
  opts?: { optimistic?: boolean },
): Promise<ActionResult<{ ids: string[] }>> {
  if (rows.length === 0) return { ok: true, data: { ids: [] } }
  const now = new Date().toISOString()
  const tempIds = opts?.optimistic
    ? rows.map((_, i) => `optimis-chair-${Date.now()}-${Math.random().toString(36).slice(2, 7)}-${i}`)
    : []
  const tempIdSet = new Set(tempIds)

  if (opts?.optimistic && tempIds.length > 0) {
    // Tampilkan kursi di kanvas seketika sebelum permintaan jaringan selesai.
    optimisticPatch((snapshot) => ({
      ...snapshot,
      chairs: [...snapshot.chairs, ...rows.map((r, i) => buildOptimisticChair(r, tempIds[i], now))],
    }))
  }

  const { data, error } = await getSupabase()
    .from('chairs')
    .insert(
      rows.map((r) => ({
        event_id: r.eventId,
        room_id: r.roomId,
        table_id: r.tableId,
        label: r.label,
        kind: r.kind,
        seat_count: Math.max(1, Math.round(r.seatCount)),
        x: r.x,
        y: r.y,
        width: r.width,
        height: r.height,
        rotation: r.rotation ?? 0,
      })),
    )
    .select('id')
  if (error) {
    if (opts?.optimistic && tempIdSet.size > 0) {
      optimisticPatch((snapshot) => ({
        ...snapshot,
        chairs: snapshot.chairs.filter((c) => !tempIdSet.has(c.id)),
      }))
    }
    return fail(error)
  }

  const ids = (data ?? []).map((r) => String(r.id))
  if (opts?.optimistic && ids.length > 0) {
    // Rekonsiliasi ID sementara (`optimis-`) ke ID asli dari server, tanpa duplikasi bila Realtime lebih dulu tiba.
    optimisticPatch((snapshot) => {
      const realIdSet = new Set(snapshot.chairs.filter((c) => !tempIdSet.has(c.id)).map((c) => c.id))
      const tempToReal = new Map<string, string>()
      ids.forEach((id, i) => {
        if (tempIds[i]) tempToReal.set(tempIds[i], id)
      })
      const nextChairs = snapshot.chairs
        .map((c) => {
          const realId = tempToReal.get(c.id)
          if (!realId) return c
          if (realIdSet.has(realId)) return null
          realIdSet.add(realId)
          return { ...c, id: realId }
        })
        .filter((c): c is Chair => Boolean(c))
      ids.forEach((id, i) => {
        const row = rows[i]
        if (!row || realIdSet.has(id)) return
        realIdSet.add(id)
        nextChairs.push(buildOptimisticChair(row, id, now))
      })
      return { ...snapshot, chairs: nextChairs }
    })
  }
  return { ok: true, data: { ids } }
}

export async function updateChair(
  chairId: string,
  patch: Partial<{
    label: string
    tableId: string | null
    roomId: string | null
    seatCount: number
    kind: ChairKind
    x: number
    y: number
    width: number
    height: number
    rotation: number
    locked: boolean
  }>,
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.label !== undefined) body.label = patch.label
  if (patch.tableId !== undefined) body.table_id = patch.tableId
  if (patch.roomId !== undefined) body.room_id = patch.roomId
  if (patch.seatCount !== undefined) body.seat_count = Math.max(1, Math.min(12, Math.round(patch.seatCount)))
  if (patch.kind !== undefined) body.kind = patch.kind
  if (patch.x !== undefined) body.x = patch.x
  if (patch.y !== undefined) body.y = patch.y
  if (patch.width !== undefined) body.width = patch.width
  if (patch.height !== undefined) body.height = patch.height
  if (patch.rotation !== undefined) body.rotation = patch.rotation
  if (patch.locked !== undefined) body.locked = patch.locked
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('chairs').update(body).eq('id', chairId)
  return error ? fail(error) : done(undefined)
}

export async function updateChairsBulk(chairIds: string[], patch: { locked?: boolean; tableId?: string | null }): Promise<ActionResult> {
  if (chairIds.length === 0) return { ok: true, data: undefined }
  const body: Record<string, unknown> = {}
  if (patch.locked !== undefined) body.locked = patch.locked
  if (patch.tableId !== undefined) body.table_id = patch.tableId
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('chairs').update(body).in('id', chairIds)
  return error ? fail(error) : done(undefined)
}

export async function deleteChair(chairId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('chairs').delete().eq('id', chairId)
  return error ? fail(error) : done(undefined)
}

export async function deleteChairs(chairIds: string[]): Promise<ActionResult> {
  if (chairIds.length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('chairs').delete().in('id', chairIds)
  return error ? fail(error) : done(undefined)
}

export interface CanvasLayoutRestoreTarget {
  tables: SeatTable[]
  chairs: Chair[]
  blocks: FloorBlock[]
  guests: { id: string; chairIds: string[]; tableId: string | null }[]
}

function seatingSignature(chairIds: string[], tableId: string | null): string {
  return `${tableId ?? ''}:${[...chairIds].sort().join(',')}`
}

/**
 * Pulihkan denah ke potret Undo/Redo: buat ulang meja/kursi/blok yang terhapus,
 * hapus yang baru ditambah, samakan geometri & metadata, lalu dudukan tamu.
 *
 * `baseline` wajib dipakai saat UI sudah ditambal optimistis (undo hapus): kalau
 * hanya `readSnapshot()`, baris yang baru dipulihkan dianggap sudah ada di server
 * dan INSERT tidak pernah dikirim — lalu resync beberapa detik kemudian menghapusnya.
 */
export async function applyCanvasLayoutRestore(
  target: CanvasLayoutRestoreTarget,
  opts?: {
    baseline?: Pick<EventSnapshot, 'tables' | 'chairs' | 'blocks'>
  },
): Promise<ActionResult> {
  const snap = readSnapshot()
  if (!snap) return { ok: false, code: 'NO_SNAPSHOT', message: 'Data acara belum siap.' }
  const tenantId = snap.event.tenantId
  const supabase = getSupabase()
  const baseline = opts?.baseline ?? snap

  const curTableIds = new Set(baseline.tables.map((t) => t.id))
  const tgtTableIds = new Set(target.tables.map((t) => t.id))
  const curChairIds = new Set(baseline.chairs.map((c) => c.id))
  const tgtChairIds = new Set(target.chairs.map((c) => c.id))
  const curBlockIds = new Set(baseline.blocks.map((b) => b.id))
  const tgtBlockIds = new Set(target.blocks.map((b) => b.id))

  for (const t of snap.tables) {
    if (tgtTableIds.has(t.id) || isOptimisticId(t.id)) continue
    const res = await deleteTable(t.id)
    if (!res.ok) return res
  }

  for (const c of snap.chairs) {
    if (tgtChairIds.has(c.id) || isOptimisticId(c.id)) continue
    const res = await deleteChair(c.id)
    if (!res.ok) return res
  }

  for (const b of snap.blocks) {
    if (tgtBlockIds.has(b.id) || isOptimisticId(b.id)) continue
    const res = await deleteBlock(b.id)
    if (!res.ok) return res
  }

  for (const t of target.tables) {
    if (isOptimisticId(t.id)) continue
    if (!curTableIds.has(t.id)) {
      const { error } = await supabase.from('seat_tables').insert({
        id: t.id,
        tenant_id: tenantId,
        event_id: t.eventId,
        room_id: t.roomId,
        name: t.name.trim(),
        capacity: Math.max(0, Math.round(t.capacity)),
        shape: t.shape,
        x: t.x,
        y: t.y,
        width: t.width,
        height: t.height,
        rotation: t.rotation,
        locked: t.locked,
      })
      if (error) return fail(error)
    } else {
      const res = await updateTable(t.id, {
        name: t.name,
        capacity: t.capacity,
        shape: t.shape,
        roomId: t.roomId,
        x: t.x,
        y: t.y,
        width: t.width,
        height: t.height,
        rotation: t.rotation,
        locked: t.locked,
      })
      if (!res.ok) return res
    }
  }

  for (const c of target.chairs) {
    if (isOptimisticId(c.id)) continue
    if (!curChairIds.has(c.id)) {
      const { error } = await supabase.from('chairs').insert({
        id: c.id,
        tenant_id: tenantId,
        event_id: c.eventId,
        room_id: c.roomId,
        table_id: c.tableId,
        label: c.label,
        kind: c.kind,
        seat_count: Math.max(1, Math.round(c.seatCount)),
        x: c.x,
        y: c.y,
        width: c.width,
        height: c.height,
        rotation: c.rotation,
        locked: c.locked,
      })
      if (error) return fail(error)
    } else {
      const res = await updateChair(c.id, {
        label: c.label,
        tableId: c.tableId,
        roomId: c.roomId,
        seatCount: c.seatCount,
        kind: c.kind,
        x: c.x,
        y: c.y,
        width: c.width,
        height: c.height,
        rotation: c.rotation,
        locked: c.locked,
      })
      if (!res.ok) return res
    }
  }

  for (const b of target.blocks) {
    if (isOptimisticId(b.id)) continue
    if (!curBlockIds.has(b.id)) {
      const { error } = await supabase.from('floor_blocks').insert({
        id: b.id,
        tenant_id: tenantId,
        event_id: b.eventId,
        room_id: b.roomId,
        label: b.label.trim() || (b.elementType === 'fasilitas' ? 'Fasilitas' : 'Area'),
        element_type: b.elementType,
        kind: b.kind,
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        rotation: b.rotation,
        locked: b.locked,
      })
      if (error) return fail(error)
    } else {
      const res = await updateBlock(b.id, {
        label: b.label,
        elementType: b.elementType,
        kind: b.kind,
        x: b.x,
        y: b.y,
        width: b.width,
        height: b.height,
        rotation: b.rotation,
        locked: b.locked,
      })
      if (!res.ok) return res
    }
  }

  const tgtGuestById = new Map(target.guests.map((g) => [g.id, g]))
  for (const g of snap.guests) {
    const tg = tgtGuestById.get(g.id)
    if (!tg) continue
    if (seatingSignature(g.chairIds, g.tableId) === seatingSignature(tg.chairIds, tg.tableId)) continue

    const entries: SeatEntry[] = []
    for (const chair of target.chairs) {
      chair.slots.forEach((slot, slotIndex) => {
        if (slot.guestId === g.id) {
          entries.push({ chairId: chair.id, slotIndex, seatedState: slot.seatedState })
        }
      })
    }

    if (entries.length === 0) {
      const res = await releaseGuestSeats(g.id)
      if (!res.ok) return res
    } else {
      const res = await assignGuestSeats(g.id, entries, tg.tableId, { releaseGuest: true })
      if (!res.ok) return res
    }
  }

  return done(undefined)
}

/**
 * Simpan batch perubahan geometri Denah dalam SATU panggilan agar seret-lepas
 * dan undo/redo tidak membanjiri database.
 */
export interface GeometryPatch {
  tables?: { id: string; x: number; y: number; width: number; height: number; rotation: number }[]
  chairs?: { id: string; x: number; y: number; width: number; height: number; rotation: number; label?: string }[]
  blocks?: {
    id: string
    x: number
    y: number
    width: number
    height: number
    rotation: number
    label?: string
    kind?: FloorBlockKind
  }[]
}

export async function applyGeometry(patch: GeometryPatch): Promise<ActionResult> {
  // Buang baris sementara hasil tambalan optimistis: id-nya belum ada di server
  // dan satu id tidak valid menggagalkan seluruh batch (uuid cast di Postgres).
  const real = <T extends { id: string }>(list: T[] | undefined): T[] =>
    (list ?? []).filter((item) => !isOptimisticId(item.id))
  const entities = [
    ...real(patch.tables).map((t) => ({ ...t, kind: 'table' as const })),
    ...real(patch.chairs).map((c) => ({ ...c, kind: 'chair' as const })),
    ...real(patch.blocks).map((b) => ({ ...b, kind: 'block' as const, block_kind: b.kind })),
  ]
  if (entities.length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().rpc('apply_geometry', { p_entities: entities })
  return error ? fail(error) : done(undefined)
}

/* ------------------------------- Denah: ruangan & blok ------------------------------- */

export async function addRoom(eventId: string, name: string): Promise<ActionResult<{ id: string }>> {
  const sortOrder = await nextSortOrder('rooms', eventId)
  const { data, error } = await getSupabase()
    .from('rooms')
    .insert({ event_id: eventId, name: name.trim(), sort_order: sortOrder })
    .select('id')
    .single()
  if (error) return fail(error)
  return done({ id: String(data.id) })
}

export async function renameRoom(roomId: string, name: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('rooms').update({ name: name.trim() }).eq('id', roomId)
  return error ? fail(error) : done(undefined)
}

export async function deleteRoom(roomId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('rooms').delete().eq('id', roomId)
  return error ? fail(error) : done(undefined)
}

export async function addBlock(input: {
  eventId: string
  roomId: string | null
  label: string
  elementType: FloorElementType
  kind: FloorBlockKind
  x: number
  y: number
  width: number
  height: number
  rotation?: number
}): Promise<ActionResult<{ id: string }>> {
  const { data, error } = await getSupabase()
    .from('floor_blocks')
    .insert({
      event_id: input.eventId,
      room_id: input.roomId,
      label: input.label.trim() || (input.elementType === 'fasilitas' ? 'Fasilitas' : 'Area'),
      element_type: input.elementType,
      kind: input.kind,
      x: input.x,
      y: input.y,
      width: input.width,
      height: input.height,
      rotation: input.rotation ?? 0,
    })
    .select('id')
    .single()
  if (error) return fail(error)
  return done({ id: String(data.id) })
}

export async function updateBlock(
  blockId: string,
  patch: Partial<{
    label: string
    elementType: FloorElementType
    kind: FloorBlockKind
    x: number
    y: number
    width: number
    height: number
    rotation: number
    locked: boolean
  }>,
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.label !== undefined) body.label = patch.label
  if (patch.elementType !== undefined) body.element_type = patch.elementType
  if (patch.kind !== undefined) body.kind = patch.kind
  if (patch.x !== undefined) body.x = patch.x
  if (patch.y !== undefined) body.y = patch.y
  if (patch.width !== undefined) body.width = patch.width
  if (patch.height !== undefined) body.height = patch.height
  if (patch.rotation !== undefined) body.rotation = patch.rotation
  if (patch.locked !== undefined) body.locked = patch.locked
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const { error } = await getSupabase().from('floor_blocks').update(body).eq('id', blockId)
  return error ? fail(error) : done(undefined)
}

export async function deleteBlock(blockId: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('floor_blocks').delete().eq('id', blockId)
  return error ? fail(error) : done(undefined)
}

/* -------------------------------------- Rundown -------------------------------------- */

export async function saveRundownItem(
  eventId: string,
  input: RundownInput,
  id?: string,
): Promise<ActionResult<{ id: string }>> {
  const body = {
    event_id: eventId,
    start_time: input.startTime || '18:00',
    end_time: input.endTime ?? '',
    title: input.title.trim(),
    pic: (input.pic ?? '').trim(),
    location: (input.location ?? '').trim(),
    role_target: (input.roleTarget ?? 'semua') as RundownRoleTarget,
    notes: (input.notes ?? '').trim(),
    status: (input.status ?? 'belum') as RundownStatus,
    is_important: Boolean(input.isImportant),
  }
  const supabase = getSupabase()
  if (id) {
    const { error } = await supabase.from('rundown_items').update(body).eq('id', id)
    return error ? fail(error) : done({ id })
  }
  const sortOrder = await nextSortOrder('rundown_items', eventId)
  const { data, error } = await supabase
    .from('rundown_items')
    .insert({ ...body, sort_order: sortOrder })
    .select('id')
    .single()
  if (error) return fail(error)
  return done({ id: String(data.id) })
}

/**
 * Memulai satu sesi sebagai "berlangsung" otomatis menyelesaikan sesi lain,
 * sehingga hanya ada satu sesi aktif untuk seluruh tim.
 */
export async function setRundownStatus(
  eventId: string,
  id: string,
  status: RundownStatus,
  exclusive = true,
): Promise<ActionResult> {
  const supabase = getSupabase()
  if (status === 'berlangsung' && exclusive) {
    const { error } = await supabase
      .from('rundown_items')
      .update({ status: 'selesai' })
      .eq('event_id', eventId)
      .eq('status', 'berlangsung')
      .neq('id', id)
    if (error) return fail(error)
  }
  const { error } = await supabase.from('rundown_items').update({ status }).eq('id', id)
  return error ? fail(error) : done(undefined)
}

export async function resetRundownStatuses(eventId: string): Promise<ActionResult> {
  const { error } = await getSupabase()
    .from('rundown_items')
    .update({ status: 'belum' })
    .eq('event_id', eventId)
    .neq('status', 'belum')
  return error ? fail(error) : done(undefined)
}

export async function deleteRundownItem(id: string): Promise<ActionResult> {
  const { error } = await getSupabase().from('rundown_items').delete().eq('id', id)
  return error ? fail(error) : done(undefined)
}

export async function reorderRundownItems(ordered: { id: string; sortOrder: number }[]): Promise<ActionResult> {
  if (ordered.length === 0) {
    return { ok: false, code: 'NOOP', message: 'Urutan tidak berubah.' }
  }

  const orderById = new Map(ordered.map((o) => [o.id, o.sortOrder]))
  patchSnapshot((snapshot) => ({
    ...snapshot,
    rundown: snapshot.rundown.map((it) =>
      orderById.has(it.id) ? { ...it, sortOrder: orderById.get(it.id)! } : it,
    ),
  }))

  const supabase = getSupabase()
  const results = await Promise.all(
    ordered.map((item) => supabase.from('rundown_items').update({ sort_order: item.sortOrder }).eq('id', item.id)),
  )
  const failed = results.find((r) => r.error)
  if (failed?.error) {
    requestResync()
    return fail(failed.error)
  }
  return done(undefined)
}

/* ---------------------------------------- Staf ---------------------------------------- */

export async function addStaffMember(input: {
  eventId: string
  name: string
  role: 'registration' | 'usher'
  pin: string
  /** Usher Utama: satu-satunya usher yang boleh mengubah tata letak denah. */
  isLeadUsher?: boolean
}): Promise<ActionResult<{ id: string }>> {
  const trimmedName = input.name.trim()
  const isLead = input.role === 'usher' && Boolean(input.isLeadUsher)
  const { data, error } = await getSupabase().rpc('create_staff_member', {
    p_event_id: input.eventId,
    p_name: trimmedName,
    p_role: input.role,
    p_pin: input.pin,
    p_is_lead_usher: isLead,
  })
  if (error) return fail(error)
  const createdId = String((data as Record<string, unknown>).id)
  const createdMember: StaffMember = {
    id: createdId,
    eventId: input.eventId,
    name: trimmedName,
    role: input.role,
    active: true,
    isLeadUsher: isLead,
    pinDisplay: input.pin,
    createdAt: new Date().toISOString(),
  }
  optimisticPatch((snapshot) => {
    if (snapshot.event.id !== input.eventId) return snapshot
    const withoutDup = snapshot.staff.filter((s) => s.id !== createdId)
    const base = isLead ? withoutDup.map((s) => (s.isLeadUsher ? { ...s, isLeadUsher: false } : s)) : withoutDup
    return {
      ...snapshot,
      staff: [...base, createdMember].sort((a, b) => a.name.localeCompare(b.name, 'id')),
    }
  })
  requestResync()
  return done({ id: createdId })
}

export async function resetStaffPin(staffId: string, pin: string): Promise<ActionResult> {
  const { error } = await getSupabase().rpc('reset_staff_pin', { p_staff_id: staffId, p_pin: pin })
  if (error) return fail(error)
  optimisticPatch((snapshot) => ({
    ...snapshot,
    staff: snapshot.staff.map((s) => (s.id === staffId ? { ...s, pinDisplay: pin } : s)),
  }))
  return done(undefined)
}

export async function removeStaffMember(staffId: string): Promise<ActionResult> {
  const optimistic = optimisticPatch((snapshot) => {
    const next = snapshot.staff.filter((s) => s.id !== staffId)
    return next.length === snapshot.staff.length ? snapshot : { ...snapshot, staff: next }
  })
  const { error } = await getSupabase().rpc('delete_staff_member', { p_staff_id: staffId })
  if (error) {
    optimistic.undo()
    return fail(error)
  }
  requestResync()
  return done(undefined)
}

export async function updateStaffMember(
  staffId: string,
  patch: { name?: string; role?: 'registration' | 'usher'; active?: boolean; isLeadUsher?: boolean },
): Promise<ActionResult> {
  const body: Record<string, unknown> = {}
  if (patch.name !== undefined) body.name = patch.name.trim()
  if (patch.role !== undefined) body.role = patch.role
  if (patch.active !== undefined) body.active = patch.active
  if (patch.isLeadUsher !== undefined) body.is_lead_usher = patch.isLeadUsher
  if (Object.keys(body).length === 0) return { ok: true, data: undefined }
  const optimistic = optimisticPatch((snapshot) => ({
    ...snapshot,
    staff: snapshot.staff
      .map((s) => {
        if (s.id === staffId) {
          return {
            ...s,
            ...(patch.name !== undefined ? { name: patch.name.trim() } : {}),
            ...(patch.role !== undefined ? { role: patch.role } : {}),
            ...(patch.active !== undefined ? { active: patch.active } : {}),
            ...(patch.isLeadUsher !== undefined ? { isLeadUsher: patch.isLeadUsher } : {}),
          }
        }
        return patch.isLeadUsher && s.isLeadUsher ? { ...s, isLeadUsher: false } : s
      })
      .sort((a, b) => a.name.localeCompare(b.name, 'id')),
  }))
  const { error } = await getSupabase().from('staff_members').update(body).eq('id', staffId)
  if (error) {
    optimistic.undo()
    return fail(error)
  }
  requestResync()
  return done(undefined)
}

/* ----------------------------------- Log aktivitas ----------------------------------- */

export async function writeAudit(input: {
  eventId: string
  action: string
  targetType: string
  targetId?: string | null
  summary: string
  tenantId: string
}): Promise<void> {
  // Aktor selalu diisi server melalui trigger; klien tidak boleh memalsukannya.
  await getSupabase().from('audit_logs').insert({
    event_id: input.eventId,
    tenant_id: input.tenantId,
    action: input.action,
    target_type: input.targetType,
    target_id: input.targetId ?? null,
    summary: input.summary,
  })
}
