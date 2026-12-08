import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import {
  CalendarClock,
  HardDrive,
  LayoutGrid,
  Lock,
  Map as MapIcon,
  ShieldAlert,
  UserCheck,
  Users,
  WifiOff,
} from 'lucide-react'
import {
  DEFAULT_EVENT_ID,
  DEFAULT_WEDDING_NAME,
  useChangeRequests,
  useRundownItems,
  useStaff,
  useWedding,
  type FloorBlock,
  type Guest,
} from './data/repository'
import {
  canPerform,
  getLockoutState,
  loginWithPin,
  logoutStaff,
  roleLabel,
  useSession,
} from './lib/auth'
import { formatDate } from './lib/guests'
import { GateIcon, RingsIcon, RoundTableIcon } from './icons'
import MobileBlocker from './components/MobileBlocker'
import PinPad from './components/PinPad'
import { FullScreenProvider, ToastProvider, useFullScreen } from './components/ui'
import Checkin from './screens/Checkin'
import Guests from './screens/Guests'
import Tables from './screens/Tables'
import RundownScreen from './screens/RundownScreen'
import FloorPlanScreen, { type SeatFocusRequest } from './features/floorplan/FloorPlanScreen'
import OverviewScreen from './features/overview/OverviewScreen'

export type Tab = 'pintu' | 'tamu' | 'meja' | 'denah' | 'rundown' | 'ringkasan'

interface TabSpec {
  id: Tab
  label: string
  sub: string
  Icon: React.ComponentType<{ size?: number }>
  roles: ('registrasi' | 'usher')[]
}

const ALL_TABS: TabSpec[] = [
  { id: 'pintu', label: 'Pintu', sub: 'Check-in tamu & permintaan', Icon: GateIcon, roles: ['registrasi'] },
  { id: 'tamu', label: 'Tamu', sub: 'Daftar tamu', Icon: Users, roles: ['registrasi', 'usher'] },
  { id: 'denah', label: 'Denah', sub: 'Kanvas tata letak & kursi', Icon: MapIcon, roles: ['usher'] },
  { id: 'meja', label: 'Meja', sub: 'Daftar meja & penempatan manual', Icon: RoundTableIcon, roles: ['usher'] },
  { id: 'rundown', label: 'Rundown', sub: 'Susunan acara & jadwal resepsi', Icon: CalendarClock, roles: ['registrasi', 'usher'] },
  { id: 'ringkasan', label: 'Ringkasan', sub: 'Papan meja, area & direktori', Icon: LayoutGrid, roles: ['registrasi', 'usher'] },
]

const readRawHashTab = (): string => location.hash.replace(/^#\/?/, '').split('?')[0] || ''

const subscribeHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}
const subscribeOnline = (cb: () => void) => {
  window.addEventListener('online', cb)
  window.addEventListener('offline', cb)
  return () => {
    window.removeEventListener('online', cb)
    window.removeEventListener('offline', cb)
  }
}

export default function App() {
  return (
    <ToastProvider>
      <FullScreenProvider>
        <MobileBlocker />
        <AppShell />
      </FullScreenProvider>
    </ToastProvider>
  )
}

function AppShell() {
  const { isFullScreen } = useFullScreen()
  const wedding = useWedding()
  const session = useSession()
  const changeRequests = useChangeRequests()
  const rundownItems = useRundownItems()
  const rawTab = useSyncExternalStore(subscribeHash, readRawHashTab)
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine)

  const [tableFocus, setTableFocus] = useState<{ tableId: string | null; seq: number } | null>(null)
  const [seatFocusRequest, setSeatFocusRequest] = useState<SeatFocusRequest | null>(null)
  const [areaFilterRequest, setAreaFilterRequest] = useState<{ areaId: string; seq: number } | null>(null)
  const [switchingUser, setSwitchingUser] = useState(false)
  const [switchedNotice, setSwitchedNotice] = useState<string | null>(null)

  const role = session?.role ?? 'registrasi'
  const isUsher = role === 'usher'
  const defaultTab: Tab = isUsher ? 'denah' : 'pintu'

  const pendingRequestCount = useMemo(
    () => changeRequests.filter((r) => r.status === 'menunggu').length,
    [changeRequests],
  )
  const hasRunningRundown = useMemo(
    () => rundownItems.some((item) => item.status === 'berlangsung'),
    [rundownItems],
  )

  const visibleTabs = useMemo(
    () => ALL_TABS.filter((t) => t.roles.includes(role)),
    [role],
  )

  const matchedSpec = ALL_TABS.find((t) => t.id === (rawTab || defaultTab))
  const isBlockedRoute = Boolean(matchedSpec && !matchedSpec.roles.includes(role))
  const activeTab: Tab = matchedSpec ? matchedSpec.id : defaultTab

  const go = useCallback((t: Tab) => {
    location.hash = `/${t}`
  }, [])

  const handleManageTable = useCallback((tableId: string | null) => {
    if (!canPerform('manage_seating')) return
    setTableFocus((prev) => ({ tableId, seq: (prev?.seq ?? 0) + 1 }))
    location.hash = '/meja'
  }, [])

  const handleJumpToSeat = useCallback((guest: Guest) => {
    setSeatFocusRequest((prev) => ({
      chairId: guest.chairIds[0] ?? null,
      tableId: guest.tableId,
      guestId: guest.id,
      seq: (prev?.seq ?? 0) + 1,
    }))
    location.hash = '/denah'
  }, [])

  const handleJumpToBlock = useCallback((block: FloorBlock) => {
    setSeatFocusRequest((prev) => ({
      blockId: block.id,
      seq: (prev?.seq ?? 0) + 1,
    }))
    location.hash = '/denah'
  }, [])

  const handleOpenAreaGuests = useCallback(
    (areaId: string, destination: 'pintu' | 'tamu' = 'pintu') => {
      setAreaFilterRequest((prev) => ({ areaId, seq: (prev?.seq ?? 0) + 1 }))
      location.hash = `/${isUsher ? 'tamu' : destination}`
    },
    [isUsher],
  )

  const clearTableFocus = useCallback(() => setTableFocus(null), [])

  return (
    <div className="print-shell app-shell-guarded h-dvh flex-col overflow-hidden print:flex">
      {!isFullScreen && (
        <header className="no-print flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] xl:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text xl:h-12 xl:w-12">
            <RingsIcon size={26} />
          </span>
          <div className="min-w-0">
            <h1 className="truncate font-display text-xl font-semibold leading-tight xl:text-2xl" translate="no">
              {wedding?.name ?? DEFAULT_WEDDING_NAME}
            </h1>
            <p className="flex flex-wrap items-center gap-2 truncate text-xs text-mute xl:text-sm">
              {wedding?.date ? formatDate(wedding.date) : 'Tanggal acara opsional'}
              {online ? (
                <span className="inline-flex items-center gap-1 font-semibold text-primary-text">
                  <HardDrive size={13} aria-hidden /> Tersimpan di tablet
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2 py-0.5 font-semibold text-warn-text">
                  <WifiOff size={13} aria-hidden /> Offline, data aman
                </span>
              )}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-2.5">
          <nav className="flex shrink-0 gap-1 rounded-2xl bg-subtle p-1" aria-label="Menu utama">
            {visibleTabs.map(({ id, label, sub, Icon }) => {
              const isCurrent = !isBlockedRoute && activeTab === id
              const showRequestBadge = id === 'pintu' && !isUsher && pendingRequestCount > 0
              const showLiveRundownDot = id === 'rundown' && hasRunningRundown
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => go(id)}
                  aria-current={isCurrent ? 'page' : undefined}
                  title={sub}
                  className={`flex min-h-[48px] select-none items-center gap-1.5 rounded-xl px-2.5 text-sm font-semibold transition-[transform,background-color,color] duration-150 active:scale-[0.97] xl:gap-2 xl:px-4 xl:text-base ${
                    isCurrent ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                  }`}
                >
                  <Icon size={19} />
                  <span>{label}</span>
                  {showLiveRundownDot && (
                    <span
                      title="Ada sesi acara sedang berlangsung"
                      aria-label="Ada sesi acara sedang berlangsung"
                      className="h-2 w-2 rounded-full bg-primary-solid"
                    />
                  )}
                  {showRequestBadge && (
                    <span
                      aria-label={`${pendingRequestCount} permintaan menunggu`}
                      className="rounded-full bg-warn-bg px-2 py-0.5 text-xs font-extrabold leading-none tabular-nums text-warn-text"
                    >
                      {pendingRequestCount}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>

          {/* Identitas staf aktif + tombol Ganti User berbasis PIN (popover non-modal) */}
          {session && (
            <div className="relative flex items-center gap-1.5 rounded-2xl border border-line bg-canvas p-1 pl-3">
              <div className="hidden min-w-0 pr-1 text-right lg:block">
                <p className="max-w-[9rem] truncate text-xs font-bold leading-tight text-ink">
                  {switchedNotice ?? session.staffName}
                </p>
                <p className="text-[11px] font-semibold text-primary-text">{roleLabel(session.role)}</p>
              </div>
              <button
                type="button"
                aria-expanded={switchingUser}
                onClick={() => setSwitchingUser((v) => !v)}
                className="inline-flex min-h-[40px] select-none items-center gap-1.5 rounded-xl bg-surface px-3 text-xs font-bold text-ink shadow-soft transition-[transform,background-color] duration-150 hover:bg-subtle active:scale-95"
              >
                <UserCheck size={15} className="text-primary-text" aria-hidden /> Ganti User
              </button>
              <button
                type="button"
                onClick={logoutStaff}
                aria-label="Kunci layar"
                title="Kunci layar"
                className="flex h-[40px] w-[40px] select-none items-center justify-center rounded-xl text-mute transition-colors hover:bg-subtle hover:text-ink"
              >
                <Lock size={16} aria-hidden />
              </button>

              {switchingUser && (
                <SwitchUserPopover
                  expectedRole={session.role}
                  currentStaffName={session.staffName}
                  eventId={wedding?.eventId ?? DEFAULT_EVENT_ID}
                  onClose={() => setSwitchingUser(false)}
                  onSwitched={(newName) => {
                    setSwitchingUser(false)
                    setSwitchedNotice(`Aktif: ${newName}`)
                    window.setTimeout(() => setSwitchedNotice(null), 2500)
                  }}
                />
              )}
            </div>
          )}
        </div>
      </header>
      )}

      <main
        className={`print-unlock min-h-0 flex-1 overflow-hidden ${
          isFullScreen
            ? 'p-2.5 pt-[max(0.625rem,env(safe-area-inset-top))] pb-[max(0.625rem,env(safe-area-inset-bottom))] sm:p-3'
            : 'p-4 pb-[max(1rem,env(safe-area-inset-bottom))]'
        }`}
      >
        {isBlockedRoute ? (
          <BlockedRouteNotice
            isUsher={isUsher}
            roleName={session ? roleLabel(session.role) : 'Petugas'}
            onBack={() => go(defaultTab)}
          />
        ) : (
          <>
            {activeTab === 'pintu' && !isUsher && (
              <Checkin
                onNavigate={go}
                areaFilterRequest={areaFilterRequest}
                onClearAreaFilter={() => setAreaFilterRequest(null)}
              />
            )}
            {activeTab === 'tamu' && (
              <Guests
                areaFilterRequest={areaFilterRequest}
                onClearAreaFilter={() => setAreaFilterRequest(null)}
                onJumpToSeat={isUsher ? handleJumpToSeat : undefined}
              />
            )}
            {activeTab === 'meja' && isUsher && (
              <Tables focusRequest={tableFocus} onFocusHandled={clearTableFocus} />
            )}
            {activeTab === 'denah' && isUsher && (
              <FloorPlanScreen
                seatFocusRequest={seatFocusRequest}
                onSeatFocusHandled={() => setSeatFocusRequest(null)}
              />
            )}
            {activeTab === 'rundown' && <RundownScreen />}
            {activeTab === 'ringkasan' && (
              <OverviewScreen
                onManageTable={handleManageTable}
                onOpenAreaGuests={handleOpenAreaGuests}
                onJumpToBlock={isUsher ? handleJumpToBlock : undefined}
              />
            )}
          </>
        )}
      </main>
    </div>
  )
}

function BlockedRouteNotice({
  isUsher,
  roleName,
  onBack,
}: {
  isUsher: boolean
  roleName: string
  onBack: () => void
}) {
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="card max-w-md space-y-4 p-7 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-warn-bg text-warn-text">
          <ShieldAlert size={30} aria-hidden />
        </span>
        <h2 className="font-display text-2xl font-semibold text-ink">Halaman Dibatasi untuk {roleName}</h2>
        <p className="text-base text-mute">
          {isUsher ? (
            <>
              Pencatatan kehadiran pintu dikhususkan untuk <strong>Meja Registrasi</strong>. Sebagai{' '}
              <strong>Usher</strong>, gunakan <strong>Tamu</strong> untuk melihat status tamu atau mengajukan perubahan,
              serta <strong>Denah</strong> dan <strong>Meja</strong> untuk mengatur tempat duduk.
            </>
          ) : (
            <>
              Peran <strong>{roleName}</strong> hanya dapat mengakses <strong>Pintu</strong>, <strong>Tamu</strong>,{' '}
              <strong>Rundown</strong>, dan <strong>Ringkasan</strong>. Pengelolaan meja, kursi, dan denah dikhususkan
              untuk Usher.
            </>
          )}
        </p>
        <button type="button" className="btn-primary w-full" onClick={onBack}>
          {isUsher ? 'Kembali ke Denah' : 'Kembali ke Pintu Check-in'}
        </button>
      </div>
    </div>
  )
}

function SwitchUserPopover({
  expectedRole,
  currentStaffName,
  eventId,
  onClose,
  onSwitched,
}: {
  expectedRole: 'registrasi' | 'usher'
  currentStaffName: string
  eventId: string
  onClose: () => void
  onSwitched: (newStaffName: string) => void
}) {
  const staffList = useStaff()
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [lockSeconds, setLockSeconds] = useState(0)

  useEffect(() => {
    const tick = () => {
      const st = getLockoutState()
      setLockSeconds(st.lockedUntil > Date.now() ? Math.ceil((st.lockedUntil - Date.now()) / 1000) : 0)
    }
    tick()
    const id = window.setInterval(tick, 500)
    return () => window.clearInterval(id)
  }, [error])

  const submit = () => {
    const res = loginWithPin({ pin, expectedRole, staffList, eventId })
    if (!res.ok) {
      setError(res.message)
      setPin('')
      return
    }
    onSwitched(res.session.staffName)
  }

  return (
    <div className="animate-pop absolute right-0 top-14 z-50 w-80 origin-top-right space-y-3 rounded-2xl border border-line bg-surface p-4 shadow-soft">
      <div className="flex items-center justify-between gap-2 border-b border-line pb-2">
        <p className="text-sm font-bold text-ink">Ganti Petugas {roleLabel(expectedRole)}</p>
        <button
          type="button"
          onClick={onClose}
          className="rounded-lg px-2 py-1 text-xs font-bold text-mute hover:bg-subtle hover:text-ink"
        >
          Tutup
        </button>
      </div>
      <p className="text-xs text-mute">
        Aktif sebagai <strong className="text-ink">{currentStaffName}</strong>. Masukkan PIN petugas berikutnya.
      </p>
      <PinPad
        pin={pin}
        onChange={(v) => {
          setPin(v)
          setError(null)
        }}
        onSubmit={submit}
        disabled={lockSeconds > 0}
        submitLabel={lockSeconds > 0 ? `Terkunci (${lockSeconds} dtk)` : 'Ganti Petugas'}
        error={lockSeconds > 0 ? `Terkunci sementara. Tunggu ${lockSeconds} detik.` : error}
      />
    </div>
  )
}
