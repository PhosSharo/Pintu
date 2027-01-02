/**
 * Pembungkus `useLiveQuery` yang membaca SATU potret acara dari cache server.
 * Semua layar berbagi data yang sama sehingga jumlah permintaan tetap kecil.
 */
import { useEffect, useMemo } from 'react'
import { keepPreviousData, useQuery } from '@tanstack/react-query'
import {
  fetchEventSnapshot,
  fetchEventStaffCounts,
  fetchMediaRetentionPolicy,
  type EventSnapshot,
  type StaffRoleCounts,
} from './queries'
import { DEFAULT_MEDIA_RETENTION_POLICY } from '../lib/mediaRetention'
import { useAdminEvent, usePairedDevice } from './device'
import { useAuth, useRole, useSession } from '../lib/session'
import { useConnection } from '../lib/connection'
import type {
  Arrival,
  AuditLogEntry,
  Chair,
  EventRecord,
  FloorBlock,
  Guest,
  GuestCategory,
  GuestTier,
  MediaRetentionPolicy,
  Room,
  RundownItem,
  SeatTable,
  StaffMember,
} from './types'

export const eventSnapshotKey = (eventId: string) => ['event', eventId, 'snapshot'] as const

/**
 * Acara yang sedang dibuka tablet ini.
 * - Staf tablet memakai `event_id` dari klaim sesi (tidak dapat diubah dari klien).
 * - Admin memakai acara yang dipasangkan ke perangkat.
 */
export function useEventId(): string | null {
  const session = useSession()
  const paired = usePairedDevice()
  const adminEvent = useAdminEvent()
  // Staf selalu terikat event dari klaim sesi; admin memilih acara di panelnya.
  return session?.eventId || adminEvent?.eventId || paired?.eventId || null
}

export interface SnapshotState {
  snapshot: EventSnapshot | undefined
  isLoading: boolean
  error: Error | null
  eventId: string | null
  /** Benar bila data terakhir diketahui basi (terputus) sehingga editan dijeda. */
  isStale: boolean
  refetch: () => Promise<unknown>
}

export function useEventSnapshot(opts?: { includeStaff?: boolean; includeAudit?: boolean }): SnapshotState {
  const eventId = useEventId()
  const { ready, session } = useAuth()
  const connection = useConnection()
  const includeStaff = Boolean(opts?.includeStaff)
  const includeAudit = Boolean(opts?.includeAudit)

  const query = useQuery({
    queryKey: [...eventSnapshotKey(eventId ?? 'none'), { s: includeStaff, a: includeAudit }],
    queryFn: () => fetchEventSnapshot(eventId as string, { includeStaff, includeAudit }),
    enabled: ready && Boolean(session) && Boolean(eventId),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    retry: 1,
  })

  // Setiap kali tersambung kembali, muat ulang potret lebih dulu sebelum editan
  // diizinkan lagi agar tidak ada tablet yang bekerja dengan data basi.
  useEffect(() => {
    if (!eventId || !session) return
    if (connection.reconnectSeq === 0) return
    void query.refetch()
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [connection.reconnectSeq])

  return {
    snapshot: query.data,
    isLoading: query.isPending && query.data === undefined,
    error: (query.error as Error | null) ?? null,
    eventId,
    isStale: connection.network === 'offline' || connection.realtime === 'disconnected',
    refetch: query.refetch,
  }
}

/** Hook data per jenis — bentuk yang dipakai layar, sama seperti sebelumnya. */
export function useEvent(): EventRecord | undefined {
  return useEventSnapshot().snapshot?.event
}

export function useCategories(): GuestCategory[] {
  return useEventSnapshot().snapshot?.categories ?? EMPTY
}

/** Tipe tamu (VIP/Reguler/Umum) sesuai urutan yang disusun admin. */
export function useTiers(): GuestTier[] {
  return useEventSnapshot().snapshot?.tiers ?? EMPTY
}

/** Tipe yang terpilih otomatis di formulir tamu & walk-in. */
export function useDefaultTierId(): string | null {
  const tiers = useTiers()
  return useMemo(
    () => tiers.find((t) => t.isDefault)?.id ?? tiers[0]?.id ?? null,
    [tiers],
  )
}

export function useRooms(): Room[] {
  return useEventSnapshot().snapshot?.rooms ?? EMPTY
}

const ID_NUMERIC_COLLATOR = new Intl.Collator('id', { numeric: true })
const ID_NAME_COLLATOR = new Intl.Collator('id')

export function useTables(): SeatTable[] {
  const snapshot = useEventSnapshot().snapshot
  return useMemo(
    () =>
      (snapshot?.tables ?? [])
        .slice()
        .sort((a, b) => ID_NUMERIC_COLLATOR.compare(a.name, b.name)),
    [snapshot?.tables],
  )
}

export function useChairs(): Chair[] {
  const snapshot = useEventSnapshot().snapshot
  return useMemo(
    () =>
      (snapshot?.chairs ?? [])
        .slice()
        .sort((a, b) => ID_NUMERIC_COLLATOR.compare(a.label, b.label)),
    [snapshot?.chairs],
  )
}

export function useGuests(): Guest[] {
  const snapshot = useEventSnapshot().snapshot
  return useMemo(
    () => (snapshot?.guests ?? []).slice().sort((a, b) => ID_NAME_COLLATOR.compare(a.name, b.name)),
    [snapshot?.guests],
  )
}

export function useArrivals(): Arrival[] {
  return useEventSnapshot().snapshot?.arrivals ?? EMPTY
}

export function useFloorBlocks(): FloorBlock[] {
  const snapshot = useEventSnapshot().snapshot
  return useMemo(
    () => (snapshot?.blocks ?? []).slice(),
    [snapshot?.blocks],
  )
}

export function useRundownItems(): RundownItem[] {
  const snapshot = useEventSnapshot().snapshot
  return useMemo(() => sortRundownItems(snapshot?.rundown ?? []), [snapshot?.rundown])
}

/**
 * Daftar staf & log audit hanya untuk admin. Staf tablet tidak pernah meminta
 * tabel ini supaya RLS tidak mengembalikan galat izin yang tidak perlu.
 */
export function useStaff(): StaffMember[] {
  const isAdmin = useRole() === 'customer_admin'
  return useEventSnapshot({ includeStaff: isAdmin }).snapshot?.staff ?? EMPTY
}

/**
 * Jumlah staf aktif per peran untuk acara aktif atau acara yang dipasangkan.
 * - Saat admin membuka panel: dihitung langsung dari potret `staff` (0ms setelah mutasi).
 * - Saat tablet terkunci / mode staf: dibaca lewat RPC `event_staff_counts`.
 */
export function useStaffCounts(eventIdOverride?: string | null): StaffRoleCounts | null {
  const activeEventId = useEventId()
  const targetEventId = eventIdOverride ?? activeEventId
  const isAdmin = useRole() === 'customer_admin'
  const { ready } = useAuth()
  const connection = useConnection()
  const adminSnapshot = useEventSnapshot({ includeStaff: isAdmin })

  const countsQuery = useQuery({
    queryKey: ['event', targetEventId ?? 'none', 'staff-counts'],
    queryFn: () => fetchEventStaffCounts(targetEventId as string),
    enabled:
      Boolean(targetEventId) &&
      connection.network !== 'offline' &&
      !(isAdmin && ready && adminSnapshot.snapshot !== undefined),
    placeholderData: keepPreviousData,
    staleTime: 15_000,
    retry: 1,
  })

  if (isAdmin && adminSnapshot.snapshot !== undefined && (!eventIdOverride || eventIdOverride === adminSnapshot.eventId)) {
    const staff = adminSnapshot.snapshot.staff
    return {
      registration: staff.filter((s) => s.role === 'registration' && s.active).length,
      usher: staff.filter((s) => s.role === 'usher' && s.active).length,
    }
  }

  return countsQuery.data ?? null
}

export function useAuditLogs(): AuditLogEntry[] {
  const isAdmin = useRole() === 'customer_admin'
  return useEventSnapshot({ includeAudit: isAdmin }).snapshot?.auditLogs ?? EMPTY
}

/** Kebijakan retensi media global untuk banner peringatan masa tenggang di Panel Admin. */
export function useMediaRetentionPolicy(): MediaRetentionPolicy {
  const { ready, session } = useAuth()
  const query = useQuery({
    queryKey: ['platform', 'media-retention-policy'],
    queryFn: fetchMediaRetentionPolicy,
    enabled: ready && Boolean(session),
    staleTime: 5 * 60_000,
    retry: 1,
  })
  return query.data ?? DEFAULT_MEDIA_RETENTION_POLICY
}

export function sortRundownItems(items: RundownItem[]): RundownItem[] {
  return items.slice().sort((a, b) => {
    if (a.sortOrder !== b.sortOrder) return a.sortOrder - b.sortOrder
    const timeCmp = a.startTime.localeCompare(b.startTime)
    if (timeCmp !== 0) return timeCmp
    return a.createdAt.localeCompare(b.createdAt)
  })
}

const EMPTY: never[] = []
