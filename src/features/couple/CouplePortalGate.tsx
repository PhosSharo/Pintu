/**
 * Gerbang autentikasi & isolasi acara khusus Couple Portal (`<slug>.nero.com/bride` & `/bride/:slug`).
 *
 * - Pengunjung belum login melihat layar **Login Pengantin — NERO** (menampilkan nama
 *   acara dari `slug`, input Email atau Nomor HP + Kata Sandi, saklar tema, tanpa tab
 *   `Aktivasi` dan tanpa input `Kode Acara`).
 * - Pengantin yang mencoba membuka slug acara lain langsung melihat peringatan akses
 *   ditolak dengan tombol kembali ke portal acaranya sendiri.
 */
import { Suspense, lazy, useEffect, useState } from 'react'
import {
  ArrowRight,
  Calendar,
  Eye,
  EyeOff,
  HeartHandshake,
  Loader2,
  Lock,
  LogOut,
  ShieldAlert,
  WifiOff,
} from 'lucide-react'
import {
  fetchCouplePortalPublicInfo,
  resolveOwnCouplePortalSlug,
  signInCouple,
  type CouplePortalPublicInfo,
} from '../../data/couplePortal'
import { couplePortalHref } from '../../lib/coupleRouting'
import { formatDate } from '../../lib/format'
import { signOut, useAuth } from '../../lib/session'
import { useConnection } from '../../lib/connection'
import { ThemeToggleButton } from '../../components/ThemeToggle'
import { RingsIcon } from '../../icons'

const CouplePortalScreen = lazy(() => import('./CouplePortalScreen'))

export interface CouplePortalGateProps {
  slug: string
  source: 'subdomain' | 'path'
}

export default function CouplePortalGate({ slug, source }: CouplePortalGateProps) {
  const { ready, session, claims } = useAuth()
  const connection = useConnection()
  const offline = connection.network === 'offline'

  const [info, setInfo] = useState<CouplePortalPublicInfo | null>(null)
  const [infoLoading, setInfoLoading] = useState(true)
  const [infoError, setInfoError] = useState<string | null>(null)
  const [ownSlug, setOwnSlug] = useState<string | null>(null)

  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [busy, setBusy] = useState(false)
  const [loginError, setLoginError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    setInfoLoading(true)
    setInfoError(null)
    void fetchCouplePortalPublicInfo(slug).then((res) => {
      if (cancelled) return
      setInfoLoading(false)
      if (res.ok) {
        setInfo(res.data)
      } else {
        setInfo(null)
        setInfoError(res.message)
      }
    })
    return () => {
      cancelled = true
    }
  }, [slug])

  const isCoupleSession = Boolean(session && claims.role === 'couple' && claims.eventId)
  const isWrongEvent = Boolean(isCoupleSession && info && claims.eventId !== info.eventId)

  useEffect(() => {
    if (!isWrongEvent || !claims.eventId) {
      setOwnSlug(null)
      return
    }
    let cancelled = false
    void resolveOwnCouplePortalSlug(claims.eventId).then((resolved) => {
      if (!cancelled) setOwnSlug(resolved)
    })
    return () => {
      cancelled = true
    }
  }, [isWrongEvent, claims.eventId])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || offline || !identifier.trim() || !password) return
    setBusy(true)
    setLoginError(null)
    const res = await signInCouple({ slug, identifier, password })
    setBusy(false)
    if (!res.ok) {
      setLoginError(res.message ?? 'Email/Nomor HP atau kata sandi salah.')
    }
  }

  // 1. Memuat sesi atau metadata portal
  if (!ready || infoLoading) {
    return (
      <main className="flex min-h-[100dvh] w-full flex-col bg-canvas px-4 py-6">
        <div className="flex w-full justify-end">
          <ThemeToggleButton variant="icon" />
        </div>
        <div className="mx-auto my-auto w-full max-w-[420px] space-y-4">
          <div className="skeleton mx-auto h-14 w-14 rounded-2xl" />
          <div className="skeleton mx-auto h-7 w-48 rounded-full" />
          <div className="card space-y-4 p-7">
            <div className="skeleton h-12 w-full rounded-xl" />
            <div className="skeleton h-12 w-full rounded-xl" />
            <div className="skeleton h-12 w-full rounded-xl" />
          </div>
        </div>
      </main>
    )
  }

  // 2. Slug portal tidak ditemukan
  if (!info) {
    return (
      <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-4 py-6 [overscroll-behavior:contain]">
        <div className="flex w-full justify-end">
          <ThemeToggleButton variant="icon" />
        </div>
        <div className="card animate-pop mx-auto my-auto w-full max-w-md space-y-4 p-7 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-warn-bg text-warn-text">
            <ShieldAlert size={26} aria-hidden />
          </span>
          <div className="space-y-1.5">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-mute">NERO · Portal Pengantin</p>
            <h1 className="font-display text-2xl font-semibold text-ink">
              Portal Pengantin Tidak Ditemukan
            </h1>
            <p className="text-sm leading-relaxed text-mute">
              {infoError ?? `Tautan "${slug}" tidak terdaftar pada acara mana pun. Periksa kembali alamat tautan dari Wedding Organizer Anda.`}
            </p>
          </div>
          {isCoupleSession && ownSlug && (
            <a
              href={couplePortalHref(ownSlug, source)}
              className="btn-primary w-full"
            >
              <span>Buka Portal Acara Anda</span>
              <ArrowRight size={17} aria-hidden />
            </a>
          )}
        </div>
      </main>
    )
  }

  // 3. Sudah login sebagai `couple` tapi membuka slug acara lain -> blokir ketat
  if (isWrongEvent) {
    const returnHref = ownSlug ? couplePortalHref(ownSlug, source) : null
    return (
      <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-4 py-6 [overscroll-behavior:contain]">
        <div className="flex w-full justify-end">
          <ThemeToggleButton variant="icon" />
        </div>
        <div className="card animate-pop mx-auto my-auto w-full max-w-md space-y-5 p-7 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-warn-bg text-warn-text">
            <ShieldAlert size={26} aria-hidden />
          </span>
          <div className="space-y-1.5">
            <p className="text-xs font-bold uppercase tracking-[0.18em] text-warn-text">Akses Terbatas</p>
            <h1 className="font-display text-2xl font-semibold text-ink">
              Akun Anda Tidak Terdaftar di Acara Ini
            </h1>
            <p className="text-sm leading-relaxed text-mute">
              Setiap akun pengantin hanya terhubung ke satu acara. Kembali ke portal acara Anda sendiri atau keluar terlebih dahulu untuk masuk dengan akun lain.
            </p>
          </div>
          <div className="flex flex-col gap-2.5">
            {returnHref && (
              <a href={returnHref} className="btn-primary w-full">
                <span>Kembali ke Portal Acara Saya</span>
                <ArrowRight size={17} aria-hidden />
              </a>
            )}
            <button
              type="button"
              onClick={() => void signOut()}
              className="btn-soft w-full"
            >
              <LogOut size={16} aria-hidden />
              <span>Keluar &amp; Ganti Akun</span>
            </button>
          </div>
        </div>
      </main>
    )
  }

  // 4. Terautentikasi sah sebagai `couple` untuk acara ini -> masuk workspace
  if (isCoupleSession && claims.eventId === info.eventId) {
    return (
      <Suspense
        fallback={
          <main className="flex min-h-[100dvh] items-center justify-center bg-canvas p-6">
            <div className="flex items-center gap-2.5 text-sm font-semibold text-mute">
              <Loader2 size={18} className="animate-spin text-primary-solid" aria-hidden />
              <span>Menyiapkan Portal Pengantin…</span>
            </div>
          </main>
        }
      >
        <CouplePortalScreen eventId={info.eventId} portalSlug={info.portalSlug} />
      </Suspense>
    )
  }

  // 5. Layar Login Pengantin — NERO
  const displayTitle = info.coupleNames || info.eventName
  const formattedDate = info.eventDate ? formatDate(info.eventDate) : null
  const accountUnavailable = !info.hasCoupleAccount || !info.coupleActive

  return (
    <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 [overscroll-behavior:contain]">
      <div className="flex w-full shrink-0 items-center justify-between">
        <span className="inline-flex items-center gap-2 text-xs font-bold tracking-[0.16em] text-mute uppercase">
          <RingsIcon size={18} className="text-primary-text" />
          NERO
        </span>
        <ThemeToggleButton variant="icon" />
      </div>

      <div className="mx-auto my-auto w-full max-w-[440px] py-4 sm:py-6">
        <div className="mb-5 text-center sm:mb-6">
          <span className="mx-auto mb-3.5 flex h-12 w-12 items-center justify-center rounded-2xl bg-primary-bg text-primary-text sm:mb-4 sm:h-14 sm:w-14">
            <HeartHandshake size={26} aria-hidden />
          </span>
          <p className="text-[11px] font-bold uppercase tracking-[0.2em] text-primary-text sm:text-xs">
            Portal Pengantin
          </p>
          <h1 className="mt-1.5 break-words font-display text-2xl font-semibold leading-tight text-ink sm:text-3xl">
            {displayTitle}
          </h1>
          {formattedDate && (
            <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 text-xs font-semibold text-mute">
              <Calendar size={13} aria-hidden />
              <span>{formattedDate}</span>
            </p>
          )}
        </div>

        <div className="card animate-pop rounded-3xl p-5 sm:p-8">
          {accountUnavailable ? (
            <div className="space-y-3 text-center">
              <p className="text-base font-semibold text-ink">
                {!info.hasCoupleAccount
                  ? 'Akses pengantin belum diaktifkan'
                  : 'Akses pengantin sedang dijeda'}
              </p>
              <p className="text-sm leading-relaxed text-mute">
                {!info.hasCoupleAccount
                  ? 'Hubungi Wedding Organizer Anda untuk mengaktifkan akun masuk Portal Pengantin di Panel Admin NERO.'
                  : 'Wedding Organizer Anda sedang menonaktifkan akses sementara untuk portal ini.'}
              </p>
            </div>
          ) : (
            <form className="space-y-4" onSubmit={handleSubmit}>
              <p className="text-sm leading-relaxed text-mute">
                Masuk untuk mengelola daftar tamu undangan, membalas ucapan &amp; doa, melihat galeri pengunjung, serta mengatur foto mempelai.
              </p>

              {offline && (
                <p
                  role="status"
                  className="flex items-center gap-2 rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text"
                >
                  <WifiOff size={16} className="shrink-0" aria-hidden />
                  <span>Sambungkan perangkat ke internet untuk masuk.</span>
                </p>
              )}

              <div>
                <label className="label" htmlFor="couple-login-identifier">
                  Email atau Nomor HP
                </label>
                <input
                  id="couple-login-identifier"
                  type="text"
                  inputMode="text"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  value={identifier}
                  onChange={(e) => {
                    setIdentifier(e.target.value)
                    if (loginError) setLoginError(null)
                  }}
                  placeholder="pengantin@email.com atau 081234567890"
                  disabled={busy}
                  required
                  className="field"
                />
              </div>

              <div>
                <label className="label" htmlFor="couple-login-password">
                  Kata Sandi
                </label>
                <div className="relative">
                  <input
                    id="couple-login-password"
                    type={showPassword ? 'text' : 'password'}
                    autoComplete="current-password"
                    value={password}
                    onChange={(e) => {
                      setPassword(e.target.value)
                      if (loginError) setLoginError(null)
                    }}
                    placeholder="Masukkan kata sandi dari WO"
                    disabled={busy}
                    required
                    className="field !pr-12"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((v) => !v)}
                    aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Lihat kata sandi'}
                    className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl text-mute transition-colors hover:bg-subtle hover:text-ink"
                  >
                    {showPassword ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
                  </button>
                </div>
              </div>

              {loginError && (
                <p
                  role="alert"
                  className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text"
                >
                  {loginError}
                </p>
              )}

              <button
                type="submit"
                disabled={busy || offline || !identifier.trim() || !password}
                className="btn-primary min-h-[54px] w-full rounded-2xl text-base font-bold"
              >
                {busy ? (
                  <>
                    <Loader2 size={18} className="animate-spin" aria-hidden />
                    <span>Memeriksa…</span>
                  </>
                ) : (
                  <>
                    <Lock size={17} aria-hidden />
                    <span>Masuk ke Portal Pengantin</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>

        <p className="mt-5 text-center text-xs text-mute">
          Didukung oleh <strong className="font-semibold text-ink">NERO</strong>
        </p>
      </div>
    </main>
  )
}
