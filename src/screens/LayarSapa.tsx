import { useEffect, useMemo, useRef, useState } from 'react'
import { Crown } from 'lucide-react'
import { getSupabase } from '../lib/supabase'
import { mapInvitationConfig } from '../data/queries'
import type { InvitationConfig } from '../data/types'
import { fullName } from '../lib/guests'
import { storage } from '../services/storage'

const PAIRING_KEY = 'pintu:pairedDevice:v1'
const GREET_MS = 6000

type Greeting = {
  id: string
  line: string
  tableName: string | null
  isVip: boolean
}

async function resolveEventId(initial: string | null): Promise<string | null> {
  if (initial) return initial
  const paired = await storage.getJson<{ eventId?: string }>(PAIRING_KEY)
  if (paired?.eventId) return paired.eventId
  if (typeof location === 'undefined') return null
  const q =
    new URLSearchParams(location.search).get('event') ??
    new URLSearchParams(location.search).get('eventId')
  return q
}

export default function LayarSapa({ eventId: eventIdProp }: { eventId: string | null }) {
  const [eventId, setEventId] = useState<string | null>(eventIdProp)
  const [couple, setCouple] = useState('')
  const [eventDate, setEventDate] = useState('')
  const [active, setActive] = useState<Greeting | null>(null)
  const [leaving, setLeaving] = useState(false)
  const queueRef = useRef<Greeting[]>([])
  const timerRef = useRef<number | null>(null)
  const playingRef = useRef(false)

  const idleTitle = useMemo(() => couple || 'Selamat datang', [couple])

  const playNext = () => {
    if (playingRef.current) return
    const next = queueRef.current.shift()
    if (!next) {
      setActive(null)
      return
    }
    playingRef.current = true
    setLeaving(false)
    setActive(next)
    if (timerRef.current) window.clearTimeout(timerRef.current)
    timerRef.current = window.setTimeout(() => {
      setLeaving(true)
      window.setTimeout(() => {
        playingRef.current = false
        setActive(null)
        setLeaving(false)
        playNext()
      }, 400)
    }, GREET_MS)
  }

  const enqueue = (g: Greeting) => {
    queueRef.current.push(g)
    if (!playingRef.current) playNext()
  }

  useEffect(() => {
    void resolveEventId(eventIdProp).then(setEventId)
  }, [eventIdProp])

  useEffect(() => {
    if (!eventId) return
    const supabase = getSupabase()
    void (async () => {
      const { data } = await supabase
        .from('events')
        .select('name, date, invitation_config')
        .eq('id', eventId)
        .maybeSingle()
      if (!data) return
      const cfg = mapInvitationConfig(data.invitation_config) as InvitationConfig
      setCouple(cfg.coupleNames?.trim() || String(data.name ?? ''))
      setEventDate(cfg.eventDate?.trim() || (data.date ? String(data.date) : ''))
    })()

    const channel = supabase
      .channel(`sapa-arrivals-${eventId}`)
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'arrivals', filter: `event_id=eq.${eventId}` },
        (payload) => {
          const row = payload.new as { guest_id?: string; id?: string }
          const guestId = row.guest_id ? String(row.guest_id) : ''
          const arrivalId = row.id ? String(row.id) : crypto.randomUUID()
          if (!guestId) return
          void (async () => {
            const { data: guest } = await supabase
              .from('guests')
              .select('title, name, table_id, tier_id')
              .eq('id', guestId)
              .maybeSingle()
            if (!guest) return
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
            enqueue({
              id: arrivalId,
              line: fullName({
                title: (guest.title as string | null) ?? null,
                name: String(guest.name ?? ''),
              }),
              tableName,
              isVip,
            })
          })()
        },
      )
      .subscribe()

    return () => {
      void supabase.removeChannel(channel)
      if (timerRef.current) window.clearTimeout(timerRef.current)
    }
  }, [eventId])

  if (!eventId) {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-8 text-center">
        <p className="font-display text-2xl font-semibold text-ink">Layar Sapa</p>
        <p className="mt-3 max-w-md text-mute">
          Buka <span className="font-mono text-sm">/sapa/&lt;event-id&gt;</span> atau tambahkan{' '}
          <span className="font-mono text-sm">?event=</span> pada URL.
        </p>
      </main>
    )
  }

  return (
    <main className="relative flex min-h-dvh flex-col items-center justify-center overflow-hidden bg-canvas px-8 text-center">
      <div
        className={`transition-opacity duration-500 ${active && !leaving ? 'opacity-0' : 'opacity-100'}`}
        aria-hidden={Boolean(active)}
      >
        <p className="text-sm font-medium uppercase tracking-[0.35em] text-mute">Resepsi</p>
        <h1 className="mt-6 font-display text-[clamp(2rem,6vw,4.5rem)] font-semibold leading-tight text-ink">
          {idleTitle}
        </h1>
        {eventDate && <p className="mt-4 text-xl text-mute">{eventDate}</p>}
      </div>

      {active && (
        <div
          className={`absolute inset-0 flex flex-col items-center justify-center px-8 transition-all duration-500 ${
            leaving ? 'translate-y-4 opacity-0' : 'translate-y-0 opacity-100'
          }`}
          role="status"
          aria-live="polite"
        >
          <p className="text-lg font-medium uppercase tracking-[0.25em] text-primary-text">Selamat datang</p>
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