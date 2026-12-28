/**
 * Hook bersama untuk jumlah antrean tertunda di Panel Admin via Supabase Realtime:
 * - `Moderasi`: `pendingPhotos` + `pendingWishes` (`pendingModerationTotal`)
 * - `Daftar Tamu`: `pendingMerges` (`guest_merge_requests` pending)
 * - `pendingTotal`: total keseluruhan untuk penanda tombol menu tablet potret.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { getSupabase } from '../../lib/supabase'
import { countPendingAlbumPhotos } from '../album/albumApi'
import { countPendingEventWishes } from '../../data/wishes'
import { countPendingGuestMergeRequests } from '../../data/couplePortal'
import type { PendingModerationSummary } from '../../lib/moderation'

export interface AdminBadgeCounts {
  pendingPhotos: number
  pendingWishes: number
  pendingModerationTotal: number
  pendingMerges: number
  pendingTotal: number
}

const EMPTY_COUNTS: AdminBadgeCounts = {
  pendingPhotos: 0,
  pendingWishes: 0,
  pendingModerationTotal: 0,
  pendingMerges: 0,
  pendingTotal: 0,
}

export function useModerationPendingCounts(eventId: string | null | undefined) {
  const [counts, setCounts] = useState<AdminBadgeCounts>(EMPTY_COUNTS)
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
    const pendingModerationTotal = pendingPhotos + pendingWishes
    setCounts({
      pendingPhotos,
      pendingWishes,
      pendingModerationTotal,
      pendingMerges,
      pendingTotal: pendingModerationTotal + pendingMerges,
    })
  }, [eventId])

  const setModerationCounts = useCallback((summary: PendingModerationSummary) => {
    setCounts((prev) => {
      const pendingModerationTotal = summary.pendingPhotos + summary.pendingWishes
      return {
        ...prev,
        pendingPhotos: summary.pendingPhotos,
        pendingWishes: summary.pendingWishes,
        pendingModerationTotal,
        pendingTotal: pendingModerationTotal + prev.pendingMerges,
      }
    })
  }, [])

  const setMergeCount = useCallback((pendingMerges: number) => {
    const safeMerges = Math.max(0, pendingMerges)
    setCounts((prev) => ({
      ...prev,
      pendingMerges: safeMerges,
      pendingTotal: prev.pendingModerationTotal + safeMerges,
    }))
  }, [])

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
    setModerationCounts,
    setMergeCount,
    refresh,
  }
}
