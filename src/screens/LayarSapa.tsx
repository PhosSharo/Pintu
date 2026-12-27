import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Crown, RefreshCw } from 'lucide-react'
import { getSupabase } from '../lib/supabase'
import { mapInvitationConfig } from '../data/queries'
import type { InvitationConfig } from '../data/types'
import { fullName } from '../lib/guests'
import { formatDate } from '../lib/format'
import { storage } from '../services/storage'

const PAIRING_KEY = 'pintu:pairedDevice:v1'
const GREET_MS = 6000

type Greeting = {
  id: string
  line: string
  tableName: string | null
  isVip: boolean
}

type LoadState = 'loading' | 'ready' | 'unavailable'

function fallbackUid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

async function resolveEventId(initial: string | null): Promise<string | null> {
  if (initial?.trim()) return initial.trim()
  try {
    const paired = await storage.getJson<{ eventId?: string }>(PAIRING_KEY)
    if (paired?.eventId) return paired.eventId
  } catch {
    /* abaikan jika penyimpanan lokal tidak tersedia */
  }
  if (typeof location === 'undefined') return null
  const params = new URLSearchParams(location.search)
  return params.get('event')?.trim() || params.get('eventId')?.trim() || null
}

export default function LayarSapa({ eventId: eventIdProp }: { eventId: string | null }) {
  const [eventId, setEventId] = useState<string | null>(eventIdProp)
  const [resolved, setResolved] = useState<boolean>(Boolean(eventIdProp))
  const [loadState, setLoadState] = useState<LoadState>('loading')
  const [reloadSeq, setReloadSeq] = useState(0)
  const [couple, setCouple] = useState('')
  const [eventDate, setEventDate] = useState('')
  const [venueName, setVenueName] = useState('')
  const [active, setActive] = useState<Greeting | null>(null)
  const [leaving, setLeaving] = useState(false)

  const queueRef = useRef<Greeting[]>([])
  const displayTimerRef = useRef<number | null>(null)
  const exitTimerRef = useRef<number | null>(null)
  const playingRef = useRef(false)
  const mountedRef = useRef(true)

  const clearTimers = useCallback(() => {
    if (displayTimerRef.current !== null) {
      window.clearTimeout(displayTimerRef.current)
      displayTimerRef.current = null
    }
    if (exitTimerRef.current !== null) {
      window.clearTimeout(exitTimerRef.current)
      exitTimerRef.current = null
    }
  }, [])

  const playNext = useCallback(() => {
    if (!mountedRef.current || playingRef.current) return
    const next = queueRef.current.shift()
    if (!next) {
      setActive(null)
      return
    }
    playingRef.current = true
    setLeaving(false)
    setActive(next)
    clearTimers()
    displayTimerRef.current = window.setTimeout(() => {
      if (!mountedRef.current) return
      setLeaving(true)
      exitTimerRef.current = window.setTimeout(() => {
        if (!mountedRef.current) return
        playingRef.current = false
        setActive(null)
        setLeaving(false)
        playNext()
      }, 400)
    }, GREET_MS)
  }, [clearTimers])

  const enqueue = useCallback(
    (g: Greeting) => {
      if (!mountedRef.current) return
      queueRef.current.push(g)
      if (!playingRef.current) playNext()
    },
    [playNext],
  )

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
      clearTimers()
    }
  }, [clearTimers])

  useEffect(() => {
    let cancelled = false
    setResolved(Boolean(eventIdProp))
    void resolveEventId(eventIdProp).then((id) => {
      if (cancelled) return
      setEventId(id)
      setResolved(true)
    })
    return () => {
      cancelled = true
    }
  }, [eventIdProp])

  useEffect(() => {
    if (!eventId) return
    let cancelled = false
    setLoadState('loading')
    queueRef.current = []
    playingRef.current = false
    setActive(null)
    setLeaving(false)
    clearTimers()

    const supabase = getSupabase()
    void (async () => {
      try {
        const { data, error } = await supabase
          .from('events')
          .select('name, date, invitation_config')
          .eq('id', eventId)
          .maybeSingle()
        if (cancelled) return
        if (error || !data) {
          setLoadState('unavailable')
          return
        }
        const cfg = mapInvitationConfig(data.invitation_config) as InvitationConfig
        setCouple(cfg.coupleNames?.trim() || String(data.name ?? '').trim())
        setEventDate(cfg.eventDate?.trim() || (data.date ? formatDate(String(data.date)) : ''))
        setVenueName(cfg.venueName?.trim() || '')
        setLoadState('ready')
      } catch {
        if (!cancelled) setLoadState('unavailable')
      }
    })()

    const channel = supabase
      .channel(`sapa-arrivals-${eventId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'arrivals', filter: `event_id=eq.${eventId}` },
        (payload) => {
          const row = payload.new as { guest_id?: string; id?: string }
          const guestId = row.guest_id ? String(row.guest_id) : ''
          const arrivalId = row.id ? String(row.id) : fallbackUid()
          if (!guestId) return
          void (async () => {
            try {
              const { data: guest } = await supabase
                .from('guests')
                .select('title, name, table_id, tier_id')
                .eq('id', guestId)
                .maybeSingle()
              if (cancelled || !guest) return
              let isVip = false
              if (guest.tier_id) {
                const { data: tier } = await supabase
                  .from('guest_tiers')
                  .select('is_priority')
                  .eq('id', guest.tier_id)
                  .maybeSingle()
                isVip = Boolean(tier?.is_priority)
              }
              let tableName: string | null = null
              if (guest.table_id) {
                const { data: table } = await supabase
                  .from('seat_tables')
                  .select('name')
                  .eq('id', guest.table_id)
                  .maybeSingle()
                tableName = table?.name ? String(table.name) : null
              }
              if (cancelled) return
              enqueue({
                id: arrivalId,
                line: fullName({
                  title: (guest.title as string | null) ?? null,
                  name: String(guest.name ?? ''),
                }),
                tableName,
                isVip,
              })
            } catch {
              /* abaikan kegagalan sementara pada satu kedatangan */
            }
          })()
        },
      )
      .subscribe()

    return () => {
      cancelled = true
      void supabase.removeChannel(channel)
      clearTimers()
    }
  }, [eventId, reloadSeq, clearTimers, enqueue])

  const idleTitle = useMemo(() => couple || 'Selamat Datang', [couple])

  if (!resolved || (eventId && loadState === 'loading')) {
    return (
      <main className="flex h-dvh flex-col items-center justify-center bg-canvas px-8 text-center">
        <p className="text-base font-medium text-mute">Menyiapkan Layar Sapa…</p>
      </main>
    )
  }

  if (!eventId) {
    return (
      <main className="flex h-dvh flex-col items-center justify-center bg-canvas px-8 text-center">
        <div className="card max-w-md space-y-3 p-8">
          <h1 className="font-display text-2xl font-semibold text-ink">Layar Sapa</h1>
          <p className="text-sm leading-relaxed text-mute">
            Buka Layar Sapa melalui tombol <strong className="text-ink">Buka Layar Sapa</strong> pada menu Pengaturan
            acara Anda.
          </p>
        </div>
      </main>
    )
  }

  if (loadState === 'unavailable') {
    return (
      <main className="flex h-dvh flex-col items-center justify-center bg-canvas px-8 text-center">
        <div className="card max-w-md space-y-4 p-8">
          <h1 className="font-display text-2xl font-semibold text-ink">Layar Sapa belum tersedia</h1>
          <p className="text-sm leading-relaxed text-mute">
            Pastikan <strong className="text-ink">Undangan Digital &amp; Layar Sapa</strong> sudah diaktifkan pada menu
            Pengaturan acara ini.
          </p>
          <button
            type="button"
            className="btn-primary mx-auto"
            onClick={() => setReloadSeq((n) => n + 1)}
          >
            <RefreshCw size={17} aria-hidden /> Muat Ulang
          </button>
        </div>
      </main>
    )
  }

  return (
    <main className="relative flex h-dvh flex-col items-center justify-center overflow-hidden bg-canvas px-8 text-center">
      <div
        className={`transition-opacity duration-500 ${active && !leaving ? 'opacity-0' : 'opacity-100'}`}
        aria-hidden={Boolean(active)}
      >
        {couple && (
          <p className="text-sm font-medium uppercase tracking-[0.35em] text-mute">Selamat Datang</p>
        )}
        <h1 className="mt-6 font-display text-[clamp(2rem,6vw,4.5rem)] font-semibold leading-tight text-ink">
          {idleTitle}
        </h1>
        {(eventDate || venueName) && (
          <p className="mt-4 text-xl text-mute">
            {eventDate}
            {eventDate && venueName ? ' · ' : ''}
            {venueName}
          </p>
        )}
      </div>

      {active && (
        <div
          className={`absolute inset-0 flex flex-col items-center justify-center px-8 transition-[transform,opacity] duration-500 ${
            leaving ? 'translate-y-4 opacity-0' : 'translate-y-0 opacity-100'
          }`}
          role="status"
          aria-live="polite"
        >
          <p className="text-lg font-medium uppercase tracking-[0.25em] text-primary-text">Selamat Datang</p>
          <h2 className="mt-4 flex max-w-5xl flex-wrap items-center justify-center gap-3 font-display text-[clamp(2.2rem,7vw,5rem)] font-bold leading-tight text-ink">
            {active.line}
            {active.isVip && (
              <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-3 py-1 text-sm font-bold text-warn-text">
                <Crown size={18} aria-hidden /> VIP
              </span>
            )}
          </h2>
          {active.tableName && (
            <p className="mt-6 text-2xl font-semibold text-mute">
              Meja <span className="text-ink">{active.tableName}</span>
            </p>
          )}
        </div>
      )}
    </main>
  )
}