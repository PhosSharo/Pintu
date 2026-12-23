import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Calendar,
  Camera,
  Check,
  Copy,
  Download,
  ExternalLink,
  MapPin,
  Minus,
  Plus,
  RefreshCw,
  Shirt,
  Users,
} from 'lucide-react'
import {
  fetchPublicInvitation,
  submitPublicRsvp,
  type PublicInvitationData,
  type RsvpStatus,
} from '../data/repository'
import { buildInvitationAlbumUrl } from '../features/album/helpers'
import { downloadQrPassCard, drawQrToCanvas } from '../lib/qrPassCard'
import { qrPassPayload } from '../lib/inviteToken'
import { fullName } from '../lib/guests'
import { formatDate } from '../lib/format'

type LoadError = 'unavailable' | 'network' | null

function sanitizeExternalUrl(raw?: string): string | null {
  const trimmed = raw?.trim()
  if (!trimmed) return null
  return /^https?:\/\//i.test(trimmed) ? trimmed : null
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
  } catch {
    /* lanjut ke fallback */
  }
  try {
    const el = document.createElement('textarea')
    el.value = text
    el.setAttribute('readonly', '')
    el.style.position = 'fixed'
    el.style.opacity = '0'
    document.body.appendChild(el)
    el.select()
    const ok = document.execCommand('copy')
    el.remove()
    return ok
  } catch {
    return false
  }
}

export default function PublicInvitation({ token }: { token: string }) {
  const [loading, setLoading] = useState(true)
  const [errorReason, setErrorReason] = useState<LoadError>(null)
  const [data, setData] = useState<PublicInvitationData | null>(null)
  const [giftCopied, setGiftCopied] = useState(false)
  const [qrDownloaded, setQrDownloaded] = useState(false)
  const qrRef = useRef<HTMLCanvasElement>(null)
  const giftTimerRef = useRef<number | null>(null)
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
      if (giftTimerRef.current !== null) window.clearTimeout(giftTimerRef.current)
      if (qrTimerRef.current !== null) window.clearTimeout(qrTimerRef.current)
    }
  }, [])

  const cfg = data?.event.invitationConfig ?? {}
  const guest = data?.guest
  const showQrPass = Boolean(guest && guest.rsvpStatus !== 'declined')

  const displayPax = useMemo(() => {
    if (!guest) return 1
    if (guest.rsvpStatus === 'attending' && guest.rsvpPax) return guest.rsvpPax
    if (guest.rsvpStatus === 'declined') return 0
    return guest.peopleInvited
  }, [guest])

  useEffect(() => {
    if (!guest || !showQrPass) return
    const canvas = qrRef.current
    if (!canvas) return
    drawQrToCanvas(canvas, qrPassPayload(guest.inviteToken), {
      modulePx: 6,
      padModules: 2,
      dark: '#1F1D1B',
      light: '#FFFFFF',
    })
  }, [guest, showQrPass])

  if (loading) {
    return (
      <div className="h-dvh overflow-y-auto bg-canvas">
        <main className="flex min-h-full items-center justify-center p-6">
          <p className="text-sm font-medium text-mute">Menyiapkan Kartu Akses…</p>
        </main>
      </div>
    )
  }

  if (errorReason || !data || !guest) {
    const isNetwork = errorReason === 'network'
    return (
      <div className="h-dvh overflow-y-auto bg-canvas">
        <main className="flex min-h-full items-center justify-center p-6">
          <div className="card w-full max-w-md space-y-4 p-8 text-center">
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

  const couple = cfg.coupleNames?.trim() || data.event.name?.trim() || 'Kartu Akses Tamu'
  const displayDate = cfg.eventDate?.trim() || (data.event.date ? formatDate(data.event.date) : '')
  const displayTime = cfg.eventTime?.trim() || ''
  const venueName = cfg.venueName?.trim() || ''
  const venueAddress = cfg.venueAddress?.trim() || ''
  const mapsUrl = sanitizeExternalUrl(cfg.mapsUrl)
  const dressCode = cfg.dressCode?.trim() || ''
  const welcomeNote = cfg.welcomeNote?.trim() || ''
  const giftBankInfo = cfg.giftBankInfo?.trim() || ''
  const guestLine = fullName(guest)
  const albumHref = buildInvitationAlbumUrl(data.event.albumSlug, guest.inviteToken || token)
  const hasFooterInfo = Boolean(dressCode || giftBankInfo || welcomeNote || venueAddress)

  return (
    <div className="h-dvh overflow-y-auto bg-canvas [overscroll-behavior-y:contain]">
      <main className="mx-auto max-w-md px-4 py-5 pb-[max(3rem,env(safe-area-inset-bottom))]">
        {/* Hero E-Ticket / Boarding Pass */}
        <article className="overflow-hidden rounded-3xl border border-line bg-surface shadow-soft">
          <div className="h-2 bg-primary-solid" aria-hidden />

          <div className="px-5 pb-5 pt-5 text-center sm:px-6">
            <p className="text-[11px] font-bold uppercase tracking-[0.22em] text-primary-text">Kartu Akses Tamu</p>
            <h1 className="mt-1.5 font-display text-2xl font-semibold leading-tight text-ink [overflow-wrap:anywhere] sm:text-[1.75rem]">
              {couple}
            </h1>

            {(displayDate || displayTime || venueName || mapsUrl) && (
              <div className="mt-2.5 flex flex-col items-center gap-1 text-xs text-mute">
                {(displayDate || displayTime) && (
                  <p className="inline-flex flex-wrap items-center justify-center gap-1 font-medium">
                    <Calendar size={13} className="shrink-0 text-primary-text" aria-hidden />
                    <span>
                      {displayDate}
                      {displayDate && displayTime ? ' · ' : ''}
                      {displayTime}
                    </span>
                  </p>
                )}
                {(venueName || mapsUrl) && (
                  <div className="flex flex-wrap items-center justify-center gap-1.5">
                    {venueName && (
                      <span className="inline-flex items-center gap-1 font-medium text-ink/90">
                        <MapPin size={13} className="shrink-0 text-primary-text" aria-hidden />
                        <span>{venueName}</span>
                      </span>
                    )}
                    {mapsUrl && (
                      <a
                        href={mapsUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-bold text-primary-text transition-colors hover:brightness-95"
                      >
                        Peta <ExternalLink size={11} aria-hidden />
                      </a>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Identitas tamu */}
            <div className="mt-4 rounded-2xl bg-subtle/55 px-4 py-3">
              <p className="text-[11px] font-semibold uppercase tracking-[0.16em] text-mute">Kepada Yth.</p>
              <p className="mt-0.5 text-lg font-bold leading-snug text-ink [overflow-wrap:anywhere]">{guestLine}</p>
              <div className="mt-2 flex flex-wrap items-center justify-center gap-1.5">
                <span className="inline-flex items-center gap-1 rounded-full bg-surface px-2.5 py-0.5 text-xs font-bold tabular-nums text-ink ring-1 ring-line">
                  <Users size={12} className="text-mute" aria-hidden />
                  {Math.max(1, displayPax || guest.peopleInvited)} orang
                </span>
                {guest.tableName && (
                  <span className="inline-flex items-center rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold text-primary-text">
                    Meja {guest.tableName}
                  </span>
                )}
              </div>
            </div>

            {/* Zona QR utama — langsung terlihat tanpa scroll */}
            {showQrPass ? (
              <div className="mt-4 space-y-3">
                <div className="mx-auto inline-block max-w-full rounded-2xl border border-line bg-white p-2.5 shadow-soft">
                  <canvas
                    ref={qrRef}
                    className="mx-auto block max-w-full rounded-lg"
                    style={{ imageRendering: 'pixelated' }}
                    aria-label="Kode QR tamu"
                  />
                </div>
                <div>
                  <p className="font-mono text-xs font-bold tracking-wider text-ink">Kode: {guest.inviteToken}</p>
                  <p className="mt-0.5 text-xs text-mute">Tunjukkan kode QR ini di meja registrasi</p>
                </div>
                <div className="space-y-1.5 pt-0.5">
                  <button
                    type="button"
                    className="btn-primary flex min-h-[48px] w-full items-center justify-center gap-2"
                    onClick={() => {
                      downloadQrPassCard({
                        inviteToken: guest.inviteToken,
                        guestTitle: guest.title,
                        guestName: guest.name,
                        pax: displayPax || guest.peopleInvited,
                        tableName: guest.tableName,
                        coupleNames: couple,
                        eventDate: displayDate || undefined,
                        venueName: venueName || undefined,
                      })
                      setQrDownloaded(true)
                      if (qrTimerRef.current !== null) window.clearTimeout(qrTimerRef.current)
                      qrTimerRef.current = window.setTimeout(() => setQrDownloaded(false), 3000)
                    }}
                  >
                    <Download size={18} aria-hidden /> Simpan Kartu QR
                  </button>
                  {qrDownloaded && (
                    <p className="text-xs font-semibold text-primary-text">Kartu QR disimpan ke perangkat Anda.</p>
                  )}
                </div>
              </div>
            ) : (
              <div className="mt-4 rounded-2xl border border-line bg-subtle/50 px-4 py-4 text-sm text-mute">
                Anda tercatat <strong className="text-ink">berhalangan hadir</strong>. Ubah konfirmasi di bawah bila
                rencana berubah.
              </div>
            )}
          </div>

          {/* Perforasi tiket pemisah bagian RSVP */}
          <div className="relative flex items-center" aria-hidden>
            <span className="-ml-3 h-6 w-6 shrink-0 rounded-full border border-line bg-canvas" />
            <div className="mx-1 flex-1 border-t-2 border-dashed border-line" />
            <span className="-mr-3 h-6 w-6 shrink-0 rounded-full border border-line bg-canvas" />
          </div>

          {/* Bagian RSVP ringkas */}
          <RsvpSection
            token={token}
            guest={guest}
            onUpdated={(g) => setData((prev) => (prev ? { ...prev, guest: g } : prev))}
          />
        </article>

        {/* Tautan opsional menuju Album Acara — hanya tampil bila modul aktif & slug tersedia */}
        {albumHref && (
          <section className="card mt-4 p-4" aria-label="Album Acara">
            <div className="flex items-start gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-bg text-primary-text">
                <Camera size={19} aria-hidden />
              </span>
              <div className="min-w-0 flex-1">
                <h2 className="text-sm font-bold text-ink">Album Acara</h2>
                <p className="mt-0.5 text-xs leading-relaxed text-mute">
                  Abadikan &amp; lihat momen acara bersama tamu lain
                </p>
              </div>
            </div>
            <a
              href={albumHref}
              className="btn-tint mt-3 flex !min-h-[44px] w-full items-center justify-center gap-2 text-sm"
            >
              <Camera size={16} aria-hidden />
              Buka Album Acara
            </a>
          </section>
        )}

        {/* Footer info opsional — tidak dirender jika semuanya kosong */}
        {hasFooterInfo && (
          <section className="card mt-4 space-y-3 p-4 text-sm">
            {welcomeNote && (
              <p className="whitespace-pre-wrap text-center text-xs leading-relaxed text-mute">{welcomeNote}</p>
            )}
            {venueAddress && (
              <div className="flex gap-2.5 text-xs text-mute">
                <MapPin size={15} className="mt-0.5 shrink-0 text-primary-text" aria-hidden />
                <p className="whitespace-pre-wrap leading-relaxed">{venueAddress}</p>
              </div>
            )}
            {dressCode && (
              <div className="flex items-center gap-2.5 text-xs text-ink">
                <Shirt size={15} className="shrink-0 text-primary-text" aria-hidden />
                <p>
                  <span className="font-semibold">Dress code: </span>
                  <span className="text-mute">{dressCode}</span>
                </p>
              </div>
            )}
            {giftBankInfo && (
              <div className="rounded-xl border border-line bg-subtle/60 p-3 text-xs text-ink">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-bold">Amplop Digital</p>
                  <button
                    type="button"
                    className="inline-flex min-h-[32px] items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink hover:bg-subtle"
                    onClick={async () => {
                      const ok = await copyText(giftBankInfo)
                      if (!ok) return
                      setGiftCopied(true)
                      if (giftTimerRef.current !== null) window.clearTimeout(giftTimerRef.current)
                      giftTimerRef.current = window.setTimeout(() => setGiftCopied(false), 2000)
                    }}
                  >
                    {giftCopied ? (
                      <>
                        <Check size={12} className="text-primary-text" aria-hidden /> Tersalin
                      </>
                    ) : (
                      <>
                        <Copy size={12} aria-hidden /> Salin
                      </>
                    )}
                  </button>
                </div>
                <p className="mt-1 whitespace-pre-wrap leading-relaxed text-mute [overflow-wrap:anywhere]">
                  {giftBankInfo}
                </p>
              </div>
            )}
          </section>
        )}
      </main>
    </div>
  )
}

function RsvpSection({
  token,
  guest,
  onUpdated,
}: {
  token: string
  guest: PublicInvitationData['guest']
  onUpdated: (g: PublicInvitationData['guest']) => void
}) {
  const responded = guest.rsvpStatus === 'attending' || guest.rsvpStatus === 'declined'
  const [editing, setEditing] = useState(!responded)
  const [status, setStatus] = useState<RsvpStatus>(guest.rsvpStatus)
  const [pax, setPax] = useState(guest.rsvpPax ?? Math.max(1, guest.peopleInvited))
  const [note, setNote] = useState(guest.rsvpNote ?? '')
  const [busy, setBusy] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    const hasResponded = guest.rsvpStatus === 'attending' || guest.rsvpStatus === 'declined'
    setStatus(guest.rsvpStatus)
    setPax(guest.rsvpPax ?? Math.max(1, guest.peopleInvited))
    setNote(guest.rsvpNote ?? '')
    setEditing(!hasResponded)
  }, [guest.id, guest.rsvpAt, guest.rsvpNote, guest.rsvpPax, guest.rsvpStatus, guest.peopleInvited])

  const maxPax = Math.max(1, guest.peopleInvited)

  const submit = async () => {
    if (busy) return
    if (status !== 'attending' && status !== 'declined') {
      setErr('Silakan pilih Hadir atau Berhalangan terlebih dahulu.')
      return
    }
    setBusy(true)
    setErr(null)
    const res = await submitPublicRsvp(token, {
      status,
      pax: status === 'attending' ? Math.min(maxPax, Math.max(1, pax)) : undefined,
      note: note.trim() || undefined,
    })
    setBusy(false)
    if (!res.ok) {
      const codes: Record<string, string> = {
        network: 'Koneksi bermasalah. Silakan coba lagi.',
        undangan_tidak_ditemukan: 'Kartu Akses tidak ditemukan.',
        tamu_tidak_ditemukan: 'Kartu Akses tidak ditemukan.',
        acara_tidak_aktif: 'Acara sudah tidak aktif.',
        undangan_nonaktif: 'Kartu Akses sedang tidak aktif.',
      }
      setErr(codes[res.code] ?? 'Gagal menyimpan konfirmasi. Silakan coba lagi.')
      return
    }
    onUpdated({
      ...guest,
      rsvpStatus: res.rsvpStatus,
      rsvpPax: res.rsvpPax,
      rsvpNote: res.rsvpNote,
      rsvpAt: res.rsvpAt,
    })
    setEditing(false)
  }

  if (responded && !editing) {
    return (
      <div className="px-5 py-4 sm:px-6">
        <div className="flex items-center justify-between gap-2">
          <p className="flex items-center gap-2 text-sm font-semibold text-ink">
            <span
              className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                guest.rsvpStatus === 'attending' ? 'bg-primary-solid' : 'bg-absent-solid'
              }`}
              aria-hidden
            />
            <span>
              Konfirmasi:{' '}
              {guest.rsvpStatus === 'attending'
                ? `Hadir · ${guest.rsvpPax ?? guest.peopleInvited} org`
                : 'Berhalangan'}
            </span>
          </p>
          <button
            type="button"
            className="text-xs font-bold text-primary-text underline underline-offset-2"
            onClick={() => {
              setErr(null)
              setEditing(true)
            }}
          >
            Ubah
          </button>
        </div>
        {guest.rsvpNote && (
          <p className="mt-1.5 text-xs italic text-mute [overflow-wrap:anywhere]">“{guest.rsvpNote}”</p>
        )}
      </div>
    )
  }

  return (
    <div className="space-y-3 px-5 py-4 sm:px-6">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-mute">Konfirmasi Kehadiran</h2>
        {responded && (
          <button
            type="button"
            className="text-xs font-semibold text-mute hover:text-ink"
            onClick={() => {
              setStatus(guest.rsvpStatus)
              setPax(guest.rsvpPax ?? maxPax)
              setNote(guest.rsvpNote ?? '')
              setErr(null)
              setEditing(false)
            }}
          >
            Batal
          </button>
        )}
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          aria-pressed={status === 'attending'}
          className={`min-h-[44px] rounded-xl border text-sm font-bold transition-colors ${
            status === 'attending'
              ? 'border-primary-solid bg-primary-solid text-white'
              : 'border-line bg-surface text-ink hover:bg-subtle'
          }`}
          onClick={() => {
            setStatus('attending')
            setErr(null)
          }}
        >
          Hadir
        </button>
        <button
          type="button"
          aria-pressed={status === 'declined'}
          className={`min-h-[44px] rounded-xl border text-sm font-bold transition-colors ${
            status === 'declined'
              ? 'border-primary-solid bg-primary-solid text-white'
              : 'border-line bg-surface text-ink hover:bg-subtle'
          }`}
          onClick={() => {
            setStatus('declined')
            setErr(null)
          }}
        >
          Berhalangan
        </button>
      </div>

      {status === 'attending' && (
        <div className="flex items-center justify-between gap-3 rounded-xl bg-subtle/60 px-3 py-2">
          <div>
            <span className="block text-xs font-bold text-ink">Jumlah tamu</span>
            <span className="text-[11px] text-mute">Maks. {maxPax} orang</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-ink disabled:opacity-40"
              aria-label="Kurangi jumlah"
              disabled={pax <= 1}
              onClick={() => setPax((n) => Math.max(1, n - 1))}
            >
              <Minus size={15} />
            </button>
            <span className="min-w-[2ch] text-center text-base font-bold tabular-nums text-ink">{pax}</span>
            <button
              type="button"
              className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-surface text-ink disabled:opacity-40"
              aria-label="Tambah jumlah"
              disabled={pax >= maxPax}
              onClick={() => setPax((n) => Math.min(maxPax, n + 1))}
            >
              <Plus size={15} />
            </button>
          </div>
        </div>
      )}

      <div>
        <label className="mb-1 block text-xs font-semibold text-ink" htmlFor="rsvp-note">
          Ucapan &amp; Doa <span className="font-normal text-mute">(opsional)</span>
        </label>
        <input
          id="rsvp-note"
          type="text"
          className="field !min-h-[44px] text-sm"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Tulis ucapan singkat untuk mempelai…"
          maxLength={500}
        />
      </div>

      {err && (
        <p role="alert" className="rounded-xl bg-absent-bg px-3 py-2 text-xs font-semibold text-absent-text">
          {err}
        </p>
      )}

      <button type="button" className="btn-soft w-full !min-h-[44px] text-sm" disabled={busy} onClick={() => void submit()}>
        {busy ? 'Menyimpan…' : responded ? 'Simpan Perubahan' : 'Kirim Konfirmasi'}
      </button>
    </div>
  )
}