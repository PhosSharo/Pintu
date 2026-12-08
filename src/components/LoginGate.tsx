import { useEffect, useState, type ReactNode } from 'react'
import { ArrowLeft, ClipboardCheck, Compass, Lock, ShieldCheck } from 'lucide-react'
import {
  DEFAULT_EVENT_ID,
  DEFAULT_WEDDING_NAME,
  useStaff,
  useWedding,
  type StaffRole,
} from '../data/repository'
import {
  getLockoutState,
  isOnAdminRoute,
  loginWithPin,
  roleLabel,
  unlockTabletRoleChange,
  useSession,
  useTabletRole,
} from '../lib/auth'
import { RingsIcon } from '../icons'
import AdminScreen from '../screens/AdminScreen'
import PinPad from './PinPad'

/**
 * Gerbang masuk aplikasi:
 * - Jika URL adalah `/admin` (atau `#/admin`), langsung buka layar EO Admin (tidak tampil di pemilih peran utama).
 * - Jika belum masuk:
 *   1. Pemilih 2 tombol besar: Meja Registrasi & Usher (kecuali tablet sudah mengingat perannya).
 *   2. Papan PIN 4-6 digit tanpa kolom nama (PIN langsung mengidentifikasi staf).
 *   3. Mengubah peran tablet yang sudah terkunci wajib memasukkan PIN Admin EO.
 */
export default function LoginGate({ children }: { children: ReactNode }) {
  const session = useSession()
  const [adminRoute, setAdminRoute] = useState(isOnAdminRoute)

  useEffect(() => {
    const sync = () => setAdminRoute(isOnAdminRoute())
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [])

  if (adminRoute) {
    return <AdminScreen />
  }

  return session ? <>{children}</> : <EntryFlowScreen />
}

function EntryFlowScreen() {
  const wedding = useWedding()
  const staffList = useStaff()
  const rememberedRole = useTabletRole()

  const [pickedRole, setPickedRole] = useState<StaffRole | null>(rememberedRole)
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [changingTabletRole, setChangingTabletRole] = useState(false)
  const [adminPin, setAdminPin] = useState('')
  const [adminError, setAdminError] = useState<string | null>(null)
  const [lockSeconds, setLockSeconds] = useState(0)

  const activeRole = rememberedRole ?? pickedRole
  const eventId = wedding?.eventId ?? DEFAULT_EVENT_ID

  useEffect(() => {
    const tick = () => {
      const st = getLockoutState()
      const rem = st.lockedUntil > Date.now() ? Math.ceil((st.lockedUntil - Date.now()) / 1000) : 0
      setLockSeconds(rem)
    }
    tick()
    const id = window.setInterval(tick, 500)
    return () => window.clearInterval(id)
  }, [error, adminError])

  const submitStaffPin = () => {
    if (!activeRole) return
    const res = loginWithPin({
      pin,
      expectedRole: activeRole,
      staffList,
      eventId,
    })
    if (!res.ok) {
      setError(res.message)
      setPin('')
    }
  }

  const submitAdminUnlock = () => {
    const res = unlockTabletRoleChange({
      adminPin,
      adminPinHash: wedding?.adminPinHash,
      eventId,
      nextRole: null,
    })
    if (!res.ok) {
      setAdminError(res.message)
      setAdminPin('')
      return
    }
    setChangingTabletRole(false)
    setPickedRole(null)
    setPin('')
    setError(null)
    setAdminPin('')
    setAdminError(null)
  }

  return (
    <main className="flex h-dvh items-center justify-center overflow-y-auto bg-canvas p-6 [overscroll-behavior:contain]">
      <div className="w-full max-w-2xl">
        {/* Identitas Acara */}
        <div className="mb-6 text-center">
          <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <RingsIcon size={32} />
          </span>
          <h1 className="font-display text-3xl font-semibold text-ink xl:text-4xl" translate="no">
            {wedding?.name ?? DEFAULT_WEDDING_NAME}
          </h1>
          <p className="mt-1 text-base text-mute">
            {changingTabletRole
              ? 'Masukkan PIN Admin EO untuk membuka kunci peran tablet ini'
              : activeRole
                ? `Masukkan PIN ${roleLabel(activeRole)} Anda (4–6 angka)`
                : 'Pilih tugas perangkat tablet ini untuk memulai'}
          </p>
        </div>

        {/* Mode 1: Verifikasi PIN Admin untuk Ganti Peran Tablet */}
        {changingTabletRole ? (
          <div className="card mx-auto max-w-md space-y-4 p-6">
            <div className="flex items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  setChangingTabletRole(false)
                  setAdminPin('')
                  setAdminError(null)
                }}
                className="btn-soft !min-h-[44px] !px-3.5 text-sm"
              >
                <ArrowLeft size={18} aria-hidden /> Kembali
              </button>
              <span className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-3 py-1 text-xs font-bold text-ink">
                <ShieldCheck size={15} aria-hidden /> Izin Admin EO
              </span>
            </div>

            <p className="text-sm text-mute">
              Tablet ini dikunci sebagai <strong className="text-ink">{rememberedRole ? roleLabel(rememberedRole) : ''}</strong>. Masukkan PIN Admin EO untuk melepas kunci peran.
            </p>

            <PinPad
              pin={adminPin}
              onChange={(v) => {
                setAdminPin(v)
                setAdminError(null)
              }}
              onSubmit={submitAdminUnlock}
              disabled={lockSeconds > 0}
              submitLabel={lockSeconds > 0 ? `Terkunci (${lockSeconds} dtk)` : 'Buka Kunci Peran Tablet'}
              error={lockSeconds > 0 ? `Terkunci sementara. Tunggu ${lockSeconds} detik.` : adminError}
            />
          </div>
        ) : !activeRole ? (
          /* Mode 2: Dua Tombol Besar Pemilih Peran (tanpa Superadmin / Admin EO) */
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2" role="group" aria-label="Pilih peran tablet">
            <button
              type="button"
              onClick={() => {
                setPickedRole('registrasi')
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
                setPickedRole('usher')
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
                  Antar tamu ke kursi, kelola denah & tempat duduk, tandai tidak hadir, dan lacak kursi.
                </p>
              </div>
            </button>
          </div>
        ) : (
          /* Mode 3: Masukkan PIN Pribadi Staf */
          <div className="card mx-auto max-w-md space-y-4 p-6">
            <div className="flex items-center justify-between gap-2">
              {rememberedRole ? (
                <span className="inline-flex items-center gap-1.5 rounded-full bg-primary-bg px-3.5 py-1.5 text-xs font-bold text-primary-text">
                  <Lock size={13} aria-hidden /> Tablet {roleLabel(rememberedRole)}
                </span>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setPickedRole(null)
                    setPin('')
                    setError(null)
                  }}
                  className="btn-soft !min-h-[44px] !px-3.5 text-sm"
                >
                  <ArrowLeft size={18} aria-hidden /> Pilih Peran Lain
                </button>
              )}

              {rememberedRole ? (
                <button
                  type="button"
                  onClick={() => {
                    setChangingTabletRole(true)
                    setAdminPin('')
                    setAdminError(null)
                  }}
                  className="min-h-[44px] rounded-xl px-3 text-xs font-bold text-mute underline underline-offset-4 hover:text-ink"
                >
                  Ubah Peran Tablet
                </button>
              ) : (
                <span className="rounded-full bg-subtle px-3 py-1 text-xs font-bold text-ink">
                  {roleLabel(activeRole)}
                </span>
              )}
            </div>

            <PinPad
              pin={pin}
              onChange={(v) => {
                setPin(v)
                setError(null)
              }}
              onSubmit={submitStaffPin}
              disabled={lockSeconds > 0}
              submitLabel={lockSeconds > 0 ? `Terkunci (${lockSeconds} dtk)` : `Masuk sebagai ${roleLabel(activeRole)}`}
              error={lockSeconds > 0 ? `Terlalu banyak percobaan salah. Coba lagi dalam ${lockSeconds} detik.` : error}
            />
          </div>
        )}

        <p className="mt-4 text-center text-xs text-mute">
          Sesi tetap aktif saat tablet offline maupun dimuat ulang.
        </p>
      </div>
    </main>
  )
}
