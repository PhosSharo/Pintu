/**
 * Layar Sapa TV Siap Siar 16:9 (`/sapa/:eventId` atau `/sapa`).
 *
 * - Latar foto mempelai penuh layar (`welcome_backdrop_urls`) dengan cross-fade
 *   halus (`opacity`-only GPU), fallback elegan ke foto sampul Album atau latar
 *   editorial hijau-gelap NERO + scrim gradien kontras tinggi agar teks tajam
 *   dari seberang ballroom.
 * - Antrean sambutan real-time (`useWelcomeQueue`):
 *   * Idle -> tamu check-in: langsung sambut "Selamat Datang" + [Nama Tamu].
 *   * Tahan 15 detik (`15_000 ms`) bila tidak ada tamu berikutnya, lalu pudar
 *     kembali ke latar mempelai yang tenang.
 *   * Jika tamu berikutnya check-in saat sapaan aktif: langsung berpindah ke
 *     tamu berikutnya (dengan batas minimum 1,5 detik saat scan bersamaan) dan
 *     reset timer 15 detik.
 * - Mendengar `guests` Realtime UPDATE (`checked_in_at` null -> non-null),
 *   `arrivals` INSERT, dan siaran cepat `sapa-live:${eventId}` (terdeduplikasi).
 * - Kontrol senyap (auto-hide HUD sudut kanan atas): toggle Bubble Wishes &
 *   Layar Penuh. Tanpa `backdrop-filter: blur()`, tanpa `transition: all`.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Crown, Maximize2, MessageSquareHeart, Minimize2, RefreshCw } from 'lucide-react'
import { isSupabaseConfigured, getSupabase } from '../lib/supabase'
import { startManagedRealtimeChannel } from '../lib/realtimeReconnect'
import {
  mapInvitationConfig,
  mapWelcomeBackdropUrls,
  mapWelcomeSlideshowSeconds,
} from '../data/queries'
import { resolveLiveEventDisplay } from '../features/invitation/schema'
import { resolveWelcomeBackdropUrl } from '../data/albumStorage'
import { useLiveApprovedWishes } from '../data/wishes'
import { fetchCouplePortalPublicInfo } from '../data/couplePortal'
import { canUseWelcomeScreen } from '../lib/entitlements'
import type { InvitationConfig } from '../data/types'
import { fullName } from '../lib/guests'
import { useWelcomeQueue, type WelcomeGreetingItem } from '../lib/welcomeQueue'
import { storage } from '../services/storage'
import BubbleWishesOverlay from '../components/BubbleWishesOverlay'

const PAIRING_KEY = 'pintu:pairedDevice:v1'
const WISHES_TOGGLE_KEY = 'nero:sapa:wishes_enabled'
const HUD_IDLE_MS = 3_000
const DEDUPE_WINDOW_MS = 6_000
const ARRIVAL_POLL_MS = 4_000
const CONFIG_REFRESH_MS = 30_000

type RecentArrivalRpcItem = {
  arrival_id?: string
  guest_id?: string
  title?: string | null
  name?: string
  table_name?: string | null
  is_vip?: boolean
  arrived_at?: string
}

type LoadState = 'loading' | 'ready' | 'unavailable' | 'disabled'

function fallbackUid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`
}

function readSavedWishesToggle(): boolean {
  if (typeof window === 'undefined') return true
  try {
    const raw = window.localStorage.getItem(WISHES_TOGGLE_KEY)
    if (raw === '0' || raw === 'false') return false
    if (raw === '1' || raw === 'true') return true
  } catch {
    /* abaikan */
  }
  return true
}

function writeSavedWishesToggle(enabled: boolean): void {
  if (typeof window === 'undefined') return
  try {
    window.localStorage.setItem(WISHES_TOGGLE_KEY, enabled ? '1' : '0')
  } catch {
    /* abaikan */
  }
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

export default function LayarSapa({
  eventId: eventIdProp,
  eventSlug = null,
}: {
  eventId: string | null
  eventSlug?: string | null
}) {
  const [eventId, setEventId] = useState<string | null>(eventIdProp)
  const [resolved, setResolved] = useState<boolean>(Boolean(eventIdProp))
  const [loadState, setLoadState] = useState<LoadState>('loading')
  const [reloadSeq, setReloadSeq] = useState(0)

  const [couple, setCouple] = useState('')
  const [eventDate, setEventDate] = useState('')
  const [venueName, setVenueName] = useState('')
  const [backdropUrls, setBackdropUrls] = useState<string[]>([])
  const [fallbackCoverPath, setFallbackCoverPath] = useState<string | null>(null)
  const [slideshowSeconds, setSlideshowSeconds] = useState(8)
  const [slideIndex, setSlideIndex] = useState(0)

  const [showWishes, setShowWishes] = useState<boolean>(() => readSavedWishesToggle())
  const [isFullscreen, setIsFullscreen] = useState(false)
  const [hudVisible, setHudVisible] = useState(true)

  const { current: active, leaving, enqueue, reset: resetQueue } =
    useWelcomeQueue<WelcomeGreetingItem>()
  const { wishes } = useLiveApprovedWishes(eventId, loadState === 'ready' && showWishes)

  const recentGuestsRef = useRef<Map<string, number>>(new Map())
  const hudTimerRef = useRef<number | null>(null)
  const hudHoverRef = useRef(false)

  // Deduplikasi kedatangan agar satu check-in (broadcast + guests UPDATE + arrivals INSERT)
  // hanya masuk antrean tepat 1 kali.
  const enqueueUniqueGuest = useCallback(
    (item: WelcomeGreetingItem) => {
      const key = item.guestId?.trim() || item.id
      const now = Date.now()
      const last = recentGuestsRef.current.get(key)
      if (last !== undefined && now - last < DEDUPE_WINDOW_MS) {
        return
      }
      recentGuestsRef.current.set(key, now)
      // Bersihkan entri lama secara berkala agar peta dedup tetap terikat meski TV menyala 4+ jam.
      if (recentGuestsRef.current.size > 80) {
        for (const [k, ts] of recentGuestsRef.current) {
          if (now - ts > DEDUPE_WINDOW_MS * 2) recentGuestsRef.current.delete(k)
        }
        while (recentGuestsRef.current.size > 200) {
          const oldest = recentGuestsRef.current.keys().next().value
          if (!oldest) break
          recentGuestsRef.current.delete(oldest)
        }
      }
      enqueue(item)
    },
    [enqueue],
  )

  // Sinkronkan status Fullscreen browser
  useEffect(() => {
    if (typeof document === 'undefined') return
    const syncFs = () => setIsFullscreen(Boolean(document.fullscreenElement))
    syncFs()
    document.addEventListener('fullscreenchange', syncFs)
    return () => document.removeEventListener('fullscreenchange', syncFs)
  }, [])

  // HUD senyap sudut kanan atas memudar otomatis setelah 3 detik tanpa gerak penunjuk
  const pokeHud = useCallback(() => {
    setHudVisible(true)
    if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
    hudTimerRef.current = window.setTimeout(() => {
      if (!hudHoverRef.current) setHudVisible(false)
    }, HUD_IDLE_MS)
  }, [])

  useEffect(() => {
    pokeHud()
    return () => {
      if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
    }
  }, [pokeHud])

  useEffect(() => {
    let cancelled = false
    setResolved(Boolean(eventIdProp))
    void resolveEventId(eventIdProp).then(async (id) => {
      if (cancelled) return
      if (id) {
        setEventId(id)
        setResolved(true)
        return
      }
      if (eventSlug) {
        const portalRes = await fetchCouplePortalPublicInfo(eventSlug)
        if (cancelled) return
        if (!portalRes.ok) {
          setEventId(null)
          setLoadState('unavailable')
          setResolved(true)
          return
        }
        if (!canUseWelcomeScreen(portalRes.data.entitlements)) {
          setEventId(portalRes.data.eventId)
          setLoadState('disabled')
          setResolved(true)
          return
        }
        setEventId(portalRes.data.eventId)
        setResolved(true)
        return
      }
      setEventId(null)
      setResolved(true)
    })
    return () => {
      cancelled = true
    }
  }, [eventIdProp, eventSlug])

  // Daftar foto latar efektif: galeri mempelai (1..8) -> fallback sampul album -> latar editorial NERO
  const effectiveSlides = useMemo(() => {
    const resolvedBackdrops = backdropUrls
      .map((u) => resolveWelcomeBackdropUrl(u))
      .filter(Boolean)
    if (resolvedBackdrops.length > 0) return resolvedBackdrops
    if (fallbackCoverPath) {
      const coverUrl = resolveWelcomeBackdropUrl(fallbackCoverPath)
      if (coverUrl) return [coverUrl]
    }
    return []
  }, [backdropUrls, fallbackCoverPath])

  useEffect(() => {
    setSlideIndex(0)
  }, [effectiveSlides.length])

  // Slideshow cross-fade halus antar foto mempelai
  useEffect(() => {
    if (effectiveSlides.length <= 1) return
    const ms = Math.max(3, Math.min(60, slideshowSeconds)) * 1000
    const id = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      setSlideIndex((prev) => (prev + 1) % effectiveSlides.length)
    }, ms)
    return () => window.clearInterval(id)
  }, [effectiveSlides.length, slideshowSeconds])

  // Muat konfigurasi acara via RPC aman & sinkronkan kedatangan terverifikasi database
  // (tanpa membaca langsung tabel `guests`/`arrivals`/`events` secara anonim dan tanpa
  // mempercayai payload siaran mentah yang tidak terautentikasi).
  useEffect(() => {
    if (!eventId) return
    if (!isSupabaseConfigured) {
      setLoadState('unavailable')
      return
    }
    let cancelled = false
    setLoadState('loading')
    resetQueue()
    recentGuestsRef.current.clear()

    const supabase = getSupabase()
    let lastArrivedSince = new Date().toISOString()
    const seenArrivalIds = new Set<string>()
    let pollInFlight = false
    let pollQueued = false

    const applyEventData = (raw: Record<string, unknown>) => {
      const cfg = mapInvitationConfig(raw.invitation_config) as InvitationConfig
      const live = resolveLiveEventDisplay({
        eventName: String(raw.name ?? ''),
        eventDate: raw.date ? String(raw.date) : null,
        invitationConfig: cfg,
      })
      setCouple(live.coupleNames)
      setEventDate(live.eventDateLabel)
      setVenueName(live.venueName)
      setBackdropUrls(mapWelcomeBackdropUrls(raw.welcome_backdrop_urls))
      setSlideshowSeconds(mapWelcomeSlideshowSeconds(raw.welcome_slideshow_seconds))
      if (typeof raw.album_cover_path === 'string' && raw.album_cover_path.trim()) {
        setFallbackCoverPath(raw.album_cover_path.trim())
      } else if (raw.album_cover_path === null) {
        setFallbackCoverPath(null)
      }
    }

    const loadConfig = async (initial: boolean) => {
      try {
        const rpcRes = await supabase.rpc('fetch_layar_sapa_config', { p_event_id: eventId })
        if (cancelled) return
        if (!rpcRes.error && rpcRes.data && typeof rpcRes.data === 'object') {
          const payload = rpcRes.data as Record<string, unknown>
          if (payload.ok === false && payload.error === 'module_disabled') {
            setLoadState('disabled')
            return
          }
          applyEventData(payload)
          if (initial) setLoadState('ready')
          return
        }
        if (initial) setLoadState('unavailable')
      } catch {
        if (!cancelled && initial) setLoadState('unavailable')
      }
    }

    const syncRecentArrivals = async (primeOnly = false) => {
      if (cancelled) return
      if (pollInFlight) {
        pollQueued = true
        return
      }
      pollInFlight = true
      try {
        const { data, error } = await supabase.rpc('fetch_layar_sapa_recent_arrivals', {
          p_event_id: eventId,
          p_since: lastArrivedSince,
        })
        if (cancelled || error || !data || typeof data !== 'object') return
        const root = data as {
          ok?: boolean
          items?: RecentArrivalRpcItem[]
          server_time?: string
        }
        if (!root.ok) return
        if (primeOnly) {
          if (typeof root.server_time === 'string' && root.server_time.trim()) {
            lastArrivedSince = root.server_time.trim()
          }
          return
        }
        const items = Array.isArray(root.items) ? root.items : []
        for (const item of items) {
          const arrivalId = item.arrival_id ? String(item.arrival_id) : ''
          const guestId = item.guest_id ? String(item.guest_id) : ''
          const guestName = item.name ? String(item.name) : ''
          if (item.arrived_at && item.arrived_at > lastArrivedSince) {
            lastArrivedSince = item.arrived_at
          }
          if (!guestName) continue
          if (arrivalId && seenArrivalIds.has(arrivalId)) continue
          if (arrivalId) {
            seenArrivalIds.add(arrivalId)
            if (seenArrivalIds.size > 200) {
              const first = seenArrivalIds.values().next().value
              if (first) seenArrivalIds.delete(first)
            }
          }
          enqueueUniqueGuest({
            id: arrivalId || fallbackUid(),
            guestId: guestId || undefined,
            name: fullName({
              title: item.title ?? null,
              name: guestName,
            }),
            tableName: item.table_name ? String(item.table_name) : null,
            isVip: Boolean(item.is_vip),
          })
        }
      } catch {
        /* abaikan gangguan jaringan sementara; poll berikutnya akan menyinkronkan ulang */
      } finally {
        pollInFlight = false
        if (pollQueued && !cancelled) {
          pollQueued = false
          void syncRecentArrivals(false)
        }
      }
    }

    void loadConfig(true).then(() => {
      if (!cancelled) void syncRecentArrivals(true)
    })

    // 1. Siaran bangun sub-detik dari meja registrasi dengan backoff reconnect + full resync
    //    saat SUBSCRIBED (hanya dipakai sebagai pemicu pengambilan data terverifikasi Postgres).
    const managedBroadcast = startManagedRealtimeChannel({
      supabase,
      createChannel: () =>
        supabase.channel(`sapa-live:${eventId}`).on('broadcast', { event: 'guest_checkin' }, () => {
          if (cancelled) return
          void syncRecentArrivals(false)
        }),
      onSubscribed: ({ isReconnect }) => {
        if (cancelled) return
        if (isReconnect) {
          void syncRecentArrivals(false)
          void loadConfig(false)
        }
      },
    })

    // 2. Cadangan heartbeat polling ringan agar check-in tetap tampil walau WebSocket terputus.
    const arrivalPollTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      void syncRecentArrivals(false)
    }, ARRIVAL_POLL_MS)

    const configRefreshTimer = window.setInterval(() => {
      if (typeof document !== 'undefined' && document.visibilityState !== 'visible') return
      void loadConfig(false)
    }, CONFIG_REFRESH_MS)

    return () => {
      cancelled = true
      window.clearInterval(arrivalPollTimer)
      window.clearInterval(configRefreshTimer)
      managedBroadcast.dispose()
      seenArrivalIds.clear()
      recentGuestsRef.current.clear()
    }
  }, [eventId, reloadSeq, enqueueUniqueGuest, resetQueue])

  const handleToggleFullscreen = async () => {
    if (typeof document === 'undefined') return
    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen()
      } else if (document.documentElement.requestFullscreen) {
        await document.documentElement.requestFullscreen()
      }
    } catch {
      /* abaikan bila browser membatasi fullscreen */
    }
  }

  const handleToggleWishes = () => {
    setShowWishes((prev) => {
      const next = !prev
      writeSavedWishesToggle(next)
      return next
    })
  }

  const idleTitle = useMemo(() => couple || 'Selamat Datang', [couple])

  if (!resolved || (eventId && loadState === 'loading')) {
    return (
      <main className="flex h-dvh w-screen flex-col items-center justify-center bg-[#0E1713] px-8 text-center text-[#FAF7F4]">
        <p className="font-display text-lg italic text-[#B5C4BC]">Menyiapkan Layar Sapa TV…</p>
      </main>
    )
  }

  if (!eventId) {
    return (
      <main className="flex h-dvh w-screen flex-col items-center justify-center bg-[#0E1713] px-8 text-center text-[#FAF7F4]">
        <div className="max-w-md space-y-3 rounded-3xl border border-[#FAF7F4]/15 bg-[#16201B] p-8">
          <h1 className="font-display text-2xl font-semibold">Layar Sapa TV</h1>
          <p className="text-sm leading-relaxed text-[#B5C4BC]">
            Buka Layar Sapa TV melalui menu <strong className="text-[#FAF7F4]">Panel Admin → Album &amp; Layar TV</strong>.
          </p>
        </div>
      </main>
    )
  }

  if (loadState === 'disabled') {
    return (
      <main className="flex h-dvh w-screen flex-col items-center justify-center bg-[#0E1713] px-8 text-center text-[#FAF7F4]">
        <div className="max-w-md space-y-3 rounded-3xl border border-[#FAF7F4]/15 bg-[#16201B] p-8">
          <p className="font-display pl-[0.22em] text-xs font-semibold uppercase tracking-[0.22em] text-[#98D8B8]">
            NERO
          </p>
          <h1 className="font-display text-2xl font-semibold">Layar Sapa Tidak Aktif</h1>
          <p className="text-sm leading-relaxed text-[#B5C4BC]">
            Layanan <strong className="text-[#FAF7F4]">Layar Sapa / Welcome Screen</strong> tidak aktif pada paket acara ini.
          </p>
        </div>
      </main>
    )
  }

  if (loadState === 'unavailable') {
    return (
      <main className="flex h-dvh w-screen flex-col items-center justify-center bg-[#0E1713] px-8 text-center text-[#FAF7F4]">
        <div className="max-w-md space-y-4 rounded-3xl border border-[#FAF7F4]/15 bg-[#16201B] p-8">
          <h1 className="font-display text-2xl font-semibold">Layar Sapa TV belum tersedia</h1>
          <p className="text-sm leading-relaxed text-[#B5C4BC]">
            Pastikan fitur <strong className="text-[#FAF7F4]">Layar Sapa / Welcome Screen</strong> sudah aktif pada acara ini lalu muat ulang.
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

  const isGreetingVisible = Boolean(active)

  return (
    <main
      onPointerMove={pokeHud}
      onPointerDown={pokeHud}
      className="relative flex h-dvh w-screen flex-col items-center justify-center overflow-hidden bg-[#0E1713] text-[#FAF7F4] select-none"
    >
      {/* 1. Lapisan Foto Mempelai / Slideshow Cross-Fade (opacity-only GPU) */}
      <div className="pointer-events-none absolute inset-0 overflow-hidden" aria-hidden>
        {effectiveSlides.length > 0 ? (
          effectiveSlides.map((src, idx) => (
            <img
              key={`${src}-${idx}`}
              src={src}
              alt=""
              decoding="async"
              draggable={false}
              className={`absolute inset-0 h-full w-full object-cover transition-opacity duration-1000 ease-in-out ${
                idx === slideIndex ? 'opacity-100' : 'opacity-0'
              }`}
            />
          ))
        ) : (
          /* Latar editorial NERO hijau-zamrud gelap saat belum ada foto mempelai */
          <div
            className="h-full w-full"
            style={{
              background:
                'radial-gradient(ellipse 75% 65% at 50% 42%, rgba(78, 138, 110, 0.28) 0%, rgba(18, 30, 24, 0.94) 62%, #0B120F 100%)',
            }}
          />
        )}

        {/* Scrim gradien gelap kontras tinggi agar tipografi terbaca tajam dari seberang ballroom */}
        <div
          className="absolute inset-0 transition-opacity duration-500"
          style={{
            background: isGreetingVisible
              ? 'linear-gradient(180deg, rgba(10,16,13,0.68) 0%, rgba(10,16,13,0.78) 52%, rgba(10,16,13,0.86) 100%)'
              : 'linear-gradient(180deg, rgba(10,16,13,0.42) 0%, rgba(10,16,13,0.52) 55%, rgba(10,16,13,0.76) 100%)',
          }}
        />
      </div>

      {/* 2. Keadaan Idle: Judul Pasangan / Acara yang Tenang & Bersih */}
      <div
        className={`relative z-10 flex max-w-5xl flex-col items-center px-8 text-center transition-[opacity,transform] duration-500 ${
          isGreetingVisible && !leaving
            ? 'pointer-events-none scale-[0.98] opacity-0'
            : 'scale-100 opacity-100'
        }`}
        aria-hidden={isGreetingVisible}
      >
        {couple && (
          <p className="text-xs font-semibold uppercase tracking-[0.34em] text-[#A8D5BE] sm:text-sm">
            Selamat Datang
          </p>
        )}
        <h1 className="mt-4 font-display text-[clamp(2.4rem,6.6vw,5.25rem)] font-semibold leading-[1.08] tracking-[-0.02em] text-[#FAF7F4] drop-shadow-[0_4px_20px_rgba(0,0,0,0.45)]">
          {idleTitle}
        </h1>
        {(eventDate || venueName) && (
          <p className="mt-4 text-[clamp(1rem,2vw,1.45rem)] font-medium text-[#D6DFDA]">
            {eventDate}
            {eventDate && venueName ? ' · ' : ''}
            {venueName}
          </p>
        )}
      </div>

      {/* 3. Lapisan Sapaan Tamu Check-In (15 detik tahan / langsung pindah saat tamu berikutnya tiba) */}
      {active && (
        <div
          key={active.id}
          role="status"
          aria-live="polite"
          className={`absolute inset-0 z-20 flex flex-col items-center justify-center px-8 text-center sm:px-14 ${
            leaving ? 'sapa-greet-out' : 'sapa-greet-in'
          }`}
        >
          <p className="text-sm font-semibold uppercase tracking-[0.32em] text-[#98D8B8] sm:text-lg">
            Selamat Datang
          </p>

          <h2 className="mt-4 flex max-w-6xl flex-wrap items-center justify-center gap-4 font-display text-[clamp(2.6rem,7.2vw,5.75rem)] font-bold leading-[1.08] tracking-[-0.02em] text-[#FAF7F4] drop-shadow-[0_6px_28px_rgba(0,0,0,0.55)]">
            <span>{active.name}</span>
            {active.isVip && (
              <span className="inline-flex items-center gap-1.5 rounded-full border border-[#F2BA68]/45 bg-[#352716] px-4 py-1.5 font-sans text-sm font-bold tracking-normal text-[#F7CA7D] sm:text-base">
                <Crown size={18} aria-hidden /> VIP
              </span>
            )}
          </h2>

          {active.tableName && (
            <div className="mt-6 inline-flex items-center gap-2 rounded-full border border-[#FAF7F4]/20 bg-[#15201B] px-5 py-2 text-lg font-semibold text-[#D6DFDA] sm:text-2xl">
              <span className="text-[#93A199]">Meja</span>
              <span className="font-bold text-[#FAF7F4]">{active.tableName}</span>
            </div>
          )}

          {couple && (
            <p className="mt-10 text-xs font-medium tracking-[0.2em] uppercase text-[#B7C4BD]/85 sm:text-sm">
              {couple}
            </p>
          )}
        </div>
      )}

      {/* 4. Bubble Wishes Opsional (tersembunyi halus saat nama tamu sedang tampil agar fokus 100%) */}
      {showWishes && (
        <BubbleWishesOverlay
          wishes={wishes}
          theme="dark"
          position="bottom-left"
          hidden={isGreetingVisible && !leaving}
        />
      )}

      {/* 5. Kontrol Senyap Sudut Kanan Atas (auto-hide 3 detik) */}
      <div
        onMouseEnter={() => {
          hudHoverRef.current = true
          setHudVisible(true)
          if (hudTimerRef.current !== null) window.clearTimeout(hudTimerRef.current)
        }}
        onMouseLeave={() => {
          hudHoverRef.current = false
          pokeHud()
        }}
        className={`fixed right-4 top-4 z-40 flex items-center gap-1.5 rounded-full border border-[#FAF7F4]/16 bg-[#16201B] p-1 shadow-[0_10px_28px_-8px_rgba(0,0,0,0.55)] transition-[opacity,transform] duration-200 ${
          hudVisible
            ? 'pointer-events-auto translate-y-0 opacity-100'
            : 'pointer-events-none -translate-y-1.5 opacity-0 focus-within:pointer-events-auto focus-within:translate-y-0 focus-within:opacity-100'
        }`}
      >
        <button
          type="button"
          aria-pressed={showWishes}
          onClick={handleToggleWishes}
          title={showWishes ? 'Sembunyikan Bubble Wishes di TV' : 'Tampilkan Bubble Wishes di TV'}
          className={`inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold transition-[transform,background-color,color] duration-150 active:scale-[0.97] ${
            showWishes
              ? 'bg-[#4E8A6E] text-white'
              : 'text-[#C9D2CC] hover:bg-[#222E28] hover:text-[#FAF7F4]'
          }`}
        >
          <MessageSquareHeart size={13} aria-hidden />
          <span>Ucapan</span>
        </button>

        <button
          type="button"
          onClick={() => void handleToggleFullscreen()}
          aria-label={isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
          title={isFullscreen ? 'Keluar Layar Penuh' : 'Layar Penuh'}
          className="inline-flex h-8 items-center gap-1.5 rounded-full px-3 text-xs font-semibold text-[#C9D2CC] transition-[transform,background-color,color] duration-150 hover:bg-[#222E28] hover:text-[#FAF7F4] active:scale-[0.97]"
        >
          {isFullscreen ? (
            <>
              <Minimize2 size={13} aria-hidden />
              <span className="hidden sm:inline">Keluar</span>
            </>
          ) : (
            <>
              <Maximize2 size={13} aria-hidden />
              <span className="hidden sm:inline">Layar Penuh</span>
            </>
          )}
        </button>
      </div>
    </main>
  )
}
