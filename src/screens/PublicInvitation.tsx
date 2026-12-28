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
  submitPublicRsvp,
  type PublicInvitationData,
  type PublicRsvpDecision,
} from '../data/repository'
import type { EventWish } from '../data/types'
import { fetchPublicWishes, submitEventWish } from '../data/wishes'
import { buildInvitationAlbumUrl } from '../features/album/inviteMeta'
import {
  hydrateInvitationConfig,
  resolveLiveEventDisplay,
  resolveTemplateId,
  type InvitationTemplateId,
} from '../features/invitation/schema'
import { downloadQrPassCard, drawQrToCanvas } from '../lib/qrPassCard'
import { publicInvitationPath, qrPassPayload } from '../lib/inviteToken'
import { extractInvitationRoute } from '../lib/publicRoutes'
import { fullName } from '../lib/guests'
import { formatTableBadgeLabel } from '../lib/format'

const InvitationRenderer = lazy(() => import('../features/invitation/InvitationRenderer'))

type LoadError = 'unavailable' | 'network' | null

function readQuickQrQuery(): boolean {
  if (typeof window === 'undefined') return false
  const params = new URLSearchParams(window.location.search)
  const raw = params.get('qr')
  return raw === '1' || raw === 'true'
}

export default function PublicInvitation({ token }: { token: string }) {
  const [loading, setLoading] = useState(true)
  const [errorReason, setErrorReason] = useState<LoadError>(null)
  const [data, setData] = useState<PublicInvitationData | null>(null)
  const [qrDownloaded, setQrDownloaded] = useState(false)
  const [quickQrMode, setQuickQrMode] = useState<boolean>(() => readQuickQrQuery())
  const qrRef = useRef<HTMLCanvasElement>(null)
  const qrTimerRef = useRef<number | null>(null)

  const [wishes, setWishes] = useState<EventWish[]>([])
  const [wishesLoading, setWishesLoading] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    setErrorReason(null)
    const res = await fetchPublicInvitation(token)
    if (!res.ok) {
      setErrorReason(res.reason)
      setData(null)
    } else {
      setData(res.data)
    }
    setLoading(false)
  }, [token])

  useEffect(() => {
    void load()
  }, [load])

  useEffect(() => {
    return () => {
      if (qrTimerRef.current !== null) window.clearTimeout(qrTimerRef.current)
    }
  }, [])

  const guest = data?.guest
  const isFailed = Boolean(!loading && (errorReason || !data || !guest))

  // Muat ucapan yang sudah disetujui admin saat membuka undangan lengkap
  useEffect(() => {
    if (quickQrMode || !data?.event.id) return
    let cancelled = false
    setWishesLoading(true)
    void fetchPublicWishes({
      eventId: data.event.id,
      inviteToken: guest?.inviteToken || token,
      limit: 60,
    }).then((res) => {
      if (cancelled) return
      setWishesLoading(false)
      if (res.ok) setWishes(res.data)
    })
    return () => {
      cancelled = true
    }
  }, [data?.event.id, guest?.inviteToken, quickQrMode, token])

  const displayPax = useMemo(() => {
    if (!guest) return 1
    if (guest.rsvpStatus === 'attending' && guest.rsvpPax) return guest.rsvpPax
    return Math.max(1, guest.peopleInvited)
  }, [guest])

  useEffect(() => {
    if (!quickQrMode || !guest) return
    const canvas = qrRef.current
    if (!canvas) return
    drawQrToCanvas(canvas, qrPassPayload(guest.inviteToken), {
      modulePx: 7,
      padModules: 2,
      dark: '#1F1D1B',
      light: '#FFFFFF',
    })
  }, [guest, quickQrMode])

  const activeTemplateId: InvitationTemplateId = useMemo(
    () => resolveTemplateId(data?.event.invitationTemplate),
    [data?.event.invitationTemplate],
  )

  const hydratedConfig = useMemo(() => {
    if (!data) return null
    return hydrateInvitationConfig(data.event.invitationConfig, {
      eventName: data.event.name,
      eventDate: data.event.date,
      welcomeBackdropUrls: data.event.welcomeBackdropUrls,
      templateId: activeTemplateId,
    })
  }, [data, activeTemplateId])

  const handleSubmitWish = useCallback(
    async (input: { authorName: string; message: string }) => {
      if (!guest) {
        return { ok: false as const, message: 'Undangan tidak valid.' }
      }
      const res = await submitEventWish({
        inviteToken: guest.inviteToken || token,
        authorName: input.authorName,
        message: input.message,
      })
      if (!res.ok) return { ok: false as const, message: res.message }
      // Ucapan baru berstatus 'pending' — tidak langsung tampil sampai disetujui admin.
      return { ok: true as const }
    },
    [guest, token],
  )

  const handleSubmitRsvp = useCallback(
    async (input: { status: PublicRsvpDecision; pax?: number | null; note?: string | null }) => {
      if (!guest) {
        return { ok: false as const, message: 'Undangan tidak valid.' }
      }
      const res = await submitPublicRsvp({
        token: guest.inviteToken || token,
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
    [guest, token],
  )

  if (isFailed) {
    const isNetwork = errorReason === 'network'
    return (
      <div className="invite-page min-h-[100dvh] overflow-y-auto bg-canvas">
        <main className="flex min-h-[100dvh] flex-col p-6">
          <div className="card my-auto mx-auto w-full max-w-md space-y-4 p-8 text-center">
            <h1 className="font-display text-2xl font-semibold text-ink">
              {isNetwork ? 'Gagal memuat Undangan' : 'Undangan tidak tersedia'}
            </h1>
            <p className="text-sm leading-relaxed text-mute">
              {isNetwork
                ? 'Koneksi internet sedang bermasalah. Silakan periksa jaringan Anda lalu coba lagi.'
                : 'Tautan tidak ditemukan atau belum diaktifkan oleh penyelenggara acara.'}
            </p>
            {isNetwork && (
              <button type="button" className="btn-primary mx-auto" onClick={() => void load()}>
                <RefreshCw size={17} aria-hidden /> Coba Lagi
              </button>
            )}
          </div>
        </main>
      </div>
    )
  }

  const liveDisplay = resolveLiveEventDisplay({
    eventName: data?.event.name,
    eventDate: data?.event.date,
    invitationConfig: data?.event.invitationConfig,
  })
  const couple = liveDisplay.coupleNames || 'Kartu Akses Tamu'
  const displayDate = liveDisplay.eventDateLabel
  const venueName = liveDisplay.venueName
  const guestLine = guest ? fullName(guest) : ''
  const tableBadge = formatTableBadgeLabel(guest?.tableName)
  const albumHref =
    data && guest ? buildInvitationAlbumUrl(data.event.albumSlug, guest.inviteToken || token) : null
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
    downloadQrPassCard({
      inviteToken: guest.inviteToken,
      guestTitle: guest.title,
      guestName: guest.name,
      pax: displayPax,
      tableName: guest.tableName,
      coupleNames: couple,
      eventDate: displayDate || undefined,
      venueName: venueName || undefined,
    })
    setQrDownloaded(true)
    if (qrTimerRef.current !== null) window.clearTimeout(qrTimerRef.current)
    qrTimerRef.current = window.setTimeout(() => setQrDownloaded(false), 3000)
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
  if (quickQrMode) {
    return (
      <div className="invite-page min-h-[100dvh] overflow-y-auto bg-canvas">
        <main className="mx-auto flex min-h-[100dvh] w-full max-w-[420px] flex-col px-4 py-6 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
          {data && guest ? (
            <article className="my-auto overflow-hidden rounded-3xl border border-line bg-surface shadow-soft">
              <div className="h-1.5 bg-primary-solid" aria-hidden />
              <div className="px-5 pb-6 pt-6 text-center sm:px-6">
                <div className="inline-flex items-center gap-1.5 rounded-full bg-primary-bg px-3 py-1 text-[11px] font-bold uppercase tracking-[0.16em] text-primary-text">
                  <QrCode size={13} aria-hidden />
                  Kartu QR Hari-H
                </div>
                <h1 className="mt-2 font-display text-xl font-semibold leading-tight text-ink [overflow-wrap:anywhere] sm:text-2xl">
                  {couple}
                </h1>
                {(displayDate || venueName) && (
                  <p className="mt-1 text-xs font-medium text-mute">
                    {[displayDate, venueName].filter(Boolean).join(' · ')}
                  </p>
                )}

                <div className="mt-4 rounded-2xl bg-subtle/60 px-4 py-3">
                  <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">
                    Tamu Undangan
                  </p>
                  <p className="mt-0.5 text-lg font-bold leading-snug text-ink [overflow-wrap:anywhere]">
                    {guestLine}
                  </p>
                  <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                    <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2.5 py-0.5 text-xs font-bold tabular-nums text-ink ring-1 ring-line">
                      <Users size={12} className="text-mute" aria-hidden />
                      {displayPax} orang
                    </span>
                    {tableBadge && (
                      <span className="inline-flex items-center rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold text-primary-text">
                        {tableBadge}
                      </span>
                    )}
                  </div>
                </div>

                <div className="mt-5 space-y-3">
                  <div className="mx-auto inline-block max-w-full rounded-2xl border border-line bg-white p-3 shadow-soft">
                    <canvas
                      ref={qrRef}
                      className="mx-auto block max-w-full rounded-lg"
                      style={{ imageRendering: 'pixelated' }}
                      aria-label="Kode QR kehadiran tamu"
                    />
                  </div>
                  <div>
                    <p className="font-mono text-xs font-bold tracking-wider text-ink">
                      Kode: {guest.inviteToken}
                    </p>
                    <p className="mt-0.5 text-xs text-mute">
                      Simpan gambar QR ini agar registrasi Hari-H lebih cepat
                    </p>
                  </div>
                  <div className="space-y-2 pt-1">
                    <button
                      type="button"
                      className="btn-primary flex min-h-[50px] w-full items-center justify-center gap-2 text-sm font-bold"
                      onClick={triggerDownloadQr}
                    >
                      <Download size={18} aria-hidden /> Unduh / Simpan QR
                    </button>
                    {qrDownloaded && (
                      <p className="text-xs font-semibold text-primary-text">
                        Kartu QR disimpan ke perangkat Anda.
                      </p>
                    )}
                    <a
                      href={fullInvitationHref}
                      onClick={(e) => {
                        e.preventDefault()
                        openFullInvitation()
                      }}
                      className="inline-flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl px-3 py-2 text-xs font-semibold text-mute transition-colors hover:bg-subtle hover:text-ink"
                    >
                      <span>Lihat undangan lengkap</span>
                      <ArrowRight size={13} aria-hidden />
                    </a>
                  </div>
                </div>
              </div>
            </article>
          ) : (
            <div className="card my-auto mx-auto w-full max-w-sm p-8 text-center" aria-busy="true">
              <p className="text-sm font-semibold text-mute">Memuat Kartu QR Hari-H…</p>
            </div>
          )}
        </main>
      </div>
    )
  }

  /* ==================== UNDANGAN DIGITAL LENGKAP (LAZY TEMPLATE) ==================== */
  if (loading || !data || !guest || !hydratedConfig) {
    return (
      <main
        className="flex min-h-[100dvh] items-center justify-center bg-canvas p-6"
        role="status"
        aria-busy="true"
      >
        <p className="font-display text-base italic text-mute">Menyiapkan undangan Anda…</p>
      </main>
    )
  }

  return (
    <Suspense
      fallback={
        <main
          className="flex min-h-[100dvh] items-center justify-center bg-canvas p-6"
          role="status"
          aria-busy="true"
        >
          <p className="font-display text-base italic text-mute">Menyiapkan undangan Anda…</p>
        </main>
      }
    >
      <InvitationRenderer
        templateId={activeTemplateId}
        config={hydratedConfig}
        guest={guest}
        eventName={data.event.name}
        albumHref={albumHref}
        videoMode={data.event.invitationVideoMode}
        wishes={wishes}
        wishesLoading={wishesLoading}
        onSubmitWish={handleSubmitWish}
        onSubmitRsvp={handleSubmitRsvp}
      />
    </Suspense>
  )
}
