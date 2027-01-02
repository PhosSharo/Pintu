/**
 * Gerbang autentikasi & isolasi acara khusus Couple Portal (`{slug}.neromoments.com` & `/bride/:slug`).
 *
 * - Menyapa pengantin dengan nama pasangan / nama acara dari `slug`.
 * - Meminta HANYA **Nomor HP** dan **PIN** (tanpa kolom email; email internal
 *   tidak pernah terekspos ke browser).
 * - Pengantin yang mencoba membuka slug acara lain langsung melihat peringatan akses
 *   ditolak dengan tombol kembali ke portal acaranya sendiri.
 */
import { Suspense, lazy, useEffect, useState, type ReactNode } from 'react'
import {
  ArrowRight,
  Calendar,
  Eye,
  EyeOff,
  HeartHandshake,
  KeyRound,
  Loader2,
  Lock,
  LogOut,
  Phone,
  ShieldAlert,
  WifiOff,
} from 'lucide-react'
import {
  fetchCouplePortalPublicInfo,
  resolveOwnCouplePortalSlug,
  signInCoupleWithPin,
  type CouplePortalPublicInfo,
} from '../../data/couplePortal'
import { couplePortalHref } from '../../lib/coupleRouting'
import { formatDate } from '../../lib/format'
import { signOut, useAuth } from '../../lib/session'
import { useConnection } from '../../lib/connection'
import { ThemeToggleButton } from '../../components/ThemeToggle'
import NeroLoadingScreen, { NeroLoadingOverlay } from '../../components/NeroLoadingScreen'
import { RingsIcon } from '../../icons'

const CouplePortalScreen = lazy(() => import('./CouplePortalScreen'))

export interface CouplePortalGateProps {
  slug: string
  source: 'subdomain' | 'path' | 'query'
}

export default function CouplePortalGate({ slug, source }: CouplePortalGateProps) {
  const { ready, session, claims } = useAuth()
  const connection = useConnection()
  const offline = connection.network === 'offline'

  const [info, setInfo] = useState<CouplePortalPublicInfo | null>(null)
  const [infoLoading, setInfoLoading] = useState(true)
  const [infoError, setInfoError] = useState<string | null>(null)
  const [ownSlug, setOwnSlug] = useState<string | null>(null)

  const [phone, setPhone] = useState('')
  const [pin, setPin] = useState('')
  const [showPin, setShowPin] = useState(false)
  const [showGuestbookPortalLogin, setShowGuestbookPortalLogin] = useState(false)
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
    if (busy || offline || !phone.trim() || !pin.trim()) return
    setBusy(true)
    setLoginError(null)
    const res = await signInCoupleWithPin({
      eventSlug: info?.portalSlug || slug,
      phone,
      pin,
    })
    setBusy(false)
    if (!res.ok) {
      setLoginError(res.message ?? 'Nomor HP atau PIN salah.')
    }
  }

  // 1. Tahan gerbang muat hingga sesi autentikasi & metadata portal selesai
  const holdingGate = !ready || infoLoading

  let content: ReactNode = null

  if (!holdingGate && !info) {
    content = (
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
  } else if (!holdingGate && isWrongEvent) {
    const returnHref = ownSlug ? couplePortalHref(ownSlug, source) : null
    content = (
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
              Setiap akses pengantin hanya terhubung ke satu acara. Kembali ke portal acara Anda sendiri atau keluar terlebih dahulu untuk masuk dengan akun lain.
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
  } else if (!holdingGate && info && isCoupleSession && claims.eventId === info.eventId) {
    content = (
      <Suspense fallback={<NeroLoadingScreen label="Menyiapkan Portal Pengantin" />}>
        <CouplePortalScreen eventId={info.eventId} portalSlug={info.portalSlug} />
      </Suspense>
    )
  } else if (!holdingGate && info) {
    const displayTitle = info.coupleNames || info.eventName
    const formattedDate = info.eventDate ? formatDate(info.eventDate) : null
    const eventClosed = info.isPurged || info.eventStatus !== 'aktif'
    const accountUnavailable = eventClosed || !info.hasCoupleAccount || !info.coupleActive
    const isGuestbookOnlyLanding =
      !info.entitlements.invitation && info.entitlements.guestbook && !showGuestbookPortalLogin

    const portalFeatureSummary = [
      'daftar tamu',
      info.entitlements.invitation ? 'ucapan & doa' : null,
      info.entitlements.album ? 'galeri pengunjung' : null,
      info.entitlements.invitation ? 'Studio Undangan' : null,
    ].filter((x): x is string => Boolean(x))

    const portalIntroText =
      portalFeatureSummary.length > 1
        ? `Masuk dengan Nomor HP dan PIN dari Wedding Organizer untuk mengelola ${portalFeatureSummary
            .slice(0, -1)
            .join(', ')}, serta ${portalFeatureSummary[portalFeatureSummary.length - 1]}.`
        : 'Masuk dengan Nomor HP dan PIN dari Wedding Organizer untuk mengelola daftar tamu acara Anda.'

    content = (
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
              {isGuestbookOnlyLanding
                ? 'NERO · Informasi Acara'
                : 'Selamat Datang · Portal Pengantin'}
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
            {isGuestbookOnlyLanding ? (
              <div className="space-y-4 text-center">
                <div className="space-y-1.5">
                  <p className="text-base font-semibold text-ink">
                    Undangan Digital Tidak Aktif
                  </p>
                  <p className="text-sm leading-relaxed text-mute">
                    Acara ini menggunakan layanan Buku Tamu Digital di lokasi acara dan tidak mengaktifkan halaman Undangan Digital publik.
                  </p>
                </div>
                {!accountUnavailable && (
                  <button
                    type="button"
                    onClick={() => setShowGuestbookPortalLogin(true)}
                    className="btn-soft min-h-[46px] w-full rounded-2xl text-sm font-bold"
                  >
                    <KeyRound size={16} aria-hidden />
                    <span>Masuk Portal Pengantin</span>
                  </button>
                )}
              </div>
            ) : accountUnavailable ? (
              <div className="space-y-3 text-center">
                <p className="text-base font-semibold text-ink">
                  {eventClosed
                    ? 'Masa aktif portal acara telah berakhir'
                    : !info.hasCoupleAccount
                      ? 'Akses pengantin belum diaktifkan'
                      : 'Akses pengantin sedang dijeda'}
                </p>
                <p className="text-sm leading-relaxed text-mute">
                  {eventClosed
                    ? 'Acara ini telah diarsipkan oleh Wedding Organizer. Hubungi WO Anda bila membutuhkan informasi lebih lanjut.'
                    : !info.hasCoupleAccount
                      ? 'Hubungi Wedding Organizer Anda untuk mengaktifkan akses Portal Pengantin dan mendapatkan PIN masuk.'
                      : 'Wedding Organizer Anda sedang menonaktifkan akses sementara untuk portal ini.'}
                </p>
              </div>
            ) : (
              <form className="space-y-4" onSubmit={handleSubmit}>
                <p className="text-sm leading-relaxed text-mute">{portalIntroText}</p>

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
                  <label className="label" htmlFor="couple-login-phone">
                    Nomor HP (WhatsApp)
                  </label>
                  <div className="relative">
                    <Phone
                      size={16}
                      className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
                      aria-hidden
                    />
                    <input
                      id="couple-login-phone"
                      type="tel"
                      inputMode="tel"
                      autoComplete="tel"
                      value={phone}
                      onChange={(e) => {
                        setPhone(e.target.value)
                        if (loginError) setLoginError(null)
                      }}
                      placeholder="0812-3456-7890"
                      disabled={busy}
                      required
                      className="field !pl-10 tabular-nums"
                    />
                  </div>
                </div>

                <div>
                  <label className="label" htmlFor="couple-login-pin">
                    PIN Masuk
                  </label>
                  <div className="relative">
                    <KeyRound
                      size={16}
                      className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
                      aria-hidden
                    />
                    <input
                      id="couple-login-pin"
                      type={showPin ? 'text' : 'password'}
                      inputMode="numeric"
                      autoComplete="current-password"
                      value={pin}
                      onChange={(e) => {
                        setPin(e.target.value)
                        if (loginError) setLoginError(null)
                      }}
                      placeholder="Masukkan 6 digit PIN dari WO"
                      disabled={busy}
                      required
                      className="field !pl-10 !pr-12 tracking-widest tabular-nums"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPin((v) => !v)}
                      aria-label={showPin ? 'Sembunyikan PIN' : 'Lihat PIN'}
                      className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl text-mute transition-colors hover:bg-subtle hover:text-ink"
                    >
                      {showPin ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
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
                  disabled={busy || offline || !phone.trim() || !pin.trim()}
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

  return (
    <>
      <NeroLoadingOverlay visible={holdingGate} label="Menyiapkan Portal Pengantin" />
      {content}
    </>
  )
}
