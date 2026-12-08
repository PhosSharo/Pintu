/**
 * Daftar acara milik instansi admin + acara yang sedang dibuka di panel.
 *
 * Dipakai panel admin supaya setiap tab (Rundown, Catatan Aktivitas, Acara &
 * Perangkat) selalu mengetahui acara yang sedang dikerjakan, tanpa bergantung
 * pada tab "Kelola Acara" yang kebetulan sedang terbuka.
 */
import { useEffect, useState } from 'react'
import { getSupabase } from './supabase'
import { mapEvent } from '../data/queries'
import { setAdminEvent, useAdminEvent } from '../data/device'
import { registerDataRefresher } from '../data/refresh'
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
  const [events, setEvents] = useState<EventRecord[]>([])
  const [usage, setUsage] = useState<TenantUsage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const selected = useAdminEvent()

  const reload = async () => {
    const supabase = getSupabase()
    const [eventsRes, usageRes] = await Promise.all([
      supabase.rpc('list_tenant_events'),
      supabase.rpc('my_tenant_usage'),
    ])
    if (eventsRes.error) setError(eventsRes.error.message)
    else setEvents((eventsRes.data ?? []).map((row: Record<string, unknown>) => mapEvent(row)))
    if (!usageRes.error) setUsage((usageRes.data ?? null) as TenantUsage | null)
    setLoading(false)
  }

  useEffect(() => {
    void reload()
    // Daftar acara & kuota ikut segar setelah membuat / mengubah acara.
    return registerDataRefresher(reload)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Pastikan selalu ada acara yang terbuka begitu daftar tersedia.
  useEffect(() => {
    if (events.length === 0) return
    if (selected && events.some((e) => e.id === selected.eventId)) return
    const fallback = events.find((e) => e.status === 'aktif') ?? events[0]
    void setAdminEvent({ tenantId: fallback.tenantId, eventId: fallback.id, eventName: fallback.name })
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, selected?.eventId])

  return {
    events,
    usage,
    loading,
    error,
    reload,
    selectedEventId: selected?.eventId ?? null,
    openEvent: async (event) => {
      await setAdminEvent(
        event ? { tenantId: event.tenantId, eventId: event.id, eventName: event.name } : null,
      )
    },
  }
}
