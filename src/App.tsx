/**
 * Kerangka aplikasi tablet: navigasi tab sesuai peran, spanduk koneksi, dan
 * penjaga layar yang dijeda saat perangkat terputus.
 */
import { useCallback, useMemo, useState, useSyncExternalStore } from 'react'
import {
  CalendarClock,
  LayoutGrid,
  LogOut,
  Map as MapIcon,
  ShieldAlert,
  ShieldCheck,
  UserCheck,
  Users,
  WifiOff,
} from 'lucide-react'
import { useEvent, useEventSnapshot, useRundownItems } from './data/repository'
import { GateIcon, RingsIcon, RoundTableIcon } from './icons'
import { roleLabel, signOut, useSession, useRole, type Role } from './lib/session'
import { canDo } from './lib/permissions'
import { useConnection } from './lib/connection'
import { formatDate } from './lib/guests'
import MobileBlocker from './components/MobileBlocker'
import { useQueryClient } from '@tanstack/react-query'
import { useFullScreen } from './components/ui'
import { useEventRealtime } from './data/realtime'
import { endSupportMode, useSupportSession } from './lib/console'
import Checkin from './screens/Checkin'
import Guests from './screens/Guests'
import Tables from './screens/Tables'
import RundownScreen from './screens/RundownScreen'
import FloorPlanScreen, { type SeatFocusRequest } from './features/floorplan/FloorPlanScreen'
import OverviewScreen from './features/overview/OverviewScreen'
import type { FloorBlock, Guest } from './data/repository'

export type Tab = 'pintu' | 'tamu' | 'meja' | 'denah' | 'rundown' | 'ringkasan'

interface TabSpec {
  id: Tab
  label: string
  sub: string
  Icon: React.ComponentType<{ size?: number }>
  actions: Parameters<typeof canDo>[1][]
}

const ALL_TABS: TabSpec[] = [
  { id: 'pintu', label: 'Pintu', sub: 'Check-in tamu & walk-in', Icon: GateIcon, actions: ['view_pintu'] },
  { id: 'tamu', label: 'Tamu', sub: 'Daftar tamu', Icon: Users, actions: ['view_tamu'] },
  { id: 'denah', label: 'Denah', sub: 'Kanvas tata letak & kursi', Icon: MapIcon, actions: ['view_denah'] },
  { id: 'meja', label: 'Meja', sub: 'Daftar meja & penempatan manual', Icon: RoundTableIcon, actions: ['view_meja'] },
  {
    id: 'rundown',
    label: 'Rundown',
    sub: 'Susunan acara & jadwal',
    Icon: CalendarClock,
    actions: ['view_rundown'],
  },
  {
    id: 'ringkasan',
    label: 'Ringkasan',
    sub: 'Papan meja, area & direktori',
    Icon: LayoutGrid,
    actions: ['view_ringkasan'],
  },
]

const readRawHashTab = (): string => location.hash.replace(/^#\/?/, '').split('?')[0] || ''

const subscribeHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

export default function App() {
  return (
    <>
      <MobileBlocker />
      <SupportModeBanner />
      <ConnectionBanner />
      <AppShell />
    </>
  )
}

/**
 * Spanduk "Mode Dukungan" yang tidak dapat diabaikan selama superadmin berada
 * di dalam acara pelanggan. Testid memudahkan pengujian manual.
 */
function SupportModeBanner() {
  const support = useSupportSession()
  const [leaving, setLeaving] = useState(false)
  if (!support) return null

  const exit = async () => {
    setLeaving(true)
    const res = await endSupportMode()
    setLeaving(false)
    if (!res.ok) {
      // Sesi aplikasi sudah dikeluarkan; sesi server dapat diakhiri dari Konsol.
      location.hash = '/console'
    }
  }

  return (
    <div
      className="no-print flex flex-wrap items-center justify-between gap-2 bg-absent-solid px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-sm font-semibold text-white"
      role="status"
      aria-live="polite"
      data-testid="support-mode-banner"
    >
      <p className="flex min-w-0 items-center gap-2">
        <ShieldAlert size={17} aria-hidden className="shrink-0" />
        <span className="truncate">
          Mode Dukungan — {support.tenantName}
          <span className="ml-2 hidden font-normal opacity-90 sm:inline">Alasan: {support.reason}</span>
        </span>
      </p>
      <button
        type="button"
        onClick={() => void exit()}
        disabled={leaving}
        className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-xs font-bold text-white transition-transform active:scale-95 disabled:opacity-60"
      >
        <LogOut size={14} aria-hidden /> {leaving ? 'Keluar…' : 'Keluar dari Mode Dukungan'}
      </button>
    </div>
  )
}

/** Spanduk "Tidak ada koneksi" yang jelas dan menenangkan. */
function ConnectionBanner() {
  const connection = useConnection()
  if (connection.network !== 'offline') return null
  return (
    <div className="no-print flex items-center justify-center gap-2 bg-warn-bg px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-sm font-semibold text-warn-text">
      <WifiOff size={16} aria-hidden />
      Tidak ada koneksi. Editan dijeda sampai tablet tersambung kembali.
    </div>
  )
}

function AppShell() {
  const { isFullScreen } = useFullScreen()
  const event = useEvent()
  const session = useSession()
  const role = useRole()
  const rundownItems = useRundownItems()
  const { isStale, eventId } = useEventSnapshot()
  const rawTab = useSyncExternalStore(subscribeHash, readRawHashTab)
  const queryClient = useQueryClient()

  // Saluran langsung: perubahan dari tablet lain langsung terlihat di sini.
  useEventRealtime(eventId, queryClient)

  const [tableFocus, setTableFocus] = useState<{ tableId: string | null; seq: number } | null>(null)
  const [seatFocusRequest, setSeatFocusRequest] = useState<SeatFocusRequest | null>(null)
  const [areaFilterRequest, setAreaFilterRequest] = useState<{ areaId: string; seq: number } | null>(null)

  const defaultTab: Tab = useMemo(() => {
    if (role === 'usher' || role === 'customer_admin') return 'denah'
    return 'pintu'
  }, [role])

  const hasRunningRundown = useMemo(() => rundownItems.some((item) => item.status === 'berlangsung'), [rundownItems])

  const visibleTabs = useMemo(
    () => ALL_TABS.filter((t) => t.actions.every((a) => canDo(role, a))),
    [role],
  )

  const matchedSpec = ALL_TABS.find((t) => t.id === (rawTab || defaultTab))
  const isBlockedRoute = Boolean(matchedSpec && !matchedSpec.actions.every((a) => canDo(role, a)))
  const activeTab: Tab = matchedSpec ? matchedSpec.id : defaultTab

  const go = useCallback((t: Tab) => {
    location.hash = `/${t}`
  }, [])

  const handleManageTable = useCallback((tableId: string | null) => {
    if (!canDo(role, 'manage_seating')) return
    setTableFocus((prev) => ({ tableId, seq: (prev?.seq ?? 0) + 1 }))
    location.hash = '/meja'
  }, [role])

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
    setSeatFocusRequest((prev) => ({ blockId: block.id, seq: (prev?.seq ?? 0) + 1 }))
    location.hash = '/denah'
  }, [])

  const handleOpenAreaGuests = useCallback((areaId: string, destination: 'pintu' | 'tamu' = 'pintu') => {
    setAreaFilterRequest((prev) => ({ areaId, seq: (prev?.seq ?? 0) + 1 }))
    location.hash = `/${destination}`
  }, [])

  const clearTableFocus = useCallback(() => setTableFocus(null), [])

  const main = (
    <div className="print-shell app-shell-guarded h-dvh flex-col overflow-hidden print:flex">
      {!isFullScreen && (
        <header className="no-print flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] xl:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text xl:h-12 xl:w-12">
              <RingsIcon size={26} />
            </span>
            <div className="min-w-0">
              <h1 className="truncate font-display text-xl font-semibold leading-tight xl:text-2xl" translate="no">
                {event?.name ?? 'Memuat acara…'}
              </h1>
              <p className="flex flex-wrap items-center gap-2 truncate text-xs text-mute xl:text-sm">
                {event?.date ? formatDate(event.date) : 'Tanggal acara belum ditetapkan'}
                {isStale ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2 py-0.5 font-semibold text-warn-text">
                    <WifiOff size={13} aria-hidden /> Tidak ada koneksi
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 font-semibold text-primary-text">
                    Tersambung ke server acara
                  </span>
                )}
              </p>
            </div>
          </div>

          <div className="flex shrink-0 items-center gap-2.5">
            <nav className="flex shrink-0 gap-1 rounded-2xl bg-subtle p-1" aria-label="Menu utama">
              {visibleTabs.map(({ id, label, sub, Icon }) => {
                const isCurrent = !isBlockedRoute && activeTab === id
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
                  </button>
                )
              })}
            </nav>

            {session?.role === 'customer_admin' && (
              <a href="#/admin" className="btn-soft !min-h-[40px] !px-3 text-xs">
                <ShieldCheck size={15} className="text-primary-text" aria-hidden /> Panel Admin
              </a>
            )}
            {session && (
              <div className="flex items-center gap-1.5 rounded-2xl border border-line bg-canvas p-1 pl-3">
                <div className="hidden min-w-0 pr-1 text-right lg:block">
                  <p className="max-w-[9rem] truncate text-xs font-bold leading-tight text-ink">{session.staffName}</p>
                  <p className="text-[11px] font-semibold text-primary-text">{roleLabel(session.role)}</p>
                </div>
                <button
                  type="button"
                  onClick={() => void signOut()}
                  aria-label="Kunci layar"
                  title="Kunci layar"
                  className="inline-flex min-h-[40px] select-none items-center gap-1.5 rounded-xl bg-surface px-3 text-xs font-bold text-ink shadow-soft transition-[transform,background-color] duration-150 hover:bg-subtle active:scale-95"
                >
                  <LogOut size={15} className="text-primary-text" aria-hidden /> Kunci
                </button>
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
          <BlockedRouteNotice role={role} onBack={() => go(defaultTab)} />
        ) : (
          <>
            {activeTab === 'pintu' && (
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
                onJumpToSeat={canDo(role, 'manage_seating') ? handleJumpToSeat : undefined}
              />
            )}
            {activeTab === 'meja' && canDo(role, 'view_meja') && (
              <Tables focusRequest={tableFocus} onFocusHandled={clearTableFocus} />
            )}
            {activeTab === 'denah' && (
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
                onJumpToBlock={canDo(role, 'view_denah') ? handleJumpToBlock : undefined}
              />
            )}
          </>
        )}
      </main>
    </div>
  )

  return main
}

function BlockedRouteNotice({ role, onBack }: { role: Role | null; onBack: () => void }) {
  const isUsher = role === 'usher'
  return (
    <div className="flex h-full items-center justify-center p-6">
      <div className="card max-w-md space-y-4 p-7 text-center">
        <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-warn-bg text-warn-text">
          <ShieldAlert size={30} aria-hidden />
        </span>
        <h2 className="font-display text-2xl font-semibold text-ink">
          Halaman Dibatasi untuk {role ? roleLabel(role) : 'Petugas'}
        </h2>
        <p className="text-base text-mute">
          {isUsher ? (
            <>
              Sebagai <strong>Usher</strong>, gunakan <strong>Pintu</strong>, <strong>Tamu</strong>,{' '}
              <strong>Denah</strong>, dan <strong>Meja</strong> untuk pencatatan kehadiran maupun pengaturan tempat
              duduk.
            </>
          ) : (
            <>
              Peran <strong>{role ? roleLabel(role) : 'Petugas'}</strong> dapat mengakses <strong>Pintu</strong>,{' '}
              <strong>Tamu</strong>, <strong>Rundown</strong>, dan <strong>Ringkasan</strong>. Pengelolaan meja, kursi,
              dan denah dikhususkan untuk Usher.
            </>
          )}
        </p>
        <button type="button" className="btn-primary w-full" onClick={onBack}>
          <UserCheck size={19} aria-hidden /> {isUsher ? 'Kembali ke Denah' : 'Kembali ke Pintu Check-in'}
        </button>
      </div>
    </div>
  )
}
