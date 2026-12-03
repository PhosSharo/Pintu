import { useCallback, useSyncExternalStore } from 'react'
import { Settings as SettingsIcon, Users, WifiOff, HardDrive } from 'lucide-react'
import { useWedding } from './data/repository'
import { formatDate } from './lib/guests'
import { GateIcon, RingsIcon, RoundTableIcon } from './icons'
import { ToastProvider } from './components/ui'
import Checkin from './screens/Checkin'
import Guests from './screens/Guests'
import Tables from './screens/Tables'
import Settings from './screens/Settings'

type Tab = 'pintu' | 'tamu' | 'meja' | 'pengaturan'

const TABS: { id: Tab; label: string; sub: string; Icon: React.ComponentType<{ size?: number }> }[] = [
  { id: 'pintu', label: 'Pintu', sub: 'Check-in', Icon: GateIcon },
  { id: 'tamu', label: 'Tamu', sub: 'Daftar tamu', Icon: Users },
  { id: 'meja', label: 'Meja', sub: 'Atur tempat duduk', Icon: RoundTableIcon },
  { id: 'pengaturan', label: 'Pengaturan', sub: 'Data & cadangan', Icon: SettingsIcon },
]

/* Tab disimpan di URL (#/meja) agar tetap sama setelah muat ulang dan bisa dibuka langsung. */
const readTab = (): Tab => {
  const id = location.hash.replace(/^#\/?/, '') as Tab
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
  const go = useCallback((t: Tab) => {
    location.hash = `/${t}`
  }, [])

  return (
    <ToastProvider>
      <div className="flex h-dvh flex-col">
        <header className="flex items-center justify-between gap-6 border-b border-line bg-surface px-6 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
              <RingsIcon size={28} />
            </span>
            <div className="min-w-0">
              <h1 className="truncate font-display text-2xl font-semibold leading-tight" translate="no">
                {wedding?.name ?? 'Memuat…'}
              </h1>
              <p className="flex items-center gap-2 truncate text-sm text-mute">
                {wedding ? formatDate(wedding.date) : ''}
                {online ? (
                  <span className="inline-flex items-center gap-1 font-semibold text-primary-text">
                    <HardDrive size={14} aria-hidden /> Tersimpan di tablet
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2 py-0.5 font-semibold text-warn-text">
                    <WifiOff size={14} aria-hidden /> Offline, data aman
                  </span>
                )}
              </p>
            </div>
          </div>
          <nav className="flex gap-1.5 rounded-2xl bg-subtle p-1.5" aria-label="Menu utama">
            {TABS.map(({ id, label, sub, Icon }) => (
              <button
                key={id}
                onClick={() => go(id)}
                aria-current={tab === id ? 'page' : undefined}
                title={sub}
                className={`flex min-h-[52px] items-center gap-2 rounded-xl px-5 text-base font-semibold transition-[transform,background-color,color] duration-150 active:scale-[0.97] ${
                  tab === id ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                }`}
              >
                <Icon size={22} />
                {label}
              </button>
            ))}
          </nav>
        </header>

        <main className="min-h-0 flex-1 p-4 pb-[max(1rem,env(safe-area-inset-bottom))]">
          {tab === 'pintu' && <Checkin onNavigate={go} />}
          {tab === 'tamu' && <Guests />}
          {tab === 'meja' && <Tables />}
          {tab === 'pengaturan' && <Settings />}
        </main>
      </div>
    </ToastProvider>
  )
}
