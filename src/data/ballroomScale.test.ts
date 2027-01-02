/**
 * Simulasi & benchmark skala ballroom pernikahan 1.500 tamu + 100 meja + 6 tablet + 1 Layar Sapa.
 *
 * Memverifikasi 5 area ketahanan NERO:
 * 1. Paginasi melampaui batas 1.000 baris Supabase (termasuk walk-in #1.001–#1.500).
 * 2. Tambalan Realtime 1 baris tanpa badai refetch penuh, check-in idempoten, & UI optimistis bedah.
 * 3. Pra-agregasi Denah 100+ meja / 1.500 tamu & isolasi re-render 1 meja per check-in.
 * 4. Pencarian Meja Regis berbasis kunci prakomputasi + batas 50 baris + batas ~10 fps QR scanner.
 */
import { afterEach, describe, expect, it, vi } from 'vitest'
import { fetchAllPages, fetchEventSnapshot, SUPABASE_PAGE_SIZE, type EventSnapshot } from './queries'
import { applyRealtimeChange } from './realtime-patch'
import { registerSnapshotBridge } from './cache'
import { registerDataRefresher } from './refresh'
import { checkIn } from './actions'
import { checkInGuest } from './mutations'
import { aggregateFloorTableStats } from '../features/floorplan/tableMetrics'
import {
  MEJA_REGIS_MAX_VISIBLE_ROWS,
  buildGuestSearchIndex,
  computeStats,
  computeTableLoads,
  matchesPreparedGuestQuery,
  prepareGuestSearchQuery,
} from '../lib/guests'
import { QR_DECODE_INTERVAL_MS, QR_SCAN_MAX_FPS } from '../components/CameraQrScanner'
import { resolveEventEntitlements } from '../lib/entitlements'
import type { Arrival, Chair, ChairOccupancy, Guest, SeatTable } from './types'

const mockState = vi.hoisted(() => ({
  supabase: null as unknown,
  broadcastGuestCheckIn: vi.fn<(...args: unknown[]) => Promise<void>>(async () => undefined),
}))

vi.mock('../lib/supabase', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../lib/supabase')>()
  return {
    ...actual,
    isSupabaseConfigured: true,
    getSupabase: () => mockState.supabase,
  }
})

vi.mock('./wishes', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./wishes')>()
  return {
    ...actual,
    broadcastGuestCheckIn: (...args: Parameters<typeof actual.broadcastGuestCheckIn>) =>
      mockState.broadcastGuestCheckIn(...args),
  }
})

const EVENT_ID = 'ev-ballroom-1500'
const TENANT_ID = 'ten-nero'
const ROOM_ID = 'room-main'
const CAT_ID = 'cat-vip'
const TIER_ID = 'tier-reg'

function buildBallroomSnapshot(guestCount = 1500, tableCount = 100): EventSnapshot {
  const chairsPerTable = Math.ceil(guestCount / tableCount)
  const tables: SeatTable[] = []
  const chairs: Chair[] = []
  const guests: Guest[] = []
  const occupancy: ChairOccupancy[] = []

  for (let t = 0; t < tableCount; t++) {
    const tableId = `tbl-${String(t + 1).padStart(3, '0')}`
    tables.push({
      id: tableId,
      eventId: EVENT_ID,
      roomId: ROOM_ID,
      name: `Meja ${t + 1}`,
      capacity: chairsPerTable,
      shape: 'round',
      x: (t % 10) * 180,
      y: Math.floor(t / 10) * 180,
      width: 108,
      height: 108,
      rotation: 0,
      locked: false,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    })
  }

  for (let i = 0; i < guestCount; i++) {
    const num = i + 1
    const tableIdx = Math.floor(i / chairsPerTable) % tableCount
    const tableId = tables[tableIdx].id
    const chairId = `ch-${String(num).padStart(4, '0')}`
    const guestId = `g-${String(num).padStart(4, '0')}`
    const isWalkIn = num > 1000

    chairs.push({
      id: chairId,
      eventId: EVENT_ID,
      roomId: ROOM_ID,
      tableId,
      label: `M${tableIdx + 1}-K${(i % chairsPerTable) + 1}`,
      kind: 'single',
      seatCount: 1,
      locked: false,
      x: tables[tableIdx].x + 20,
      y: tables[tableIdx].y + 20,
      width: 28,
      height: 28,
      rotation: 0,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      slots: [{ guestId, seatedState: 'untracked' }],
      guestId,
      seatedState: 'untracked',
    })

    occupancy.push({
      id: `occ-${num}`,
      eventId: EVENT_ID,
      chairId,
      slotIndex: 0,
      guestId,
      seatedState: 'untracked',
      seatedUpdatedAt: null,
    })

    guests.push({
      id: guestId,
      eventId: EVENT_ID,
      title: num % 3 === 0 ? 'Bpk.' : num % 3 === 1 ? 'Ibu' : 'Dr.',
      name: isWalkIn ? `Tamu Walk-In ${num}` : `Tamu Undangan ${num}`,
      peopleInvited: 1,
      categoryId: CAT_ID,
      category: 'Keluarga',
      categoryColor: '#2F6F55',
      tierId: TIER_ID,
      tier: num <= 100 ? 'VIP' : 'Reguler',
      tierColor: '#334155',
      tierIsPriority: num <= 100,
      tableId,
      areaId: null,
      isVip: num <= 100,
      attendanceStatus: 'belum_hadir',
      note: '',
      isWalkIn,
      inviteToken: `TOK${String(num).padStart(5, '0')}`,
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
      checkedInAt: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
      chairIds: [chairId],
      seatedState: 'untracked',
    })
  }

  return {
    event: {
      id: EVENT_ID,
      tenantId: TENANT_ID,
      name: 'Grand Ballroom Wedding',
      date: '2027-01-02',
      slug: 'grand-ballroom',
      portalSlug: null,
      eventCode: 'NERO1500',
      type: 'pernikahan',
      status: 'aktif',
      packagePreset: 'full_suite',
      entitlements: resolveEventEntitlements({ package_preset: 'full_suite' }),
      moduleFlags: { invitation: true, album: true, tips: false },
      invitationTemplate: 'ivory-editorial',
      allowedInvitationTemplates: null,
      maxInvitationPhotos: null,
      maxAlbumPhotos: null,
      invitationVideoMode: null,
      invitationConfig: {},
      waInviteTemplate: null,
      waBlastQuota: 0,
      waBlastUsed: 0,
      welcomeBackdropUrls: [],
      welcomeSlideshowSeconds: 8,
      seatedTrackingEnabled: true,
      retentionDays: null,
      expiresAt: null,
      expiresAtManual: false,
      isDemo: false,
      mediaPurgedAt: null,
      couplePhone: null,
      coupleUserId: null,
      createdAt: '2026-12-01T00:00:00.000Z',
      updatedAt: '2026-12-01T00:00:00.000Z',
    },
    categories: [
      { id: CAT_ID, eventId: EVENT_ID, name: 'Keluarga', color: '#2F6F55', sortOrder: 0, isVip: false },
    ],
    tiers: [
      { id: TIER_ID, eventId: EVENT_ID, name: 'Reguler', color: '#334155', sortOrder: 0, isDefault: true, isPriority: false },
    ],
    rooms: [{ id: ROOM_ID, eventId: EVENT_ID, name: 'Grand Ballroom', sortOrder: 0 }],
    tables,
    chairs,
    blocks: [],
    guests,
    arrivals: [],
    rundown: [],
    occupancy,
    staff: [],
    auditLogs: [],
  }
}

function createPaginatedMockSupabase(tablesData: Record<string, Record<string, unknown>[]>) {
  const rangesCalled: Record<string, [number, number][]> = {}

  const makeBuilder = (
    table: string,
    initialRows: Record<string, unknown>[],
    orders: { col: string; ascending: boolean }[] = [],
  ) => {
    const applyOrders = () => {
      if (orders.length === 0) return initialRows
      return initialRows.slice().sort((a, b) => {
        for (const o of orders) {
          const av = String(a[o.col] ?? '')
          const bv = String(b[o.col] ?? '')
          if (av !== bv) return o.ascending ? (av < bv ? -1 : 1) : av > bv ? -1 : 1
        }
        return 0
      })
    }

    // Kembalikan Promise asli (bukan plain thenable) agar lolos lint unicorn/no-thenable
    const basePromise = Promise.resolve().then(() => ({
      data: applyOrders().slice(0, SUPABASE_PAGE_SIZE),
      error: null as { message: string } | null,
    }))

    return Object.assign(basePromise, {
      select: () => makeBuilder(table, initialRows, orders),
      eq: (col: string, val: unknown) =>
        makeBuilder(
          table,
          initialRows.filter((r) => r[col] === val),
          orders,
        ),
      order: (col: string, opts?: { ascending?: boolean }) =>
        makeBuilder(table, initialRows, [...orders, { col, ascending: opts?.ascending ?? true }]),
      single: async () => {
        const sorted = applyOrders()
        return { data: sorted[0] ?? null, error: sorted[0] ? null : { message: 'Not found' } }
      },
      range: async (from: number, to: number) => {
        ;(rangesCalled[table] ??= []).push([from, to])
        // Tiru batas ketat PostgREST max-rows = 1.000 per permintaan
        const cappedTo = Math.min(to, from + SUPABASE_PAGE_SIZE - 1)
        const sorted = applyOrders()
        return { data: sorted.slice(from, cappedTo + 1), error: null }
      },
    })
  }

  return {
    rangesCalled,
    client: {
      from: (table: string) => makeBuilder(table, (tablesData[table] ?? []).slice()),
    },
  }
}

afterEach(() => {
  mockState.supabase = null
  mockState.broadcastGuestCheckIn.mockClear()
  vi.useRealTimers()
})

describe('Area 1 — Paginasi Supabase melampaui batas 1.000 baris', () => {
  it('fetchAllPages memuat seluruh 1.500 tamu & walk-in #1.001–#1.500 tanpa terpotong dan mendeduplikasi batas halaman', async () => {
    const serverRows = Array.from({ length: 1500 }, (_, i) => ({
      id: `g-${i + 1}`,
      name: i >= 1000 ? `Walk-In ${i + 1}` : `Tamu ${i + 1}`,
    }))
    const calls: [number, number][] = []

    const all = await fetchAllPages(async (from, to) => {
      calls.push([from, to])
      // Simulasikan 1 baris bergeser di batas halaman (duplikat g-1000 muncul lagi di halaman 2)
      if (from === 1000) {
        return { data: [serverRows[999], ...serverRows.slice(1000, 1500)], error: null }
      }
      return { data: serverRows.slice(from, to + 1), error: null }
    })

    expect(calls).toEqual([
      [0, 999],
      [1000, 1999],
    ])
    expect(all).toHaveLength(1500)
    expect(all[0].id).toBe('g-1')
    expect(all[1499].id).toBe('g-1500')
    expect(all[1499].name).toBe('Walk-In 1500')
  })

  it('fetchAllPages berhenti bersih saat jumlah baris kelipatan tepat 1.000 (mis. 2.000 baris)', async () => {
    const serverRows = Array.from({ length: 2000 }, (_, i) => ({ id: `row-${i + 1}` }))
    let pageCalls = 0
    const all = await fetchAllPages(async (from, to) => {
      pageCalls++
      return { data: serverRows.slice(from, to + 1), error: null }
    })
    expect(pageCalls).toBe(3)
    expect(all).toHaveLength(2000)
  })

  it('fetchEventSnapshot memuat 1.500 tamu, 1.500 kursi, 1.500 dudukan, 1.200 kedatangan, dan 100 meja dengan batas server 1.000 baris', async () => {
    const tablesData: Record<string, Record<string, unknown>[]> = {
      events: [
        {
          id: EVENT_ID,
          tenant_id: TENANT_ID,
          name: 'Ballroom 1500',
          date: '2027-01-02',
          status: 'aktif',
          type: 'pernikahan',
          package_preset: 'full_suite',
          module_flags: { invitation: true, album: true, tips: false },
          created_at: '2026-12-01T00:00:00Z',
          updated_at: '2026-12-01T00:00:00Z',
        },
      ],
      guest_categories: [{ id: CAT_ID, event_id: EVENT_ID, name: 'Umum', color: '#2F6F55', sort_order: 0, is_vip: false }],
      guest_tiers: [{ id: TIER_ID, event_id: EVENT_ID, name: 'Reguler', color: '#334155', sort_order: 0, is_default: true, is_priority: false }],
      rooms: [{ id: ROOM_ID, event_id: EVENT_ID, name: 'Ballroom', sort_order: 0 }],
      floor_blocks: [],
      rundown_items: [],
      seat_tables: Array.from({ length: 100 }, (_, i) => ({
        id: `tbl-${String(i + 1).padStart(3, '0')}`,
        event_id: EVENT_ID,
        room_id: ROOM_ID,
        name: `Meja ${i + 1}`,
        capacity: 15,
        shape: 'round',
        x: 0,
        y: 0,
        width: 108,
        height: 108,
        rotation: 0,
        locked: false,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      })),
      chairs: Array.from({ length: 1500 }, (_, i) => ({
        id: `ch-${String(i + 1).padStart(4, '0')}`,
        event_id: EVENT_ID,
        room_id: ROOM_ID,
        table_id: `tbl-${String((i % 100) + 1).padStart(3, '0')}`,
        label: `K${i + 1}`,
        kind: 'single',
        seat_count: 1,
        x: 0,
        y: 0,
        width: 28,
        height: 28,
        rotation: 0,
        locked: false,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      })),
      guests: Array.from({ length: 1500 }, (_, i) => ({
        id: `g-${String(i + 1).padStart(4, '0')}`,
        event_id: EVENT_ID,
        title: null,
        name: i >= 1000 ? `Walk-In ${i + 1}` : `Tamu ${String(i + 1).padStart(4, '0')}`,
        people_invited: 1,
        category_id: CAT_ID,
        tier_id: TIER_ID,
        table_id: `tbl-${String((i % 100) + 1).padStart(3, '0')}`,
        area_id: null,
        attendance_status: i < 1200 ? 'hadir' : 'belum_hadir',
        note: '',
        is_walk_in: i >= 1000,
        invite_token: `T${i + 1}`,
        created_at: '2026-12-01T00:00:00Z',
        updated_at: '2026-12-01T00:00:00Z',
      })),
      chair_occupancy: Array.from({ length: 1500 }, (_, i) => ({
        id: `occ-${String(i + 1).padStart(4, '0')}`,
        event_id: EVENT_ID,
        chair_id: `ch-${String(i + 1).padStart(4, '0')}`,
        slot_index: 0,
        guest_id: `g-${String(i + 1).padStart(4, '0')}`,
        seated_state: 'untracked',
        seated_updated_at: null,
      })),
      arrivals: Array.from({ length: 1200 }, (_, i) => ({
        id: `arr-${String(i + 1).padStart(4, '0')}`,
        event_id: EVENT_ID,
        guest_id: `g-${String(i + 1).padStart(4, '0')}`,
        people_arrived: 1,
        arrived_at: new Date(Date.parse('2027-01-02T10:00:00Z') + i * 1000).toISOString(),
        created_by_name: 'Petugas 1',
      })),
    }

    const mock = createPaginatedMockSupabase(tablesData)
    mockState.supabase = mock.client

    const snap = await fetchEventSnapshot(EVENT_ID)
    expect(snap.guests).toHaveLength(1500)
    expect(snap.chairs).toHaveLength(1500)
    expect(snap.occupancy).toHaveLength(1500)
    expect(snap.arrivals).toHaveLength(1200)
    expect(snap.tables).toHaveLength(100)
    expect(snap.guests.some((g) => g.id === 'g-1500' && g.isWalkIn)).toBe(true)
    expect(mock.rangesCalled.guests).toEqual([
      [0, 999],
      [1000, 1999],
    ])
  })
})

describe('Area 2 — Realtime 1-baris, nol refetch storm, idempotensi check-in, & UI optimistis', () => {
  it('applyRealtimeChange menambal HANYA 1 baris tamu & 1 baris kedatangan tanpa menyentuh 1.499 tamu lain dan mengabaikan gema identik', () => {
    const snap = buildBallroomSnapshot(1500, 100)
    const targetIdx = 1233 // tamu #1234 (walk-in)
    const target = snap.guests[targetIdx]

    const patched = applyRealtimeChange(snap, {
      table: 'guests',
      eventType: 'UPDATE',
      old: {},
      new: {
        id: target.id,
        event_id: EVENT_ID,
        title: target.title,
        name: target.name,
        people_invited: target.peopleInvited,
        category_id: target.categoryId,
        tier_id: target.tierId,
        table_id: target.tableId,
        area_id: target.areaId,
        attendance_status: 'hadir',
        note: target.note,
        is_walk_in: target.isWalkIn,
        invite_token: target.inviteToken,
        phone_wa: target.phoneWa,
        session_scope: target.sessionScope,
        wa_invite_status: target.waInviteStatus,
        wa_sent_at: target.waSentAt,
        rsvp_status: target.rsvpStatus,
        rsvp_pax: target.rsvpPax,
        rsvp_note: target.rsvpNote,
        rsvp_at: target.rsvpAt,
        souvenir_claimed: target.souvenirClaimed,
        gift_note: target.giftNote,
        checked_in_at: '2027-01-02T11:00:00.000Z',
        created_at: target.createdAt,
        updated_at: '2027-01-02T11:00:00.000Z',
      },
    })

    expect(patched).not.toBeNull()
    expect(patched!.guests[targetIdx].attendanceStatus).toBe('hadir')
    expect(patched!.guests[targetIdx].chairIds).toBe(target.chairIds)
    // Seluruh 1.499 tamu lain & seluruh array lain mempertahankan referensi identik (nol re-render tidak perlu)
    let unchangedGuestRefs = 0
    for (let i = 0; i < snap.guests.length; i++) {
      if (i !== targetIdx && patched!.guests[i] === snap.guests[i]) unchangedGuestRefs++
    }
    expect(unchangedGuestRefs).toBe(1499)
    expect(patched!.chairs).toBe(snap.chairs)
    expect(patched!.tables).toBe(snap.tables)
    expect(patched!.occupancy).toBe(snap.occupancy)

    // Gema identik mengembalikan null (nol penyalinan array & nol re-render)
    const echo = applyRealtimeChange(patched!, {
      table: 'guests',
      eventType: 'UPDATE',
      old: {},
      new: {
        id: target.id,
        event_id: EVENT_ID,
        title: target.title,
        name: target.name,
        people_invited: target.peopleInvited,
        category_id: target.categoryId,
        tier_id: target.tierId,
        table_id: target.tableId,
        area_id: target.areaId,
        attendance_status: 'hadir',
        note: target.note,
        is_walk_in: target.isWalkIn,
        invite_token: target.inviteToken,
        phone_wa: target.phoneWa,
        session_scope: target.sessionScope,
        wa_invite_status: target.waInviteStatus,
        wa_sent_at: target.waSentAt,
        rsvp_status: target.rsvpStatus,
        rsvp_pax: target.rsvpPax,
        rsvp_note: target.rsvpNote,
        rsvp_at: target.rsvpAt,
        souvenir_claimed: target.souvenirClaimed,
        gift_note: target.giftNote,
        checked_in_at: '2027-01-02T11:00:00.000Z',
        created_at: target.createdAt,
        updated_at: '2027-01-02T11:00:00.000Z',
      },
    })
    expect(echo).toBeNull()

    // Benchmark 200 event Realtime (100 check-in × [guests UPDATE + arrivals INSERT]) pada 1.500 tamu
    let cur = patched!
    const t0 = performance.now()
    for (let k = 0; k < 100; k++) {
      const g = cur.guests[k]
      const ts = new Date(Date.parse('2027-01-02T11:05:00.000Z') + k * 1000).toISOString()
      cur =
        applyRealtimeChange(cur, {
          table: 'guests',
          eventType: 'UPDATE',
          old: {},
          new: {
            id: g.id,
            event_id: EVENT_ID,
            title: g.title,
            name: g.name,
            people_invited: g.peopleInvited,
            category_id: g.categoryId,
            tier_id: g.tierId,
            table_id: g.tableId,
            area_id: g.areaId,
            attendance_status: 'hadir',
            note: g.note,
            is_walk_in: g.isWalkIn,
            invite_token: g.inviteToken,
            created_at: g.createdAt,
            updated_at: ts,
            checked_in_at: ts,
          },
        }) ?? cur
      cur =
        applyRealtimeChange(cur, {
          table: 'arrivals',
          eventType: 'INSERT',
          old: {},
          new: {
            id: `arr-rt-${k}`,
            event_id: EVENT_ID,
            guest_id: g.id,
            people_arrived: 1,
            arrived_at: ts,
            created_by_name: 'Tablet 2',
          },
        }) ?? cur
    }
    const elapsedMs = performance.now() - t0
    expect(cur.arrivals).toHaveLength(100)
    expect(elapsedMs).toBeLessThan(250)
  })

  it('check-in berjalan optimistis 0ms, idempoten saat balapan 6 tablet, nol pemicu Layar Sapa ganda, dan nol full refetch', async () => {
    vi.useFakeTimers()
    let cachedSnap = buildBallroomSnapshot(1500, 100)
    const unregisterBridge = registerSnapshotBridge({
      read: () => cachedSnap,
      patch: (updater) => {
        cachedSnap = updater(cachedSnap)
      },
      invalidate: vi.fn(),
    })
    const refresherSpy = vi.fn()
    const unregisterRefresher = registerDataRefresher(refresherSpy)

    // Simulasi server Postgres first-write-wins dengan 1.500 tamu
    const serverArrivals = new Map<string, { id: string; confirmedAt: string; confirmedBy: string; people: number }>()
    let rpcCalls = 0
    let releaseFirstRpc!: () => void
    const firstRpcGate = new Promise<void>((resolve) => {
      releaseFirstRpc = resolve
    })

    mockState.supabase = {
      rpc: async (fn: string, args: { p_guest_id: string; p_people: number; p_add?: boolean }) => {
        if (fn !== 'check_in_guest') return { data: null, error: { message: 'unexpected rpc' } }
        rpcCalls++
        if (rpcCalls === 1) await firstRpcGate

        const existing = serverArrivals.get(args.p_guest_id)
        const guest = cachedSnap.guests.find((g) => g.id === args.p_guest_id)
        if (existing && !args.p_add) {
          return {
            data: {
              status: 'already_checked_in',
              guest_name: guest?.name ?? '',
              confirmed_at: existing.confirmedAt,
              confirmed_by: existing.confirmedBy,
              people: existing.people,
            },
            error: null,
          }
        }
        const created = {
          id: `arr-srv-${rpcCalls}`,
          confirmedAt: '2027-01-02T11:10:00.000Z',
          confirmedBy: 'Usher A',
          people: args.p_people,
        }
        serverArrivals.set(args.p_guest_id, created)
        return {
          data: {
            status: 'checked_in',
            arrival_id: created.id,
            guest_name: guest?.name ?? '',
            confirmed_at: created.confirmedAt,
            confirmed_by: created.confirmedBy,
            people: created.people,
          },
          error: null,
        }
      },
    }

    try {
      const targetGuest = cachedSnap.guests[1499] // Walk-in #1.500
      const otherGuest = cachedSnap.guests[10]

      // 1. Pindai #1 (Tablet 1): SEBELUM RPC selesai, UI lokal sudah optimistis "hadir" (0ms)
      const p1 = checkIn({ guests: cachedSnap.guests, arrivals: cachedSnap.arrivals }, targetGuest.id, 1, false)
      expect(cachedSnap.guests[1499].attendanceStatus).toBe('hadir')
      expect(cachedSnap.arrivals).toHaveLength(1)

      // 2. Pindai ganda paralel di tablet yang sama selagi RPC #1 in-flight -> dedup klien, tidak mengirim RPC #2!
      const p2 = checkInGuest(targetGuest.id, 1, false)

      // 3. Sementara RPC #1 berjalan, Realtime dari Tablet 2 menambal check-in untuk tamu lain (`otherGuest`)
      cachedSnap =
        applyRealtimeChange(cachedSnap, {
          table: 'guests',
          eventType: 'UPDATE',
          old: {},
          new: {
            id: otherGuest.id,
            event_id: EVENT_ID,
            title: otherGuest.title,
            name: otherGuest.name,
            people_invited: otherGuest.peopleInvited,
            category_id: otherGuest.categoryId,
            tier_id: otherGuest.tierId,
            table_id: otherGuest.tableId,
            area_id: otherGuest.areaId,
            attendance_status: 'hadir',
            note: '',
            is_walk_in: false,
            invite_token: otherGuest.inviteToken,
            created_at: otherGuest.createdAt,
            updated_at: '2027-01-02T11:10:01.000Z',
            checked_in_at: '2027-01-02T11:10:01.000Z',
          },
        }) ?? cachedSnap

      releaseFirstRpc()
      const [res1, res2] = await Promise.all([p1, p2])

      expect(rpcCalls).toBe(1)
      expect(res1.ok).toBe(true)
      expect(res1.status).toBe('checked_in')
      expect(res1.confirmedAt).toBe('2027-01-02T11:10:00.000Z')
      expect(res2.ok).toBe(true)
      if (res2.ok) {
        expect(res2.data.status).toBe('already_checked_in')
        expect(res2.data.confirmedAt).toBe('2027-01-02T11:10:00.000Z')
      }
      expect(mockState.broadcastGuestCheckIn).toHaveBeenCalledTimes(1)

      // 4. Tablet lain memindai ulang tamu yang sama -> server mengembalikan `already_checked_in` dengan jam asli,
      //    TIDAK memicu broadcast Layar Sapa ganda, dan TIDAK menghapus check-in `otherGuest` dari Tablet 2!
      const res3 = await checkIn({ guests: cachedSnap.guests, arrivals: cachedSnap.arrivals }, targetGuest.id, 1, false)
      expect(res3.ok).toBe(true)
      expect(res3.status).toBe('already_checked_in')
      expect(res3.conflict?.confirmedAt).toBe('2027-01-02T11:10:00.000Z')
      expect(mockState.broadcastGuestCheckIn).toHaveBeenCalledTimes(1)
      expect(cachedSnap.guests[10].attendanceStatus).toBe('hadir')
      expect(cachedSnap.guests[1499].attendanceStatus).toBe('hadir')
      // Tidak ada kedatangan duplikat untuk tamu #1.500
      expect(cachedSnap.arrivals.filter((a) => a.guestId === targetGuest.id)).toHaveLength(1)

      // 5. Pastikan tidak ada badai refetch penuh setelah jendela rekonsiliasi 2+ detik berlalu
      await vi.advanceTimersByTimeAsync(5000)
      expect(refresherSpy).not.toHaveBeenCalled()
    } finally {
      unregisterBridge()
      unregisterRefresher()
    }
  })

  it('kegagalan jaringan check-in hanya membatalkan tamu itu sendiri tanpa menghapus tambalan Realtime tamu lain', async () => {
    let cachedSnap = buildBallroomSnapshot(200, 20)
    const unregisterBridge = registerSnapshotBridge({
      read: () => cachedSnap,
      patch: (updater) => {
        cachedSnap = updater(cachedSnap)
      },
      invalidate: vi.fn(),
    })

    let rejectRpc!: () => void
    const gate = new Promise<void>((resolve) => {
      rejectRpc = resolve
    })
    mockState.supabase = {
      rpc: async () => {
        await gate
        return { data: null, error: { message: 'Network timeout', code: 'NETWORK' } }
      },
    }

    try {
      const failingGuest = cachedSnap.guests[0]
      const concurrentGuest = cachedSnap.guests[1]

      const pending = checkIn({ guests: cachedSnap.guests, arrivals: cachedSnap.arrivals }, failingGuest.id, 1, false)
      expect(cachedSnap.guests[0].attendanceStatus).toBe('hadir')

      // Realtime menambal tamu lain selagi permintaan pertama gagal
      cachedSnap =
        applyRealtimeChange(cachedSnap, {
          table: 'guests',
          eventType: 'UPDATE',
          old: {},
          new: {
            id: concurrentGuest.id,
            event_id: EVENT_ID,
            title: concurrentGuest.title,
            name: concurrentGuest.name,
            people_invited: 1,
            category_id: CAT_ID,
            tier_id: TIER_ID,
            table_id: concurrentGuest.tableId,
            area_id: null,
            attendance_status: 'hadir',
            note: '',
            is_walk_in: false,
            invite_token: concurrentGuest.inviteToken,
            created_at: concurrentGuest.createdAt,
            updated_at: '2027-01-02T11:12:00.000Z',
            checked_in_at: '2027-01-02T11:12:00.000Z',
          },
        }) ?? cachedSnap

      rejectRpc()
      const res = await pending
      expect(res.ok).toBe(false)
      expect(res.status).toBe('error')
      // Tamu yang gagal kembali belum_hadir, sementara tamu dari Realtime TETAP hadir!
      expect(cachedSnap.guests[0].attendanceStatus).toBe('belum_hadir')
      expect(cachedSnap.guests[1].attendanceStatus).toBe('hadir')
      expect(mockState.broadcastGuestCheckIn).not.toHaveBeenCalled()
    } finally {
      unregisterBridge()
    }
  })
})

describe('Area 3 — Denah 100 meja / 1.500 tamu: pra-agregasi O(N) & isolasi 1 meja per check-in', () => {
  it('pra-agregasi Map<tableId, stats> menghitung checkedIn/total cepat dan check-in hanya mengubah prop 1 dari 100 meja', () => {
    const snap = buildBallroomSnapshot(1500, 100)
    const guestById = new Map(snap.guests.map((g) => [g.id, g]))
    const statsBefore = computeStats(snap.guests, snap.arrivals)

    const t0 = performance.now()
    const before = aggregateFloorTableStats({
      tables: snap.tables,
      chairs: snap.chairs,
      allChairs: snap.chairs,
      guests: snap.guests,
      arrivedByGuest: statsBefore.arrivedByGuest,
      guestById,
    })
    const aggMs = performance.now() - t0
    expect(before.tableMetrics.size).toBe(100)
    expect(before.totalSeatUnits).toBe(1500)
    expect(before.occupiedSeatUnits).toBe(1500)
    expect(aggMs).toBeLessThan(100)

    // Benchmark computeTableLoads O(T + C + G) pada 100 meja & 1.500 kursi
    const tLoads0 = performance.now()
    const loads = computeTableLoads(snap.tables, snap.guests, snap.chairs)
    const loadsMs = performance.now() - tLoads0
    expect(loads).toHaveLength(100)
    expect(loads[0].people).toBe(15)
    expect(loadsMs).toBeLessThan(100)

    // Simulasikan 1 tamu check-in di Meja 42
    const targetTableId = 'tbl-042'
    const targetGuest = snap.guests.find((g) => g.tableId === targetTableId)!
    const arrival: Arrival = {
      id: 'arr-tbl-42',
      eventId: EVENT_ID,
      guestId: targetGuest.id,
      peopleArrived: 1,
      arrivedAt: '2027-01-02T11:20:00.000Z',
      createdByName: 'Usher 1',
    }
    const nextGuests = snap.guests.map((g) =>
      g.id === targetGuest.id ? { ...g, attendanceStatus: 'hadir' as const } : g,
    )
    const nextGuestById = new Map(nextGuests.map((g) => [g.id, g]))
    const statsAfter = computeStats(nextGuests, [arrival])
    const after = aggregateFloorTableStats({
      tables: snap.tables,
      chairs: snap.chairs,
      allChairs: snap.chairs,
      guests: nextGuests,
      arrivedByGuest: statsAfter.arrivedByGuest,
      guestById: nextGuestById,
    })

    // Bandingkan seluruh prop primitif yang dikirim ke React.memo(FloorTableNode):
    // HANYA 1 meja (tbl-042) yang berubah; 99 meja lain 100% identik sehingga dilewati React.memo!
    const changedTableIds: string[] = []
    for (const tbl of snap.tables) {
      const a = before.tableMetrics.get(tbl.id)!
      const b = after.tableMetrics.get(tbl.id)!
      const propsChanged =
        a.occupiedSeats !== b.occupiedSeats ||
        a.totalSeats !== b.totalSeats ||
        a.checkedIn !== b.checkedIn ||
        a.absentSeats !== b.absentSeats ||
        a.arrivedUnseatedCount !== b.arrivedUnseatedCount ||
        a.hasVip !== b.hasVip
      if (propsChanged) changedTableIds.push(tbl.id)
    }
    expect(changedTableIds).toEqual([targetTableId])
    expect(after.tableMetrics.get(targetTableId)?.checkedIn).toBe(1)
    expect(after.tableMetrics.get(targetTableId)?.total).toBe(15)
    expect(after.tableMetrics.get(targetTableId)?.arrivedUnseatedCount).toBe(1)
  })
})

describe('Area 4 — Pencarian Meja Regis 1.500 tamu (indeks prakomputasi + batas 50 baris) & QR scanner 10 fps', () => {
  it('indeks pencarian huruf-kecil menemukan walk-in #1.500, menghormati batas 50 baris, dan cepat pada 1.500 tamu', () => {
    const snap = buildBallroomSnapshot(1500, 100)
    const index = buildGuestSearchIndex(snap.guests)
    expect(index.size).toBe(1500)
    expect(MEJA_REGIS_MAX_VISIBLE_ROWS).toBe(50)

    // Kueri kosong/luas: 1.500 cocok, tampilan dibatasi top 50
    const broadPrepared = prepareGuestSearchQuery('tamu')
    const broadMatches = snap.guests.filter((g) => matchesPreparedGuestQuery(index.get(g.id)!, broadPrepared))
    expect(broadMatches).toHaveLength(1500)
    expect(broadMatches.slice(0, MEJA_REGIS_MAX_VISIBLE_ROWS)).toHaveLength(50)

    // Kueri spesifik menemukan walk-in #1.500 beserta toleransi titik gelar ("Bpk Walk-In 1500")
    const walkInPrepared = prepareGuestSearchQuery('bpk walk-in 1500')
    const walkInMatches = snap.guests.filter((g) => matchesPreparedGuestQuery(index.get(g.id)!, walkInPrepared))
    expect(walkInMatches.map((g) => g.id)).toEqual(['g-1500'])

    // Benchmark 100 ketukan pencarian melintasi 1.500 tamu
    const t0 = performance.now()
    for (let i = 0; i < 100; i++) {
      const q = prepareGuestSearchQuery(`undangan ${i + 1}`)
      let count = 0
      for (const g of snap.guests) {
        if (matchesPreparedGuestQuery(index.get(g.id)!, q)) count++
      }
      expect(count).toBeGreaterThan(0)
    }
    expect(performance.now() - t0).toBeLessThan(100)
  })

  it('konstanta pemindai QR membatasi dekode ke ~10 fps (interval 100ms)', () => {
    expect(QR_SCAN_MAX_FPS).toBe(10)
    expect(QR_DECODE_INTERVAL_MS).toBe(100)
  })
})
