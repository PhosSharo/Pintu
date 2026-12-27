/**
 * Aktivasi lisensi vendor (pelanggan baru) & Konsol Kelola Acara Admin.
 *
 * - Jalur utama kru WO kini langsung lewat layar `Kode Acara` di `LoginGate`.
 * - `#/aktivasi` tetap tersedia dari tautan tenang di halaman Masuk Admin
 *   untuk pelanggan vendor baru yang menukar kode lisensi.
 * - Pembuatan acara di `AdminConsole` dirancang zero-config: cukup Nama Acara /
 *   Pasangan + Tanggal Acara (opsional preset jenis), lalu Kode Acara, Kartu QR,
 *   dan Album Acara langsung aktif otomatis beserta kartu Akses Kru Hari-H.
 */
import { useEffect, useMemo, useState } from 'react'
import {
  ArrowLeft,
  Check,
  ChevronDown,
  ChevronUp,
  LayoutGrid,
  Loader2,
  Lock,
  Plus,
  QrCode,
  Smartphone,
} from 'lucide-react'
import { pairDeviceToEvent } from '../lib/pairing'
import { redeemActivationCode, signInAdmin } from '../lib/onboarding'
import { accountLabel, signOut, useAuth, roleLabel } from '../lib/session'
import { createEvent, EVENT_TYPE_PRESETS, type EventRecord, type EventType } from '../data/repository'
import { useAdminEvents } from '../lib/adminEvents'
import { setPairedDevice, usePairedDevice } from '../data/device'
import { RingsIcon } from '../icons'
import CrewAccessCard from './CrewAccessCard'
import { LoadingBlock, useToast } from './ui'

type Path = 'activate' | 'signin'

/** Panel admin lengkap menjadi tujuan setelah login/aktivasi berhasil. */
function goToAdminPanel(): void {
  location.hash = '/admin'
}

function todayDateInput(): string {
  const now = new Date()
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

export default function OnboardingFlow() {
  const { ready, session, claims } = useAuth()
  const [path, setPath] = useState<Path>('activate')

  const [explicitRoute] = useState(
    () => (typeof location === 'undefined' ? '' : location.hash.replace(/^#\/?/, '').split('?')[0]) === 'aktivasi',
  )
  const [leaveRequested] = useState(explicitRoute)

  useEffect(() => {
    if (!leaveRequested && ready && session && claims.role === 'customer_admin') goToAdminPanel()
  }, [ready, session, claims.role, leaveRequested])

  if (!ready) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
        <LoadingBlock label="Memeriksa sesi…" />
      </main>
    )
  }

  if (!session || leaveRequested) {
    if (path === 'signin') {
      return (
        <SignInScreen
          onBack={() => setPath('activate')}
          onSuccess={goToAdminPanel}
        />
      )
    }
    return (
      <ActivateScreen
        onBack={() => {
          location.hash = '/admin'
        }}
        onSignIn={() => setPath('signin')}
        onSuccess={goToAdminPanel}
      />
    )
  }

  if (claims.role !== 'customer_admin') {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
        <div className="card max-w-md space-y-4 p-7 text-center">
          <Lock size={32} className="mx-auto text-warn-text" aria-hidden />
          <h1 className="font-display text-2xl font-semibold text-ink">Sesi ini bukan admin</h1>
          <p className="text-base text-mute">
            Halaman aktivasi khusus untuk akun penyelenggara. Keluar lalu masuk dengan akun admin.
          </p>
          <button type="button" className="btn-primary w-full" onClick={() => void signOut()}>
            Keluar dari sesi ini
          </button>
        </div>
      </main>
    )
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
      <LoadingBlock label="Menyiapkan Panel Admin…" />
    </main>
  )
}

function Shell({ children }: { children: React.ReactNode }) {
  return (
    <main className="flex min-h-dvh items-center justify-center overflow-y-auto bg-canvas p-6">
      <div className="w-full max-w-md space-y-5">{children}</div>
    </main>
  )
}

function Header({ title, subtitle }: { title: string; subtitle: string }) {
  return (
    <div className="text-center">
      <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
        <RingsIcon size={32} />
      </span>
      <h1 className="font-display text-3xl font-semibold text-ink">{title}</h1>
      <p className="mt-1 text-base text-mute">{subtitle}</p>
    </div>
  )
}

function readInitialActivationCode(): string {
  if (typeof location === 'undefined') return ''
  const query = location.hash.includes('?') ? location.hash.split('?')[1] : location.search.replace(/^\?/, '')
  if (!query) return ''
  const raw = new URLSearchParams(query).get('kode') ?? new URLSearchParams(query).get('code') ?? ''
  return raw.trim().toUpperCase()
}

function ActivateScreen({
  onBack,
  onSignIn,
  onSuccess,
}: {
  onBack: () => void
  onSignIn: () => void
  onSuccess: () => void
}) {
  const [code, setCode] = useState(readInitialActivationCode)
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    const res = await redeemActivationCode({ code, email, password })
    if (!res.ok) {
      setBusy(false)
      setError(res.message ?? 'Kode aktivasi tidak dapat diproses.')
      return
    }
    const signIn = await signInAdmin(email, password)
    if (!signIn.ok) {
      setBusy(false)
      setError(signIn.message ?? 'Akun dibuat, tetapi gagal masuk. Coba masuk manual.')
      return
    }
    onSuccess()
  }

  return (
    <Shell>
      <Header title="Aktivasi Akun Vendor" subtitle="Masukkan kode lisensi yang Anda terima dari penyedia." />
      <form className="card space-y-4 p-6" onSubmit={submit}>
        <div>
          <label className="label" htmlFor="act-code">
            Kode Lisensi
          </label>
          <input
            id="act-code"
            className="field text-lg font-bold uppercase tracking-[0.18em]"
            value={code}
            onChange={(e) => setCode(e.target.value.toUpperCase())}
            placeholder="XXXX-XXXX-XXXX-XXXX"
            autoComplete="off"
            spellCheck={false}
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="act-email">
            Email Admin
          </label>
          <input
            id="act-email"
            type="email"
            className="field"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="nama@layanan.id"
            autoComplete="username"
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="act-pass">
            Kata Sandi Baru
          </label>
          <input
            id="act-pass"
            type="password"
            className="field"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            placeholder="Minimal 8 karakter"
            autoComplete="new-password"
            minLength={8}
            required
          />
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
        <div className="flex justify-between gap-2 border-t border-line pt-3.5">
          <button type="button" className="btn-soft" onClick={onBack} disabled={busy}>
            <ArrowLeft size={18} aria-hidden /> Kembali
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !code.trim() || !email.trim()}>
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Check size={18} aria-hidden />}
            {busy ? 'Memproses…' : 'Aktifkan & Masuk'}
          </button>
        </div>
      </form>
      <p className="text-center text-xs text-mute">
        Sudah punya akun?{' '}
        <button
          type="button"
          onClick={onSignIn}
          className="font-semibold text-primary-text underline underline-offset-2"
        >
          Masuk dengan email
        </button>
      </p>
    </Shell>
  )
}

function SignInScreen({ onBack, onSuccess }: { onBack: () => void; onSuccess: () => void }) {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  return (
    <Shell>
      <Header title="Masuk Admin" subtitle="Gunakan email dan kata sandi akun penyelenggara Anda." />
      <form
        className="card space-y-4 p-6"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          setBusy(true)
          setError(null)
          const res = await signInAdmin(email, password)
          if (!res.ok) {
            setBusy(false)
            setError(res.message ?? 'Gagal masuk.')
          } else {
            onSuccess()
          }
        }}
      >
        <div>
          <label className="label" htmlFor="in-email">
            Email
          </label>
          <input
            id="in-email"
            type="email"
            className="field"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="username"
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="in-pass">
            Kata sandi
          </label>
          <input
            id="in-pass"
            type="password"
            className="field"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            autoComplete="current-password"
            required
          />
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
        <div className="flex justify-between gap-2 border-t border-line pt-3.5">
          <button type="button" className="btn-soft" onClick={onBack} disabled={busy}>
            <ArrowLeft size={18} aria-hidden /> Kembali
          </button>
          <button type="submit" className="btn-primary" disabled={busy}>
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Lock size={18} aria-hidden />}
            {busy ? 'Memeriksa…' : 'Masuk'}
          </button>
        </div>
      </form>
    </Shell>
  )
}

/**
 * Formulir pembuatan acara zero-config:
 * Hanya meminta Nama Acara / Pasangan dan Tanggal Acara (+ pilihan paket/jenis ringkas).
 * Kode Acara, Kartu QR, dan Album Acara langsung aktif otomatis.
 */
function ZeroConfigCreateEventForm({
  title,
  canCreate,
  busy,
  onCancel,
  onSubmit,
}: {
  title: string
  canCreate: boolean
  busy: boolean
  onCancel?: () => void
  onSubmit: (payload: { name: string; date: string; type: EventType }) => Promise<void>
}) {
  const [name, setName] = useState('')
  const [date, setDate] = useState(todayDateInput)
  const [type, setType] = useState<EventType>('pernikahan')

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!name.trim() || !date.trim() || busy || !canCreate) return
    await onSubmit({ name: name.trim(), date: date.trim(), type })
    setName('')
  }

  return (
    <form className="card space-y-4 p-5 sm:p-6" onSubmit={handleSubmit}>
      <div>
        <h2 className="font-display text-xl font-semibold text-ink">{title}</h2>
        <p className="mt-1 text-sm text-mute">
          Kode Acara kru, Kartu QR tamu, dan Album Acara langsung disiapkan otomatis begitu acara dibuat.
        </p>
      </div>

      <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-[minmax(0,1.45fr)_minmax(11.5rem,0.85fr)]">
        <div>
          <label className="label" htmlFor="ev-create-name">
            Nama Acara / Pasangan
          </label>
          <input
            id="ev-create-name"
            className="field"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Contoh: Resepsi Shefa & Adel"
            autoComplete="off"
            required
          />
        </div>

        <div>
          <label className="label" htmlFor="ev-create-date">
            Tanggal Acara
          </label>
          <input
            id="ev-create-date"
            type="date"
            className="field tabular-nums"
            value={date}
            onChange={(e) => setDate(e.target.value)}
            required
          />
        </div>
      </div>

      <div>
        <span className="label">Paket / Jenis Acara</span>
        <div className="grid grid-cols-2 gap-2" role="group" aria-label="Jenis acara">
          {(Object.keys(EVENT_TYPE_PRESETS) as EventType[]).map((t) => (
            <button
              key={t}
              type="button"
              aria-pressed={type === t}
              onClick={() => setType(t)}
              className={`min-h-[44px] rounded-xl border px-3 text-sm font-bold transition-[background-color,border-color,color] duration-150 ${
                type === t
                  ? 'border-primary-solid bg-primary-solid text-white'
                  : 'border-line bg-surface text-ink hover:bg-subtle'
              }`}
            >
              {EVENT_TYPE_PRESETS[t].label}
            </button>
          ))}
        </div>
      </div>

      {!canCreate && (
        <p className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
          Kuota atau masa aktif tidak memungkinkan membuat acara baru. Hubungi penyedia layanan.
        </p>
      )}

      <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-3.5">
        {onCancel && (
          <button type="button" className="btn-soft" onClick={onCancel} disabled={busy}>
            Batal
          </button>
        )}
        <button
          type="submit"
          className="btn-primary"
          disabled={!name.trim() || !date.trim() || busy || !canCreate}
        >
          {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Plus size={18} aria-hidden />}
          {busy ? 'Menyiapkan acara…' : 'Buat Acara'}
        </button>
      </div>
    </form>
  )
}

/**
 * Konsol admin: daftar acara, kuota, pembuatan acara zero-config, dan kartu
 * Akses Kru Hari-H (Kode Acara + Link Kru + QR Akses Tablet).
 */
export function AdminConsole({
  embedded = false,
  onNeedEvent,
}: {
  /** true bila dirender di dalam panel admin (tanpa pembungkus halaman). */
  embedded?: boolean
  onNeedEvent?: () => void
}) {
  const { session } = useAuth()
  const paired = usePairedDevice()
  const toast = useToast()
  const { events, usage, loading, error, reload: load, openEvent, selectedEventId } = useAdminEvents()

  const [creating, setCreating] = useState(false)
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [justCreated, setJustCreated] = useState<EventRecord | null>(null)
  const [expandedCrewId, setExpandedCrewId] = useState<string | null>(null)

  const activeEvents = useMemo(() => events.filter((e) => e.status === 'aktif'), [events])
  const canCreate = usage?.can_create_event ?? activeEvents.length === 0

  const handleCreateEvent = async (payload: { name: string; date: string; type: EventType }) => {
    setBusy(true)
    setFormError(null)
    const res = await createEvent(payload)
    setBusy(false)
    if (!res.ok) {
      setFormError(res.message)
      return
    }
    setCreating(false)
    setJustCreated(res.data.event)
    setExpandedCrewId(null)
    await openEvent(res.data.event)
    await load()
    toast(`Acara "${res.data.event.name}" siap dipakai`)
  }

  const body = (
    <>
      {!embedded && (
        <div className="flex items-center justify-between">
          <div>
            <h1 className="font-display text-2xl font-semibold text-ink">Panel Admin</h1>
            <p className="text-sm text-mute">
              {accountLabel(session)} · {roleLabel('customer_admin')}
            </p>
          </div>
          <button type="button" className="btn-soft !min-h-[44px] text-sm" onClick={() => void signOut()}>
            Keluar
          </button>
        </div>
      )}

      {usage && (
        <div className="card flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div>
            <p className="text-sm font-bold text-ink">{usage.name}</p>
            <p className="text-xs text-mute">
              Kuota acara {usage.used_events ?? 0}/{usage.max_events ?? 1} ·{' '}
              {usage.valid_until
                ? `aktif s.d. ${new Date(usage.valid_until).toLocaleDateString('id-ID')}`
                : 'tanpa batas masa aktif'}
            </p>
          </div>
          {usage.expired && (
            <span className="rounded-full bg-warn-bg px-3 py-1 text-xs font-bold text-warn-text">
              Masa aktif berakhir — acara berjalan tetap dapat dipakai
            </span>
          )}
        </div>
      )}

      {(error ?? formError) && (
        <p role="alert" className="rounded-xl bg-warn-bg px-4 py-3 text-sm font-semibold text-warn-text">
          {error ?? formError}
        </p>
      )}

      {/* Kartu serah-terima instan tepat setelah acara dibuat */}
      {justCreated && (
        <CrewAccessCard
          eventName={justCreated.name}
          eventCode={justCreated.eventCode}
          badge="Acara siap dipakai"
          onDismiss={() => setJustCreated(null)}
          footer={
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-mute">
              <span>Album Acara &amp; Kartu QR tamu sudah aktif otomatis dan siap dibagikan.</span>
              <button
                type="button"
                className="btn-tint !min-h-[40px] !px-3.5 text-xs font-bold"
                onClick={() => {
                  location.hash = '/pintu'
                }}
              >
                Buka Layar Pintu
              </button>
            </div>
          }
        />
      )}

      {loading ? (
        <LoadingBlock rows={3} label="Memuat daftar acara" />
      ) : events.length === 0 ? (
        <ZeroConfigCreateEventForm
          title="Buat acara pertama"
          canCreate={canCreate}
          busy={busy}
          onSubmit={handleCreateEvent}
        />
      ) : (
        <div className="space-y-3">
          {creating && (
            <ZeroConfigCreateEventForm
              title="Buat acara baru"
              canCreate={canCreate}
              busy={busy}
              onCancel={() => setCreating(false)}
              onSubmit={handleCreateEvent}
            />
          )}

          {events.map((ev) => {
            const isPairedToThis = paired?.eventId === ev.id
            const crewOpen = expandedCrewId === ev.id
            return (
              <div
                key={ev.id}
                className={`card space-y-3 p-5 transition-colors ${
                  isPairedToThis ? 'border-primary-solid/60 bg-primary-bg/15' : ''
                }`}
              >
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-display text-lg font-semibold text-ink">{ev.name}</p>
                      {ev.eventCode && (
                        <span
                          className="inline-flex items-center rounded-full bg-subtle px-2.5 py-0.5 font-mono text-[11px] font-bold tracking-[0.12em] text-ink"
                          translate="no"
                        >
                          {ev.eventCode}
                        </span>
                      )}
                      {isPairedToThis && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-extrabold text-primary-text">
                          <Smartphone size={12} aria-hidden /> Tablet ini terhubung
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 text-xs text-mute">
                      {ev.type === 'pernikahan' ? 'Pernikahan' : 'Acara Umum'} ·{' '}
                      {ev.date
                        ? new Date(ev.date.length === 10 ? `${ev.date}T00:00:00` : ev.date).toLocaleDateString(
                            'id-ID',
                            { dateStyle: 'long' },
                          )
                        : 'tanggal belum diisi'}{' '}
                      · {ev.status === 'aktif' ? 'Aktif' : 'Diarsipkan'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="btn-soft !min-h-[44px] !px-3.5 text-sm"
                      onClick={() => void openEvent(ev)}
                      aria-pressed={selectedEventId === ev.id}
                    >
                      {selectedEventId === ev.id ? (
                        <>
                          <Check size={17} aria-hidden /> Sedang dibuka
                        </>
                      ) : (
                        <>
                          <LayoutGrid size={17} aria-hidden /> Buka acara ini
                        </>
                      )}
                    </button>

                    <button
                      type="button"
                      aria-expanded={crewOpen}
                      className={`!min-h-[44px] !px-3.5 text-sm ${crewOpen ? 'btn-tint' : 'btn-primary'}`}
                      onClick={() => setExpandedCrewId((cur) => (cur === ev.id ? null : ev.id))}
                    >
                      <QrCode size={17} aria-hidden />
                      <span>Akses Kru</span>
                      {crewOpen ? <ChevronUp size={15} aria-hidden /> : <ChevronDown size={15} aria-hidden />}
                    </button>
                  </div>
                </div>

                {crewOpen && (
                  <div className="pt-2">
                    <CrewAccessCard
                      eventName={ev.name}
                      eventCode={ev.eventCode}
                      footer={
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="text-xs text-mute">
                            Butuh mode kunci PIN per petugas di tablet ini?
                          </span>
                          <div className="flex flex-wrap items-center gap-2">
                            {isPairedToThis ? (
                              <button
                                type="button"
                                className="btn-soft !min-h-[38px] !px-3 text-xs"
                                onClick={async () => {
                                  await setPairedDevice(null)
                                  toast(`Pasangan tablet untuk ${ev.name} dilepas`)
                                }}
                              >
                                Lepas Tablet Ini
                              </button>
                            ) : (
                              <button
                                type="button"
                                className="btn-soft !min-h-[38px] !px-3 text-xs"
                                onClick={async () => {
                                  await pairDeviceToEvent({
                                    tenantId: ev.tenantId,
                                    eventId: ev.id,
                                    eventName: ev.name,
                                    eventCode: ev.eventCode,
                                    authMode: 'pin',
                                  })
                                  location.hash = '/'
                                  window.location.reload()
                                }}
                              >
                                <Smartphone size={14} aria-hidden /> Pasangkan Mode PIN
                              </button>
                            )}
                          </div>
                        </div>
                      }
                    />
                  </div>
                )}
              </div>
            )
          })}

          {canCreate && !creating && (
            <button type="button" className="btn-soft w-full" onClick={() => setCreating(true)}>
              <Plus size={18} aria-hidden /> Buat Acara Baru
            </button>
          )}
          {!canCreate && (
            <p className="rounded-xl bg-subtle px-4 py-3 text-sm text-mute">
              Kuota acara telah penuh ({usage?.used_events ?? events.length}/{usage?.max_events ?? 1}). Arsipkan acara
              lama atau hubungi penyedia untuk menambah kuota.
            </p>
          )}
        </div>
      )}

      {onNeedEvent && (
        <button type="button" className="btn-soft w-full" onClick={onNeedEvent}>
          <ArrowLeft size={17} aria-hidden /> Kembali ke awal
        </button>
      )}
    </>
  )

  if (embedded) return <div className="space-y-4">{body}</div>
  return <Shell>{body}</Shell>
}
