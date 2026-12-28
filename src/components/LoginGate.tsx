import { Suspense, lazy, useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ClipboardCheck,
  Compass,
  Loader2,
  Lock,
  MapPin,
  RotateCw,
  ShieldCheck,
  WifiOff,
} from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useEventSnapshot, useStaff, useStaffCounts } from '../data/hooks'
import { usePairedDevice } from '../data/device'
import { useSession, useAuth, roleLabel, signOut } from '../lib/session'
import { resolveOwnCouplePortalSlug } from '../data/couplePortal'
import { loginStaffWithPin } from '../lib/staffAuth'
import { isAdminPinSet } from '../lib/adminPin'
import { takePairNotice } from '../lib/pairing'
import { redeemActivationCode, signInAdmin } from '../lib/onboarding'
import {
  DEFAULT_PAIR_ERROR_MESSAGE,
  EVENT_CODE_MAX_LEN,
  EVENT_CODE_MIN_LEN,
  PAIR_TIMEOUT_MS,
  evaluateRoleAvailability,
  isActivationLocation,
  normalizeEventCode,
  parseActivationCodeFromLocation,
  parseCrewCodeFromLocation,
  resolveAdminPortalPresentation,
  resolveUnauthenticatedView,
  runCrewEventPairing,
  stripActivationCodeFromUrl,
  stripCrewCodeFromUrl,
  switchEventSession,
  useResettingToFrontDoor,
  type AdminEntryContext,
  type CrewPairingRunResult,
} from '../lib/eventPass'
import { useConnection } from '../lib/connection'
import PinPad from './PinPad'
import { AdminPinModal } from './AdminPinModal'
import { ThemeToggleButton } from './ThemeToggle'
import { LoadingBlock, useToast } from './ui'
import { RingsIcon } from '../icons'

// Konsol Developer dan Panel Admin adalah alat pengelolaan, bukan layar
// operasional. Keduanya diunduh malas hanya bila rutenya benar-benar dibuka
// oleh sesi yang berhak, supaya tablet kru di pintu memuat secepat mungkin.
const AdminScreen = lazy(() => import('../screens/AdminScreen'))
const ConsoleScreen = lazy(() => import('../screens/ConsoleScreen'))

type FrontDoorView = 'crew' | 'admin'
type AdminPortalTab = 'masuk' | 'aktivasi'

function readUrlCrewCode(): string | null {
  if (typeof location === 'undefined') return null
  return parseCrewCodeFromLocation(location.search, location.hash)
}

function readUrlActivationState(): { active: boolean; code: string } {
  if (typeof location === 'undefined') return { active: false, code: '' }
  const active = isActivationLocation(location.search, location.hash)
  if (!active) return { active: false, code: '' }
  return {
    active: true,
    code: parseActivationCodeFromLocation(location.search, location.hash) ?? '',
  }
}

/**
 * Gerbang masuk aplikasi terpadu (satu state machine, tanpa layar duplikat):
 * - View A (`crew`, bawaan): Pintu wordmark + `MASUK KE ACARA` + satu input
 *   `Kode Acara` + `Masuk ke Acara`, serta satu tautan tenang `Portal Admin / Vendor`.
 * - View B (`admin`): satu kartu Portal Admin / Vendor dengan tombol `← Kembali`
 *   dan kontrol 2 tab (`Masuk` | `Aktivasi`).
 * - Pemisahan parameter URL ketat:
 *   - `/?aktivasi=<KODE>` dan tautan lama `/#/aktivasi?kode=<KODE>` langsung
 *     membuka View B tab `Aktivasi` dengan kode terisi (tidak pernah memicu `crew-login`).
 *   - `/?acara=<KODE>` (dan tautan lama non-aktivasi `/?kode=<KODE>`) otomatis
 *     memvalidasi `crew-login` (mode pair-first) lalu memasangkan perangkat ke
 *     Gerbang Peran & PIN (`Meja Registrasi` | `Usher`).
 * - `#/console` adalah Konsol Superadmin internal (tidak pernah ditautkan).
 */
export default function LoginGate({ children }: { children: ReactNode }) {
  const { ready, claims } = useAuth()
  const session = useSession()
  const paired = usePairedDevice()
  const resettingToFrontDoor = useResettingToFrontDoor()
  const queryClient = useQueryClient()
  const toast = useToast()
  const connection = useConnection()

  const [adminRoute, setAdminRoute] = useState(isAdminRoute)
  const [route, setRoute] = useState(hashRoute)
  const [activationState, setActivationState] = useState(readUrlActivationState)
  const [frontDoorView, setFrontDoorView] = useState<FrontDoorView>(() =>
    readUrlActivationState().active || isAdminRoute() ? 'admin' : 'crew',
  )
  const [adminTab, setAdminTab] = useState<AdminPortalTab>(() =>
    readUrlActivationState().active ? 'aktivasi' : 'masuk',
  )
  const [prefilledLicenseCode, setPrefilledLicenseCode] = useState(() => readUrlActivationState().code)
  const [urlCrewCode, setUrlCrewCode] = useState<string | null>(readUrlCrewCode)
  const [autoEntryCode, setAutoEntryCode] = useState<string>(() => readUrlCrewCode() ?? '')
  const [pairNotice, setPairNotice] = useState<string | null>(() => takePairNotice())
  const [autoEntering, setAutoEntering] = useState(false)
  const [autoEntryFailure, setAutoEntryFailure] = useState<{
    code: string
    message: string
    lockedForSeconds: number
  } | null>(null)

  const mountedRef = useRef(true)
  const activePairCodeRef = useRef<string | null>(null)
  const handledAutoCodeRef = useRef<string | null>(null)
  const pairAttemptSeqRef = useRef(0)
  const activeSessionRef = useRef(Boolean(session))
  const pairedCodeRef = useRef<string | null>(
    paired?.eventCode ? normalizeEventCode(paired.eventCode) : null,
  )
  const offlineRef = useRef(connection.network === 'offline')

  activeSessionRef.current = Boolean(session)
  pairedCodeRef.current = paired?.eventCode ? normalizeEventCode(paired.eventCode) : null
  offlineRef.current = connection.network === 'offline'

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  useEffect(() => {
    const sync = () => {
      const nextAdminRoute = isAdminRoute()
      const nextRoute = hashRoute()
      const nextActivation = readUrlActivationState()

      setAdminRoute(nextAdminRoute)
      setRoute(nextRoute)
      setActivationState(nextActivation)

      if (nextActivation.active) {
        setUrlCrewCode(null)
        setAutoEntering(false)
        setAutoEntryFailure(null)
        setFrontDoorView('admin')
        setAdminTab('aktivasi')
        if (nextActivation.code) setPrefilledLicenseCode(nextActivation.code)
        return
      }

      if (nextAdminRoute) {
        setFrontDoorView('admin')
        setAdminTab('masuk')
        return
      }

      setFrontDoorView('crew')

      const nextCode = readUrlCrewCode()
      if (nextCode) {
        handledAutoCodeRef.current = null
        setAutoEntryFailure(null)
        setAutoEntryCode(nextCode)
        setUrlCrewCode(nextCode)
      }
    }
    window.addEventListener('hashchange', sync)
    window.addEventListener('popstate', sync)
    return () => {
      window.removeEventListener('hashchange', sync)
      window.removeEventListener('popstate', sync)
    }
  }, [])

  // Satu handler pemasangan terpadu untuk auto-entry URL (`/?acara=...`) maupun
  // pengiriman manual formulir `Kode Acara`, agar nol perbedaan perilaku antar jalur.
  const handlePairWithCode = useCallback(
    async (rawCode: string, options?: { isAutoEntry?: boolean }): Promise<CrewPairingRunResult> => {
      const normalized = normalizeEventCode(rawCode)
      const isAuto = Boolean(options?.isAutoEntry)
      const attemptSeq = ++pairAttemptSeqRef.current

      activePairCodeRef.current = normalized
      if (isAuto) {
        setAutoEntryCode(normalized)
        setAutoEntering(true)
        setAutoEntryFailure(null)
      }

      const outcome = await runCrewEventPairing(normalized, {
        queryClient,
        timeoutMs: PAIR_TIMEOUT_MS,
      })

      if (activePairCodeRef.current === normalized) {
        activePairCodeRef.current = null
      }
      if (isAuto) {
        handledAutoCodeRef.current = normalized
      }

      if (!mountedRef.current || attemptSeq !== pairAttemptSeqRef.current) {
        return outcome
      }

      setUrlCrewCode(outcome.pendingUrlCode)
      setAutoEntering(outcome.autoEntering)

      if (!outcome.ok) {
        const nextFailure = {
          code: outcome.prefilledCode,
          message: outcome.errorMessage ?? DEFAULT_PAIR_ERROR_MESSAGE,
          lockedForSeconds: outcome.lockedForSeconds,
        }
        if (isAuto) {
          setAutoEntryFailure(nextFailure)
          setFrontDoorView('crew')
        } else {
          setAutoEntryFailure((prev) => (prev ? nextFailure : null))
        }
        return outcome
      }

      setAutoEntryFailure(null)
      location.hash = '/'
      toast(
        outcome.result.eventName
          ? `Tablet terhubung ke ${outcome.result.eventName}`
          : 'Tablet berhasil dipasangkan ke acara',
      )
      return outcome
    },
    [queryClient, toast],
  )

  // Auto-entry 1-ketuk lewat tautan kru / QR (`/?acara=<KODE>` atau `/?kode=<KODE>` non-aktivasi).
  // Tanpa cleanup pembatalan di useEffect agar re-render / StrictMode / perubahan `paired`
  // saat pemasangan berjalan tidak pernah menjebak layar di spinner.
  useEffect(() => {
    if (!ready || !urlCrewCode) return
    if (route === 'console' || adminRoute || activationState.active) return
    if (activePairCodeRef.current === urlCrewCode) return
    if (handledAutoCodeRef.current === urlCrewCode) {
      setUrlCrewCode(null)
      setAutoEntering(false)
      return
    }

    // Bila tablet sudah terpasang pada Kode Acara yang sama:
    // - jika sesi aktif sudah ada -> langsung ke Pintu
    // - jika belum masuk -> tetap di Gerbang Peran & PIN tanpa memanggil ulang server
    if (pairedCodeRef.current && pairedCodeRef.current === urlCrewCode) {
      handledAutoCodeRef.current = urlCrewCode
      stripCrewCodeFromUrl()
      setUrlCrewCode(null)
      setAutoEntering(false)
      location.hash = activeSessionRef.current ? '/pintu' : '/'
      return
    }

    // Bila tablet sedang luring, langsung jatuhkan ke formulir Kode Acara dengan
    // kode sudah terisi agar pengguna tidak menunggu batas waktu di layar tunggu.
    if (offlineRef.current) {
      handledAutoCodeRef.current = urlCrewCode
      stripCrewCodeFromUrl()
      setUrlCrewCode(null)
      setAutoEntering(false)
      setAutoEntryFailure({
        code: urlCrewCode,
        message: 'Tablet sedang tidak tersambung ke internet. Sambungkan jaringan lalu tekan Coba Lagi.',
        lockedForSeconds: 0,
      })
      setFrontDoorView('crew')
      return
    }

    void handlePairWithCode(urlCrewCode, { isAutoEntry: true })
  }, [ready, urlCrewCode, route, adminRoute, activationState.active, handlePairWithCode])

  const showingAutoEntryLoading = Boolean(
    route !== 'console' &&
      !resettingToFrontDoor &&
      !activationState.active &&
      (autoEntering || (urlCrewCode && ready && !adminRoute)),
  )

  // Failsafe keras UI: layar tunggu auto-entry tidak boleh pernah bertahan melebihi batas waktu.
  useEffect(() => {
    if (!showingAutoEntryLoading) return
    const codeSnapshot = normalizeEventCode(urlCrewCode ?? autoEntryCode)
    const timerId = window.setTimeout(() => {
      pairAttemptSeqRef.current += 1
      activePairCodeRef.current = null
      if (codeSnapshot) handledAutoCodeRef.current = codeSnapshot
      stripCrewCodeFromUrl()
      setUrlCrewCode(null)
      setAutoEntering(false)
      setAutoEntryFailure({
        code: codeSnapshot,
        message: 'Server tidak merespons tepat waktu. Periksa sambungan internet lalu coba lagi.',
        lockedForSeconds: 0,
      })
      setFrontDoorView('crew')
    }, PAIR_TIMEOUT_MS + 1_500)

    return () => window.clearTimeout(timerId)
  }, [showingAutoEntryLoading, urlCrewCode, autoEntryCode])

  const isCustomerAdmin = Boolean(session && claims.role === 'customer_admin')

  const shouldRedirectAdmin = Boolean(
    ready &&
      !resettingToFrontDoor &&
      !paired &&
      !urlCrewCode &&
      !autoEntering &&
      !autoEntryFailure &&
      !activationState.active &&
      route === '' &&
      !adminRoute &&
      isCustomerAdmin,
  )
  useEffect(() => {
    if (shouldRedirectAdmin) location.hash = '/admin'
  }, [shouldRedirectAdmin])

  const openAdminPortal = (tab: AdminPortalTab) => {
    setAdminTab(tab)
    setFrontDoorView('admin')
    if (session) {
      setAdminRoute(true)
      location.hash = '/admin'
    }
  }

  const returnFromAdminPortal = () => {
    stripActivationCodeFromUrl(session && !autoEntryFailure ? '#/pintu' : '')
    setActivationState({ active: false, code: '' })
    setFrontDoorView('crew')
    setAdminRoute(false)
    if (session && !autoEntryFailure) {
      location.hash = '/pintu'
    } else if (location.pathname.replace(/\/+$/, '') === '/admin') {
      window.history.replaceState(window.history.state, '', '/')
    } else if (location.hash) {
      location.hash = ''
    }
  }

  const completeAdminAuth = () => {
    stripActivationCodeFromUrl('#/admin')
    setActivationState({ active: false, code: '' })
    setAutoEntryFailure(null)
    setAdminRoute(true)
    setFrontDoorView('admin')
    location.hash = '/admin'
  }

  if (ready && claims.role === 'couple' && claims.eventId) {
    return <CoupleIsolationNotice eventId={claims.eventId} />
  }

  if (route === 'console') {
    return (
      <Suspense fallback={<GateLoading label="Menyiapkan Konsol…" />}>
        <ConsoleScreen />
      </Suspense>
    )
  }

  if (resettingToFrontDoor) {
    return <GateLoading label="Menyiapkan layar masuk…" />
  }

  // Tautan aktivasi (`/?aktivasi=...` atau `/#/aktivasi?kode=...`) SELALU
  // mendarat instan di Portal Pintu Depan tab Aktivasi — tidak pernah dicegat ke `crew-login`.
  if (activationState.active) {
    return (
      <AdminPortalCard
        context="front_door"
        isActivationLink
        tab={adminTab}
        initialLicenseCode={prefilledLicenseCode || activationState.code}
        onTabChange={setAdminTab}
        onBack={returnFromAdminPortal}
        onSuccess={completeAdminAuth}
      />
    )
  }

  if (showingAutoEntryLoading) {
    return <AutoEntryLoading code={urlCrewCode ?? autoEntryCode} />
  }

  if (!ready || shouldRedirectAdmin) {
    return <GateLoading label={shouldRedirectAdmin ? 'Menyiapkan Panel Admin…' : 'Memeriksa sesi…'} />
  }

  if (adminRoute) {
    if (isCustomerAdmin) {
      return (
        <Suspense fallback={<GateLoading label="Menyiapkan Panel Admin…" />}>
          <AdminScreen />
        </Suspense>
      )
    }
    const inEventAdminContext = Boolean(paired || session)
    return (
      <AdminPortalCard
        context={inEventAdminContext ? 'paired_event' : 'front_door'}
        hasPairedDevice={Boolean(paired)}
        hasActiveStaffSession={Boolean(session)}
        isInAppSwitch={Boolean(session)}
        eventName={paired?.eventName}
        tab={adminTab}
        initialLicenseCode={prefilledLicenseCode}
        onTabChange={setAdminTab}
        onBack={returnFromAdminPortal}
        onSuccess={completeAdminAuth}
      />
    )
  }

  // Jika auto-entry dari tautan `/?acara=...` gagal atau timeout, selalu tampilkan
  // formulir Kode Acara dengan kode sudah terisi + pesan jelas + tombol 1-ketuk Coba Lagi.
  if (autoEntryFailure && frontDoorView === 'crew') {
    return (
      <CrewEventEntry
        initialCode={autoEntryFailure.code}
        initialError={autoEntryFailure.message}
        initialLockSeconds={autoEntryFailure.lockedForSeconds}
        onPairWithCode={(code) => handlePairWithCode(code, { isAutoEntry: false })}
        onOpenAdminPortal={() => openAdminPortal('masuk')}
      />
    )
  }

  // Sesi aktif (staf PIN atau admin) langsung masuk ke ruang kerja (`Pintu`).
  if (session) return <>{children}</>

  const destination = resolveUnauthenticatedView({
    hasPairedDevice: Boolean(paired),
    frontDoorView,
    isActivationLink: false,
    isAdminRoute: false,
  })

  if (destination === 'front_door_admin_portal' || destination === 'paired_event_admin_login') {
    return (
      <AdminPortalCard
        context={destination === 'paired_event_admin_login' ? 'paired_event' : 'front_door'}
        hasPairedDevice={Boolean(paired)}
        eventName={destination === 'paired_event_admin_login' ? paired?.eventName : undefined}
        tab={adminTab}
        initialLicenseCode={prefilledLicenseCode}
        onTabChange={setAdminTab}
        onBack={returnFromAdminPortal}
        onSuccess={completeAdminAuth}
      />
    )
  }

  // Perangkat yang sudah dipasangkan ke acara mendarat di Gerbang Peran & PIN.
  if (destination === 'paired_role_gate' && paired) {
    if (pairNotice) return <PairSuccessScreen eventName={paired.eventName} onContinue={() => setPairNotice(null)} />
    return (
      <StaffPinEntry
        tenantId={paired.tenantId}
        eventId={paired.eventId}
        eventName={paired.eventName}
        onOpenAdminPortal={() => openAdminPortal('masuk')}
      />
    )
  }

  return (
    <CrewEventEntry
      initialCode=""
      initialError={null}
      onPairWithCode={(code) => handlePairWithCode(code, { isAutoEntry: false })}
      onOpenAdminPortal={() => openAdminPortal('masuk')}
    />
  )
}

/** Layar tunggu tenang saat tautan/QR kru sedang memvalidasi Kode Acara. */
function AutoEntryLoading({ code }: { code: string }) {
  return (
    <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-5 py-6 [overscroll-behavior:contain]">
      <div className="card animate-pop mx-auto my-auto w-full max-w-[400px] space-y-5 p-8 text-center">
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
          <span>Memasangkan perangkat ke acara</span>
        </div>
      </div>
    </main>
  )
}

/** View A (`crew`, bawaan): satu kolom Kode Acara, satu tombol utama, satu tautan portal admin. */
function CrewEventEntry({
  initialCode = '',
  initialError = null,
  initialLockSeconds = 0,
  onPairWithCode,
  onOpenAdminPortal,
}: {
  initialCode?: string
  initialError?: string | null
  initialLockSeconds?: number
  onPairWithCode: (code: string) => Promise<CrewPairingRunResult>
  onOpenAdminPortal: () => void
}) {
  const connection = useConnection()
  const offline = connection.network === 'offline'

  const [code, setCode] = useState(() => normalizeEventCode(initialCode))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(initialError)
  const [lockSeconds, setLockSeconds] = useState(initialLockSeconds)

  useEffect(() => {
    if (initialCode) setCode(normalizeEventCode(initialCode))
  }, [initialCode])

  useEffect(() => {
    if (initialError) setError(initialError)
  }, [initialError])

  useEffect(() => {
    if (initialLockSeconds > 0) setLockSeconds(initialLockSeconds)
  }, [initialLockSeconds])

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
      const outcome = await onPairWithCode(normalized)
      if (!outcome.ok) {
        setError(outcome.errorMessage ?? DEFAULT_PAIR_ERROR_MESSAGE)
        if (outcome.lockedForSeconds > 0) setLockSeconds(outcome.lockedForSeconds)
      }
    } catch {
      setError('Gagal masuk ke acara. Periksa sambungan internet lalu coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 [overscroll-behavior:contain]">
      <div className="flex w-full shrink-0 justify-end">
        <ThemeToggleButton variant="icon" />
      </div>
      <div className="mx-auto my-auto w-full max-w-[420px] py-4">
        <div className="mb-6 text-center">
          <span className="mx-auto mb-3.5 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <RingsIcon size={30} />
          </span>
          <p className="font-display text-3xl font-semibold tracking-tight text-ink">NERO</p>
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
              placeholder="ARMA26K7"
              disabled={busy}
              className="min-h-[60px] w-full rounded-2xl border border-line bg-canvas/55 px-4 text-center text-xl font-bold uppercase tracking-[0.18em] text-ink tabular-nums placeholder:font-medium placeholder:tracking-[0.14em] placeholder:text-mute/50 transition-[border-color,background-color] duration-150 hover:border-[var(--border-hover)] focus-visible:bg-surface disabled:opacity-55"
            />
            <p className="text-center text-xs leading-relaxed text-mute">
              Masukkan Kode Acara dari koordinator atau pindai QR untuk memasangkan tablet ke acara ini.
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
            ) : error ? (
              <>
                <RotateCw size={18} aria-hidden />
                <span>Coba Lagi</span>
              </>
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
            onClick={onOpenAdminPortal}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl px-3 text-xs font-semibold text-mute transition-colors duration-150 hover:text-ink"
          >
            Portal Admin / Vendor
          </button>
        </div>
      </div>
    </main>
  )
}

/**
 * Kartu Portal Admin terpadu (satu-satunya formulir masuk admin di seluruh aplikasi):
 * - Konteks pintu depan (`front_door`): menampilkan tombol `← Kembali` + kontrol
 *   2 tab (`Masuk` | `Aktivasi`).
 * - Konteks acara terpasang (`paired_event`, dari `Masuk Admin` di layar `Pilih peran`):
 *   hanya menampilkan tombol `← Kembali` dan formulir `Masuk Admin` (tanpa `Aktivasi`).
 */
function AdminPortalCard({
  context,
  isActivationLink = false,
  hasPairedDevice = false,
  hasActiveStaffSession = false,
  isInAppSwitch = false,
  eventName,
  tab,
  initialLicenseCode,
  onTabChange,
  onBack,
  onSuccess,
}: {
  context: AdminEntryContext
  isActivationLink?: boolean
  hasPairedDevice?: boolean
  hasActiveStaffSession?: boolean
  isInAppSwitch?: boolean
  eventName?: string | null
  tab: AdminPortalTab
  initialLicenseCode: string
  onTabChange: (tab: AdminPortalTab) => void
  onBack: () => void
  onSuccess: () => void
}) {
  const connection = useConnection()
  const offline = connection.network === 'offline'
  const presentation = resolveAdminPortalPresentation({
    context,
    hasPairedDevice,
    hasActiveStaffSession,
    isInAppSwitch,
    requestedTab: tab,
    isActivationLink,
  })
  const showActivationTab = presentation.showActivationTab
  const activeTab = presentation.activeTab

  // Tab Masuk
  const [loginIdentifier, setLoginIdentifier] = useState('')
  const [loginPassword, setLoginPassword] = useState('')
  const [loginBusy, setLoginBusy] = useState(false)
  const [loginError, setLoginError] = useState<string | null>(null)

  // Tab Aktivasi
  const [licenseCode, setLicenseCode] = useState(initialLicenseCode)
  const [actIdentifier, setActIdentifier] = useState('')
  const [actPassword, setActPassword] = useState('')
  const [actBusy, setActBusy] = useState(false)
  const [actError, setActError] = useState<string | null>(null)

  useEffect(() => {
    if (initialLicenseCode) setLicenseCode(initialLicenseCode)
  }, [initialLicenseCode])

  const busy = loginBusy || actBusy

  const handleSignInSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || offline) return
    setLoginBusy(true)
    setLoginError(null)
    try {
      const res = await signInAdmin(loginIdentifier, loginPassword)
      if (!res.ok) {
        setLoginError(res.message ?? 'Email/Nomor HP atau kata sandi salah.')
        return
      }
      onSuccess()
    } catch {
      setLoginError('Gagal menghubungi server. Periksa sambungan internet lalu coba lagi.')
    } finally {
      setLoginBusy(false)
    }
  }

  const handleActivateSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || offline) return
    const cleanCode = licenseCode.trim()
    const cleanIdentifier = actIdentifier.trim()
    if (!cleanCode || !cleanIdentifier) return

    setActBusy(true)
    setActError(null)
    try {
      const redeemed = await redeemActivationCode({
        code: cleanCode,
        identifier: cleanIdentifier,
        password: actPassword,
      })
      if (!redeemed.ok) {
        setActError(redeemed.message ?? 'Kode lisensi tidak dapat diproses.')
        return
      }
      const signed = await signInAdmin(cleanIdentifier, actPassword)
      if (!signed.ok) {
        setActError(signed.message ?? 'Akun sudah aktif, tetapi gagal masuk otomatis. Silakan masuk di tab Masuk.')
        return
      }
      onSuccess()
    } catch {
      setActError('Gagal menghubungi server aktivasi. Periksa sambungan internet lalu coba lagi.')
    } finally {
      setActBusy(false)
    }
  }

  return (
    <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 [overscroll-behavior:contain]">
      <div className="flex w-full shrink-0 justify-end">
        <ThemeToggleButton variant="icon" />
      </div>
      <div className="mx-auto my-auto w-full max-w-[440px] py-4">
        <div className="mb-5 text-center">
          <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <RingsIcon size={30} />
          </span>
          <p className="font-display text-3xl font-semibold tracking-tight text-ink">NERO</p>
          <p className="mt-1.5 text-[11px] font-bold uppercase tracking-[0.22em] text-primary-text">
            {presentation.eyebrow}
          </p>
        </div>

        <div className="card animate-pop space-y-5 rounded-3xl p-6 sm:p-7">
          {/* Bilah atas: tombol Kembali + segmen 2 tab hanya pada konteks pintu depan */}
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <button
              type="button"
              onClick={onBack}
              disabled={busy}
              className="btn-soft !min-h-[42px] !rounded-xl !px-3.5 text-xs font-bold"
            >
              <ArrowLeft size={16} aria-hidden />
              <span>Kembali</span>
            </button>

            {showActivationTab && (
              <div
                role="tablist"
                aria-label="Mode portal admin dan vendor"
                className="grid min-w-[196px] flex-1 grid-cols-2 gap-1 rounded-xl bg-subtle p-1 sm:flex-none"
              >
                {(
                  [
                    { id: 'masuk' as const, label: 'Masuk' },
                    { id: 'aktivasi' as const, label: 'Aktivasi' },
                  ] as const
                ).map((item) => {
                  const active = activeTab === item.id
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      id={`admin-portal-tab-${item.id}`}
                      aria-selected={active}
                      aria-controls={`admin-portal-panel-${item.id}`}
                      disabled={busy}
                      onClick={() => {
                        onTabChange(item.id)
                        setLoginError(null)
                        setActError(null)
                      }}
                      className={`min-h-[36px] select-none rounded-lg px-3.5 text-xs transition-[transform,background-color,color] duration-150 active:scale-[0.97] ${
                        active
                          ? 'bg-surface font-bold text-primary-text shadow-soft'
                          : 'font-semibold text-mute hover:text-ink'
                      }`}
                    >
                      {item.label}
                    </button>
                  )
                })}
              </div>
            )}
          </div>

          {offline && (
            <p
              role="status"
              className="flex items-center justify-center gap-2 rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text"
            >
              <WifiOff size={16} className="shrink-0" aria-hidden />
              <span>Sambungkan perangkat ke internet untuk melanjutkan.</span>
            </p>
          )}

          {activeTab === 'masuk' ? (
            <form
              id="admin-portal-panel-masuk"
              role={showActivationTab ? 'tabpanel' : undefined}
              aria-labelledby={showActivationTab ? 'admin-portal-tab-masuk' : undefined}
              className="space-y-4"
              onSubmit={handleSignInSubmit}
            >
              <div>
                <h1 className="font-display text-2xl font-semibold text-ink">Masuk Admin</h1>
                <p className="mt-0.5 text-sm text-mute">
                  {context === 'paired_event' && eventName
                    ? `Masuk dengan email atau nomor HP dan kata sandi untuk mengelola ${eventName}.`
                    : 'Gunakan email atau nomor HP dan kata sandi akun penyelenggara Anda.'}
                </p>
              </div>

              <div>
                <label className="label" htmlFor="portal-login-identifier">
                  Email atau Nomor HP
                </label>
                <input
                  id="portal-login-identifier"
                  type="text"
                  inputMode="text"
                  className="field"
                  value={loginIdentifier}
                  onChange={(e) => {
                    setLoginIdentifier(e.target.value)
                    if (loginError) setLoginError(null)
                  }}
                  placeholder="nama@layanan.id atau 081234567890"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={busy}
                  required
                />
              </div>

              <div>
                <label className="label" htmlFor="portal-login-pass">
                  Kata sandi
                </label>
                <input
                  id="portal-login-pass"
                  type="password"
                  className="field"
                  value={loginPassword}
                  onChange={(e) => {
                    setLoginPassword(e.target.value)
                    if (loginError) setLoginError(null)
                  }}
                  autoComplete="current-password"
                  disabled={busy}
                  required
                />
              </div>

              {loginError && (
                <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
                  {loginError}
                </p>
              )}

              <button
                type="submit"
                disabled={busy || offline || !loginIdentifier.trim() || !loginPassword}
                className="btn-primary min-h-[52px] w-full rounded-2xl text-base font-bold"
              >
                {loginBusy ? (
                  <>
                    <Loader2 size={18} className="animate-spin" aria-hidden />
                    <span>Memeriksa…</span>
                  </>
                ) : (
                  <>
                    <Lock size={18} aria-hidden />
                    <span>Masuk</span>
                  </>
                )}
              </button>
            </form>
          ) : (
            <form
              id="admin-portal-panel-aktivasi"
              role="tabpanel"
              aria-labelledby="admin-portal-tab-aktivasi"
              className="space-y-4"
              onSubmit={handleActivateSubmit}
            >
              <div>
                <h1 className="font-display text-2xl font-semibold text-ink">Aktivasi Akun Vendor</h1>
                <p className="mt-0.5 text-sm text-mute">
                  Masukkan kode lisensi yang Anda terima untuk membuat akun admin.
                </p>
              </div>

              <div>
                <label className="label" htmlFor="portal-act-code">
                  Kode Lisensi
                </label>
                <input
                  id="portal-act-code"
                  type="text"
                  inputMode="text"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  autoComplete="off"
                  spellCheck={false}
                  maxLength={32}
                  className="field font-mono text-base font-bold uppercase tracking-[0.16em] tabular-nums"
                  value={licenseCode}
                  onChange={(e) => {
                    setLicenseCode(e.target.value.toUpperCase())
                    if (actError) setActError(null)
                  }}
                  placeholder="ABCD-EFGH"
                  disabled={busy}
                  required
                />
              </div>

              <div>
                <label className="label" htmlFor="portal-act-identifier">
                  Email atau Nomor HP
                </label>
                <input
                  id="portal-act-identifier"
                  type="text"
                  inputMode="text"
                  className="field"
                  value={actIdentifier}
                  onChange={(e) => {
                    setActIdentifier(e.target.value)
                    if (actError) setActError(null)
                  }}
                  placeholder="nama@layanan.id atau 081234567890"
                  autoComplete="username"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                  disabled={busy}
                  required
                />
                <p className="mt-1 text-xs text-mute">
                  Bisa memakai email atau nomor WhatsApp (tanpa biaya SMS OTP).
                </p>
              </div>

              <div>
                <label className="label" htmlFor="portal-act-pass">
                  Kata Sandi Baru
                </label>
                <input
                  id="portal-act-pass"
                  type="password"
                  className="field"
                  value={actPassword}
                  onChange={(e) => {
                    setActPassword(e.target.value)
                    if (actError) setActError(null)
                  }}
                  placeholder="Minimal 8 karakter"
                  autoComplete="new-password"
                  minLength={8}
                  disabled={busy}
                  required
                />
              </div>

              {actError && (
                <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
                  {actError}
                </p>
              )}

              <button
                type="submit"
                disabled={busy || offline || !licenseCode.trim() || !actIdentifier.trim() || actPassword.length < 8}
                className="btn-primary min-h-[52px] w-full rounded-2xl text-base font-bold"
              >
                {actBusy ? (
                  <>
                    <Loader2 size={18} className="animate-spin" aria-hidden />
                    <span>Mengaktifkan…</span>
                  </>
                ) : (
                  <>
                    <Check size={18} aria-hidden />
                    <span>Aktifkan &amp; Masuk</span>
                  </>
                )}
              </button>
            </form>
          )}
        </div>
      </div>
    </main>
  )
}

/** Layar tunggu gerbang: latar tema, tanpa kedipan putih dan tanpa teks besar. */
function GateLoading({ label }: { label: string }) {
  return (
    <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-5 py-6 [overscroll-behavior:contain]">
      <div className="mx-auto my-auto w-full max-w-md">
        <LoadingBlock label={label} />
      </div>
    </main>
  )
}

/** Layar sekali tampil setelah tablet berhasil dipasangkan dalam mode PIN staf. */
function PairSuccessScreen({ eventName, onContinue }: { eventName: string; onContinue: () => void }) {
  return (
    <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-5 py-6 [overscroll-behavior:contain]">
      <div className="card mx-auto my-auto w-full max-w-md space-y-4 p-8 text-center">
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

/** Perangkat terpasang: Gerbang Peran (`Meja Registrasi` | `Usher`) & PIN pribadi staf. */
function StaffPinEntry({
  tenantId,
  eventId,
  eventName,
  onOpenAdminPortal,
}: {
  tenantId: string
  eventId: string
  eventName: string
  onOpenAdminPortal: () => void
}) {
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
  const [checkingAdminPin, setCheckingAdminPin] = useState(false)

  const offline = connection.network === 'offline'
  const resolvedName = snapshot?.event.name ?? eventName
  const staff = useStaff()
  const staffCounts = useStaffCounts(eventId)

  const resolvedCounts: { registration: number; usher: number } | null =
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
        : null

  const availability = resolvedCounts ? evaluateRoleAvailability(resolvedCounts) : null
  const countsLoaded = availability !== null
  const noStaffAtAll = countsLoaded && !availability.hasAnyStaff

  useEffect(() => {
    if (lockSeconds <= 0) return
    const id = window.setTimeout(() => setLockSeconds((s) => Math.max(0, s - 1)), 1000)
    return () => window.clearTimeout(id)
  }, [lockSeconds])

  const handleOpenAdmin = async () => {
    if (checkingAdminPin) return
    setCheckingAdminPin(true)
    const pinActive = await isAdminPinSet(tenantId)
    setCheckingAdminPin(false)
    if (pinActive) {
      setAdminGateOpen(true)
    } else {
      onOpenAdminPortal()
    }
  }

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
      location.hash = '/pintu'
      toast(`Selamat bertugas, ${roleLabel(role)}`)
    } catch {
      setError('Gagal masuk. Periksa sambungan lalu coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 [overscroll-behavior:contain]">
      <div className="flex w-full shrink-0 justify-end">
        <ThemeToggleButton variant="icon" />
      </div>
      <div className="mx-auto my-auto w-full max-w-2xl py-4">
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
          <div className="space-y-4">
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
                const count = resolvedCounts ? resolvedCounts[opt.id] : null
                const disabled = count === 0
                return (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={disabled}
                    aria-disabled={disabled}
                    onClick={() => {
                      if (disabled) return
                      setRole(opt.id)
                      setPin('')
                      setError(null)
                    }}
                    className={`card group flex min-h-[168px] select-none flex-col justify-between gap-4 p-5 text-left transition-[transform,border-color,background-color] duration-150 [touch-action:manipulation] ${
                      disabled
                        ? 'cursor-not-allowed opacity-60'
                        : 'hover:border-primary-solid hover:bg-subtle/40 active:scale-[0.985]'
                    }`}
                  >
                    <span className="flex items-center justify-between gap-2">
                      <span
                        className={`flex h-12 w-12 items-center justify-center rounded-2xl transition-colors ${
                          disabled
                            ? 'bg-subtle text-mute'
                            : 'bg-primary-bg text-primary-text group-hover:bg-primary-solid group-hover:text-white'
                        }`}
                      >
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
                        {count === null ? 'Memeriksa…' : count > 0 ? `${count} petugas` : 'Belum ada petugas'}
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

            {noStaffAtAll && (
              <div
                role="status"
                className="rounded-2xl border border-line bg-surface px-5 py-4 text-center"
              >
                <p className="text-sm font-medium leading-relaxed text-mute">
                  Belum ada petugas terdaftar untuk acara ini. Masuk sebagai Admin untuk menambahkan petugas.
                </p>
              </div>
            )}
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
                  const roleDisabled = resolvedCounts ? resolvedCounts[r] === 0 : false
                  return (
                    <button
                      key={r}
                      type="button"
                      disabled={roleDisabled}
                      aria-pressed={active}
                      onClick={() => {
                        setRole(r)
                        setError(null)
                      }}
                      className={`min-h-[34px] rounded-lg px-2.5 text-xs font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-45 ${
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

        <div className="mt-6 flex flex-col items-center gap-1.5">
          <button
            type="button"
            disabled={checkingAdminPin}
            onClick={() => void handleOpenAdmin()}
            className={noStaffAtAll ? 'btn-primary !min-h-[46px] !px-5 text-sm' : 'btn-soft !min-h-[44px] !px-4 text-xs font-semibold'}
          >
            {checkingAdminPin ? (
              <Loader2 size={15} className="animate-spin" aria-hidden />
            ) : (
              <ShieldCheck size={16} aria-hidden />
            )}
            <span>Masuk Admin</span>
          </button>
          <button
            type="button"
            onClick={() => void switchEventSession(queryClient)}
            className="inline-flex min-h-[44px] items-center justify-center rounded-xl px-3 text-xs font-medium text-mute transition-colors duration-150 hover:text-ink"
          >
            Gunakan kode acara lain
          </button>
        </div>
      </div>

      {/* Numpad PIN Admin bila PIN Admin diaktifkan pada acara/instansi ini. */}
      <AdminPinModal
        open={adminGateOpen}
        mode="masuk"
        tenantId={tenantId}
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
              onOpenAdminPortal()
            }}
            className="text-xs font-semibold text-mute underline underline-offset-2 hover:text-ink"
          >
            Lupa PIN? Masuk dengan Email atau Nomor HP
          </button>
        }
      />
    </main>
  )
}

/** Isolasi ketat: akun Pengantin (`couple`) diarahkan kembali ke Portal Pengantinnya. */
function CoupleIsolationNotice({ eventId }: { eventId: string }) {
  const [slug, setSlug] = useState<string | null>(null)
  const [loading, setLoading] = useState(true)

  useEffect(() => {
    let cancelled = false
    void resolveOwnCouplePortalSlug(eventId).then((resolved) => {
      if (cancelled) return
      setSlug(resolved)
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [eventId])

  return (
    <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-4 py-6 [overscroll-behavior:contain]">
      <div className="flex w-full shrink-0 justify-end">
        <ThemeToggleButton variant="icon" />
      </div>
      <div className="card animate-pop mx-auto my-auto w-full max-w-md space-y-5 p-7 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
          <RingsIcon size={28} />
        </span>
        <div className="space-y-1.5">
          <p className="text-xs font-bold uppercase tracking-[0.18em] text-primary-text">
            NERO · Akun Pengantin
          </p>
          <h1 className="font-display text-2xl font-semibold text-ink">
            Halaman Ini Khusus Kru &amp; Admin WO
          </h1>
          <p className="text-sm leading-relaxed text-mute">
            Anda sedang masuk menggunakan Akun Pengantin. Buka Portal Pengantin untuk mengelola daftar tamu, ucapan, galeri, dan foto mempelai.
          </p>
        </div>
        <div className="flex flex-col gap-2.5">
          {!loading && slug && (
            <a href={`/bride/${slug}`} className="btn-primary w-full">
              <span>Buka Portal Pengantin</span>
              <ArrowRight size={17} aria-hidden />
            </a>
          )}
          <button
            type="button"
            onClick={() => void signOut()}
            className="btn-soft w-full"
          >
            <span>Keluar dari Akun Pengantin</span>
          </button>
        </div>
      </div>
    </main>
  )
}
