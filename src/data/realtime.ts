/**
 * Saluran Realtime untuk satu acara.
 *
 * Setiap siaran baris **ditambal langsung** ke potret lewat `realtime-patch.ts`.
 * Sebelumnya setiap perubahan memicu muat ulang sepuluh tabel, sehingga satu
 * ketukan usher membanjiri seluruh tablet di ballroom.
 *
 * Beberapa siaran yang tidak masuk akal ditambal per baris (mis. `staff_members`
 * dari perangkat lain) tetap memakai muat ulang selektif — tetapi hanya tabel
 * itu, bukan seluruh acara.
 */
import { useEffect, useRef } from 'react'
import type { QueryClient } from '@tanstack/react-query'
import { getSupabase } from '../lib/supabase'
import { reportChannelStatus, setRealtimeActive } from '../lib/connection'
import { startManagedRealtimeChannel } from '../lib/realtimeReconnect'
import { applyRealtimeChange, type RealtimeChange } from './realtime-patch'

export const eventQueryKey = (eventId: string) => ['event', eventId, 'snapshot'] as const

/** Tabel yang membentuk keadaan acara di layar (semua memakai `event_id`). */
export const EVENT_TABLES = [
  'guest_categories',
  'guest_tiers',
  'rooms',
  'seat_tables',
  'chairs',
  'floor_blocks',
  'guests',
  'chair_occupancy',
  'arrivals',
  'rundown_items',
  'staff_members',
] as const

type Payload = { eventType?: string; new?: Record<string, unknown>; old?: Record<string, unknown> }

/* ------------------------- Penjaga gestur Atur Denah ------------------------- */
// Saat usher utama menyeret meja (atau menyimpan geometri), gema Realtime dari
// perangkatnya sendiri bisa tiba di tengah gestur dan mengembalikan objek ke
// posisi lama. Siaran geometri ditahan selama gestur dan diterapkan setelahnya.

const GEOMETRY_TABLES = new Set(['seat_tables', 'chairs', 'floor_blocks', 'rooms'])
let gestureDepth = 0
let queued: { change: RealtimeChange; client: QueryClient }[] = []
let dirtyGeomEntities = new Set<string>()

function geomEntityKey(table: string, row: Record<string, unknown>): string | null {
  const id = row.id != null ? String(row.id) : ''
  if (!id) return null
  if (table === 'seat_tables') return `table:${id}`
  if (table === 'chairs') return `chair:${id}`
  if (table === 'floor_blocks') return `block:${id}`
  if (table === 'rooms') return `room:${id}`
  return null
}

/** Tandai objek yang baru disimpan selama gestur agar gema UPDATE lama tidak menimpa. */
export function markLayoutEntitiesDirty(keys: Iterable<string>): void {
  if (gestureDepth === 0) return
  for (const k of keys) dirtyGeomEntities.add(k)
}

/** Mulai gestur kanvas; kembalikan fungsi penutup yang aman dipanggil sekali. */
export function beginLayoutGesture(): () => void {
  gestureDepth++
  let done = false
  return () => {
    if (done) return
    done = true
    gestureDepth = Math.max(0, gestureDepth - 1)
    if (gestureDepth === 0) {
      const pending = queued
      const dirty = dirtyGeomEntities
      queued = []
      dirtyGeomEntities = new Set()
      for (const item of pending) {
        const geomRow = item.change.eventType === 'DELETE' ? item.change.old : item.change.new
        const k = geomEntityKey(item.change.table, geomRow)
        if (k && dirty.has(k) && (item.change.eventType === 'DELETE' || item.change.eventType === 'UPDATE')) {
          // Abaikan gema geometri lama (mis. DELETE terlambat) setelah undo/redo restore.
          continue
        }
        patchAllSnapshots(item.client, item.change)
      }
    }
  }
}

/**
 * Terapkan siaran ke SETIAP varian potret di cache (`{s,a}` berbeda antar
 * layar). Mengembalikan jumlah entri yang berubah.
 */
export function patchAllSnapshots(client: QueryClient, change: RealtimeChange): number {
  let patched = 0
  for (const query of client.getQueryCache().getAll()) {
    const key = query.queryKey
    if (!Array.isArray(key) || key[0] !== 'event' || key[2] !== 'snapshot') continue
    const prev = client.getQueryData(key)
    if (!prev) continue
    const next = applyRealtimeChange(prev as never, change)
    if (next) {
      client.setQueryData(key, next)
      patched++
    }
  }
  return patched
}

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

    const onRow = (table: string) => (payload: Payload) => {
      const eventType = payload.eventType
      if (eventType !== 'INSERT' && eventType !== 'UPDATE' && eventType !== 'DELETE') return
      const change: RealtimeChange = {
        table,
        eventType,
        new: payload.new ?? {},
        old: payload.old ?? {},
      }
      // Gestur aktif: tahan siaran geometri sampai tangan pengguna terangkat.
      if (gestureDepth > 0 && GEOMETRY_TABLES.has(table)) {
        queued.push({ change, client: clientRef.current })
        return
      }
      patchAllSnapshots(clientRef.current, change)
    }

    const createEventChannel = () => {
      const channel = supabase.channel(`event:${eventId}`, {
        config: { presence: { key: eventId } },
      })

      for (const table of EVENT_TABLES) {
        channel.on(
          'postgres_changes',
          { event: '*', schema: 'public', table, filter: `event_id=eq.${eventId}` },
          onRow(table),
        )
      }

      // Baris `events` memakai `id` sebagai kunci, bukan `event_id`.
      channel.on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'events', filter: `id=eq.${eventId}` },
        onRow('events'),
      )

      return channel
    }

    setRealtimeActive(true)
    const managed = startManagedRealtimeChannel({
      supabase,
      createChannel: createEventChannel,
      onStatus: (status) => reportChannelStatus(status),
      onSubscribed: ({ isReconnect }) => {
        if (isReconnect) {
          // Resync penuh setelah CHANNEL_ERROR / TIMED_OUT / CLOSED agar Meja Regis & Denah
          // tidak pernah kehilangan perubahan selama koneksi WebSocket terputus.
          void clientRef.current.invalidateQueries({ queryKey: eventQueryKey(eventId) })
        }
      },
    })

    return () => {
      setRealtimeActive(false)
      reportChannelStatus('CLOSED')
      managed.dispose()
    }
  }, [eventId, enabled])
}
