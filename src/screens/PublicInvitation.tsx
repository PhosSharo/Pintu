/**
 * Halaman Undangan Digital Publik (`/i/:token`) & Kartu QR Hari-H Instan (`/i/:token?qr=1`).
 *
 * - `/i/:token?qr=1` tetap menjadi tampilan Kartu QR Hari-H sub-detik tanpa animasi
 *   pembuka dan tanpa mengunduh bundel split-screen desktop maupun template undangan.
 * - `/i/:token` memuat `InvitationRenderer` secara lazy-loaded (Ivory Editorial atau
 *   Keraton Royal, dengan split-screen ala Viding pada layar desktop/lanskap >= 900px)
 *   lengkap dengan Kartu Akses QR Hari-H, Album Acara, Video, Amplop Digital / QRIS,
 *   musik latar pintar, serta Ucapan & Doa termoderasi (+ Balasan Pengantin).
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Download, QrCode, RefreshCw, Users } from 'lucide-react'
import {
  fetchPublicInvitation,
  fetchPublicWishesLite,
  getPrefetchedInvitation,
  submitPublicRsvp,
  submitPublicWishLite,
  type PublicInvitationData,
  type PublicRsvpDecision,
} from '../data/public-invitation'
import type { EventWish } from '../data/types'
import { buildInvitationAlbumUrl } from '../features/album/inviteMeta'
import {
  preloadInvitationHeroAsset,
  preloadInvitationTemplateChunk,
  waitForInvitationAssetsReady,
  INVITATION_HERO_DECODE_TIMEOUT_MS,
} from '../features/invitation/preloadTemplate'
import {
  applyInvitationVariant,
  hydrateInvitationConfig,
  resolveLiveEventDisplay,
  resolvePreloaderConfig,
  resolveTemplateId,
  resolveWaShareThumbnail,
  type InvitationTemplateId,
} from '../features/invitation/schema'
import {
  publicInvitationPath,
  resolveEventVanitySlug,
} from '../lib/inviteToken'
import { buildCompactGuestQrPayload } from '../lib/qrPipeline'
import { extractInvitationRoute } from '../lib/publicRoutes'
import { fullName } from '../lib/guestName'
import { formatTableBadgeLabel } from '../lib/format'
import { formatInvitationOgTitle } from '../lib/waOgCrawler'
import NeroLoadingScreen, {
  NeroLoadingOverlay,
  invitationLoaderTone,
} from '../components/NeroLoadingScreen'

const InvitationRenderer = lazy(() => import('../features/invitation/InvitationRenderer'))
const InvitationPreloader = lazy(() => import('../features/invitation/InvitationPreloader'))

function upsertMetaTag(attr: 'property' | 'name', key: string, content: string): void {
  if (typeof document === 'undefined' || !content) return
  const selector = `meta[${attr}="${key}"]`
  let el = document.head.querySelector(selector)
  if (!el) {
    el = document.createElement('meta')
    el.setAttribute(attr, key)
    document.head.appendChild(el)
  }
  el.setAttribute('content', content)
}


type LoadError = 'unavailable' | 'network' | 'event_mismatch' | 'module_disabled' | null

function readQuickQrQuery(): boolean {
  if (typeof window === 'undefined') return false
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('qr')
  return raw === '1' || raw === 'true'
}

function applyInvitationSurfaceTokens(templateId: InvitationTemplateId): void {
  if (typeof document === 'undefined') return
  const root = document.documentElement
  const palette =
    templateId === 'keraton-noir-25d'
      ? { bg: '#090B0A', scheme: 'dark', themeColor: '#090B0A' }
      : templateId === 'palembang-papercut'
        ? { bg: '#4A1619', scheme: 'dark', themeColor: '#4A1619' }
        : { bg: '#FAF7F4', scheme: 'light', themeColor: '#FAF7F4' }

  root.dataset.route = 'invitation'
  root.dataset.invitationTheme = templateId
  root.style.backgroundColor = palette.bg
  root.style.colorScheme = palette.scheme
  const meta = document.querySelector('meta[name="theme-color"]')
  if (meta) meta.setAttribute('content', palette.themeColor)
}

export default function PublicInvitation({
  token,
  eventSlug = null,
}: {
  token: string
  eventSlug?: string | null
}) {
  const initialPrefetched = getPrefetchedInvitation(token, eventSlug)
  const [loading, setLoading] = useState(!initialPrefetched)
  const [errorReason, setErrorReason] = useState<LoadError>(null)
  const [data, setData] = useState<PublicInvitationData | null>(initialPrefetched)
  const [themeApplied, setThemeApplied] = useState(false)
  const [assetsReady, setAssetsReady] = useState(false)
  const [qrDownloaded, setQrDownloaded] = useState(false)
  const [quickQrMode, setQuickQrMode] = useState<boolean>(() => readQuickQrQuery())
  const qrRef = useRef<HTMLCanvasElement>(null)
  const qrTimerRef = useRef<number | null>(null)

  const [wishes, setWishes] = useState<EventWish[]>([])
  const [wishesLoading, setWishesLoading] = useState(false)
  const [invitationOpened, setInvitationOpened] = useState(false)
  const [preloaderRevealed, setPreloaderRevealed] = useState(false)
  const [preloaderDone, setPreloaderDone] = useState(false)

  const load = useCallback(
    async (fresh = false) => {
      setPreloaderRevealed(false)
      setPreloaderDone(false)
      if (!fresh) {
        const hit = getPrefetchedInvitation(token, eventSlug)
        if (hit) {
          setData(hit)
          setErrorReason(null)
          setLoading(false)
          if (!readQuickQrQuery()) {
            preloadInvitationTemplateChunk(hit.event.invitationTemplate)
            preloadInvitationHeroAsset(hit)
          }
          return
        }
      }
      setLoading(true)
      setErrorReason(null)
      setAssetsReady(false)
      setThemeApplied(false)
      const res = await fetchPublicInvitation(token, { fresh, eventSlug })
      if (!res.ok) {
        setErrorReason(res.reason)
        setData(null)
      } else {
        setData(res.data)
        if (!readQuickQrQuery()) {
          preloadInvitationTemplateChunk(res.data.event.invitationTemplate)
          preloadInvitationHeroAsset(res.data)
        }
      }
      setLoading(false)
    },
    [token, eventSlug],
  )

  useEffect(() => {
    void load(false)
  }, [load])

  useEffect(() => {
    return () => {
      if (qrTimerRef.current !== null) window.clearTimeout(qrTimerRef.current)
    }
  }, [])

  const guest = data?.guest
  const guestbookEnabled = data?.event.entitlements.guestbook ?? true
  const seatingEnabled = Boolean(
    data?.event.entitlements.guestbook && data?.event.entitlements.seating,
  )
  const effectiveQuickQrMode = quickQrMode && guestbookEnabled
  const isFailed = Boolean(!loading && (errorReason || !data || !guest))
  const resolvedEventSlug = useMemo(
    () =>
      eventSlug ||
      resolveEventVanitySlug({
        slug: data?.event.slug,
        portalSlug: data?.event.portalSlug,
        name: data?.event.name,
        invitationConfig: data?.event.invitationConfig,
      }),
    [
      data?.event.invitationConfig,
      data?.event.name,
      data?.event.portalSlug,
      data?.event.slug,
      eventSlug,
    ],
  )

  // Tunda pemuatan ucapan sampai tirai "Buka Undangan" selesai terbuka agar jalur kritis
  // sampul & animasi tirai 60fps tidak pernah bersaing dengan RPC maupun re-render React.
  useEffect(() => {
    if (effectiveQuickQrMode || !invitationOpened || !data?.event.id) return
    let cancelled = false
    const timer = window.setTimeout(() => {
      if (cancelled) return
      setWishesLoading(true)
      void fetchPublicWishesLite({
        eventId: data.event.id,
        inviteToken: guest?.inviteToken || token,
        limit: 60,
      }).then((res) => {
        if (cancelled) return
        setWishesLoading(false)
        if (res.ok) setWishes(res.data)
      })
    }, 1150)
    return () => {
      cancelled = true
      window.clearTimeout(timer)
    }
  }, [data?.event.id, effectiveQuickQrMode, guest?.inviteToken, invitationOpened, token])

  const displayPax = useMemo(() => {
    if (!guest) return 1
    if (guest.rsvpStatus === 'attending' && guest.rsvpPax) return guest.rsvpPax
    return Math.max(1, guest.peopleInvited)
  }, [guest])

  useEffect(() => {
    if (!effectiveQuickQrMode || !guest) return
    let cancelled = false
    void import('../lib/qrPassCard')
      .then(({ drawQrToCanvas, QR_PASS_BG_HEX, QR_PASS_FG_HEX, QR_PASS_QUIET_ZONE_MODULES }) => {
        if (cancelled) return
        const canvas = qrRef.current
        if (!canvas) return
        drawQrToCanvas(
          canvas,
          buildCompactGuestQrPayload({ token: guest.inviteToken, eventSlug: resolvedEventSlug }),
          {
            modulePx: 7,
            padModules: QR_PASS_QUIET_ZONE_MODULES,
            dark: QR_PASS_FG_HEX,
            light: QR_PASS_BG_HEX,
          },
        )
      })
      .catch(() => undefined)
    return () => {
      cancelled = true
    }
  }, [effectiveQuickQrMode, guest, resolvedEventSlug])

  const activeTemplateId: InvitationTemplateId = useMemo(
    () => resolveTemplateId(data?.event.invitationTemplate),
    [data?.event.invitationTemplate],
  )

  // Gerbang anti-glitch (langkah 2 & 3): terapkan token tema CSS + tunggu pra-dekode gambar hero
  // (`img.decode()` dengan batas aman 1,8 dtk) & chunk template aktif sebelum layar muat memudar keluar.
  useEffect(() => {
    if (loading || !data) return
    let cancelled = false
    applyInvitationSurfaceTokens(activeTemplateId)
    setThemeApplied(true)
    setAssetsReady(false)
    void waitForInvitationAssetsReady(data, {
      quickQr: effectiveQuickQrMode,
      timeoutMs: INVITATION_HERO_DECODE_TIMEOUT_MS,
    }).then(() => {
      if (!cancelled) setAssetsReady(true)
    })
    return () => {
      cancelled = true
    }
  }, [activeTemplateId, data, effectiveQuickQrMode, loading])

  const liveDisplay = useMemo(
    () =>
      resolveLiveEventDisplay({
        eventName: data?.event.name,
        eventDate: data?.event.date,
        invitationConfig: data?.event.invitationConfig,
      }),
    [data?.event.date, data?.event.invitationConfig, data?.event.name],
  )

  useEffect(() => {
    if (typeof document === 'undefined') return
    const ogTitle = formatInvitationOgTitle(liveDisplay.coupleNames, 'Undangan Digital')
    document.title = liveDisplay.coupleNames ? `${ogTitle} — NERO` : 'Undangan Digital'
    const origin = window.location.origin
    const thumb = resolveWaShareThumbnail(data?.event.invitationConfig, {
      origin,
      templateId: activeTemplateId,
      welcomeBackdropUrls: data?.event.welcomeBackdropUrls,
    })
    const imageUrl = thumb.absoluteUrl || thumb.url
    const description =
      [liveDisplay.eventDateLabel, liveDisplay.venueName].filter(Boolean).join(' · ') ||
      'Anda diundang menghadiri hari bahagia kami.'
    upsertMetaTag('property', 'og:type', 'website')
    upsertMetaTag('property', 'og:site_name', 'NERO')
    upsertMetaTag('property', 'og:title', ogTitle)
    upsertMetaTag('property', 'og:description', description)
    upsertMetaTag('property', 'og:image', imageUrl)
    if (/^https:\/\//i.test(imageUrl)) {
      upsertMetaTag('property', 'og:image:secure_url', imageUrl)
    }
    upsertMetaTag('property', 'og:url', window.location.href)
    upsertMetaTag('name', 'twitter:card', 'summary_large_image')
    upsertMetaTag('name', 'twitter:title', ogTitle)
    upsertMetaTag('name', 'twitter:description', description)
    upsertMetaTag('name', 'twitter:image', imageUrl)
  }, [
    activeTemplateId,
    data?.event.invitationConfig,
    data?.event.welcomeBackdropUrls,
    liveDisplay.coupleNames,
    liveDisplay.eventDateLabel,
    liveDisplay.venueName,
  ])

  const hydratedConfig = useMemo(() => {
    if (!data) return null
    const base = hydrateInvitationConfig(data.event.invitationConfig, {
      eventName: data.event.name,
      eventDate: data.event.date,
      welcomeBackdropUrls: data.event.welcomeBackdropUrls,
      templateId: activeTemplateId,
    })
    return applyInvitationVariant(base, {
      guestSessionScope: data.guest.sessionScope,
    })
  }, [data, activeTemplateId])

  const preloaderConfig = useMemo(
    () => resolvePreloaderConfig(hydratedConfig?.preloader),
    [hydratedConfig?.preloader],
  )
  const useEditorialPreloader =
    !effectiveQuickQrMode && Boolean(hydratedConfig) && preloaderConfig.style !== 'off'

  const handleSubmitWish = useCallback(
    async (input: { authorName: string; message: string }) => {
      if (!guest) {
        return { ok: false as const, message: 'Undangan tidak valid.' }
      }
      const res = await submitPublicWishLite({
        inviteToken: guest.inviteToken || token,
        eventSlug: resolvedEventSlug || eventSlug,
        authorName: input.authorName,
        message: input.message,
      })
      if (!res.ok) return { ok: false as const, message: res.message }
      // Ucapan baru berstatus 'pending' — tidak langsung tampil sampai disetujui admin.
      return { ok: true as const }
    },
    [eventSlug, guest, resolvedEventSlug, token],
  )

  const handleSubmitRsvp = useCallback(
    async (input: { status: PublicRsvpDecision; pax?: number | null; note?: string | null }) => {
      if (!guest) {
        return { ok: false as const, message: 'Undangan tidak valid.' }
      }
      const res = await submitPublicRsvp({
        token: guest.inviteToken || token,
        eventSlug: resolvedEventSlug || eventSlug,
        status: input.status,
        pax: input.pax,
        note: input.note,
      })
      if (!res.ok) return { ok: false as const, message: res.message }
      setData((prev) =>
        prev
          ? {
              ...prev,
              guest: {
                ...prev.guest,
                rsvpStatus: res.data.rsvpStatus,
                rsvpPax: res.data.rsvpPax,
                rsvpNote: res.data.rsvpNote,
                rsvpAt: res.data.rsvpAt,
              },
            }
          : prev,
      )
      return { ok: true as const }
    },
    [eventSlug, guest, resolvedEventSlug, token],
  )

  const loaderTone = data ? invitationLoaderTone(activeTemplateId) : 'invitation-ivory'
  const holdingGate = loading || (!isFailed && (!data || !guest || !themeApplied || !assetsReady))
  const showBaseOverlay = useEditorialPreloader
    ? loading || (!isFailed && (!data || !guest || !themeApplied))
    : holdingGate
  const showEditorialPreloader =
    useEditorialPreloader && Boolean(data && guest && hydratedConfig && themeApplied) && !preloaderDone
  const shouldMountInvitation =
    Boolean(data && guest && hydratedConfig && themeApplied) &&
    (useEditorialPreloader ? preloaderRevealed : assetsReady)

  if (isFailed) {
    const isNetwork = errorReason === 'network'
    const isMismatch = errorReason === 'event_mismatch'
    const isModuleDisabled = errorReason === 'module_disabled'
    return (
      <>
        <NeroLoadingOverlay visible={false} tone="invitation-ivory" label="Menyiapkan undangan" />
        <div className="invite-page min-h-[100dvh] overflow-y-auto bg-canvas">
          <main className="flex min-h-[100dvh] flex-col p-6">
            <div className="card animate-pop my-auto mx-auto w-full max-w-md space-y-4 p-8 text-center">
              <p className="font-display pl-[0.22em] text-xs font-semibold tracking-[0.22em] text-primary-text">
                NERO
              </p>
              <h1 className="font-display text-2xl font-semibold text-ink">
                {isNetwork
                  ? 'Gagal Memuat Undangan'
                  : isModuleDisabled
                    ? 'Undangan Digital Tidak Aktif'
                    : isMismatch
                      ? 'Tautan Tidak Sesuai Acara'
                      : 'Undangan Tidak Tersedia'}
              </h1>
              <p className="text-sm leading-relaxed text-mute">
                {isNetwork
                  ? 'Koneksi internet sedang bermasalah. Silakan periksa jaringan Anda lalu coba lagi.'
                  : isModuleDisabled
                    ? 'Acara ini tidak mengaktifkan layanan Undangan Digital. Silakan hubungi penyelenggara acara untuk informasi lebih lanjut.'
                    : isMismatch
                      ? 'Token undangan ini tidak terdaftar pada alamat acara yang Anda buka. Periksa kembali tautan resmi dari penyelenggara.'
                      : 'Tautan tidak ditemukan atau belum diaktifkan oleh penyelenggara acara.'}
              </p>
              {isNetwork && (
                <button type="button" className="btn-primary mx-auto" onClick={() => void load(true)}>
                  <RefreshCw size={17} aria-hidden /> Coba Lagi
                </button>
              )}
            </div>
          </main>
        </div>
      </>
    )
  }

  const couple = liveDisplay.coupleNames || 'Kartu Akses Tamu'
  const displayDate = liveDisplay.eventDateLabel
  const venueName = liveDisplay.venueName
  const guestLine = guest ? fullName(guest) : ''
  const tableBadge = seatingEnabled ? formatTableBadgeLabel(guest?.tableName) : null
  const albumHref =
    data && guest && data.event.entitlements.album
      ? buildInvitationAlbumUrl(data.event.albumSlug, guest.inviteToken || token)
      : null
  const fullInvitationHref = (() => {
    const cleanToken = guest?.inviteToken || token
    if (typeof window !== 'undefined' && window.location?.pathname) {
      const matched = extractInvitationRoute(window.location.pathname)
      if (matched) {
        const cleanPath = window.location.pathname.replace(/\/+$/, '')
        if (cleanPath) return cleanPath
      }
    }
    return publicInvitationPath(cleanToken)
  })()

  const triggerDownloadQr = () => {
    if (!guest) return
    void import('../lib/qrPassCard')
      .then(({ downloadQrPassCard }) => {
        downloadQrPassCard({
          inviteToken: guest.inviteToken,
          eventSlug: resolvedEventSlug,
          guestTitle: guest.title,
          guestName: guest.name,
          pax: displayPax,
          tableName: guest.tableName,
          coupleNames: couple,
          eventDate: displayDate || undefined,
          venueName: venueName || undefined,
          templateId: activeTemplateId,
          accentColor: hydratedConfig?.style.accentColor,
        })
        setQrDownloaded(true)
        if (qrTimerRef.current !== null) window.clearTimeout(qrTimerRef.current)
        qrTimerRef.current = window.setTimeout(() => setQrDownloaded(false), 3000)
      })
      .catch(() => undefined)
  }

  const openFullInvitation = () => {
    setQuickQrMode(false)
    if (typeof window !== 'undefined') {
      try {
        window.history.replaceState(null, '', fullInvitationHref)
      } catch {
        /* abaikan bila history dibatasi */
      }
    }
  }

  /* ======================== MODE INSTAN: /i/:token?qr=1 ======================== */
  if (effectiveQuickQrMode) {
    const isKeratonQr = activeTemplateId === 'keraton-noir-25d'
    const isPalembangQr = activeTemplateId === 'palembang-papercut'
    const qrAccent = hydratedConfig?.style.accentColor || (isKeratonQr ? '#D8B779' : isPalembangQr ? '#DFC079' : '#9E8356')
    const qrTheme = isPalembangQr
      ? {
          pageBg: '#4A1619',
          cardBg: '#541B1E',
          cardBorder: '#C9A25B',
          stripeBg: '#DFC079',
          badgeBg: 'rgba(223, 192, 121, 0.16)',
          badgeText: '#DFC079',
          ink: '#FAF4E8',
          mute: '#E5CFAF',
          guestBoxBg: '#3D1114',
          pillBg: '#541B1E',
          pillBorder: 'rgba(201, 162, 91, 0.45)',
          tableBg: '#DFC079',
          tableText: '#3A1114',
          btnBg: '#DFC079',
          btnText: '#3A1114',
        }
      : isKeratonQr
        ? {
            pageBg: '#090B0A',
            cardBg: '#141715',
            cardBorder: qrAccent,
            stripeBg: qrAccent,
            badgeBg: 'rgba(216, 183, 121, 0.14)',
            badgeText: qrAccent,
            ink: '#F5EFE4',
            mute: '#C5B89F',
            guestBoxBg: '#1B1F1D',
            pillBg: '#141715',
            pillBorder: 'rgba(216, 183, 121, 0.32)',
            tableBg: qrAccent,
            tableText: '#111312',
            btnBg: qrAccent,
            btnText: '#111312',
          }
        : {
            // Latar gelap anti-silau khusus layar QR Hari-H agar OLED ponsel tamu tidak menyilaukan kamera tablet di ballroom redup
            pageBg: '#101211',
            cardBg: '#181B19',
            cardBorder: '#34302B',
            stripeBg: qrAccent,
            badgeBg: 'rgba(158, 131, 86, 0.18)',
            badgeText: '#E2C99A',
            ink: '#F5F0E8',
            mute: '#B8B0A4',
            guestBoxBg: '#121513',
            pillBg: '#1F2320',
            pillBorder: '#35312B',
            tableBg: qrAccent,
            tableText: '#FAF7F4',
            btnBg: '#E7DCC9',
            btnText: '#161513',
          }

    return (
      <>
        <NeroLoadingOverlay visible={holdingGate} tone={loaderTone} label="Menyiapkan Kartu QR" />
        <div
          className="invite-page min-h-[100dvh] overflow-y-auto"
          style={{ backgroundColor: qrTheme.pageBg }}
        >
          <main className="mx-auto flex min-h-[100dvh] w-full max-w-[420px] flex-col px-4 py-6 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
            {data && guest ? (
            <article
              className="my-auto overflow-hidden rounded-3xl border shadow-soft"
              style={{
                backgroundColor: qrTheme.cardBg,
                borderColor: qrTheme.cardBorder,
                color: qrTheme.ink,
              }}
            >
              <div className="h-1.5" style={{ backgroundColor: qrTheme.stripeBg }} aria-hidden />
              <div className="px-5 pb-6 pt-6 text-center sm:px-6">
                <div
                  className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-bold uppercase tracking-[0.16em]"
                  style={{ backgroundColor: qrTheme.badgeBg, color: qrTheme.badgeText }}
                >
                  <QrCode size={13} aria-hidden />
                  Kartu QR Hari-H
                </div>
                <h1
                  className="mt-2 font-display text-xl font-semibold leading-tight [overflow-wrap:anywhere] sm:text-2xl"
                  style={{ color: qrTheme.ink }}
                >
                  {couple}
                </h1>
                {(displayDate || venueName) && (
                  <p className="mt-1 text-xs font-medium" style={{ color: qrTheme.mute }}>
                    {[displayDate, venueName].filter(Boolean).join(' · ')}
                  </p>
                )}

                <div
                  className="mt-4 rounded-2xl px-4 py-3"
                  style={{ backgroundColor: qrTheme.guestBoxBg }}
                >
                  <p
                    className="text-[11px] font-semibold uppercase tracking-[0.16em]"
                    style={{ color: qrTheme.mute }}
                  >
                    Tamu Undangan
                  </p>
                  <p
                    className="mt-0.5 text-lg font-bold leading-snug [overflow-wrap:anywhere]"
                    style={{ color: qrTheme.ink }}
                  >
                    {guestLine}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                    <span
                      className="inline-flex items-center gap-1 rounded-full border px-2.5 py-0.5 text-xs font-bold tabular-nums"
                      style={{
                        backgroundColor: qrTheme.pillBg,
                        borderColor: qrTheme.pillBorder,
                        color: qrTheme.ink,
                      }}
                    >
                      <Users size={12} style={{ color: qrTheme.mute }} aria-hidden />
                      {displayPax} orang
                    </span>
                    {tableBadge && (
                      <span
                        className="inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-bold"
                        style={{
                          backgroundColor: qrTheme.tableBg,
                          color: qrTheme.tableText,
                        }}
                      >
                        {tableBadge}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-5 space-y-3">
                  {/* Bingkai gelap + alas off-white #EAEAEA (anti-silau OLED, kontras >14:1) */}
                  <div
                    className="mx-auto inline-block max-w-full rounded-2xl border p-2.5 shadow-soft"
                    style={{
                      backgroundColor: '#0E100F',
                      borderColor: qrTheme.cardBorder,
                    }}
                  >
                    <div
                      className="rounded-xl p-2"
                      style={{ backgroundColor: '#EAEAEA' }}
                    >
                      <canvas
                        ref={qrRef}
                        className="mx-auto block max-w-full rounded-md"
                        style={{ imageRendering: 'pixelated' }}
                        aria-label="Kode QR kehadiran tamu"
                      />
                    </div>
                  </div>
                  <div>
                    <p
                      className="font-mono text-xs font-bold tracking-wider"
                      style={{ color: qrTheme.ink }}
                    >
                      Kode: {guest.inviteToken}
                    </p>
                    <p className="mt-0.5 text-xs" style={{ color: qrTheme.mute }}>
                      Simpan gambar QR ini agar registrasi Hari-H lebih cepat
                    </p>
                  </div>
                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      className="flex min-h-[50px] w-full items-center justify-center gap-2 rounded-2xl px-4 text-sm font-bold transition-[transform,opacity] duration-150 active:scale-[0.98]"
                      style={{ backgroundColor: qrTheme.btnBg, color: qrTheme.btnText }}
                      onClick={triggerDownloadQr}
                    >
                      <Download size={18} aria-hidden /> Unduh / Simpan QR
                    </button>
                    {qrDownloaded && (
                      <p className="text-xs font-semibold" style={{ color: qrTheme.badgeText }}>
                        Kartu QR disimpan ke perangkat Anda.
                      </p>
                    )}
                    <a
                      href={fullInvitationHref}
                      onClick={(e) => {
                        e.preventDefault()
                        openFullInvitation()
                      }}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold transition-opacity hover:opacity-80"
                      style={{ color: qrTheme.mute }}
                    >
                      <span>Lihat undangan lengkap</span>
                      <ArrowRight size={13} aria-hidden />
                    </a>
                  </div>
                </div>
              </div>
            </article>
            ) : null}
          </main>
        </div>
      </>
    )
  }

  /* ==================== UNDANGAN DIGITAL LENGKAP (LAZY TEMPLATE) ==================== */
  return (
    <>
      <NeroLoadingOverlay visible={showBaseOverlay} tone={loaderTone} label="Menyiapkan undangan" />
      {showEditorialPreloader && hydratedConfig && (
        <Suspense
          fallback={
            <div className="fixed inset-0 z-[96]">
              <NeroLoadingScreen tone={loaderTone} />
            </div>
          }
        >
          <InvitationPreloader
            templateId={activeTemplateId}
            config={hydratedConfig}
            externalReady={assetsReady}
            onBeginExit={() => setPreloaderRevealed(true)}
            onComplete={() => setPreloaderDone(true)}
          />
        </Suspense>
      )}
      {shouldMountInvitation && data && guest && hydratedConfig && (
        <Suspense fallback={null}>
          <InvitationRenderer
            templateId={activeTemplateId}
            config={hydratedConfig}
            guest={guest}
            eventName={data.event.name}
            eventSlug={resolvedEventSlug}
            albumHref={albumHref}
            videoMode={
              data.event.entitlements.invitation
                ? 'embed_and_upload'
                : data.event.invitationVideoMode
            }
            eventEntitlements={data.event.entitlements}
            wishes={wishes}
            wishesLoading={wishesLoading}
            onOpenedChange={setInvitationOpened}
            onSubmitWish={handleSubmitWish}
            onSubmitRsvp={handleSubmitRsvp}
          />
        </Suspense>
      )}
    </>
  )
}
