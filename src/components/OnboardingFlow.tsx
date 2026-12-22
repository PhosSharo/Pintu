/**
 * Onboarding & pemasangan perangkat (Milestone 2).
 *
 * Dua jalur masuk untuk tablet yang belum terpasang:
 * 1. "Masukkan kode aktivasi" — pelanggan baru menukar kode menjadi akun admin.
 * 2. "Masuk sebagai admin" — admin yang sudah punya akun masuk lalu memilih acara.
 *
 * Setelah acara dipilih, admin menekan "Pasangkan tablet ini ke acara" yang
 * HANYA menyimpan metadata non-rahasia lalu mengeluarkan sesi admin sehingga
 * petugas pintu tidak dapat membuka panel admin.
 */
import { useEffect, useMemo, useState } from 'react'
import { ArrowLeft, Check, LayoutGrid, Loader2, Lock, Plus, ShieldCheck, Smartphone } from 'lucide-react'
import { pairDeviceToEvent } from '../lib/pairing'
import { redeemActivationCode, signInAdmin } from '../lib/onboarding'
import { accountLabel, signOut, useAuth, roleLabel } from '../lib/session'
import { createEvent, type EventType } from '../data/repository'
import { EVENT_TYPE_PRESETS } from '../data/repository'
import { useAdminEvents } from '../lib/adminEvents'
import { setPairedDevice, usePairedDevice } from '../data/device'
import { RingsIcon } from '../icons'
import { LoadingBlock, useToast } from './ui'

type Path = 'choose' | 'activate' | 'signin'

/** Panel admin lengkap menjadi tujuan setelah login/aktivasi berhasil. */
function goToAdminPanel(): void {
  location.hash = '/admin'
}

export default function OnboardingFlow() {
  const { ready, session, claims } = useAuth()
  const [path, setPath] = useState<Path>('choose')

  // Rute aktivasi yang dibuka SESUAI PERMINTAAN (mis. dari "Ganti acara") harus
  // menampilkan pilihan jalur masuk, bukan langsung memantul balik ke panel admin.
  // Penanda ini dibaca sekali saat mount: sertakan `#/aktivasi` di hash ketika
  // datang dari panel admin, sedangkan `#/onboarding` tetap memakai perilaku lama.
  const [explicitRoute] = useState(
    () => (typeof location === 'undefined' ? '' : location.hash.replace(/^#\/?/, '').split('?')[0]) === 'aktivasi',
  )
  const [leaveRequested, setLeaveRequested] = useState(explicitRoute)

  // Setelah sesi admin aktif, panel admin menjadi tujuan utama (termasuk tab
  // "Kelola Acara" untuk memasangkan tablet & membuat acara berikutnya) — kecuali
  // staf sedang memintanya berpindah acara.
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

  // Tamu yang datang lewat rute eksplisit tetap melihat halaman aktivasi meskipun
  // sesi admin lama belum sepenuhnya turun — halaman ini hanya menampilkan form
  // bila belum ada sesi, dan tombol keluar bila sesinya bukan admin.
  if (!session || leaveRequested) {
    if (path === 'activate') return <ActivateScreen onBack={() => setPath('choose')} onSuccess={goToAdminPanel} />
    if (path === 'signin') return <SignInScreen onBack={() => setPath('choose')} onSuccess={goToAdminPanel} />
    return (
      <ChoosePath
        onActivate={() => {
          setLeaveRequested(true)
          setPath('activate')
        }}
        onSignIn={() => {
          setLeaveRequested(true)
          setPath('signin')
        }}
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
            Tablet yang dipasangkan tidak dapat membuka aktivasi atau panel admin. Keluar lalu masuk dengan akun admin.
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
      <div className="w-full max-w-2xl space-y-5">{children}</div>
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

function ChoosePath({ onActivate, onSignIn }: { onActivate: () => void; onSignIn: () => void }) {
  return (
    <Shell>
      <Header title="Pintu" subtitle="Tablet ini belum dipasangkan ke acara mana pun." />
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <button
          type="button"
          onClick={onActivate}
          className="card group flex min-h-[200px] select-none flex-col items-start justify-between p-6 text-left transition hover:border-primary-solid active:scale-[0.98]"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <ShieldCheck size={26} aria-hidden />
          </span>
          <div className="mt-4">
            <h2 className="font-display text-xl font-semibold text-ink">Masukkan kode aktivasi</h2>
            <p className="mt-1 text-sm text-mute">Pelanggan baru: aktifkan layanan dengan kode dari penyedia.</p>
          </div>
        </button>
        <button
          type="button"
          onClick={onSignIn}
          className="card group flex min-h-[200px] select-none flex-col items-start justify-between p-6 text-left transition hover:border-primary-solid active:scale-[0.98]"
        >
          <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <Lock size={26} aria-hidden />
          </span>
          <div className="mt-4">
            <h2 className="font-display text-xl font-semibold text-ink">Masuk sebagai admin</h2>
            <p className="mt-1 text-sm text-mute">Sudah punya akun? Masuk lalu pasangkan tablet ke acara.</p>
          </div>
        </button>
      </div>
      <p className="text-center text-xs text-mute">Kode aktivasi hanya dipakai sekali dan berlaku terbatas.</p>
    </Shell>
  )
}

function ActivateScreen({ onBack, onSuccess }: { onBack: () => void; onSuccess: () => void }) {
  const [code, setCode] = useState('')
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
    // Akun dibuat & terkonfirmasi server-side; langsung masuk.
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
      <Header title="Aktivasi layanan" subtitle="Masukkan kode aktivasi yang Anda terima." />
      <form className="card space-y-4 p-6" onSubmit={submit}>
        <div>
          <label className="label" htmlFor="act-code">
            Kode Aktivasi
          </label>
          <input
            id="act-code"
            className="field text-lg font-bold tracking-[0.18em] uppercase"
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
      <Header title="Masuk admin" subtitle="Gunakan email dan kata sandi akun acara Anda." />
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
 * Konsol admin setelah login: daftar acara, kuota, masa aktif, pembuatan acara,
 * dan tombol pemasangan tablet.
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
  const [eventName, setEventName] = useState('')
  const [eventType, setEventType] = useState<EventType>('pernikahan')
  const [invitationEnabled, setInvitationEnabled] = useState(true)
  const [formError, setFormError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const activeEvents = useMemo(() => events.filter((e) => e.status === 'aktif'), [events])
  const canCreate = usage?.can_create_event ?? activeEvents.length === 0

  const body = (
    <>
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

      {usage && (
        <div className="card flex flex-wrap items-center justify-between gap-3 px-5 py-4">
          <div>
            <p className="text-sm font-bold text-ink">{usage.name}</p>
            <p className="text-xs text-mute">
              Kuota acara {usage.used_events ?? 0}/{usage.max_events ?? 1} ·{' '}
              {usage.valid_until ? `aktif s.d. ${new Date(usage.valid_until).toLocaleDateString('id-ID')}` : 'tanpa batas masa aktif'}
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

      {loading ? (
        <LoadingBlock rows={3} label="Memuat daftar acara" />
      ) : events.length === 0 ? (
        <div className="card space-y-4 p-6">
          <h2 className="font-display text-xl font-semibold">Buat acara pertama</h2>
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault()
              if (!eventName.trim() || busy) return
              setBusy(true)
              setFormError(null)
              const res = await createEvent({
                name: eventName,
                type: eventType,
                invitationEnabled,
              })
              setBusy(false)
              if (!res.ok) {
                setFormError(res.message)
                return
              }
              setEventName('')
              setInvitationEnabled(true)
              setCreating(false)
              await load()
            }}
          >
            <div>
              <label className="label" htmlFor="ev-name">
                Nama Acara
              </label>
              <input
                id="ev-name"
                className="field"
                value={eventName}
                onChange={(e) => setEventName(e.target.value)}
                placeholder="Contoh: Resepsi Keluarga Aruna & Bagas"
                required
              />
            </div>
            <div>
              <span className="label">Jenis Acara</span>
              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(EVENT_TYPE_PRESETS) as EventType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={eventType === t}
                    onClick={() => setEventType(t)}
                    className={`min-h-[44px] rounded-xl border px-3 text-sm font-bold ${
                      eventType === t ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface text-ink'
                    }`}
                  >
                    {EVENT_TYPE_PRESETS[t].label}
                  </button>
                ))}
              </div>
            </div>
            <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-subtle/50 px-3.5 py-2.5 text-sm font-semibold text-ink">
              <input
                type="checkbox"
                className="h-4 w-4 accent-primary-solid"
                checked={invitationEnabled}
                onChange={(e) => setInvitationEnabled(e.target.checked)}
              />
              <span>Aktifkan Kartu QR &amp; Layar Sapa</span>
            </label>
            {!canCreate && (
              <p className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
                Kuota atau masa aktif tidak memungkinkan membuat acara baru. Hubungi penyedia layanan.
              </p>
            )}
            <button type="submit" className="btn-primary" disabled={busy || !canCreate}>
              <Plus size={18} aria-hidden /> {busy ? 'Membuat…' : 'Buat Acara'}
            </button>
          </form>
        </div>
      ) : (
        <div className="space-y-3">
          {creating && (
            <form
              className="card space-y-3 p-5"
              onSubmit={async (e) => {
                e.preventDefault()
                if (!eventName.trim() || busy || !canCreate) return
                setBusy(true)
                setFormError(null)
                const res = await createEvent({
                  name: eventName,
                  type: eventType,
                  invitationEnabled,
                })
                setBusy(false)
                if (!res.ok) {
                  setFormError(res.message)
                  return
                }
                setCreating(false)
                setEventName('')
                setInvitationEnabled(true)
                await load()
              }}
            >
              <h2 className="font-display text-lg font-semibold">Buat acara baru</h2>
              <input
                className="field"
                value={eventName}
                onChange={(e) => setEventName(e.target.value)}
                placeholder="Nama acara, contoh: Resepsi Shefa & Adel"
                required
              />
              <div className="grid grid-cols-2 gap-2">
                {(Object.keys(EVENT_TYPE_PRESETS) as EventType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={eventType === t}
                    onClick={() => setEventType(t)}
                    className={`min-h-[42px] rounded-xl border px-3 text-xs font-bold ${
                      eventType === t ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface text-ink'
                    }`}
                  >
                    {EVENT_TYPE_PRESETS[t].label}
                  </button>
                ))}
              </div>
              <label className="flex cursor-pointer items-center gap-2.5 rounded-xl border border-line bg-subtle/50 px-3.5 py-2.5 text-sm font-semibold text-ink">
                <input
                  type="checkbox"
                  className="h-4 w-4 accent-primary-solid"
                  checked={invitationEnabled}
                  onChange={(e) => setInvitationEnabled(e.target.checked)}
                />
                <span>Aktifkan Kartu QR &amp; Layar Sapa</span>
              </label>
              <div className="flex gap-2">
                <button type="button" className="btn-soft" onClick={() => setCreating(false)}>
                  Batal
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={!eventName.trim() || busy || !canCreate}
                >
                  {busy ? 'Menyimpan…' : 'Simpan Acara'}
                </button>
              </div>
            </form>
          )}

          {events.map((ev) => {
            const isPairedToThis = paired?.eventId === ev.id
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
                      {isPairedToThis && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-extrabold text-primary-text">
                          <Smartphone size={12} aria-hidden /> Tablet ini terpasang
                        </span>
                      )}
                    </div>
                    <p className="text-xs text-mute">
                      {ev.type === 'pernikahan' ? 'Pernikahan' : 'Acara Umum'} ·{' '}
                      {ev.date ? new Date(ev.date).toLocaleDateString('id-ID', { dateStyle: 'long' }) : 'tanggal belum diisi'} ·{' '}
                      {ev.status === 'aktif' ? 'Aktif' : 'Diarsipkan'}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      className="btn-soft !min-h-[44px] !px-4 text-sm"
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
                    {isPairedToThis ? (
                      <>
                        <button
                          type="button"
                          disabled
                          aria-pressed="true"
                          className="btn-soft !min-h-[44px] cursor-default !border-primary-solid/40 !bg-primary-bg !px-4 text-sm !text-primary-text opacity-95"
                        >
                          <Check size={17} aria-hidden /> Sudah Terpasang
                        </button>
                        <button
                          type="button"
                          className="btn-soft !min-h-[44px] !px-3.5 text-xs"
                          onClick={async () => {
                            await setPairedDevice(null)
                            toast(`Pasangan tablet untuk ${ev.name} dilepas`)
                          }}
                        >
                          Lepas
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="btn-primary !min-h-[44px] !px-4 text-sm"
                        onClick={async () => {
                          await pairDeviceToEvent({ tenantId: ev.tenantId, eventId: ev.id, eventName: ev.name })
                          location.hash = '/'
                          window.location.reload()
                        }}
                      >
                        <Smartphone size={17} aria-hidden /> Pasangkan tablet ini ke acara
                      </button>
                    )}
                  </div>
                </div>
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
              Kuota acara telah penuh ({usage?.used_events ?? events.length}/{usage?.max_events ?? 1}). Arsipkan acara lama
              atau hubungi penyedia untuk menambah kuota.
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
