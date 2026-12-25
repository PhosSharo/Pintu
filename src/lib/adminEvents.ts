/**
 * Daftar acara milik instansi admin + acara yang sedang dibuka di panel.
 *
 * Dipakai panel admin supaya setiap tab (Rundown, Catatan Aktivitas, Acara &
 * Perangkat) selalu mengetahui acara yang sedang dikerjakan, tanpa bergantung
 * pada tab "Kelola Acara" yang kebetulan sedang terbuka.
 */
import { useCallback, useEffect, useState } from 'react'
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
  loading: boolean
  error: string | null
  reload: () => Promise<void>
  openEvent: (event: EventRecord | null) => Promise<void>
  selectedEventId: string | null
}

export function useAdminEvents(): AdminEventsState {
  const { session, claims } = useAuth()
  const isAdmin = Boolean(session && claims.role === 'customer_admin')
  const userId = isAdmin ? (session?.user?.id ?? null) : null

  const [events, setEvents] = useState<EventRecord[]>([])
  const [usage, setUsage] = useState<TenantUsage | null>(null)
  const [loadedUserId, setLoadedUserId] = useState<string | null>(null)
  const [fetching, setFetching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const selected = useAdminEvent()

  const reload = useCallback(async () => {
    if (!userId) return
    setFetching(true)
    const supabase = getSupabase()
    const [eventsRes, usageRes] = await Promise.all([
      supabase.rpc('list_tenant_events'),
      supabase.rpc('my_tenant_usage'),
    ])
    const nextEvents: EventRecord[] = eventsRes.error
      ? []
      : (eventsRes.data ?? []).map((row: Record<string, unknown>) => mapEvent(row))
    if (eventsRes.error) {
      setError(eventsRes.error.message)
    } else {
      setError(null)
      setEvents(nextEvents)
    }
    if (!usageRes.error) setUsage((usageRes.data ?? null) as TenantUsage | null)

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

    setLoadedUserId(userId)
    setFetching(false)
  }, [userId])

  useEffect(() => {
    if (!userId) return
    void reload()
    // Daftar acara & kuota ikut segar setelah membuat / mengubah acara.
    return registerDataRefresher(reload)
  }, [userId, reload])

  // Pastikan selalu ada acara yang terbuka begitu daftar tersedia.
  useEffect(() => {
    if (!userId || events.length === 0) return
    if (selected && events.some((e) => e.id === selected.eventId)) return
    const fallback = events.find((e) => e.status === 'aktif') ?? events[0]
    void setAdminEvent({
      tenantId: fallback.tenantId,
      eventId: fallback.id,
      eventName: fallback.name,
      eventCode: fallback.eventCode,
    })
  }, [userId, events, selected])

  const loading = isAdmin ? fetching || loadedUserId !== userId : false

  return {
    events: isAdmin ? events : [],
    usage: isAdmin ? usage : null,
    loading,
    error: isAdmin ? error : null,
    reload,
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
