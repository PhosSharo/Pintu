import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, ClipboardCheck, Compass, MapPin, WifiOff } from 'lucide-react'
import { useEventSnapshot, useStaff, useStaffCounts } from '../data/hooks'
import { usePairedDevice } from '../data/device'
import { useSession, useAuth, signOut, roleLabel } from '../lib/session'
import { loginStaffWithPin } from '../lib/staffAuth'
import { isAdminPinSet } from '../lib/adminPin'
import { takePairNotice } from '../lib/pairing'
import { useConnection } from '../lib/connection'
import OnboardingFlow from './OnboardingFlow'
import PinPad from './PinPad'
import { AdminPinModal } from './AdminPinModal'
import { LoadingBlock, useToast } from './ui'
import { RingsIcon } from '../icons'

// Konsol Developer dan Panel Admin adalah alat pengelolaan, bukan layar
// operasional. Keduanya diunduh hanya bila rute itu yang dibuka, supaya tablet
// di pintu tidak pernah menunggu bundel panel pengaturan.
const AdminScreen = lazy(() => import('../screens/AdminScreen'))
const ConsoleScreen = lazy(() => import('../screens/ConsoleScreen'))

/**
 * Gerbang masuk aplikasi.
 * - Layar `#/console` adalah Konsol Developer internal (email + kata sandi,
 *   sesi terpisah) dan tidak pernah ditautkan dari layar pelanggan/staf.
 * - Layar `/admin` (atau `#/admin`) khusus sesi admin.
 * - Perangkat yang sudah dipasangkan ke acara: pilih peran lalu masukkan PIN staf.
 * - Perangkat yang belum dipasangkan: arahkan ke aktivasi (M2) atau masuk admin.
 */
export default function LoginGate({ children }: { children: ReactNode }) {
  const { ready, claims } = useAuth()
  const session = useSession()
  const paired = usePairedDevice()
  const [adminRoute, setAdminRoute] = useState(isAdminRoute)
  const [pairNotice, setPairNotice] = useState<string | null>(() => takePairNotice())

  useEffect(() => {
    const sync = () => setAdminRoute(isAdminRoute())
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [])

  // Jalur khusus onboarding dapat dibuka meski perangkat sudah dipasangkan.
  const route = hashRoute()
  const shouldRedirectAdmin = Boolean(ready && !paired && route === '' && !adminRoute && session && claims.role === 'customer_admin')
  useEffect(() => {
    if (shouldRedirectAdmin) location.hash = '/admin'
  }, [shouldRedirectAdmin])

  if (route === 'console') {
    return (
      <Suspense fallback={<GateLoading label="Menyiapkan Konsol…" />}>
        <ConsoleScreen />
      </Suspense>
    )
  }
  if (!ready || shouldRedirectAdmin) {
    return <GateLoading label={shouldRedirectAdmin ? 'Menyiapkan Panel Admin…' : 'Memeriksa sesi…'} />
  }

  if (route === 'aktivasi' || route === 'onboarding') return <OnboardingFlow />

  if (adminRoute) {
    return (
      <Suspense fallback={<GateLoading label="Menyiapkan Panel Admin…" />}>
        <AdminScreen />
      </Suspense>
    )
  }

  // Sesi admin boleh membuka layar petugas pada tablet yang sama: satu tablet
  // dipakai bergantian untuk konfigurasi dan operasional lantai. Kontrol admin
  // tetap di balik kata sandi, dan rail menyediakan jalan pulang yang jelas.
  if (session) return <>{children}</>

  if (!paired) return <OnboardingFlow />

  if (pairNotice) return <PairSuccessScreen eventName={paired.eventName} onContinue={() => setPairNotice(null)} />

  return <StaffPinEntry eventId={paired.eventId} eventName={paired.eventName} />
}

/** Layar tunggu gerbang: latar tema, tanpa kedipan putih dan tanpa teks besar. */
function GateLoading({ label }: { label: string }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
      <LoadingBlock label={label} />
    </main>
  )
}

/** Layar sekali tampil setelah tablet berhasil dipasangkan. */
function PairSuccessScreen({ eventName, onContinue }: { eventName: string; onContinue: () => void }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
      <div className="card w-full max-w-md space-y-4 p-8 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
          <Check size={30} aria-hidden />
        </span>
        <h1 className="font-display text-2xl font-semibold text-ink">Tablet berhasil dipasangkan</h1>
        <p className="text-base text-mute">
          Tablet ini kini membuka acara <strong className="text-ink">{eventName}</strong>. Anda sudah keluar dari sesi
          admin; petugas dapat masuk dengan PIN mereka.
        </p>
        <button type="button" className="btn-primary w-full" onClick={onContinue}>
          Buka layar PIN petugas
        </button>
      </div>
    </main>
  )
}

export function hashRoute(): string {
  if (typeof location === 'undefined') return ''
  return location.hash.replace(/^#\/?/, '').split('?')[0]
}

export function isAdminRoute(): boolean {
  if (typeof location === 'undefined') return false
  const path = location.pathname.replace(/\/+$/, '')
  const hash = location.hash.replace(/^#\/?/, '').split('?')[0]
  return path === '/admin' || hash === 'admin'
}

/** Perangkat terpasang: pilih peran lalu masukkan PIN pribadi staf. */
function StaffPinEntry({ eventId, eventName }: { eventId: string; eventName: string }) {
  const toast = useToast()
  const connection = useConnection()
  const { snapshot } = useEventSnapshot()
  const [role, setRole] = useState<'registration' | 'usher' | null>(null)
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [lockSeconds, setLockSeconds] = useState(0)
  const [adminGateOpen, setAdminGateOpen] = useState(false)
  // PIN Admin opsional: tanpa PIN, gerbang admin langsung memakai email.
  const [adminPinAvailable, setAdminPinAvailable] = useState<boolean | null>(null)

  useEffect(() => {
    if (!adminGateOpen) return
    let cancelled = false
    void isAdminPinSet().then((set) => {
      if (cancelled) return
      setAdminPinAvailable(set)
      // Belum ada PIN → langsung ke jalur email, jangan tinggalkan numpad mati.
      if (!set) location.hash = '/admin'
    })
    return () => {
      cancelled = true
    }
  }, [adminGateOpen])

  const offline = connection.network === 'offline'
  const resolvedName = snapshot?.event.name ?? eventName
  const staff = useStaff()
  const staffCounts = useStaffCounts(eventId)
  const registered: { registration: number | null; usher: number | null } =
    staff.length > 0
      ? {
          registration: staff.filter((s) => s.role === 'registration' && s.active).length,
          usher: staff.filter((s) => s.role === 'usher' && s.active).length,
        }
      : staffCounts
        ? {
            registration: staffCounts.registration,
            usher: staffCounts.usher,
          }
        : { registration: null, usher: null }

  useEffect(() => {
    if (lockSeconds <= 0) return
    const id = window.setTimeout(() => setLockSeconds((s) => Math.max(0, s - 1)), 1000)
    return () => window.clearTimeout(id)
  }, [lockSeconds])

  const submit = async () => {
    if (!role || busy) return
    setBusy(true)
    setError(null)
    try {
      const res = await loginStaffWithPin({ eventId, role, pin })
      if (!res.ok) {
        setError(res.message ?? 'Gagal masuk.')
        if (res.lockedForSeconds) setLockSeconds(res.lockedForSeconds)
        setPin('')
        return
      }
      toast(`Selamat bertugas, ${roleLabel(role)}`)
    } catch {
      // Jaring terakhir: kegagalan tak terduga tetap terlihat, tidak menggantung.
      setError('Gagal masuk. Periksa sambungan lalu coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center overflow-y-auto bg-canvas p-6 [overscroll-behavior:contain]">
      <div className="w-full max-w-2xl">
        <div className="mb-6 text-center">
          <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <RingsIcon size={32} />
          </span>
          <h1 className="font-display text-3xl font-semibold text-ink xl:text-4xl" translate="no">
            {resolvedName}
          </h1>
          <p className="mt-1 flex items-center justify-center gap-1.5 text-base text-mute">
            <MapPin size={15} aria-hidden />
            {role ? `Masukkan PIN ${roleLabel(role)} Anda (4–6 angka)` : 'Pilih peran Anda untuk bertugas'}
          </p>
          {offline && (
            <p className="mx-auto mt-3 inline-flex items-center gap-2 rounded-full bg-warn-bg px-3 py-1 text-sm font-semibold text-warn-text">
              <WifiOff size={15} aria-hidden /> Tidak ada koneksi. Sambungkan tablet untuk masuk.
            </p>
          )}
        </div>

        {!role ? (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2" role="group" aria-label="Pilih peran">
            {(
              [
                {
                  id: 'registration' as const,
                  label: 'Meja Registrasi',
                  hint: 'Sambut tamu di pintu, catat kehadiran dan walk-in, arahkan ke meja.',
                  Icon: ClipboardCheck,
                },
                {
                  id: 'usher' as const,
                  label: 'Usher',
                  hint: 'Antar tamu ke kursi, pantau denah, dan atur tempat duduk di lantai.',
                  Icon: Compass,
                },
              ] as const
            ).map((opt) => {
              const count = registered[opt.id]
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setRole(opt.id)
                    setPin('')
                    setError(null)
                  }}
                  className="card group flex min-h-[168px] select-none flex-col justify-between gap-4 p-5 text-left transition-[transform,border-color,background-color] duration-150 hover:border-primary-solid hover:bg-subtle/40 active:scale-[0.985] [touch-action:manipulation]"
                >
                  <span className="flex items-center justify-between gap-2">
                    <span className="flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-bg text-primary-text transition-colors group-hover:bg-primary-solid group-hover:text-white">
                      <opt.Icon size={26} aria-hidden />
                    </span>
                    <span
                      className={`rounded-full px-2.5 py-1 text-[11px] font-bold ${
                        count === null
                          ? 'bg-subtle text-mute'
                          : count > 0
                            ? 'bg-primary-bg text-primary-text'
                            : 'bg-warn-bg text-warn-text'
                      }`}
                    >
                      {count === null ? 'Masukkan PIN' : count > 0 ? `${count} petugas` : 'Belum ada petugas'}
                    </span>
                  </span>
                  <span>
                    <span className="block font-display text-xl font-semibold text-ink">{opt.label}</span>
                    <span className="mt-1 block text-sm leading-snug text-mute">{opt.hint}</span>
                  </span>
                </button>
              )
            })}
          </div>
        ) : (
          <div className="card mx-auto max-w-md space-y-4 p-6">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setRole(null)
                  setPin('')
                  setError(null)
                }}
                className="btn-soft !min-h-[40px] !px-3 text-xs"
              >
                <ArrowLeft size={16} aria-hidden /> Semua Peran
              </button>

              <div className="inline-flex rounded-xl bg-subtle p-1" role="group" aria-label="Ganti peran masuk">
                {(['registration', 'usher'] as const).map((r) => {
                  const active = role === r
                  return (
                    <button
                      key={r}
                      type="button"
                      aria-pressed={active}
                      onClick={() => {
                        setRole(r)
                        setError(null)
                      }}
                      className={`min-h-[34px] rounded-lg px-2.5 text-xs font-bold transition-colors ${
                        active ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                      }`}
                    >
                      {r === 'registration' ? 'Registrasi' : 'Usher'}
                    </button>
                  )
                })}
              </div>
            </div>

            <PinPad
              pin={pin}
              onChange={(v) => {
                setPin(v)
                setError(null)
              }}
              onSubmit={() => void submit()}
              disabled={busy || offline || lockSeconds > 0}
              submitLabel={
                lockSeconds > 0
                  ? `Terkunci (${lockSeconds} dtk)`
                  : busy
                    ? 'Memeriksa…'
                    : `Masuk sebagai ${roleLabel(role)}`
              }
              error={lockSeconds > 0 ? `Terlalu banyak percobaan salah. Coba lagi dalam ${lockSeconds} detik.` : error}
            />
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-center gap-x-4 gap-y-2 text-xs text-mute">
          <span>Sesi tetap aktif saat tablet dimuat ulang.</span>
          <button
            type="button"
            className="font-semibold text-primary-text underline underline-offset-2"
            onClick={() => void signOut()}
          >
            Kunci layar
          </button>
          <button
            type="button"
            onClick={() => setAdminGateOpen(true)}
            className="font-semibold text-mute underline underline-offset-2 hover:text-ink"
          >
            Masuk Admin
          </button>
        </div>
      </div>

      {/* Numpad PIN Admin: tablet tidak pernah menampilkan kolom email/kata sandi
          admin, jadi peramban tidak punya kredensial untuk disimpan atau diisikan.
          Bila instansi belum membuat PIN (opsional), yang muncul langsung email. */}
      <AdminPinModal
        open={adminGateOpen && adminPinAvailable !== false}
        mode="masuk"
        onClose={() => setAdminGateOpen(false)}
        onVerified={() => {
          location.hash = '/admin'
        }}
        title="Masuk Panel Admin"
        footer={
          <button
            type="button"
            onClick={() => {
              setAdminGateOpen(false)
              location.hash = '/admin'
            }}
            className="text-xs font-semibold text-mute underline underline-offset-2 hover:text-ink"
          >
            {adminPinAvailable ? 'Lupa PIN? Masuk dengan Email' : 'Masuk dengan Email'}
          </button>
        }
      />
    </main>
  )
}
