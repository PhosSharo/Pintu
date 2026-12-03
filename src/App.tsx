import { useCallback, useState, useSyncExternalStore } from 'react'
import { HardDrive, LayoutGrid, Map as MapIcon, Settings as SettingsIcon, Users, WifiOff } from 'lucide-react'
import { DEFAULT_WEDDING_NAME, useWedding } from './data/repository'
import { formatDate } from './lib/guests'
import { GateIcon, RingsIcon, RoundTableIcon } from './icons'
import MobileBlocker from './components/MobileBlocker'
import { ToastProvider } from './components/ui'
import Checkin from './screens/Checkin'
import Guests from './screens/Guests'
import Tables from './screens/Tables'
import FloorPlanScreen from './features/floorplan/FloorPlanScreen'
import OverviewScreen from './features/overview/OverviewScreen'
import Settings from './screens/Settings'

export type Tab = 'pintu' | 'tamu' | 'meja' | 'denah' | 'ringkasan' | 'pengaturan'

const TABS: { id: Tab; label: string; sub: string; Icon: React.ComponentType<{ size?: number }> }[] = [
  { id: 'pintu', label: 'Pintu', sub: 'Check-in', Icon: GateIcon },
  { id: 'tamu', label: 'Tamu', sub: 'Daftar tamu', Icon: Users },
  { id: 'meja', label: 'Meja', sub: 'Atur tempat duduk', Icon: RoundTableIcon },
  { id: 'denah', label: 'Denah', sub: 'Tata letak ruangan', Icon: MapIcon },
  { id: 'ringkasan', label: 'Ringkasan', sub: 'Papan meja & daftar cetak', Icon: LayoutGrid },
  { id: 'pengaturan', label: 'Pengaturan', sub: 'Data & cadangan', Icon: SettingsIcon },
]

/* Tab disimpan di URL (#/meja) agar tetap sama setelah muat ulang dan bisa dibuka langsung. */
const readTab = (): Tab => {
  const id = location.hash.replace(/^#\/?/, '').split('?')[0] as Tab
  return TABS.some((t) => t.id === id) ? id : 'pintu'
}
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
  const wedding = useWedding()
  const tab = useSyncExternalStore(subscribeHash, readTab)
  const online = useSyncExternalStore(subscribeOnline, () => navigator.onLine)
  const [tableFocus, setTableFocus] = useState<{ tableId: string | null; seq: number } | null>(null)

  const go = useCallback((t: Tab) => {
    location.hash = `/${t}`
  }, [])

  const handleManageTable = useCallback((tableId: string | null) => {
    setTableFocus((prev) => ({ tableId, seq: (prev?.seq ?? 0) + 1 }))
    location.hash = '/meja'
  }, [])

  const clearTableFocus = useCallback(() => {
    setTableFocus(null)
  }, [])

  return (
    <ToastProvider>
      <MobileBlocker />
      <div className="print-shell app-shell-guarded h-dvh flex-col print:flex">
        <header className="no-print flex items-center justify-between gap-3 border-b border-line bg-surface px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] xl:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text xl:h-12 xl:w-12">
              <RingsIcon size={26} />
            </span>
            <div className="min-w-0">
              <h1 className="truncate font-display text-xl font-semibold leading-tight xl:text-2xl" translate="no">
                {wedding?.name ?? DEFAULT_WEDDING_NAME}
              </h1>
              <p className="flex items-center gap-2 truncate text-xs text-mute xl:text-sm">
                {wedding ? formatDate(wedding.date) : ''}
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
          <nav className="flex shrink-0 gap-1 rounded-2xl bg-subtle p-1" aria-label="Menu utama">
            {TABS.map(({ id, label, sub, Icon }) => (
              <button
                key={id}
                onClick={() => go(id)}
                aria-current={tab === id ? 'page' : undefined}
                title={sub}
                className={`flex min-h-[48px] select-none items-center gap-1.5 rounded-xl px-3 text-sm font-semibold transition-[transform,background-color,color] duration-150 active:scale-[0.97] xl:gap-2 xl:px-4 xl:text-base ${
                  tab === id ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                }`}
              >
                <Icon size={19} />
                {label}
              </button>
            ))}
          </nav>
        </header>

        <main className="print-unlock min-h-0 flex-1 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {tab === 'pintu' && <Checkin onNavigate={go} />}
          {tab === 'tamu' && <Guests />}
          {tab === 'meja' && <Tables focusRequest={tableFocus} onFocusHandled={clearTableFocus} />}
          {tab === 'denah' && <FloorPlanScreen onManageTable={handleManageTable} />}
          {tab === 'ringkasan' && <OverviewScreen onManageTable={handleManageTable} />}
          {tab === 'pengaturan' && <Settings />}
        </main>
      </div>
    </ToastProvider>
  )
}
