import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, Check, ClipboardCheck, Compass, MapPin, WifiOff } from 'lucide-react'
import { useEventSnapshot } from '../data/hooks'
import { usePairedDevice } from '../data/device'
import { useSession, signOut, roleLabel } from '../lib/session'
import { loginStaffWithPin } from '../lib/staffAuth'
import { takePairNotice } from '../lib/pairing'
import { useConnection } from '../lib/connection'
import AdminScreen from '../screens/AdminScreen'
import ConsoleScreen from '../screens/ConsoleScreen'
import OnboardingFlow from './OnboardingFlow'
import PinPad from './PinPad'
import { useToast } from './ui'
import { RingsIcon } from '../icons'

/**
 * Gerbang masuk aplikasi.
 * - Layar `#/console` adalah Konsol Developer internal (email + kata sandi,
 *   sesi terpisah) dan tidak pernah ditautkan dari layar pelanggan/staf.
 * - Layar `/admin` (atau `#/admin`) khusus sesi admin.
 * - Perangkat yang sudah dipasangkan ke acara: pilih peran lalu masukkan PIN staf.
 * - Perangkat yang belum dipasangkan: arahkan ke aktivasi (M2) atau masuk admin.
 */
export default function LoginGate({ children }: { children: ReactNode }) {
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
  if (route === 'console') return <ConsoleScreen />
  if (route === 'aktivasi' || route === 'onboarding') return <OnboardingFlow />

  if (adminRoute) return <AdminScreen />

  // Admin tidak memakai layar PIN staf; ia mengelola acara dari panel admin.
  if (session?.role === 'customer_admin') {
    return <AdminRouteRedirect />
  }

  if (session) return <>{children}</>

  if (!paired) return <OnboardingFlow />

  if (pairNotice) return <PairSuccessScreen eventName={paired.eventName} onContinue={() => setPairNotice(null)} />

  return <StaffPinEntry eventId={paired.eventId} eventName={paired.eventName} />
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

/** Admin yang membuka jalur staf diarahkan ke panel admin. */
function AdminRouteRedirect() {
  useEffect(() => {
    location.hash = '/admin'
  }, [])
  return null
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

  const offline = connection.network === 'offline'
  const resolvedName = snapshot?.event.name ?? eventName

  useEffect(() => {
    if (lockSeconds <= 0) return
    const id = window.setTimeout(() => setLockSeconds((s) => Math.max(0, s - 1)), 1000)
    return () => window.clearTimeout(id)
  }, [lockSeconds])

  const submit = async () => {
    if (!role || busy) return
    setBusy(true)
    setError(null)
    const res = await loginStaffWithPin({ eventId, role, pin })
    setBusy(false)
    if (!res.ok) {
      setError(res.message ?? 'Gagal masuk.')
      if (res.lockedForSeconds) setLockSeconds(res.lockedForSeconds)
      setPin('')
      return
    }
    toast(`Selamat bertugas, ${roleLabel(role)}`)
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
            {role ? `Masukkan PIN ${roleLabel(role)} Anda (4–6 angka)` : 'Pilih peran Anda untuk memulai'}
          </p>
          {offline && (
            <p className="mx-auto mt-3 inline-flex items-center gap-2 rounded-full bg-warn-bg px-3 py-1 text-sm font-semibold text-warn-text">
              <WifiOff size={15} aria-hidden /> Tidak ada koneksi. Sambungkan tablet untuk masuk.
            </p>
          )}
        </div>

        {!role ? (
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" role="group" aria-label="Pilih peran">
            <button
              type="button"
              onClick={() => {
                setRole('registration')
                setPin('')
                setError(null)
              }}
              className="card group flex min-h-[220px] select-none flex-col items-start justify-between p-7 text-left transition-[transform,border-color,background-color] duration-150 hover:border-primary-solid hover:bg-subtle/40 active:scale-[0.98] [touch-action:manipulation]"
            >
              <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary-bg text-primary-text transition-colors group-hover:bg-primary-solid group-hover:text-white">
                <ClipboardCheck size={34} aria-hidden />
              </span>
              <div className="mt-5">
                <h2 className="font-display text-2xl font-semibold text-ink">Meja Registrasi</h2>
                <p className="mt-1.5 text-base leading-snug text-mute">
                  Sambut tamu di pintu, catat kehadiran & walk-in, serta kelola daftar tamu.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => {
                setRole('usher')
                setPin('')
                setError(null)
              }}
              className="card group flex min-h-[220px] select-none flex-col items-start justify-between p-7 text-left transition-[transform,border-color,background-color] duration-150 hover:border-primary-solid hover:bg-subtle/40 active:scale-[0.98] [touch-action:manipulation]"
            >
              <span className="flex h-16 w-16 items-center justify-center rounded-2xl bg-primary-bg text-primary-text transition-colors group-hover:bg-primary-solid group-hover:text-white">
                <Compass size={34} aria-hidden />
              </span>
              <div className="mt-5">
                <h2 className="font-display text-2xl font-semibold text-ink">Usher</h2>
                <p className="mt-1.5 text-base leading-snug text-mute">
                  Pintu & check-in, kelola tamu, atur denah & tempat duduk, tandai tidak hadir, dan lacak kursi.
                </p>
              </div>
            </button>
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

        <div className="mt-4 flex items-center justify-center gap-4 text-xs text-mute">
          <span>Sesi tetap aktif saat tablet dimuat ulang.</span>
          <button type="button" className="font-semibold text-primary-text underline underline-offset-2" onClick={() => void signOut()}>
            Lepas perangkat
          </button>
        </div>
      </div>
    </main>
  )
}
