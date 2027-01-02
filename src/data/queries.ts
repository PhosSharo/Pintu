/**
 * Pemetaan baris Postgres (snake_case) ke tipe aplikasi (camelCase), sekaligus
 * pemuatan satu potret lengkap keadaan acara.
 */
import { getSupabase } from '../lib/supabase'
import {
  mapInvitationConfig,
  mapInvitationVideoMode,
  mapWelcomeBackdropUrls,
} from './invitationMappers'
import type {
  Arrival,
  AuditLogEntry,
  Chair,
  ChairOccupancy,
  EventRecord,
  FloorBlock,
  Guest,
  GuestCategory,
  GuestTier,
  MediaRetentionPolicy,
  Room,
  RundownItem,
  RsvpStatus,
  SeatTable,
  SeatedState,
  StaffMember,
  WaInviteStatus,
} from './types'
import {
  clampRetentionDays,
  clampWarningDays,
  DEFAULT_MEDIA_RETENTION_POLICY,
} from '../lib/mediaRetention'
import {
  resolveEventEntitlements,
  resolveEventPackagePreset,
} from '../lib/entitlements'
import { normalizeGuestSessionScope } from '../lib/guestSession'

export { mapInvitationConfig, mapInvitationVideoMode, mapWelcomeBackdropUrls }

type Raw = Record<string, unknown>

/** Batas baris bawaan PostgREST / Supabase per permintaan; semua tabel besar dipaginasi per halaman ini. */
export const SUPABASE_PAGE_SIZE = 1000
const MAX_PAGINATION_PAGES = 100

export interface PageQueryResult<T> {
  data: T[] | null
  error: { message: string } | null
}

/**
 * Muat seluruh baris tabel melampaui batas 1.000 baris Supabase lewat loop
 * `.range(from, to)` hingga tuntas.
 *
 * Pemanggil wajib menyertakan `.order(..., tieBreaker)` deterministik (mis.
 * `.order('id')`) agar tidak ada baris terlewat di batas halaman; deduplikasi
 * berdasarkan `id` juga menjaga konsistensi bila ada walk-in masuk di tengah muat.
 */
export async function fetchAllPages<T extends Record<string, unknown>>(
  fetchPage: (from: number, to: number) => PromiseLike<PageQueryResult<T>>,
  opts?: { pageSize?: number; maxPages?: number },
): Promise<T[]> {
  const pageSize = Math.max(1, Math.round(opts?.pageSize ?? SUPABASE_PAGE_SIZE))
  const maxPages = Math.max(1, Math.round(opts?.maxPages ?? MAX_PAGINATION_PAGES))

  const rows: T[] = []
  const seenIds = new Set<string>()
  let from = 0

  for (let page = 0; page < maxPages; page++) {
    const to = from + pageSize - 1
    const { data, error } = await fetchPage(from, to)
    if (error) throw new Error(error.message)

    const chunk = data ?? []
    if (chunk.length === 0) break

    for (const item of chunk) {
      const id = item.id != null ? String(item.id) : null
      if (id !== null) {
        if (seenIds.has(id)) continue
        seenIds.add(id)
      }
      rows.push(item)
    }

    if (chunk.length < pageSize) break
    from += chunk.length
  }

  return rows
}

const num = (v: unknown, fallback = 0): number =>
  typeof v === 'number' ? v : Number(v ?? fallback) || fallback

const str = (v: unknown, fallback = ''): string => (typeof v === 'string' ? v : fallback)

const mapStringArrayOrNull = (raw: unknown): string[] | null => {
  if (!Array.isArray(raw)) return null
  const items = raw
    .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
    .map((item) => item.trim())
  return items.length > 0 ? items : null
}

const mapNullableInt = (raw: unknown): number | null => {
  if (raw === null || raw === undefined || raw === '') return null
  const n = Number(raw)
  return Number.isFinite(n) ? Math.round(n) : null
}

const mapRsvpStatus = (v: unknown): RsvpStatus =>
  v === 'attending' || v === 'declined' ? v : 'pending'

export const mapWaInviteStatus = (status: unknown, waSentAt: unknown): WaInviteStatus => {
  if (
    status === 'unsent' ||
    status === 'sent_manual' ||
    status === 'queued' ||
    status === 'sent_blast' ||
    status === 'failed'
  ) {
    return status
  }
  return waSentAt ? 'sent_manual' : 'unsent'
}

export const mapWelcomeSlideshowSeconds = (raw: unknown): number => {
  const parsed = num(raw, 8)
  if (!Number.isFinite(parsed)) return 8
  return Math.max(3, Math.min(60, Math.round(parsed)))
}

export const mapEvent = (r: Raw): EventRecord => {
  const entitlements = resolveEventEntitlements({
    package_preset: r.package_preset,
    entitlements: r.entitlements,
  })
  const packagePreset = resolveEventPackagePreset({
    package_preset: r.package_preset,
    entitlements,
  })

  return {
  id: String(r.id),
  tenantId: String(r.tenant_id),
  name: str(r.name),
  date: (r.date as string | null) ?? null,
  slug: typeof r.slug === 'string' && r.slug.trim() ? r.slug.trim() : null,
  portalSlug: typeof r.portal_slug === 'string' && r.portal_slug.trim() ? r.portal_slug.trim() : null,
  eventCode: typeof r.event_code === 'string' && r.event_code.trim() ? r.event_code.trim().toUpperCase() : null,
  type: r.type === 'acara_umum' ? 'acara_umum' : 'pernikahan',
  status: r.status === 'arsip' ? 'arsip' : 'aktif',
  packagePreset,
  entitlements,
  moduleFlags: {
    invitation: Boolean((r.module_flags as Raw | null)?.invitation),
    album: Boolean((r.module_flags as Raw | null)?.album),
    tips: Boolean((r.module_flags as Raw | null)?.tips),
  },
  invitationTemplate:
    typeof r.invitation_template === 'string' && r.invitation_template.trim()
      ? r.invitation_template.trim()
      : 'ivory-editorial',
  allowedInvitationTemplates: mapStringArrayOrNull(r.allowed_invitation_templates),
  maxInvitationPhotos: mapNullableInt(r.max_invitation_photos),
  maxAlbumPhotos: mapNullableInt(r.max_album_photos),
  invitationVideoMode: mapInvitationVideoMode(r.invitation_video_mode),
  invitationConfig: mapInvitationConfig(r.invitation_config),
  waInviteTemplate:
    typeof r.wa_invite_template === 'string' && r.wa_invite_template.trim()
      ? r.wa_invite_template
      : null,
  waBlastQuota: Math.max(0, num(r.wa_blast_quota, 0)),
  waBlastUsed: Math.max(0, num(r.wa_blast_used, 0)),
  welcomeBackdropUrls: mapWelcomeBackdropUrls(r.welcome_backdrop_urls),
  welcomeSlideshowSeconds: mapWelcomeSlideshowSeconds(r.welcome_slideshow_seconds),
  seatedTrackingEnabled: Boolean(r.seated_tracking_enabled),
  retentionDays: mapNullableInt(r.retention_days),
  expiresAt: typeof r.expires_at === 'string' && r.expires_at.trim() ? r.expires_at.trim() : null,
  expiresAtManual: Boolean(r.expires_at_manual),
  isDemo: Boolean(r.is_demo),
  mediaPurgedAt:
    typeof r.media_purged_at === 'string' && r.media_purged_at.trim()
      ? r.media_purged_at.trim()
      : null,
  couplePhone:
    typeof r.couple_phone === 'string' && r.couple_phone.trim()
      ? r.couple_phone.trim()
      : null,
  coupleUserId:
    typeof r.couple_user_id === 'string' && r.couple_user_id.trim()
      ? r.couple_user_id.trim()
      : null,
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
  }
}

export const mapCategory = (r: Raw): GuestCategory => ({
  id: String(r.id),
  eventId: String(r.event_id),
  name: str(r.name),
  color: str(r.color, '#2F6F55'),
  sortOrder: num(r.sort_order),
  isVip: Boolean(r.is_vip),
})

export const mapTier = (r: Raw): GuestTier => ({
  id: String(r.id),
  eventId: String(r.event_id),
  name: str(r.name),
  color: str(r.color, '#334155'),
  sortOrder: num(r.sort_order),
  isDefault: Boolean(r.is_default),
  isPriority: Boolean(r.is_priority),
})

export const mapRoom = (r: Raw): Room => ({
  id: String(r.id),
  eventId: String(r.event_id),
  name: str(r.name),
  sortOrder: num(r.sort_order),
})

export const mapTable = (r: Raw): SeatTable => ({
  id: String(r.id),
  eventId: String(r.event_id),
  roomId: (r.room_id as string | null) ?? null,
  name: str(r.name),
  capacity: num(r.capacity),
  shape: r.shape === 'rect' || r.shape === 'long' ? r.shape : 'round',
  x: num(r.x),
  y: num(r.y),
  width: num(r.width, 108),
  height: num(r.height, 108),
  rotation: num(r.rotation),
  locked: Boolean(r.locked),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
})

export const mapBlock = (r: Raw): FloorBlock => ({
  id: String(r.id),
  eventId: String(r.event_id),
  roomId: (r.room_id as string | null) ?? null,
  label: str(r.label),
  elementType: r.element_type === 'fasilitas' ? 'fasilitas' : 'area',
  kind: (r.kind as FloorBlock['kind']) ?? 'label',
  x: num(r.x),
  y: num(r.y),
  width: num(r.width, 200),
  height: num(r.height, 64),
  rotation: num(r.rotation),
  locked: Boolean(r.locked),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
})

export const mapOccupancy = (r: Raw): ChairOccupancy => ({
  id: String(r.id),
  eventId: String(r.event_id),
  chairId: String(r.chair_id),
  slotIndex: num(r.slot_index),
  guestId: String(r.guest_id),
  seatedState:
    r.seated_state === 'duduk' || r.seated_state === 'sedang_pergi' ? r.seated_state : 'untracked',
  seatedUpdatedAt: (r.seated_updated_at as string | null) ?? null,
})

/**
 * Kelompokkan `chair_occupancy` menurut kursi. Satu kursi hanya boleh melihat
 * dudukannya sendiri — inilah invarian yang menjaga setiap kursi menampilkan
 * tamu yang benar (termasuk kursi panjang dengan beberapa dudukan).
 */
export function indexOccupancyByChair(occupancy: ChairOccupancy[]): Map<string, ChairOccupancy[]> {
  const byChair = new Map<string, ChairOccupancy[]>()
  for (const occ of occupancy) {
    const list = byChair.get(occ.chairId)
    if (list) list.push(occ)
    else byChair.set(occ.chairId, [occ])
  }
  return byChair
}

export const mapChair = (r: Raw, occupancy: ChairOccupancy[]): Chair => {
  // Pelindung: hanya terima dudukan yang benar-benar milik kursi ini.
  const chairId = String(r.id)
  occupancy = occupancy.filter((o) => o.chairId === chairId)
  const seatCount = Math.max(1, num(r.seat_count, 1))
  const slots: { guestId: string | null; seatedState: SeatedState; seatedUpdatedAt?: string }[] = Array.from(
    { length: seatCount },
    () => ({ guestId: null, seatedState: 'untracked', seatedUpdatedAt: undefined }),
  )
  for (const o of occupancy) {
    if (o.slotIndex < seatCount) {
      slots[o.slotIndex] = {
        guestId: o.guestId,
        seatedState: o.seatedState,
        seatedUpdatedAt: o.seatedUpdatedAt ?? undefined,
      }
    }
  }
  const firstFilled = slots.find((slot) => Boolean(slot.guestId))
  return {
    id: String(r.id),
    eventId: String(r.event_id),
    roomId: (r.room_id as string | null) ?? null,
    tableId: (r.table_id as string | null) ?? null,
    label: str(r.label),
    kind: r.kind === 'sofa' ? 'sofa' : 'single',
    seatCount,
    guestId: firstFilled?.guestId ?? null,
    seatedState: firstFilled?.seatedState ?? 'untracked',
    seatedUpdatedAt: firstFilled?.seatedUpdatedAt,
    x: num(r.x),
    y: num(r.y),
    width: num(r.width, 28),
    height: num(r.height, 28),
    rotation: num(r.rotation),
    locked: Boolean(r.locked),
    createdAt: String(r.created_at),
    updatedAt: String(r.updated_at),
    slots,
  }
}

export const mapArrival = (r: Raw): Arrival => ({
  id: String(r.id),
  eventId: String(r.event_id),
  guestId: String(r.guest_id),
  peopleArrived: num(r.people_arrived, 1),
  arrivedAt: String(r.arrived_at),
  createdByName: str(r.created_by_name),
})

export const mapRundown = (r: Raw): RundownItem => ({
  id: String(r.id),
  eventId: String(r.event_id),
  startTime: str(r.start_time, '18:00'),
  endTime: str(r.end_time),
  title: str(r.title),
  pic: str(r.pic),
  location: str(r.location),
  roleTarget:
    r.role_target === 'registration' || r.role_target === 'usher' ? r.role_target : 'semua',
  notes: str(r.notes),
  status: r.status === 'berlangsung' || r.status === 'selesai' ? r.status : 'belum',
  isImportant: Boolean(r.is_important),
  sortOrder: num(r.sort_order),
  createdAt: String(r.created_at),
  updatedAt: String(r.updated_at),
})

export const mapStaff = (r: Raw): StaffMember => ({
  id: String(r.id),
  eventId: String(r.event_id),
  name: str(r.name),
  role: r.role === 'usher' ? 'usher' : 'registration',
  active: Boolean(r.active),
  isLeadUsher: Boolean(r.is_lead_usher),
  pinDisplay: typeof r.pin_display === 'string' && r.pin_display.trim() ? r.pin_display.trim() : null,
  createdAt: String(r.created_at),
})

export const mapAuditLog = (r: Raw): AuditLogEntry => ({
  id: String(r.id),
  eventId: String(r.event_id),
  actorId: (r.actor_id as string | null) ?? null,
  actorName: str(r.actor_name),
  actorRole: str(r.actor_role),
  action: str(r.action),
  targetType: str(r.target_type, 'system'),
  targetId: (r.target_id as string | null) ?? null,
  summary: str(r.summary),
  createdAt: String(r.created_at),
})

/** Gabungkan baris tamu dengan dudukan kursinya, warna kategorinya, dan tipenya. */
export const buildGuests = (
  rows: Raw[],
  occupancy: ChairOccupancy[],
  chairById: Map<string, Chair>,
  categoryById: Map<string, GuestCategory>,
  tierById: Map<string, GuestTier> = new Map(),
): Guest[] => {
  const byGuest = new Map<string, ChairOccupancy[]>()
  for (const occ of occupancy) {
    const list = byGuest.get(occ.guestId)
    if (list) list.push(occ)
    else byGuest.set(occ.guestId, [occ])
  }

  const labelOf = (o: ChairOccupancy) => chairById.get(o.chairId)?.label ?? ''

  return rows.map((r) => {
    const mine = (byGuest.get(String(r.id)) ?? []).slice().sort((a, b) => labelOf(a).localeCompare(labelOf(b), 'id', { numeric: true }))
    const chairIds = Array.from(new Set(mine.map((o) => o.chairId)))
    const seatedState = mine.some((o) => o.seatedState === 'duduk')
      ? ('duduk' as const)
      : mine.some((o) => o.seatedState === 'sedang_pergi')
        ? ('sedang_pergi' as const)
        : ('untracked' as const)
    const category = r.category_id ? categoryById.get(String(r.category_id)) : undefined
    const tier = r.tier_id ? tierById.get(String(r.tier_id)) : undefined
    return {
      id: String(r.id),
      eventId: String(r.event_id),
      title: (r.title as string | null) ?? null,
      name: str(r.name),
      peopleInvited: Math.max(1, num(r.people_invited, 1)),
      categoryId: (r.category_id as string | null) ?? null,
      category: category?.name,
      categoryColor: category?.color,
      tierId: (r.tier_id as string | null) ?? null,
      tier: tier?.name,
      tierColor: tier?.color,
      tierIsPriority: Boolean(tier?.isPriority),
      tableId: (r.table_id as string | null) ?? null,
      areaId: (r.area_id as string | null) ?? null,
      isVip: Boolean(category?.isVip) || Boolean(tier?.isPriority),
      attendanceStatus:
        r.attendance_status === 'hadir' || r.attendance_status === 'tidak_hadir'
          ? r.attendance_status
          : ('belum_hadir' as const),
      note: str(r.note),
      isWalkIn: Boolean(r.is_walk_in),
      inviteToken: str(r.invite_token, ''),
      phoneWa: typeof r.phone_wa === 'string' && r.phone_wa.trim() ? r.phone_wa.trim() : null,
      sessionScope: normalizeGuestSessionScope(r.session_scope),
      waInviteStatus: mapWaInviteStatus(r.wa_invite_status, r.wa_sent_at),
      waSentAt: (r.wa_sent_at as string | null) ?? null,
      rsvpStatus: mapRsvpStatus(r.rsvp_status),
      rsvpPax: r.rsvp_pax == null ? null : Math.max(1, num(r.rsvp_pax, 1)),
      rsvpNote: typeof r.rsvp_note === 'string' && r.rsvp_note.trim() ? r.rsvp_note.trim() : null,
      rsvpAt: (r.rsvp_at as string | null) ?? null,
      souvenirClaimed: Boolean(r.souvenir_claimed),
      giftNote: typeof r.gift_note === 'string' && r.gift_note.trim() ? r.gift_note.trim() : null,
      checkedInAt:
        typeof r.checked_in_at === 'string' && r.checked_in_at.trim()
          ? r.checked_in_at.trim()
          : null,
      createdAt: String(r.created_at),
      updatedAt: String(r.updated_at),
      chairIds,
      seatedState,
    } satisfies Guest
  })
}

export interface EventSnapshot {
  event: EventRecord
  categories: GuestCategory[]
  tiers: GuestTier[]
  rooms: Room[]
  tables: SeatTable[]
  chairs: Chair[]
  blocks: FloorBlock[]
  guests: Guest[]
  arrivals: Arrival[]
  rundown: RundownItem[]
  occupancy: ChairOccupancy[]
  staff: StaffMember[]
  auditLogs: AuditLogEntry[]
}

/**
 * Muat seluruh keadaan satu acara. Dipakai saat layar dibuka pertama kali dan
 * setiap kali perangkat tersambung kembali, sehingga tidak ada tablet yang
 * bekerja di atas data basi.
 */
export async function fetchEventSnapshot(
  eventId: string,
  opts?: { includeStaff?: boolean; includeAudit?: boolean },
): Promise<EventSnapshot> {
  const supabase = getSupabase()

  const [
    eventRes,
    categoriesRes,
    tiersRes,
    roomsRes,
    blocksRes,
    rundownRes,
    tableRows,
    chairRows,
    guestRows,
    arrivalRows,
    occupancyRows,
  ] = await Promise.all([
    supabase.from('events').select('*').eq('id', eventId).single(),
    supabase.from('guest_categories').select('*').eq('event_id', eventId).order('sort_order'),
    supabase.from('guest_tiers').select('*').eq('event_id', eventId).order('sort_order'),
    supabase.from('rooms').select('*').eq('event_id', eventId).order('sort_order'),
    supabase.from('floor_blocks').select('*').eq('event_id', eventId),
    supabase.from('rundown_items').select('*').eq('event_id', eventId).order('sort_order'),
    // Tabel berukuran besar (ballroom 1.500+ tamu, 100+ meja, 1.500+ kursi & kedatangan)
    // dipaginasi per 1.000 baris agar walk-in atau kursi melampaui baris #1.000 tidak pernah terpotong.
    fetchAllPages<Raw>((from, to) =>
      supabase
        .from('seat_tables')
        .select('*')
        .eq('event_id', eventId)
        .order('id', { ascending: true })
        .range(from, to),
    ),
    fetchAllPages<Raw>((from, to) =>
      supabase
        .from('chairs')
        .select('*')
        .eq('event_id', eventId)
        .order('id', { ascending: true })
        .range(from, to),
    ),
    fetchAllPages<Raw>((from, to) =>
      supabase
        .from('guests')
        .select('*')
        .eq('event_id', eventId)
        .order('name', { ascending: true })
        .order('id', { ascending: true })
        .range(from, to),
    ),
    fetchAllPages<Raw>((from, to) =>
      supabase
        .from('arrivals')
        .select('*')
        .eq('event_id', eventId)
        .order('arrived_at', { ascending: false })
        .order('id', { ascending: false })
        .range(from, to),
    ),
    fetchAllPages<Raw>((from, to) =>
      supabase
        .from('chair_occupancy')
        .select('*')
        .eq('event_id', eventId)
        .order('id', { ascending: true })
        .range(from, to),
    ),
  ])

  const failed = [eventRes, categoriesRes, tiersRes, roomsRes, blocksRes, rundownRes].find((res) => res.error)
  if (failed?.error) throw new Error(failed.error.message)

  const occupancy = occupancyRows.map(mapOccupancy)
  const categories = (categoriesRes.data ?? []).map(mapCategory)
  const categoryById = new Map(categories.map((c) => [c.id, c]))
  const tiers = (tiersRes.data ?? []).map(mapTier)
  const tierById = new Map(tiers.map((t) => [t.id, t]))
  // Dudukan diindeks per kursi. Sebelumnya SELURUH acara diberikan ke setiap
  // kursi, sehingga `mapChair` menimpa dudukan #0 dengan tamu mana pun yang
  // kebetulan terakhir — itu penyebab semua kursi tampak milik satu keluarga.
  const occupancyByChair = indexOccupancyByChair(occupancy)
  const chairs = chairRows.map((r) => mapChair(r, occupancyByChair.get(String(r.id)) ?? []))
  const chairById = new Map(chairs.map((c) => [c.id, c]))

  let staff: StaffMember[] = []
  let auditLogs: AuditLogEntry[] = []
  if (opts?.includeStaff) {
    const res = await supabase.from('staff_members').select('*').eq('event_id', eventId).order('name')
    if (!res.error) staff = (res.data ?? []).map(mapStaff)
  }
  if (opts?.includeAudit) {
    const res = await supabase
      .from('audit_logs')
      .select('*')
      .eq('event_id', eventId)
      .order('created_at', { ascending: false })
      .limit(200)
    if (!res.error) auditLogs = (res.data ?? []).map(mapAuditLog)
  }

  return {
    event: mapEvent(eventRes.data as Raw),
    categories,
    tiers,
    rooms: (roomsRes.data ?? []).map(mapRoom),
    tables: tableRows.map(mapTable),
    chairs,
    blocks: (blocksRes.data ?? []).map(mapBlock),
    guests: buildGuests(guestRows, occupancy, chairById, categoryById, tierById),
    arrivals: arrivalRows.map(mapArrival),
    rundown: (rundownRes.data ?? []).map(mapRundown),
    occupancy,
    staff,
    auditLogs,
  }
}

export interface StaffRoleCounts {
  registration: number
  usher: number
}

/**
 * Membaca kebijakan retensi media global (`default_retention_days`, `retention_warning_days`)
 * dari `platform_settings` untuk perhitungan banner peringatan masa tenggang di Panel Admin & Portal Pengantin.
 * Jatuh ke nilai bawaan aman (120 / 15 hari) jika migrasi belum diterapkan.
 */
export async function fetchMediaRetentionPolicy(): Promise<MediaRetentionPolicy> {
  try {
    const supabase = getSupabase()
    const { data, error } = await supabase
      .from('platform_settings')
      .select('default_retention_days, retention_warning_days, updated_at')
      .eq('key', 'media_retention')
      .maybeSingle()

    if (!error && data) {
      const row = data as Raw
      return {
        defaultRetentionDays: clampRetentionDays(Number(row.default_retention_days)),
        retentionWarningDays: clampWarningDays(Number(row.retention_warning_days)),
        updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
      }
    }

    const rpcRes = await supabase.rpc('get_media_retention_policy')
    if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
      const row = rpcRes.data as Raw
      return {
        defaultRetentionDays: clampRetentionDays(Number(row.default_retention_days)),
        retentionWarningDays: clampWarningDays(Number(row.retention_warning_days)),
        updatedAt: typeof row.updated_at === 'string' ? row.updated_at : null,
      }
    }
  } catch {
    /* fallback aman ke default 120 / 15 hari */
  }
  return { ...DEFAULT_MEDIA_RETENTION_POLICY }
}

/**
 * Ambil jumlah staf aktif per peran untuk acara tertentu (aman dipanggil dari
 * layar PIN sebelum login karena tidak mengembalikan nama maupun hash PIN).
 */
export async function fetchEventStaffCounts(eventId: string): Promise<StaffRoleCounts | null> {
  const { data, error } = await getSupabase().rpc('event_staff_counts', { p_event_id: eventId })
  if (error || !data || typeof data !== 'object') return null
  const row = data as Record<string, unknown>
  return {
    registration: Math.max(0, Number(row.registration ?? 0) || 0),
    usher: Math.max(0, Number(row.usher ?? 0) || 0),
  }
}
