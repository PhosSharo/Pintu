import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Calendar, Download, ExternalLink, MapPin, Minus, Plus } from 'lucide-react'
import {
  fetchPublicInvitation,
  submitPublicRsvp,
  type PublicInvitationData,
  type RsvpStatus,
} from '../data/repository'
import { downloadQrPassCard, drawQrToCanvas } from '../lib/qrPassCard'
import { qrPassPayload } from '../lib/inviteToken'
import { fullName } from '../lib/guests'

type Phase = 'cover' | 'main'

export default function PublicInvitation({ token }: { token: string }) {
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [data, setData] = useState<PublicInvitationData | null>(null)
  const [phase, setPhase] = useState<Phase>('cover')
  const qrRef = useRef<HTMLCanvasElement>(null)

  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    const res = await fetchPublicInvitation(token)
    if (!res) {
      setError('Undangan tidak ditemukan atau sudah tidak aktif.')
      setData(null)
    } else {
      setData(res)
    }
    setLoading(false)
  }, [token])

  useEffect(() => {
    void load()
  }, [load])

  const cfg = data?.event.invitationConfig ?? {}
  const guest = data?.guest

  const displayPax = useMemo(() => {
    if (!guest) return 1
    if (guest.rsvpStatus === 'attending' && guest.rsvpPax) return guest.rsvpPax
    if (guest.rsvpStatus === 'declined') return 0
    return guest.peopleInvited
  }, [guest])

  useEffect(() => {
    if (!guest || phase !== 'main') return
    const canvas = qrRef.current
    if (!canvas) return
    drawQrToCanvas(canvas, qrPassPayload(guest.inviteToken), { modulePx: 5, padModules: 2 })
  }, [guest, phase])

  if (loading) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
        <p className="text-mute">Membuka undangan…</p>
      </main>
    )
  }

  if (error || !data || !guest) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
        <div className="card max-w-md p-8 text-center">
          <h1 className="font-display text-xl font-semibold text-ink">Undangan tidak tersedia</h1>
          <p className="mt-2 text-sm text-mute">{error ?? 'Tautan tidak valid.'}</p>
        </div>
      </main>
    )
  }

  const couple = cfg.coupleNames?.trim() || data.event.name
  const guestLine = fullName(guest)

  if (phase === 'cover') {
    return (
      <main className="flex min-h-dvh flex-col items-center justify-center bg-canvas px-6 py-12 text-center">
        <p className="text-sm font-medium uppercase tracking-widest text-mute">Kepada Yth.</p>
        <h1 className="mt-3 font-display text-3xl font-semibold text-ink">{guestLine}</h1>
        <p className="mt-4 max-w-sm text-base text-mute">
          Dengan hormat, kami mengundang Anda pada acara pernikahan
        </p>
        <p className="mt-2 font-display text-2xl font-semibold text-primary-text">{couple}</p>
        <button type="button" className="btn-primary mt-10 min-h-[52px] px-10" onClick={() => setPhase('main')}>
          Buka Undangan
        </button>
      </main>
    )
  }

  return (
    <main className="mx-auto min-h-dvh max-w-lg bg-canvas px-4 py-8 pb-16">
      <header className="text-center">
        <p className="text-xs font-medium uppercase tracking-widest text-mute">Undangan</p>
        <h1 className="mt-2 font-display text-2xl font-semibold text-ink">{couple}</h1>
        {cfg.welcomeNote?.trim() && (
          <p className="mt-4 whitespace-pre-wrap text-sm leading-relaxed text-mute">{cfg.welcomeNote.trim()}</p>
        )}
      </header>

      <section className="card mt-8 space-y-4 p-5">
        <h2 className="text-sm font-bold uppercase tracking-wide text-mute">Detail Acara</h2>
        {(cfg.eventDate || cfg.eventTime) && (
          <div className="flex gap-3 text-sm text-ink">
            <Calendar size={18} className="mt-0.5 shrink-0 text-primary-text" aria-hidden />
            <p>
              {cfg.eventDate && <span>{cfg.eventDate}</span>}
              {cfg.eventDate && cfg.eventTime && <span> · </span>}
              {cfg.eventTime && <span>{cfg.eventTime}</span>}
            </p>
          </div>
        )}
        {(cfg.venueName || cfg.venueAddress) && (
          <div className="flex gap-3 text-sm text-ink">
            <MapPin size={18} className="mt-0.5 shrink-0 text-primary-text" aria-hidden />
            <div>
              {cfg.venueName && <p className="font-semibold">{cfg.venueName}</p>}
              {cfg.venueAddress && <p className="text-mute">{cfg.venueAddress}</p>}
              {cfg.mapsUrl?.trim() && (
                <a
                  href={cfg.mapsUrl.trim()}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-2 inline-flex items-center gap-1 text-sm font-semibold text-primary-text"
                >
                  Buka Google Maps <ExternalLink size={14} aria-hidden />
                </a>
              )}
            </div>
          </div>
        )}
        {cfg.dressCode?.trim() && (
          <p className="text-sm text-ink">
            <span className="font-semibold">Dress code: </span>
            {cfg.dressCode.trim()}
          </p>
        )}
        {cfg.giftBankInfo?.trim() && (
          <div className="rounded-xl border border-line bg-subtle/60 p-3 text-sm text-ink">
            <p className="font-semibold">Amplop digital</p>
            <p className="mt-1 whitespace-pre-wrap text-mute">{cfg.giftBankInfo.trim()}</p>
          </div>
        )}
      </section>

      <RsvpBlock
        token={token}
        guest={guest}
        onUpdated={(g) => setData((prev) => (prev ? { ...prev, guest: g } : prev))}
      />

      {(guest.rsvpStatus === 'attending' || guest.rsvpStatus === 'pending') && (
        <section className="card mt-8 space-y-4 p-5 text-center">
          <h2 className="text-sm font-bold uppercase tracking-wide text-mute">Kartu QR Tamu</h2>
          <p className="text-sm text-mute">Tunjukkan kode ini di pintu masuk resepsi.</p>
          <canvas ref={qrRef} className="mx-auto rounded-xl border border-line shadow-soft" aria-label="Kode QR tamu" />
          <p className="font-semibold text-ink">{guestLine}</p>
          <p className="text-sm text-mute">
            {displayPax} orang
            {guest.tableName ? ` · Meja ${guest.tableName}` : ''}
          </p>
          <button
            type="button"
            className="btn-primary mx-auto flex min-h-[48px] items-center justify-center gap-2 px-6"
            onClick={() =>
              downloadQrPassCard({
                inviteToken: guest.inviteToken,
                guestTitle: guest.title,
                guestName: guest.name,
                pax: displayPax,
                tableName: guest.tableName,
                coupleNames: couple,
              })
            }
          >
            <Download size={18} aria-hidden /> Simpan Kartu QR
          </button>
        </section>
      )}
    </main>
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
      setErr('Pilih Hadir atau Berhalangan.')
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
        network: 'Jaringan bermasalah. Coba lagi.',
        tamu_tidak_ditemukan: 'Undangan tidak ditemukan.',
        acara_tidak_aktif: 'Acara tidak aktif.',
        undangan_nonaktif: 'Modul undangan belum diaktifkan.',
      }
      setErr(codes[res.code] ?? 'Gagal menyimpan konfirmasi.')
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
    <section className="card mt-8 space-y-4 p-5">
      <h2 className="text-sm font-bold uppercase tracking-wide text-mute">Konfirmasi Kehadiran</h2>
      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          aria-pressed={status === 'attending'}
          className={`min-h-[48px] rounded-xl border text-sm font-bold transition-colors ${
            status === 'attending'
              ? 'border-primary-solid bg-primary-solid text-white'
              : 'border-line bg-surface text-ink hover:bg-subtle'
          }`}
          onClick={() => setStatus('attending')}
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
          onClick={() => setStatus('declined')}
        >
          Berhalangan
        </button>
      </div>

      {status === 'attending' && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-sm font-semibold text-ink">Jumlah tamu</span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-surface"
              aria-label="Kurangi jumlah"
              disabled={pax <= 1}
              onClick={() => setPax((n) => Math.max(1, n - 1))}
            >
              <Minus size={16} />
            </button>
            <span className="min-w-[2ch] text-center text-lg font-bold tabular-nums">{pax}</span>
            <button
              type="button"
              className="flex h-10 w-10 items-center justify-center rounded-lg border border-line bg-surface"
              aria-label="Tambah jumlah"
              disabled={pax >= maxPax}
              onClick={() => setPax((n) => Math.min(maxPax, n + 1))}
            >
              <Plus size={16} />
            </button>
          </div>
        </div>
      )}

      <label className="block">
        <span className="label">Ucapan &amp; doa (opsional)</span>
        <textarea
          className="input min-h-[88px] resize-y"
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="Tulis ucapan singkat…"
          maxLength={500}
        />
      </label>

      {err && <p className="text-sm text-danger">{err}</p>}
      {saved && !err && (
        <p className="text-sm text-primary-text">Terima kasih, konfirmasi Anda sudah tersimpan.</p>
      )}

      <button type="button" className="btn-primary w-full" disabled={busy} onClick={() => void submit()}>
        {busy ? 'Menyimpan…' : saved ? 'Perbarui Konfirmasi' : 'Kirim Konfirmasi'}
      </button>
    </section>
  )
}