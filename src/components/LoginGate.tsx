import { Suspense, lazy, useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowLeft, ArrowRight, Check, ClipboardCheck, Compass, Loader2, MapPin, WifiOff } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useEventSnapshot, useStaff, useStaffCounts } from '../data/hooks'
import { usePairedDevice } from '../data/device'
import { useSession, useAuth, signOut, roleLabel } from '../lib/session'
import { loginStaffWithPin } from '../lib/staffAuth'
import { isAdminPinSet } from '../lib/adminPin'
import { takePairNotice } from '../lib/pairing'
import {
  EVENT_CODE_MAX_LEN,
  EVENT_CODE_MIN_LEN,
  enterEventWithCode,
  normalizeEventCode,
  parseCrewCodeFromLocation,
  stripCrewCodeFromUrl,
  switchEventSession,
} from '../lib/eventPass'
import { useConnection } from '../lib/connection'
import PinPad from './PinPad'
import { AdminPinModal } from './AdminPinModal'
import { LoadingBlock, useToast } from './ui'
import { RingsIcon } from '../icons'

// Konsol Developer, Panel Admin, dan Aktivasi Vendor adalah alat pengelolaan,
// bukan layar operasional. Semuanya diunduh malas hanya bila rutenya dibuka,
// supaya tablet kru di pintu memuat secepat mungkin.
const AdminScreen = lazy(() => import('../screens/AdminScreen'))
const ConsoleScreen = lazy(() => import('../screens/ConsoleScreen'))
const OnboardingFlow = lazy(() => import('./OnboardingFlow'))

function readUrlCrewCode(): string | null {
  if (typeof location === 'undefined') return null
  return parseCrewCodeFromLocation(location.search, location.hash)
}

/**
 * Gerbang masuk aplikasi (WO Crew First):
 * - Tautan 1-ketuk `/?kode=<KODE>` otomatis memvalidasi, mengikat perangkat,
 *   dan mendarat langsung di layar `Pintu`.
 * - Layar bawaan: satu kolom `Kode Acara` + satu tombol `Masuk ke Acara`, dengan
 *   tautan tenang `Masuk sebagai Admin / Vendor` di bagian bawah.
 * - Layar `#/console` adalah Konsol Developer internal (tidak pernah ditautkan).
 * - Layar `/admin` (atau `#/admin`) khusus sesi admin/vendor.
 */
export default function LoginGate({ children }: { children: ReactNode }) {
  const { ready, claims } = useAuth()
  const session = useSession()
  const paired = usePairedDevice()
  const queryClient = useQueryClient()
  const toast = useToast()

  const [adminRoute, setAdminRoute] = useState(isAdminRoute)
  const [route, setRoute] = useState(hashRoute)
  const [urlCrewCode, setUrlCrewCode] = useState<string | null>(readUrlCrewCode)
  const [pairNotice, setPairNotice] = useState<string | null>(() => takePairNotice())
  const [autoEntryBusy, setAutoEntryBusy] = useState(false)
  const [autoEntryFailure, setAutoEntryFailure] = useState<{ code: string; message: string } | null>(null)
  const handledUrlCodeRef = useRef<string | null>(null)

  useEffect(() => {
    const sync = () => {
      setAdminRoute(isAdminRoute())
      setRoute(hashRoute())
      const nextCode = readUrlCrewCode()
      if (nextCode) setUrlCrewCode(nextCode)
    }
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [])

  // Auto-entry 1-ketuk lewat tautan kru / QR (`/?kode=<EVENT_CODE>`).
  useEffect(() => {
    if (!ready || !urlCrewCode) return
    if (route === 'console' || adminRoute) return
    if (handledUrlCodeRef.current === urlCrewCode) return
    handledUrlCodeRef.current = urlCrewCode

    // Bila tablet sudah aktif pada Kode Acara yang sama, langsung masuk ke Pintu.
    if (session && paired?.eventCode && normalizeEventCode(paired.eventCode) === urlCrewCode) {
      stripCrewCodeFromUrl()
      setUrlCrewCode(null)
      location.hash = '/pintu'
      return
    }

    let cancelled = false
    setAutoEntryBusy(true)
    setAutoEntryFailure(null)

    void enterEventWithCode(urlCrewCode).then((res) => {
      if (cancelled) return
      stripCrewCodeFromUrl()
      setUrlCrewCode(null)
      setAutoEntryBusy(false)

      if (!res.ok) {
        setAutoEntryFailure({
          code: urlCrewCode,
          message: res.message ?? 'Kode Acara tidak ditemukan. Periksa kembali kode dari koordinator acara.',
        })
        return
      }

      queryClient.removeQueries({ queryKey: ['event'] })
      location.hash = '/pintu'
      toast(res.eventName ? `Terhubung ke ${res.eventName}` : 'Berhasil masuk ke acara')
    })

    return () => {
      cancelled = true
    }
  }, [ready, urlCrewCode, route, adminRoute, session, paired?.eventCode, queryClient, toast])

  const shouldRedirectAdmin = Boolean(
    ready &&
      !paired &&
      !urlCrewCode &&
      !autoEntryBusy &&
      route === '' &&
      !adminRoute &&
      session &&
      claims.role === 'customer_admin',
  )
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

  if (autoEntryBusy || (urlCrewCode && ready && !adminRoute)) {
    return <AutoEntryLoading code={urlCrewCode ?? handledUrlCodeRef.current ?? ''} />
  }

  if (!ready || shouldRedirectAdmin) {
    return <GateLoading label={shouldRedirectAdmin ? 'Menyiapkan Panel Admin…' : 'Memeriksa sesi…'} />
  }

  if (route === 'aktivasi' || route === 'onboarding') {
    return (
      <Suspense fallback={<GateLoading label="Menyiapkan aktivasi…" />}>
        <OnboardingFlow />
      </Suspense>
    )
  }

  if (adminRoute) {
    return (
      <Suspense fallback={<GateLoading label="Menyiapkan Panel Admin…" />}>
        <AdminScreen />
      </Suspense>
    )
  }

  // Sesi aktif (kru Kode Acara, staf PIN, atau admin) langsung masuk ke ruang kerja (Pintu).
  if (session) return <>{children}</>

  // Hanya tampilkan layar PIN jika admin secara eksplisit memasangkan tablet dalam mode PIN.
  if (paired && paired.authMode === 'pin') {
    if (pairNotice) return <PairSuccessScreen eventName={paired.eventName} onContinue={() => setPairNotice(null)} />
    return <StaffPinEntry eventId={paired.eventId} eventName={paired.eventName} />
  }

  return (
    <CrewEventEntry
      initialCode={autoEntryFailure?.code ?? paired?.eventCode ?? ''}
      initialError={autoEntryFailure?.message ?? null}
    />
  )
}

/** Layar tunggu tenang saat tautan/QR kru sedang memvalidasi Kode Acara. */
function AutoEntryLoading({ code }: { code: string }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
      <div className="card animate-pop w-full max-w-[400px] space-y-5 p-8 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
          <RingsIcon size={30} />
        </span>
        <div className="space-y-1.5">
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-primary-text">
            MASUK KE ACARA
          </p>
          <h1 className="font-display text-2xl font-semibold text-ink">Menyiapkan acara…</h1>
          {code && (
            <p className="pt-1 font-mono text-base font-bold tracking-[0.18em] text-ink tabular-nums">
              {code}
            </p>
          )}
        </div>
        <div className="flex items-center justify-center gap-2 text-sm font-medium text-mute" role="status" aria-live="polite">
          <Loader2 size={17} className="animate-spin text-primary-solid" aria-hidden />
          <span>Menghubungkan perangkat ke Pintu</span>
        </div>
      </div>
    </main>
  )
}

/** Pintu depan utama untuk kru WO: satu kolom Kode Acara, satu tombol utama, nol pelatihan. */
function CrewEventEntry({
  initialCode = '',
  initialError = null,
}: {
  initialCode?: string
  initialError?: string | null
}) {
  const queryClient = useQueryClient()
  const toast = useToast()
  const connection = useConnection()
  const offline = connection.network === 'offline'

  const [code, setCode] = useState(() => normalizeEventCode(initialCode))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(initialError)
  const [lockSeconds, setLockSeconds] = useState(0)

  useEffect(() => {
    if (initialCode) setCode(normalizeEventCode(initialCode))
  }, [initialCode])

  useEffect(() => {
    if (initialError) setError(initialError)
  }, [initialError])

  useEffect(() => {
    if (lockSeconds <= 0) return
    const id = window.setTimeout(() => setLockSeconds((s) => Math.max(0, s - 1)), 1000)
    return () => window.clearTimeout(id)
  }, [lockSeconds])

  const normalized = normalizeEventCode(code)
  const canSubmit = !busy && !offline && lockSeconds === 0 && normalized.length >= EVENT_CODE_MIN_LEN

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canSubmit) return
    setBusy(true)
    setError(null)
    try {
      const res = await enterEventWithCode(normalized)
      if (!res.ok) {
        setError(res.message ?? 'Kode Acara tidak ditemukan. Periksa kembali kode dari koordinator acara.')
        if (res.lockedForSeconds) setLockSeconds(res.lockedForSeconds)
        return
      }
      queryClient.removeQueries({ queryKey: ['event'] })
      stripCrewCodeFromUrl()
      location.hash = '/pintu'
      toast(res.eventName ? `Terhubung ke ${res.eventName}` : 'Berhasil masuk ke acara')
    } catch {
      setError('Gagal masuk ke acara. Periksa sambungan internet lalu coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-dvh flex-col items-center justify-center overflow-y-auto bg-canvas px-5 py-10 [overscroll-behavior:contain]">
      <div className="w-full max-w-[420px]">
        <div className="mb-7 text-center">
          <span className="mx-auto mb-3.5 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <RingsIcon size={30} />
          </span>
          <p className="font-display text-3xl font-semibold tracking-tight text-ink">Pintu</p>
          <p className="mt-2 text-[11px] font-bold uppercase tracking-[0.22em] text-primary-text">
            MASUK KE ACARA
          </p>
        </div>

        <form className="card animate-pop space-y-5 rounded-3xl p-6 sm:p-8" onSubmit={handleSubmit}>
          <div className="space-y-2">
            <label className="block text-sm font-semibold text-ink" htmlFor="crew-event-code">
              Kode Acara
            </label>
            <input
              id="crew-event-code"
              name="kode-acara"
              type="text"
              inputMode="text"
              autoCapitalize="characters"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
              enterKeyHint="go"
              maxLength={EVENT_CODE_MAX_LEN}
              value={code}
              onChange={(e) => {
                setCode(normalizeEventCode(e.target.value))
                if (error) setError(null)
              }}
              placeholder="ARMANDO26"
              disabled={busy}
              className="min-h-[60px] w-full rounded-2xl border border-line bg-canvas/55 px-4 text-center text-xl font-bold uppercase tracking-[0.18em] text-ink tabular-nums placeholder:font-medium placeholder:tracking-[0.14em] placeholder:text-mute/50 transition-[border-color,background-color] duration-150 hover:border-[#CFC3B6] focus:border-primary-solid focus:bg-surface disabled:opacity-55"
            />
            <p className="text-center text-xs leading-relaxed text-mute">
              Masukkan kode dari koordinator acara, atau pindai QR akses tablet untuk masuk otomatis.
            </p>
          </div>

          {offline && (
            <p
              role="status"
              className="flex items-center justify-center gap-2 rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text"
            >
              <WifiOff size={16} className="shrink-0" aria-hidden />
              <span>Sambungkan tablet ke internet untuk masuk.</span>
            </p>
          )}

          {(error || lockSeconds > 0) && (
            <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-center text-sm font-semibold text-warn-text">
              {lockSeconds > 0
                ? `Terlalu banyak percobaan salah. Coba lagi dalam ${lockSeconds} detik.`
                : error}
            </p>
          )}

          <button
            type="submit"
            disabled={!canSubmit}
            className="btn-primary min-h-[56px] w-full rounded-2xl text-base font-bold"
          >
            {busy ? (
              <>
                <Loader2 size={19} className="animate-spin" aria-hidden />
                <span>Membuka acara…</span>
              </>
            ) : lockSeconds > 0 ? (
              <span>Tunggu {lockSeconds} detik</span>
            ) : (
              <>
                <span>Masuk ke Acara</span>
                <ArrowRight size={19} aria-hidden />
              </>
            )}
          </button>
        </form>

        <div className="mt-6 text-center">
          <button
            type="button"
            onClick={() => {
              location.hash = '/admin'
            }}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl px-3 text-xs font-semibold text-mute transition-colors duration-150 hover:text-ink"
          >
            Masuk sebagai Admin / Vendor
          </button>
        </div>
      </div>
    </main>
  )
}

/** Layar tunggu gerbang: latar tema, tanpa kedipan putih dan tanpa teks besar. */
function GateLoading({ label }: { label: string }) {
  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
      <LoadingBlock label={label} />
    </main>
  )
}

/** Layar sekali tampil setelah tablet berhasil dipasangkan dalam mode PIN staf. */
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

/** Perangkat terpasang mode PIN: pilih peran lalu masukkan PIN pribadi staf. */
function StaffPinEntry({ eventId, eventName }: { eventId: string; eventName: string }) {
  const queryClient = useQueryClient()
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
            onClick={() => void switchEventSession(queryClient)}
          >
            Ganti Acara
          </button>
          <button
            type="button"
            className="font-semibold text-mute underline underline-offset-2 hover:text-ink"
            onClick={() => void signOut()}
          >
            Kunci layar
          </button>
          <button
            type="button"
            onClick={() => setAdminGateOpen(true)}
            className="font-semibold text-mute underline underline-offset-2 hover:text-ink"
          >
            Masuk sebagai Admin / Vendor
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
