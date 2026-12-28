/**
 * Hook bersama untuk jumlah antrean moderasi tertunda
 * (`album_photos` + `event_wishes` + `guest_merge_requests`)
 * yang selalu hidup via Supabase Realtime sehingga lencana `Moderasi` di sidebar
 * Panel Admin langsung memperbarui angka tanpa menyegarkan halaman.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getSupabase } from '../../lib/supabase'
import { countPendingAlbumPhotos } from '../album/albumApi'
import { countPendingEventWishes } from '../../data/wishes'
import { countPendingGuestMergeRequests } from '../../data/couplePortal'
import type { PendingModerationSummary } from '../../lib/moderation'

export interface AdminModerationBadgeCounts extends PendingModerationSummary {
  pendingMerges: number
}

const EMPTY_COUNTS: AdminModerationBadgeCounts = {
  pendingPhotos: 0,
  pendingWishes: 0,
  pendingMerges: 0,
  pendingTotal: 0,
}

export function useModerationPendingCounts(eventId: string | null | undefined) {
  const [counts, setCounts] = useState<AdminModerationBadgeCounts>(EMPTY_COUNTS)
  const mountedRef = useRef(true)
  const seqRef = useRef(0)

  const refresh = useCallback(async () => {
    if (!eventId) {
      setCounts(EMPTY_COUNTS)
      return
    }
    const seq = ++seqRef.current
    const [pendingPhotos, pendingWishes, pendingMerges] = await Promise.all([
      countPendingAlbumPhotos(eventId),
      countPendingEventWishes(eventId),
      countPendingGuestMergeRequests(eventId),
    ])
    if (!mountedRef.current || seqRef.current !== seq) return
    setCounts({
      pendingPhotos,
      pendingWishes,
      pendingMerges,
      pendingTotal: pendingPhotos + pendingWishes + pendingMerges,
    })
  }, [eventId])

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    if (!eventId) {
      setCounts(EMPTY_COUNTS)
      return
    }
    void refresh()

    const supabase = getSupabase()
    const channel = supabase
      .channel(`admin-moderation-badge:${eventId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'album_photos', filter: `event_id=eq.${eventId}` },
        () => {
          void refresh()
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'event_wishes', filter: `event_id=eq.${eventId}` },
        () => {
          void refresh()
        },
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'guest_merge_requests', filter: `event_id=eq.${eventId}` },
        () => {
          void refresh()
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
    }
  }, [eventId, refresh])

  return {
    ...counts,
    setCounts,
    refresh,
  }
}
