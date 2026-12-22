import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Calendar, Check, Copy, Download, ExternalLink, MapPin, Minus, Plus, RefreshCw, Shirt } from 'lucide-react'
import {
  fetchPublicInvitation,
  submitPublicRsvp,
  type PublicInvitationData,
  type RsvpStatus,
} from '../data/repository'
import { downloadQrPassCard, drawQrToCanvas } from '../lib/qrPassCard'
import { qrPassPayload } from '../lib/inviteToken'
import { fullName } from '../lib/guests'
import { formatDate } from '../lib/format'

type Phase = 'cover' | 'main'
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
  const [phase, setPhase] = useState<Phase>('cover')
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
  const showQrPass = Boolean(guest && (guest.rsvpStatus === 'attending' || guest.rsvpStatus === 'pending'))

  const displayPax = useMemo(() => {
    if (!guest) return 1
    if (guest.rsvpStatus === 'attending' && guest.rsvpPax) return guest.rsvpPax
    if (guest.rsvpStatus === 'declined') return 0
    return guest.peopleInvited
  }, [guest])

  useEffect(() => {
    if (!guest || !showQrPass || phase !== 'main') return
    const canvas = qrRef.current
    if (!canvas) return
    drawQrToCanvas(canvas, qrPassPayload(guest.inviteToken), {
      modulePx: 7,
      padModules: 2,
      dark: '#1F1D1B',
      light: '#FFFFFF',
    })
  }, [guest, showQrPass, phase])

  if (loading) {
    return (
      <div className="h-dvh overflow-y-auto bg-canvas">
        <main className="flex min-h-full items-center justify-center p-6">
          <p className="text-sm font-medium text-mute">Membuka undangan…</p>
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
              {isNetwork ? 'Gagal memuat undangan' : 'Undangan tidak tersedia'}
            </h1>
            <p className="text-sm leading-relaxed text-mute">
              {isNetwork
                ? 'Koneksi internet sedang bermasalah. Silakan periksa jaringan Anda lalu coba lagi.'
                : 'Tautan undangan tidak ditemukan atau belum diaktifkan oleh penyelenggara acara.'}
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

  const couple = cfg.coupleNames?.trim() || data.event.name?.trim() || 'Undangan Pernikahan'
  const displayDate = cfg.eventDate?.trim() || (data.event.date ? formatDate(data.event.date) : '')
  const displayTime = cfg.eventTime?.trim() || ''
  const venueName = cfg.venueName?.trim() || ''
  const venueAddress = cfg.venueAddress?.trim() || ''
  const mapsUrl = sanitizeExternalUrl(cfg.mapsUrl)
  const dressCode = cfg.dressCode?.trim() || ''
  const welcomeNote = cfg.welcomeNote?.trim() || ''
  const giftBankInfo = cfg.giftBankInfo?.trim() || ''
  const guestLine = fullName(guest)
  const hasEventDetails = Boolean(
    displayDate || displayTime || venueName || venueAddress || mapsUrl || dressCode || giftBankInfo,
  )

  if (phase === 'cover') {
    return (
      <div className="h-dvh overflow-y-auto bg-canvas [overscroll-behavior-y:contain]">
        <main className="mx-auto flex min-h-full max-w-lg flex-col items-center justify-center px-6 py-12 text-center">
          <div className="card w-full space-y-6 px-6 py-10 sm:px-8">
            <div className="mx-auto h-1 w-12 rounded-full bg-primary-solid/70" aria-hidden />
            <div>
              <p className="text-xs font-bold uppercase tracking-[0.22em] text-mute">Kepada Yth.</p>
              <h1 className="mt-3 font-display text-3xl font-semibold leading-tight text-ink [overflow-wrap:anywhere]">
                {guestLine}
              </h1>
            </div>
            <div className="space-y-2 border-y border-line/80 py-5">
              <p className="text-sm leading-relaxed text-mute">
                Dengan hormat, kami mengundang Anda untuk menghadiri acara
              </p>
              <p className="font-display text-2xl font-semibold text-primary-text [overflow-wrap:anywhere]">{couple}</p>
              {displayDate && <p className="text-sm font-medium text-mute">{displayDate}</p>}
            </div>
            <button
              type="button"
              className="btn-primary min-h-[52px] w-full px-8"
              onClick={() => setPhase('main')}
            >
              Buka Undangan
            </button>
          </div>
        </main>
      </div>
    )
  }

  return (
    <div className="h-dvh overflow-y-auto bg-canvas [overscroll-behavior-y:contain]">
      <main className="mx-auto max-w-lg px-4 py-8 pb-[max(4rem,env(safe-area-inset-bottom))]">
        <header className="text-center">
          <p className="text-xs font-bold uppercase tracking-[0.22em] text-mute">Undangan</p>
          <h1 className="mt-2 font-display text-3xl font-semibold leading-tight text-ink [overflow-wrap:anywhere]">
            {couple}
          </h1>
          <p className="mt-2 text-sm font-medium text-primary-text">
            Kepada Yth. <span className="font-bold">{guestLine}</span>
          </p>
          {welcomeNote && (
            <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-mute">{welcomeNote}</p>
          )}
        </header>

        {hasEventDetails && (
          <section className="card mt-7 space-y-4 p-5">
            <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-mute">Detail Acara</h2>
            {(displayDate || displayTime) && (
              <div className="flex gap-3 text-sm text-ink">
                <Calendar size={18} className="mt-0.5 shrink-0 text-primary-text" aria-hidden />
                <p className="leading-relaxed">
                  {displayDate && <span className="font-semibold">{displayDate}</span>}
                  {displayDate && displayTime && <span className="text-mute"> · </span>}
                  {displayTime && <span>{displayTime}</span>}
                </p>
              </div>
            )}
            {(venueName || venueAddress || mapsUrl) && (
              <div className="flex gap-3 text-sm text-ink">
                <MapPin size={18} className="mt-0.5 shrink-0 text-primary-text" aria-hidden />
                <div className="min-w-0 space-y-1">
                  {venueName && <p className="font-semibold">{venueName}</p>}
                  {venueAddress && <p className="whitespace-pre-wrap leading-relaxed text-mute">{venueAddress}</p>}
                  {mapsUrl && (
                    <a
                      href={mapsUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-1.5 pt-1 text-sm font-semibold text-primary-text underline underline-offset-2"
                    >
                      Buka Google Maps <ExternalLink size={14} aria-hidden />
                    </a>
                  )}
                </div>
              </div>
            )}
            {dressCode && (
              <div className="flex gap-3 text-sm text-ink">
                <Shirt size={18} className="mt-0.5 shrink-0 text-primary-text" aria-hidden />
                <p>
                  <span className="font-semibold">Dress code: </span>
                  <span className="text-mute">{dressCode}</span>
                </p>
              </div>
            )}
            {giftBankInfo && (
              <div className="rounded-xl border border-line bg-subtle/60 p-3.5 text-sm text-ink">
                <div className="flex items-center justify-between gap-2">
                  <p className="font-semibold">Amplop Digital</p>
                  <button
                    type="button"
                    className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-xs font-semibold text-ink hover:bg-subtle"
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
                        <Check size={13} className="text-primary-text" aria-hidden /> Tersalin
                      </>
                    ) : (
                      <>
                        <Copy size={13} aria-hidden /> Salin
                      </>
                    )}
                  </button>
                </div>
                <p className="mt-1.5 whitespace-pre-wrap leading-relaxed text-mute [overflow-wrap:anywhere]">
                  {giftBankInfo}
                </p>
              </div>
            )}
          </section>
        )}

        <RsvpBlock
          token={token}
          guest={guest}
          onUpdated={(g) => setData((prev) => (prev ? { ...prev, guest: g } : prev))}
        />

        {showQrPass && (
          <section className="card mt-6 space-y-4 p-5 text-center">
            <div>
              <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-mute">Kartu QR Tamu</h2>
              <p className="mt-1 text-sm text-mute">Tunjukkan kode ini di meja registrasi saat hadir.</p>
            </div>
            <div className="mx-auto inline-block max-w-full rounded-2xl border border-line bg-surface p-3 shadow-soft">
              <canvas
                ref={qrRef}
                className="mx-auto block max-w-full rounded-lg"
                style={{ imageRendering: 'pixelated' }}
                aria-label="Kode QR tamu"
              />
            </div>
            <div>
              <p className="font-semibold text-ink [overflow-wrap:anywhere]">{guestLine}</p>
              <p className="mt-0.5 text-sm text-mute">
                {displayPax} orang
                {guest.tableName ? ` · Meja ${guest.tableName}` : ''}
              </p>
              <p className="mt-1 font-mono text-xs text-mute">Kode: {guest.inviteToken}</p>
            </div>
            <div className="space-y-1.5">
              <button
                type="button"
                className="btn-primary mx-auto flex min-h-[48px] w-full max-w-xs items-center justify-center gap-2 px-6"
                onClick={() => {
                  downloadQrPassCard({
                    inviteToken: guest.inviteToken,
                    guestTitle: guest.title,
                    guestName: guest.name,
                    pax: displayPax,
                    tableName: guest.tableName,
                    coupleNames: couple,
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
          </section>
        )}
      </main>
    </div>
  )
}

function RsvpBlock({
  token,
  guest,
  onUpdated,
}: {
  token: string
  guest: PublicInvitationData['guest']
  onUpdated: (g: PublicInvitationData['guest']) => void
}) {
  const [status, setStatus] = useState<RsvpStatus>(guest.rsvpStatus)
  const [pax, setPax] = useState(guest.rsvpPax ?? Math.max(1, guest.peopleInvited))
  const [note, setNote] = useState(guest.rsvpNote ?? '')
  const [busy, setBusy] = useState(false)
  const [saved, setSaved] = useState(Boolean(guest.rsvpAt))
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    setStatus(guest.rsvpStatus)
    setPax(guest.rsvpPax ?? Math.max(1, guest.peopleInvited))
    setNote(guest.rsvpNote ?? '')
    setSaved(Boolean(guest.rsvpAt))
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
        undangan_tidak_ditemukan: 'Undangan tidak ditemukan.',
        tamu_tidak_ditemukan: 'Undangan tidak ditemukan.',
        acara_tidak_aktif: 'Acara sudah tidak aktif.',
        undangan_nonaktif: 'Undangan digital sedang tidak aktif.',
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
    setSaved(true)
  }

  return (
    <section className="card mt-6 space-y-4 p-5">
      <h2 className="text-xs font-bold uppercase tracking-[0.16em] text-mute">Konfirmasi Kehadiran</h2>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          aria-pressed={status === 'attending'}
          className={`min-h-[48px] rounded-xl border text-sm font-bold transition-colors ${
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
          className={`min-h-[48px] rounded-xl border text-sm font-bold transition-colors ${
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
        <div className="flex items-center justify-between gap-3 rounded-xl bg-subtle/60 px-3.5 py-2.5">
          <div>
            <span className="block text-sm font-semibold text-ink">Jumlah tamu</span>
            <span className="text-xs text-mute">Maks. {maxPax} orang sesuai undangan</span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-surface text-ink disabled:opacity-40"
              aria-label="Kurangi jumlah"
              disabled={pax <= 1}
              onClick={() => setPax((n) => Math.max(1, n - 1))}
            >
              <Minus size={16} />
            </button>
            <span className="min-w-[2ch] text-center text-lg font-bold tabular-nums text-ink">{pax}</span>
            <button
              type="button"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-surface text-ink disabled:opacity-40"
              aria-label="Tambah jumlah"
              disabled={pax >= maxPax}
              onClick={() => setPax((n) => Math.min(maxPax, n + 1))}
            >
              <Plus size={16} />
            </button>
          </div>
        </div>
      )}

      <div>
        <label className="label" htmlFor="rsvp-note">
          Ucapan &amp; doa <span className="font-normal text-mute">(opsional)</span>
        </label>
        <textarea
          id="rsvp-note"
          className="field min-h-[88px] resize-y"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Tulis ucapan dan doa terbaik untuk mempelai…"
          maxLength={500}
        />
      </div>

      {err && (
        <p role="alert" className="rounded-xl bg-absent-bg px-3.5 py-2.5 text-sm font-semibold text-absent-text">
          {err}
        </p>
      )}
      {saved && !err && (
        <p className="rounded-xl bg-primary-bg px-3.5 py-2.5 text-sm font-semibold text-primary-text">
          {guest.rsvpStatus === 'declined'
            ? 'Terima kasih atas kabarnya. Anda dapat memperbarui konfirmasi kapan saja.'
            : 'Terima kasih, konfirmasi kehadiran Anda sudah tersimpan.'}
        </p>
      )}

      <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => void submit()}>
        {busy ? 'Menyimpan…' : saved ? 'Perbarui Konfirmasi' : 'Kirim Konfirmasi'}
      </button>
    </section>
  )
}