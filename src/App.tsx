import { useState } from 'react'
import { Settings as SettingsIcon, Users } from 'lucide-react'
import { useWedding } from './data/repository'
import { formatDate } from './lib/guests'
import { GateIcon, RingsIcon, RoundTableIcon } from './icons'
import { ToastProvider } from './components/ui'
import Checkin from './screens/Checkin'
import Guests from './screens/Guests'
import Tables from './screens/Tables'
import Settings from './screens/Settings'

type Tab = 'pintu' | 'tamu' | 'meja' | 'pengaturan'

const TABS: { id: Tab; label: string; Icon: React.ComponentType<{ size?: number }> }[] = [
  { id: 'pintu', label: 'Pintu', Icon: GateIcon },
  { id: 'tamu', label: 'Tamu', Icon: Users },
  { id: 'meja', label: 'Meja', Icon: RoundTableIcon },
  { id: 'pengaturan', label: 'Pengaturan', Icon: SettingsIcon },
]

export default function App() {
  const wedding = useWedding()
  const [tab, setTab] = useState<Tab>('pintu')

  return (
    <ToastProvider>
      <div className="flex h-dvh flex-col">
        <header className="flex items-center justify-between gap-6 border-b border-line bg-surface px-6 py-3">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-12 w-12 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
              <RingsIcon size={28} />
            </span>
            <div className="min-w-0">
              <h1 className="truncate font-display text-2xl font-semibold leading-tight">{wedding?.name ?? 'Memuat...'}</h1>
              <p className="truncate text-sm text-mute">{wedding ? formatDate(wedding.date) : ''}</p>
            </div>
          </div>
          <nav className="flex gap-1.5 rounded-2xl bg-subtle p-1.5" aria-label="Menu utama">
            {TABS.map(({ id, label, Icon }) => (
              <button
                key={id}
                onClick={() => setTab(id)}
                aria-current={tab === id ? 'page' : undefined}
                className={`flex min-h-[52px] items-center gap-2 rounded-xl px-5 text-base font-semibold transition-colors active:scale-[0.97] ${
                  tab === id ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                }`}
              >
                <Icon size={22} />
                {label}
              </button>
            ))}
          </nav>
        </header>

        <main className="min-h-0 flex-1 p-4">
          {tab === 'pintu' && <Checkin />}
          {tab === 'tamu' && <Guests />}
          {tab === 'meja' && <Tables />}
          {tab === 'pengaturan' && <Settings />}
        </main>
      </div>
    </ToastProvider>
  )
}
