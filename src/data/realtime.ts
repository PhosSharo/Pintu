/**
 * Saluran Realtime untuk satu acara. Setiap perubahan pada tabel acara
 * memicu pembaruan cache, sehingga tablet lain di lokasi acara langsung
 * mencerminkan perubahan tanpa memuat ulang halaman.
 */
import { useEffect, useRef } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { getSupabase } from '../lib/supabase'
import { reportChannelStatus } from '../lib/connection'

export const eventQueryKey = (eventId: string) => ['event', eventId, 'snapshot'] as const

/** Tabel yang membentuk keadaan acara di layar. */
const EVENT_TABLES = [
  'events',
  'guest_categories',
  'rooms',
  'seat_tables',
  'chairs',
  'guests',
  'chair_occupancy',
  'arrivals',
  'rundown_items',
  'staff_members',
  'audit_logs',
] as const

export function useEventRealtime(
  eventId: string | null | undefined,
  queryClient: QueryClient,
  enabled = true,
): void {
  const clientRef = useRef(queryClient)
  clientRef.current = queryClient

  useEffect(() => {
    if (!enabled || !eventId) return
    const supabase = getSupabase()

    const channel = supabase.channel(`event:${eventId}`, {
      config: { presence: { key: eventId } },
    })

    for (const table of EVENT_TABLES) {
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table, filter: `event_id=eq.${eventId}` },
        () => {
          void clientRef.current.invalidateQueries({ queryKey: eventQueryKey(eventId) })
        },
      )
    }

    // Konfigurasi acara sendiri disiarkan tanpa kolom event_id pada filter
    // untuk UPDATE karena baris events memakai id sebagai kunci.
    channel.on(
      'postgres_changes',
      { event: '*', schema: 'public', table: 'events', filter: `id=eq.${eventId}` },
      () => {
        void clientRef.current.invalidateQueries({ queryKey: eventQueryKey(eventId) })
      },
    )

    channel.subscribe((status: string) => reportChannelStatus(status))

    return () => {
      reportChannelStatus('CLOSED')
      void supabase.removeChannel(channel)
    }
  }, [eventId, enabled])
}
