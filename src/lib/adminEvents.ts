/**
 * Daftar acara milik instansi admin + acara yang sedang dibuka di panel.
 *
 * Dipakai panel admin supaya setiap tab (Rundown, Catatan Aktivitas, Acara &
 * Perangkat, Kelola Acara) berbagi SATU sumber kebenaran yang sama.
 *
 * Anti-kedip (no CRUD refresh flicker):
 * - `loading` HANYA bernilai `true` pada muat awal sebelum data pertama tiba.
 * - Muat ulang latar belakang (`reload` / `requestResync`) memperbarui data
 *   secara diam-diam (`refreshing`) tanpa mengosongkan layar atau menampilkan
 *   skeleton lagi.
 * - `upsertEvent` menambal acara baru/perubahan di tempat secara sinkron.
 */
import { useCallback, useEffect, useSyncExternalStore } from 'react'
import { getSupabase } from './supabase'
import { mapEvent } from '../data/queries'
import { getAdminEvent, setAdminEvent, useAdminEvent } from '../data/device'
import { registerDataRefresher } from '../data/refresh'
import { useAuth } from './session'
import type { EventRecord } from '../data/types'

export interface TenantUsage {
  name?: string
  status?: string
  max_events?: number
  used_events?: number
  valid_until?: string | null
  expired?: boolean
  can_create_event?: boolean
}

export interface AdminEventsState {
  events: EventRecord[]
  usage: TenantUsage | null
  /** True hanya sebelum data pertama untuk user aktif selesai dimuat. */
  loading: boolean
  /** True saat penyegaran latar belakang berjalan (tidak boleh mengosongkan UI). */
  refreshing: boolean
  error: string | null
  reload: () => Promise<void>
  upsertEvent: (event: EventRecord) => void
  openEvent: (event: EventRecord | null) => Promise<void>
  selectedEventId: string | null
}

interface StoreSnapshot {
  events: EventRecord[]
  usage: TenantUsage | null
  loadedUserId: string | null
  fetching: boolean
  error: string | null
}

let store: StoreSnapshot = {
  events: [],
  usage: null,
  loadedUserId: null,
  fetching: false,
  error: null,
}

const listeners = new Set<() => void>()

function setStore(updater: (prev: StoreSnapshot) => StoreSnapshot): void {
  store = updater(store)
  for (const fn of listeners) fn()
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}

let inFlightUserId: string | null = null
let inFlightPromise: Promise<void> | null = null

async function fetchAdminEventsForUser(userId: string): Promise<void> {
  if (inFlightPromise && inFlightUserId === userId) {
    return inFlightPromise
  }

  inFlightUserId = userId
  setStore((prev) => (prev.fetching ? prev : { ...prev, fetching: true }))

  const work = (async () => {
    try {
      const supabase = getSupabase()
      const [eventsRes, usageRes] = await Promise.all([
        supabase.rpc('list_tenant_events'),
        supabase.rpc('my_tenant_usage'),
      ])

      const nextEvents: EventRecord[] | null = eventsRes.error
        ? null
        : (eventsRes.data ?? []).map((row: Record<string, unknown>) => mapEvent(row))

      setStore((prev) => ({
        events: nextEvents ?? prev.events,
        usage: !usageRes.error ? ((usageRes.data ?? null) as TenantUsage | null) : prev.usage,
        loadedUserId: userId,
        fetching: false,
        error: eventsRes.error ? eventsRes.error.message : null,
      }))

      if (nextEvents) {
        const cur = getAdminEvent()
        if (nextEvents.length > 0) {
          if (!cur || !nextEvents.some((e) => e.id === cur.eventId)) {
            const fallback = nextEvents.find((e) => e.status === 'aktif') ?? nextEvents[0]
            await setAdminEvent({
              tenantId: fallback.tenantId,
              eventId: fallback.id,
              eventName: fallback.name,
              eventCode: fallback.eventCode,
            })
          }
        } else if (cur) {
          await setAdminEvent(null)
        }
      }
    } catch (err) {
      setStore((prev) => ({
        ...prev,
        loadedUserId: userId,
        fetching: false,
        error: err instanceof Error ? err.message : 'Gagal memuat daftar acara.',
      }))
    } finally {
      if (inFlightUserId === userId) {
        inFlightUserId = null
        inFlightPromise = null
      }
    }
  })()

  inFlightPromise = work
  return work
}

function upsertEventInStore(event: EventRecord): void {
  setStore((prev) => {
    const exists = prev.events.some((e) => e.id === event.id)
    const nextEvents = exists
      ? prev.events.map((e) => (e.id === event.id ? event : e))
      : [event, ...prev.events]
    const activeCount = nextEvents.filter((e) => e.status === 'aktif').length
    const nextUsage = prev.usage
      ? {
          ...prev.usage,
          used_events: exists ? prev.usage.used_events : Math.max(prev.usage.used_events ?? 0, activeCount),
          can_create_event:
            prev.usage.max_events !== undefined
              ? activeCount < prev.usage.max_events && !prev.usage.expired
              : prev.usage.can_create_event,
        }
      : prev.usage
    return {
      ...prev,
      events: nextEvents,
      usage: nextUsage,
      error: null,
    }
  })
}

export function useAdminEvents(): AdminEventsState {
  const { session, claims } = useAuth()
  const isAdmin = Boolean(session && claims.role === 'customer_admin')
  const userId = isAdmin ? (session?.user?.id ?? null) : null
  const snap = useSyncExternalStore(subscribe, () => store, () => store)
  const selected = useAdminEvent()

  const reload = useCallback(async () => {
    if (!userId) return
    await fetchAdminEventsForUser(userId)
  }, [userId])

  useEffect(() => {
    if (!userId) return
    if (store.loadedUserId !== userId) {
      void fetchAdminEventsForUser(userId)
    }
    // Daftar acara & kuota ikut disegarkan diam-diam setelah mutasi tanpa
    // mengembalikan `loading` ke `true`.
    return registerDataRefresher(() => fetchAdminEventsForUser(userId))
  }, [userId])

  // Pastikan selalu ada acara yang terbuka begitu daftar tersedia.
  useEffect(() => {
    if (!userId || snap.events.length === 0) return
    if (selected && snap.events.some((e) => e.id === selected.eventId)) return
    const fallback = snap.events.find((e) => e.status === 'aktif') ?? snap.events[0]
    void setAdminEvent({
      tenantId: fallback.tenantId,
      eventId: fallback.id,
      eventName: fallback.name,
      eventCode: fallback.eventCode,
    })
  }, [userId, snap.events, selected])

  const hasLoadedForUser = Boolean(userId && snap.loadedUserId === userId)
  const loading = isAdmin ? !hasLoadedForUser : false

  return {
    events: isAdmin && hasLoadedForUser ? snap.events : [],
    usage: isAdmin && hasLoadedForUser ? snap.usage : null,
    loading,
    refreshing: isAdmin ? snap.fetching : false,
    error: isAdmin ? snap.error : null,
    reload,
    upsertEvent: upsertEventInStore,
    selectedEventId: selected?.eventId ?? null,
    openEvent: async (event) => {
      await setAdminEvent(
        event
          ? {
              tenantId: event.tenantId,
              eventId: event.id,
              eventName: event.name,
              eventCode: event.eventCode,
            }
          : null,
      )
    },
  }
}
