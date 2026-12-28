import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowRight, Calendar, Camera, Download, QrCode, RefreshCw, Users } from 'lucide-react'
import { fetchPublicInvitation, type PublicInvitationData } from '../data/repository'
import { buildInvitationAlbumUrl } from '../features/album/inviteMeta'
import InvitationEnvelope from '../components/InvitationEnvelope'
import { downloadQrPassCard, drawQrToCanvas } from '../lib/qrPassCard'
import { publicInvitationPath, qrPassPayload } from '../lib/inviteToken'
import { fullName } from '../lib/guests'
import { formatDate } from '../lib/format'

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

  const cfg = data?.event.invitationConfig ?? {}
  const guest = data?.guest
  const isReady = Boolean(!loading && data && guest)
  const isFailed = Boolean(!loading && (errorReason || !data || !guest))

  const displayPax = useMemo(() => {
    if (!guest) return 1
    if (guest.rsvpStatus === 'attending' && guest.rsvpPax) return guest.rsvpPax
    return Math.max(1, guest.peopleInvited)
  }, [guest])

  useEffect(() => {
    if (!guest) return
    const canvas = qrRef.current
    if (!canvas) return
    drawQrToCanvas(canvas, qrPassPayload(guest.inviteToken), {
      modulePx: quickQrMode ? 7 : 6,
      padModules: 2,
      dark: '#1F1D1B',
      light: '#FFFFFF',
    })
  }, [guest, quickQrMode])

  if (isFailed) {
    const isNetwork = errorReason === 'network'
    return (
      <div className="invite-page min-h-[100dvh] overflow-y-auto bg-canvas">
        <main className="flex min-h-[100dvh] flex-col p-6">
          <div className="card my-auto mx-auto w-full max-w-md space-y-4 p-8 text-center">
            <h1 className="font-display text-2xl font-semibold text-ink">
              {isNetwork ? 'Gagal memuat Kartu Akses' : 'Kartu Akses tidak tersedia'}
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

  const couple = cfg.coupleNames?.trim() || data?.event.name?.trim() || 'Kartu Akses Tamu'
  const displayDate = cfg.eventDate?.trim() || (data?.event.date ? formatDate(data.event.date) : '')
  const displayTime = cfg.eventTime?.trim() || ''
  const venueName = cfg.venueName?.trim() || ''
  const guestLine = guest ? fullName(guest) : ''
  const albumHref =
    data && guest ? buildInvitationAlbumUrl(data.event.albumSlug, guest.inviteToken || token) : null
  const fullInvitationHref = publicInvitationPath(guest?.inviteToken || token)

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
                    {guest.tableName && (
                      <span className="inline-flex items-center rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold text-primary-text">
                        Meja {guest.tableName}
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

  return (
    <InvitationEnvelope ready={isReady} failed={isFailed}>
      {data && guest ? (
        <main className="mx-auto flex min-h-full w-full max-w-[420px] flex-col justify-center px-4 py-6 pb-[max(2.5rem,env(safe-area-inset-bottom))]">
          {/* Satu Kartu Tiket Terpadu: Kartu Akses QR + Perforasi + Stub Album Acara (opsional) */}
          <article className="overflow-hidden rounded-3xl border border-line bg-surface shadow-soft">
            <div className="h-1.5 bg-primary-solid" aria-hidden />

            <div className={`px-5 pt-6 text-center sm:px-6 ${albumHref ? 'pb-5' : 'pb-6'}`}>
              <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-primary-text">
                Kartu Akses Tamu
              </p>
              <h1 className="mt-1.5 font-display text-2xl font-semibold leading-tight text-ink [overflow-wrap:anywhere] sm:text-[1.75rem]">
                {couple}
              </h1>

              {(displayDate || displayTime || venueName) && (
                <div className="mt-2 space-y-0.5 text-xs text-mute">
                  {(displayDate || displayTime) && (
                    <p className="inline-flex flex-wrap items-center justify-center gap-1.5 font-medium">
                      <Calendar size={13} className="shrink-0 text-primary-text" aria-hidden />
                      <span>
                        {displayDate}
                        {displayDate && displayTime ? ' · ' : ''}
                        {displayTime}
                      </span>
                    </p>
                  )}
                  {venueName && <p className="font-medium text-ink/80">{venueName}</p>}
                </div>
              )}

              {/* Identitas tamu */}
              <div className="mt-4 rounded-2xl bg-subtle/60 px-4 py-3">
                <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">
                  Kepada Yth.
                </p>
                <p className="mt-0.5 text-lg font-bold leading-snug text-ink [overflow-wrap:anywhere]">
                  {guestLine}
                </p>
                <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                  <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2.5 py-0.5 text-xs font-bold tabular-nums text-ink ring-1 ring-line">
                    <Users size={12} className="text-mute" aria-hidden />
                    {displayPax} orang
                  </span>
                  {guest.tableName && (
                    <span className="inline-flex items-center rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold text-primary-text">
                      Meja {guest.tableName}
                    </span>
                  )}
                </div>
              </div>

              {/* Zona QR utama — siap pindai di meja registrasi */}
              <div className="mt-5 space-y-3">
                <div className="mx-auto inline-block max-w-full rounded-2xl border border-line bg-white p-2.5 shadow-soft">
                  <canvas
                    ref={qrRef}
                    className="mx-auto block max-w-full rounded-lg"
                    style={{ imageRendering: 'pixelated' }}
                    aria-label="Kode QR tamu"
                  />
                </div>
                <div>
                  <p className="font-mono text-xs font-bold tracking-wider text-ink">
                    Kode: {guest.inviteToken}
                  </p>
                  <p className="mt-0.5 text-xs text-mute">
                    Tunjukkan kode QR ini di meja registrasi
                  </p>
                </div>
                <div className="space-y-1.5 pt-1">
                  <button
                    type="button"
                    className="btn-primary flex min-h-[48px] w-full items-center justify-center gap-2"
                    onClick={triggerDownloadQr}
                  >
                    <Download size={18} aria-hidden /> Unduh / Simpan QR
                  </button>
                  {qrDownloaded && (
                    <p className="text-xs font-semibold text-primary-text">
                      Kartu QR disimpan ke perangkat Anda.
                    </p>
                  )}
                </div>
              </div>
            </div>

            {/* Perforasi tiket & stub Album Acara — hanya tampil bila event.albumSlug tersedia */}
            {albumHref && (
              <>
                <div className="relative flex items-center" aria-hidden>
                  <span className="-ml-3 h-6 w-6 shrink-0 rounded-full border border-line bg-canvas" />
                  <div className="mx-1.5 flex-1 border-t border-dashed border-line" />
                  <span className="-mr-3 h-6 w-6 shrink-0 rounded-full border border-line bg-canvas" />
                </div>

                <section className="px-5 pb-5 pt-4 sm:px-6" aria-label="Album Acara">
                  <div className="flex items-start gap-3">
                    <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-bg text-primary-text">
                      <Camera size={19} aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <h2 className="font-display text-sm font-semibold text-ink">
                        Album Acara
                      </h2>
                      <p className="mt-0.5 text-xs leading-relaxed text-mute">
                        Abadikan &amp; lihat momen acara bersama tamu lain
                      </p>
                    </div>
                  </div>
                  <a
                    href={albumHref}
                    className="btn-tint mt-3.5 flex !min-h-[44px] w-full items-center justify-center gap-2 text-sm"
                  >
                    <Camera size={16} aria-hidden />
                    Buka Album Acara
                  </a>
                </section>
              </>
            )}
          </article>
        </main>
      ) : (
        <main className="min-h-full" aria-busy="true" />
      )}
    </InvitationEnvelope>
  )
}
