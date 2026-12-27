import { useEffect, useRef, useState } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  Building2 as BuildingIcon,
  CalendarClock,
  Check,
  ChevronDown,
  Clock,
  Copy,
  Crown,
  Eye,
  EyeOff,
  History,
  KeyRound,
  Loader2,
  LogOut,
  Plus,
  Settings as SettingsIcon,
  ShieldCheck,
  Trash2,
  UserCog,
  Users,
  X,
} from 'lucide-react'
import {
  addStaffMember,
  removeStaffMember,
  resetStaffPin,
  updateStaffMember,
  useAuditLogs,
  useEvent,
  useEventId,
  useStaff,
  type StaffMember,
} from '../data/repository'
import { accountLabel, useAuth, roleLabel } from '../lib/session'
import { signOutToFrontDoor } from '../lib/eventPass'
import { useAdminEvents } from '../lib/adminEvents'
import { useQueryClient } from '@tanstack/react-query'
import { useEventRealtime } from '../data/realtime'
import { formatDate, formatTime } from '../lib/guests'
import PinPad from '../components/PinPad'
import { AdminPinModal } from '../components/AdminPinModal'
import { ThemeToggleButton } from '../components/ThemeToggle'
import {
  getAdminPinState,
  resolveAdminPinToggleAction,
  setAdminPinEnabled,
  type AdminPinState,
} from '../lib/adminPin'
import RundownScreen from './RundownScreen'
import { AdminConsole } from '../components/OnboardingFlow'
import Settings from './Settings'
import { ConfirmDialog, LoadingBlock, Modal, useToast } from '../components/ui'

type AdminTab = 'staf' | 'rundown' | 'log' | 'pengaturan' | 'acara'

/**
 * Panel admin acara. Hanya dapat dibuka oleh sesi `customer_admin`; tablet staf
 * yang dipasangkan tidak pernah melihat layar ini.
 */
export default function AdminScreen() {
  const { session, claims, ready } = useAuth()
  const event = useEvent()
  const [tab, setTab] = useState<AdminTab>('staf')
  // Menentukan acara yang sedang dibuka admin untuk SELURUH tab panel.
  const adminEvents = useAdminEvents()
  // "Ke Layar Petugas" langsung berpindah layar. PIN Admin bersifat OPSIONAL:
  // tanpa PIN pun tablet boleh dipakai petugas (mereka masuk dengan PIN staf),
  // jadi tidak ada lagi gerbang pembuatan PIN yang memaksa di sini.
  const goToStaffScreen = () => {
    location.hash = '/pintu'
  }

  // Panel admin juga berlangganan Realtime agar daftar staf, rundown, dan
  // kategori langsung mencerminkan perubahan dari perangkat lain.
  const eventId = useEventId()
  const queryClient = useQueryClient()
  useEventRealtime(eventId, queryClient)

  // Keluar dari akun TIDAK pernah meminta PIN: keluar membersihkan sesi,
  // `device_binding`, cache acara, dan `#/admin` lalu mendarat di `MASUK KE ACARA`.
  const leaveAdmin = async () => {
    await signOutToFrontDoor(queryClient)
  }

  if (!ready) {
    return (
      <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-5 py-6 [overscroll-behavior:contain]">
        <div className="mx-auto my-auto w-full max-w-md">
          <LoadingBlock label="Memeriksa sesi admin…" />
        </div>
      </main>
    )
  }

  if (!session || claims.role !== 'customer_admin') {
    return (
      <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-5 py-6 [overscroll-behavior:contain]">
        <div className="mx-auto my-auto w-full max-w-md">
          <LoadingBlock label="Mengarahkan ke Portal Admin…" />
        </div>
      </main>
    )
  }

  if (adminEvents.loading || (adminEvents.events.length > 0 && !adminEvents.selectedEventId)) {
    return (
      <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-5 py-6 [overscroll-behavior:contain]">
        <div className="mx-auto my-auto w-full max-w-md">
          <LoadingBlock label="Memuat Panel Admin…" />
        </div>
      </main>
    )
  }

  return (
    <div className="app-shell-guarded h-dvh flex-col overflow-hidden lg:flex-row">
      {/* Rail admin: sama bahasa visualnya dengan rail petugas, sehingga berpindah
          dari lantai ke konfigurasi tidak terasa seperti aplikasi lain. */}
      <aside
        aria-label="Navigasi admin"
        className="no-print hidden shrink-0 flex-col border-r border-line bg-canvas lg:flex lg:w-[272px]"
      >
        <div className="shrink-0 px-3 pb-3 pt-[max(0.85rem,env(safe-area-inset-top))]">
          <div className="flex items-start gap-2.5">
            <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
              <ShieldCheck size={22} aria-hidden />
            </span>
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="text-[11px] font-semibold text-mute">NERO · Panel Admin</p>
              <h1 className="line-clamp-2 text-[15px] font-bold leading-snug text-ink">
                {event?.name ??
                  adminEvents.events.find((e) => e.id === adminEvents.selectedEventId)?.name ??
                  'Belum ada acara'}
              </h1>
            </div>
          </div>
          <p className="mt-2 truncate text-[11px] font-semibold text-mute">{accountLabel(session)}</p>
        </div>

        <div className="mx-3 h-px shrink-0 bg-line" />

        <nav className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 py-3 [overscroll-behavior:contain]">
          {ADMIN_TABS.map((item) => {
            const isCurrent = tab === item.id
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                aria-current={isCurrent ? 'page' : undefined}
                className={`relative flex min-h-[52px] w-full items-center gap-3 rounded-xl px-2.5 text-left transition-[background-color,color] active:scale-[0.985] ${
                  isCurrent ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:bg-subtle hover:text-ink'
                }`}
              >
                {isCurrent && <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-primary-solid" />}
                <item.Icon size={19} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{item.label}</span>
                  <span className="block truncate text-[11px] font-medium text-mute">{item.hint}</span>
                </span>
              </button>
            )
          })}
        </nav>

        <div className="shrink-0 space-y-2 border-t border-line p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
          <ThemeToggleButton variant="rail" />
          <button
            type="button"
            onClick={goToStaffScreen}
            className="flex min-h-[48px] w-full items-center gap-2.5 rounded-xl bg-primary-bg px-2.5 text-sm font-bold text-primary-text transition-transform active:scale-[0.985]"
          >
            <ArrowLeft size={18} aria-hidden /> <span className="flex-1 text-left">Ke Layar Petugas</span>
          </button>
          <button
            type="button"
            onClick={() => void leaveAdmin()}
            className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-2.5 text-xs font-semibold text-mute transition-colors hover:bg-subtle hover:text-ink"
          >
            <LogOut size={17} aria-hidden /> <span className="flex-1 text-left">Keluar dari akun</span>
          </button>
        </div>
      </aside>

      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
        {/* Header ringkas: judul halaman + acara aktif. Tidak ada tab berjejal. */}
        <header className="no-print shrink-0 border-b border-line bg-surface px-3 pb-2.5 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-4 lg:px-5 lg:pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="min-w-0">
              <p className="text-[11px] font-semibold text-mute">Panel Admin</p>
              <h1 className="font-display text-xl font-semibold leading-tight text-ink">
                {ADMIN_TABS.find((t) => t.id === tab)?.label ?? 'Panel Admin'}
              </h1>
            </div>
            <div className="flex flex-wrap items-center gap-1.5">
              <EventSwitcher
                currentName={
                  event?.name ?? adminEvents.events.find((e) => e.id === adminEvents.selectedEventId)?.name
                }
              />
              <ThemeToggleButton variant="icon" className="lg:hidden" />
              <button
                type="button"
                onClick={goToStaffScreen}
                className="btn-soft !min-h-[44px] !px-3 text-xs lg:hidden"
              >
                <ArrowLeft size={16} aria-hidden /> Ke Layar Petugas
              </button>
              <button
                type="button"
                onClick={() => void leaveAdmin()}
                className="btn-soft !min-h-[44px] !px-3 text-xs lg:hidden"
              >
                <LogOut size={16} aria-hidden /> Keluar
              </button>
            </div>
          </div>

          {/* Navigasi tab untuk layar sempit: satu baris bisa digeser, tanpa pemotongan teks. */}
          <nav
            aria-label="Menu admin"
            className="-mx-3 mt-2 flex gap-1 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden"
          >
            {ADMIN_TABS.map((item) => {
              const isCurrent = tab === item.id
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setTab(item.id)}
                  aria-current={isCurrent ? 'page' : undefined}
                  className={`flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-colors ${
                    isCurrent ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-ink'
                  }`}
                >
                  <item.Icon size={15} aria-hidden /> {item.label}
                </button>
              )
            })}
          </nav>
        </header>

        <main
          className={`min-h-0 flex-1 [overscroll-behavior:contain] ${
            tab === 'rundown' ? 'overflow-hidden p-2 sm:p-3' : 'overflow-y-auto p-3 sm:p-4 lg:p-5'
          }`}
        >
          {tab === 'staf' && (
            <div className="mx-auto max-w-5xl space-y-5">
              <AdminPinCard />
              <StaffManagementPanel onOpenEventsTab={() => setTab('acara')} />
            </div>
          )}
          {tab === 'rundown' && <RundownScreen />}
          {tab === 'log' && <AuditLogPanel />}
          {tab === 'pengaturan' && <Settings />}
          {tab === 'acara' && (
            <div className="mx-auto max-w-4xl">
              <AdminConsole embedded />
            </div>
          )}
        </main>
      </div>
    </div>
  )
}

const ADMIN_TABS: {
  id: AdminTab
  label: string
  hint: string
  Icon: React.ComponentType<{ size?: number }>
}[] = [
  { id: 'staf', label: 'Staf & PIN', hint: 'Petugas, peran, dan PIN', Icon: UserCog },
  { id: 'rundown', label: 'Rundown', hint: 'Susunan acara', Icon: CalendarClock },
  { id: 'log', label: 'Catatan Aktivitas', hint: 'Siapa mengubah apa', Icon: History },
  { id: 'pengaturan', label: 'Acara & Perangkat', hint: 'Identitas, kategori, ekspor', Icon: SettingsIcon },
  { id: 'acara', label: 'Kelola Acara', hint: 'Daftar acara & pasangkan tablet', Icon: BuildingIcon },
]

/**
 * Pemilih acara aktif yang tidak bisa salah dibaca: nama acara selalu terlihat,
 * dan daftar acara lain tersedia dalam satu ketukan.
 */
function EventSwitcher({ currentName }: { currentName?: string }) {
  const { events, openEvent, selectedEventId } = useAdminEvents()
  const [open, setOpen] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (!open) return
    const onDown = (e: PointerEvent) => {
      if (rootRef.current && !rootRef.current.contains(e.target as Node)) setOpen(false)
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [open])

  const active = events.find((e) => e.id === selectedEventId)

  return (
    <div ref={rootRef} className="relative min-w-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-haspopup="listbox"
        className="flex min-h-[44px] max-w-[min(20rem,60vw)] items-center gap-2 rounded-xl border border-line bg-canvas px-2.5 text-left transition-colors hover:bg-subtle"
      >
        <span className="min-w-0">
          <span className="block text-[10px] font-semibold text-mute">Acara aktif</span>
          <span className="block truncate text-xs font-bold text-ink">{currentName ?? active?.name ?? '—'}</span>
        </span>
        {events.length > 1 && <ChevronDown size={15} className="shrink-0 text-mute" aria-hidden />}
      </button>

      {open && events.length > 1 && (
        <div
          role="listbox"
          aria-label="Pilih acara aktif"
          className="animate-pop absolute right-0 top-[calc(100%+0.35rem)] z-50 w-72 origin-top-right space-y-1 rounded-2xl border border-line bg-surface p-1.5 shadow-soft"
        >
          {events.map((ev) => {
            const isCurrent = ev.id === selectedEventId
            return (
              <button
                key={ev.id}
                type="button"
                role="option"
                aria-selected={isCurrent}
                onClick={async () => {
                  await openEvent(ev)
                  setOpen(false)
                }}
                className={`flex min-h-[48px] w-full items-center gap-2 rounded-xl px-2.5 text-left transition-colors ${
                  isCurrent ? 'bg-primary-bg text-primary-text' : 'text-ink hover:bg-subtle'
                }`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-sm font-semibold">{ev.name}</span>
                  <span className="block text-[11px] text-mute">
                    {ev.status === 'aktif' ? 'Aktif' : 'Diarsipkan'}
                    {ev.date ? ` · ${formatDate(ev.date)}` : ''}
                  </span>
                </span>
                {isCurrent && <Check size={15} className="shrink-0" aria-hidden />}
              </button>
            )
          })}
        </div>
      )}
    </div>
  )
}

/* -------------------------------- PIN Admin -------------------------------- */

async function copyPinText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
    const area = document.createElement('textarea')
    area.value = value
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

/**
 * Kartu PIN Admin: saklar aktif/nonaktif, tombol lihat/sembunyikan + salin 1-ketuk,
 * serta tombol ubah PIN. Saat nonaktif, admin langsung masuk tanpa diminta PIN.
 */
function AdminPinCard() {
  const { claims } = useAuth()
  const toast = useToast()
  const [pinState, setPinState] = useState<AdminPinState | null>(null)
  const [open, setOpen] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(copyTimerRef.current), [])

  const refresh = async () => {
    setPinState(await getAdminPinState())
  }

  useEffect(() => {
    void refresh()
  }, [claims.tenantId])

  const loading = pinState === null
  const enabled = pinState?.enabled === true
  const hasPin = pinState?.hasPin === true
  const pinDisplay = pinState?.pinDisplay ?? null

  const handleToggle = async () => {
    if (!pinState || toggling) return
    const nextEnabled = !pinState.enabled
    if (resolveAdminPinToggleAction(pinState, nextEnabled) === 'setup_required') {
      setOpen(true)
      return
    }
    setToggling(true)
    const res = await setAdminPinEnabled(nextEnabled)
    setToggling(false)
    if (!res.ok) {
      toast(res.message ?? 'Gagal mengubah status PIN Admin.')
      return
    }
    if (res.state) setPinState(res.state)
    else await refresh()
    if (!nextEnabled) setRevealed(false)
    toast(nextEnabled ? 'PIN Admin diaktifkan' : 'PIN Admin dinonaktifkan')
  }

  const handleCopy = async () => {
    if (!pinDisplay) return
    const ok = await copyPinText(pinDisplay)
    if (!ok) {
      toast('Peramban menolak papan klip. Salin PIN secara manual.')
      return
    }
    setCopied(true)
    toast('PIN Admin disalin')
    clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000)
  }

  return (
    <section className="card space-y-4 p-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-colors duration-150 ${
              enabled ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
            }`}
          >
            <KeyRound size={21} aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-xl font-semibold text-ink">PIN Admin</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  enabled ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
                }`}
              >
                {loading ? 'Memeriksa…' : enabled ? 'Aktif' : 'Nonaktif'}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-mute">
              {enabled
                ? 'Kunci opsional 6 angka untuk membuka Panel Admin dengan cepat di tablet.'
                : 'PIN Admin nonaktif — Anda langsung masuk ke Panel Admin & Pengaturan tanpa diminta PIN.'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={enabled ? 'Nonaktifkan PIN Admin' : 'Aktifkan PIN Admin'}
            disabled={loading || toggling}
            onClick={() => void handleToggle()}
            className="inline-flex min-h-[44px] select-none items-center gap-2.5 rounded-xl border border-line bg-canvas px-3 text-xs font-bold text-ink transition-[transform,background-color,border-color] duration-150 hover:bg-subtle active:scale-[0.98] disabled:opacity-50"
          >
            <span>{enabled ? 'PIN Admin Aktif' : 'PIN Admin Nonaktif'}</span>
            <span
              aria-hidden
              className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ${
                enabled ? 'bg-primary-solid' : 'bg-line'
              }`}
            >
              <span
                className={`h-5 w-5 rounded-full bg-white shadow-soft transition-transform duration-150 ${
                  enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setOpen(true)}
            disabled={loading || toggling}
            className={`!min-h-[44px] !px-4 text-sm ${hasPin ? 'btn-soft' : 'btn-primary'}`}
          >
            <KeyRound size={16} aria-hidden /> {hasPin ? 'Ubah PIN' : 'Atur PIN'}
          </button>
        </div>
      </div>

      {enabled && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas px-4 py-3">
          {pinDisplay ? (
            <>
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-semibold text-mute">PIN saat ini</span>
                <code
                  className="font-mono text-base font-bold tracking-[0.22em] text-ink tabular-nums"
                  translate="no"
                >
                  {revealed ? pinDisplay : '••••••'}
                </code>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setRevealed((v) => !v)}
                  aria-pressed={revealed}
                  aria-label={revealed ? 'Sembunyikan PIN Admin' : 'Tampilkan PIN Admin'}
                  className="btn-soft !min-h-[38px] !px-3 text-xs"
                >
                  {revealed ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
                  <span>{revealed ? 'Sembunyikan' : 'Lihat'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className={`!min-h-[38px] !px-3 text-xs ${copied ? 'btn-tint' : 'btn-soft'}`}
                >
                  {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
                  <span>{copied ? 'Tersalin' : 'Salin'}</span>
                </button>
              </div>
            </>
          ) : (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-mute">
                <strong className="text-ink">PIN lama</strong> (Reset untuk melihat dan menyalin PIN)
              </p>
              <button
                type="button"
                onClick={() => setOpen(true)}
                className="btn-tint !min-h-[36px] !px-3 text-xs"
              >
                Perbarui PIN
              </button>
            </div>
          )}
        </div>
      )}

      <AdminPinModal
        open={open}
        mode="atur"
        tenantId={claims.tenantId}
        onClose={() => setOpen(false)}
        onSaved={(nextState) => {
          if (nextState) setPinState(nextState)
          else void refresh()
          toast(hasPin ? 'PIN Admin diperbarui' : 'PIN Admin aktif')
        }}
        title={hasPin ? 'Ubah PIN Admin' : 'Atur PIN Admin'}
      />
    </section>
  )
}

/* ------------------------------- Staf & PIN ------------------------------- */

function StaffManagementPanel({ onOpenEventsTab }: { onOpenEventsTab: () => void }) {
  const eventId = useEventId()
  const hasEvent = Boolean(eventId)
  const staff = useStaff()
  const toast = useToast()

  const [name, setName] = useState('')
  const [role, setRole] = useState<'registration' | 'usher'>('registration')
  const [isLeadUsher, setIsLeadUsher] = useState(false)
  const [pin, setPin] = useState('')
  const [formErr, setFormErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [resetTarget, setResetTarget] = useState<StaffMember | null>(null)
  const [deleting, setDeleting] = useState<StaffMember | null>(null)
  const [rowBusyKey, setRowBusyKey] = useState<string | null>(null)
  const [revealedPinIds, setRevealedPinIds] = useState<Set<string>>(() => new Set())
  const [copiedStaffId, setCopiedStaffId] = useState<string | null>(null)
  const staffCopyTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(staffCopyTimerRef.current), [])

  const toggleStaffPinVisible = (staffId: string) => {
    setRevealedPinIds((prev) => {
      const next = new Set(prev)
      if (next.has(staffId)) next.delete(staffId)
      else next.add(staffId)
      return next
    })
  }

  const copyStaffPin = async (member: StaffMember) => {
    if (!member.pinDisplay) return
    const ok = await copyPinText(member.pinDisplay)
    if (!ok) {
      toast('Peramban menolak papan klip. Salin PIN secara manual.')
      return
    }
    setCopiedStaffId(member.id)
    toast(`PIN ${member.name} disalin`)
    clearTimeout(staffCopyTimerRef.current)
    staffCopyTimerRef.current = setTimeout(() => setCopiedStaffId(null), 2000)
  }

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!eventId || busy) return
    setFormErr(null)
    setBusy(true)
    const res = await addStaffMember({ eventId, name, role, pin, isLeadUsher: role === 'usher' && isLeadUsher })
    setBusy(false)
    if (!res.ok) {
      setFormErr(res.message)
      return
    }
    toast(
      role === 'usher' && isLeadUsher
        ? `Usher Utama "${name.trim()}" ditambahkan`
        : `Staf "${name.trim()}" ditambahkan`,
    )
    setName('')
    setPin('')
    setIsLeadUsher(false)
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      {!hasEvent && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-warn-text/45 bg-warn-bg px-4 py-3.5 text-warn-text"
        >
          <div className="flex min-w-0 items-start gap-2.5">
            <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
            <div className="min-w-0">
              <p className="text-sm font-bold">Belum ada acara aktif</p>
              <p className="text-xs font-medium">
                Buat atau pilih acara terlebih dahulu sebelum menambahkan staf.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onOpenEventsTab}
            className="btn-soft !min-h-[40px] shrink-0 !border-warn-text/40 !bg-surface !px-3.5 text-xs font-bold text-ink"
          >
            <BuildingIcon size={15} aria-hidden /> Kelola Acara
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.05fr_1.35fr]">
        <section className={`card space-y-4 p-6 ${!hasEvent ? 'opacity-75' : ''}`}>
          <div className="flex items-center gap-2.5">
            <UserCog size={22} className="text-primary-text" aria-hidden />
            <h2 className="font-display text-2xl font-semibold">Tambah Staf Acara</h2>
          </div>
          <p className="text-sm text-mute">
            Setiap staf memiliki PIN unik (4–6 angka) untuk masuk cepat di tablet.
          </p>

          <form onSubmit={handleAddStaff} className="space-y-4">
            <div>
              <label className="label" htmlFor="st-name">
                Nama Staf
              </label>
              <input
                id="st-name"
                name="nama-staf"
                autoComplete="off"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Nadia (Registrasi Pagi)…"
                className="field disabled:cursor-not-allowed disabled:opacity-60"
                disabled={!hasEvent || busy}
                required
              />
            </div>

            <div>
              <span className="label">Peran Staf</span>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Pilih peran staf">
                {(['registration', 'usher'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={role === r}
                    disabled={!hasEvent || busy}
                    onClick={() => setRole(r)}
                    className={`min-h-[48px] rounded-xl border px-4 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                      role === r
                        ? 'border-primary-solid bg-primary-solid text-white'
                        : 'border-line bg-surface text-ink hover:bg-subtle'
                    }`}
                  >
                    {roleLabel(r)}
                  </button>
                ))}
              </div>
            </div>

            {role === 'usher' && (
              <button
                type="button"
                role="switch"
                aria-checked={isLeadUsher}
                disabled={!hasEvent || busy}
                onClick={() => setIsLeadUsher((v) => !v)}
                className={`flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  isLeadUsher ? 'border-primary-solid bg-primary-bg' : 'border-line bg-surface hover:bg-subtle'
                }`}
              >
                <span
                  className={`mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                    isLeadUsher ? 'bg-primary-solid' : 'bg-line'
                  }`}
                >
                  <span
                    className={`h-4 w-4 rounded-full bg-white shadow-soft transition-transform duration-150 ${
                      isLeadUsher ? 'translate-x-4' : ''
                    }`}
                  />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-ink">Jadikan Usher Utama</span>
                  <span className="mt-0.5 block text-xs text-mute">
                    Hanya Usher Utama yang dapat mengubah tata letak Denah. Usher lain tetap dapat menempatkan,
                    memindahkan, dan menandai tamu. Satu acara punya satu Usher Utama.
                  </span>
                </span>
              </button>
            )}

            <div>
              <label className="label" htmlFor="st-pin">
                PIN Unik (4–6 angka)
              </label>
              <input
                id="st-pin"
                name="pin-staf"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Contoh: 4821…"
                className="field font-bold tracking-widest disabled:cursor-not-allowed disabled:opacity-60"
                disabled={!hasEvent || busy}
                required
              />
            </div>

            {formErr && (
              <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
                {formErr}
              </p>
            )}

            <button
              type="submit"
              className="btn-primary w-full"
              disabled={!hasEvent || !name.trim() || pin.length < 4 || busy}
            >
              {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Plus size={20} aria-hidden />}{' '}
              {busy ? 'Menyimpan…' : 'Simpan Staf Baru'}
            </button>
          </form>
        </section>

        <section className="card flex flex-col gap-3 p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl font-semibold">Daftar Staf ({staff.length})</h2>
          </div>

          <div className="space-y-2.5">
            {staff.map((s) => {
              const pinRevealed = revealedPinIds.has(s.id)
              const pinCopied = copiedStaffId === s.id
              return (
                <div key={s.id} className="space-y-2.5 rounded-2xl border border-line bg-surface px-4 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="truncate text-base font-bold text-ink">{s.name}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            s.role === 'usher' ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-ink'
                          }`}
                        >
                          {roleLabel(s.role)}
                        </span>
                        {s.isLeadUsher && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-vip-bg px-2.5 py-0.5 text-xs font-bold text-vip-text">
                            <Crown size={12} aria-hidden /> Usher Utama
                          </span>
                        )}
                        {!s.active && (
                          <span className="inline-flex rounded-full bg-warn-bg px-2 py-0.5 text-xs font-bold text-warn-text">
                            Nonaktif
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {s.role === 'usher' && s.active && (
                        <button
                          type="button"
                          disabled={rowBusyKey === `lead:${s.id}`}
                          onClick={async () => {
                            const key = `lead:${s.id}`
                            setRowBusyKey(key)
                            const res = await updateStaffMember(s.id, { isLeadUsher: !s.isLeadUsher })
                            setRowBusyKey(null)
                            toast(
                              res.ok
                                ? s.isLeadUsher
                                  ? `${s.name} bukan lagi Usher Utama`
                                  : `${s.name} kini Usher Utama`
                                : res.message,
                            )
                          }}
                          className={`btn-soft !min-h-[44px] !px-3.5 text-sm ${
                            s.isLeadUsher ? '!border-primary-solid !bg-primary-bg !text-primary-text' : ''
                          }`}
                        >
                          {rowBusyKey === `lead:${s.id}` ? (
                            <Loader2 size={15} className="animate-spin" aria-hidden />
                          ) : (
                            <Crown size={15} aria-hidden />
                          )}{' '}
                          {s.isLeadUsher ? 'Cabut Utama' : 'Jadikan Utama'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={rowBusyKey === `active:${s.id}`}
                        onClick={async () => {
                          const key = `active:${s.id}`
                          setRowBusyKey(key)
                          const res = await updateStaffMember(s.id, { active: !s.active })
                          setRowBusyKey(null)
                          if (!res.ok) toast(res.message)
                        }}
                        className="btn-soft !min-h-[44px] !px-3.5 text-sm"
                      >
                        {rowBusyKey === `active:${s.id}` ? (
                          <Loader2 size={15} className="animate-spin" aria-hidden />
                        ) : s.active ? (
                          <X size={15} aria-hidden />
                        ) : (
                          <Check size={15} aria-hidden />
                        )}
                        {s.active ? ' Nonaktifkan' : ' Aktifkan'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setResetTarget(s)}
                        className="btn-soft !min-h-[44px] !px-3.5 text-sm"
                      >
                        <KeyRound size={16} aria-hidden /> Reset PIN
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleting(s)}
                        aria-label={`Hapus ${s.name}`}
                        className="btn-danger !min-h-[44px] !px-3.5 text-sm"
                      >
                        <Trash2 size={16} aria-hidden />
                      </button>
                    </div>
                  </div>

                  {/* Baris PIN staf: lihat/sembunyikan + salin 1-ketuk untuk dibagikan ke kru */}
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/80 bg-canvas px-3 py-2">
                    {s.pinDisplay ? (
                      <>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-mute">PIN</span>
                          <code
                            className="font-mono text-sm font-bold tracking-[0.2em] text-ink tabular-nums"
                            translate="no"
                          >
                            {pinRevealed ? s.pinDisplay : '•'.repeat(s.pinDisplay.length)}
                          </code>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => toggleStaffPinVisible(s.id)}
                            aria-pressed={pinRevealed}
                            aria-label={pinRevealed ? `Sembunyikan PIN ${s.name}` : `Tampilkan PIN ${s.name}`}
                            className="btn-soft !min-h-[34px] !px-2.5 text-xs"
                          >
                            {pinRevealed ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
                            <span>{pinRevealed ? 'Tutup' : 'Lihat'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyStaffPin(s)}
                            className={`!min-h-[34px] !px-2.5 text-xs ${pinCopied ? 'btn-tint' : 'btn-soft'}`}
                          >
                            {pinCopied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                            <span>{pinCopied ? 'Tersalin' : 'Salin'}</span>
                          </button>
                        </div>
                      </>
                    ) : (
                      <span className="text-xs font-medium text-mute">
                        PIN lama (Reset untuk melihat)
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
            {staff.length === 0 && (
              <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-mute">
                Belum ada staf. Tambahkan Meja Registrasi dan Usher agar tablet dapat dipakai di pintu.
              </p>
            )}
          </div>
        </section>
      </div>

      <section className="card space-y-2 p-6">
        <div className="flex items-center gap-2.5">
          <Users size={20} className="text-primary-text" aria-hidden />
          <h3 className="font-display text-xl font-semibold">Tangga Peran</h3>
        </div>
        <p className="text-sm text-mute">
          <strong className="text-ink">Meja Registrasi</strong> dapat menambah tamu, mencatat kehadiran, menandai tidak
          hadir, dan mengelola rundown. <strong className="text-ink">Usher</strong> mencakup semua itu ditambah Denah,
          penempatan kursi, pemindahan tamu, dan pelacakan duduk. <strong className="text-ink">Usher Utama</strong>{' '}
          satu tingkat di atasnya: hanya dirinya (dan admin) yang dapat mengubah tata letak Denah. Perubahan
          konfigurasi acara dan staf hanya untuk admin.
        </p>
      </section>

      {resetTarget && (
        <ResetPinModal
          staff={resetTarget}
          onClose={() => setResetTarget(null)}
          onSaved={() => {
            setResetTarget(null)
            toast(`PIN ${resetTarget.name} diperbarui`)
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Hapus staf?"
          confirmLabel="Ya, Hapus Staf"
          message={`Staf "${deleting.name}" (${roleLabel(deleting.role)}) tidak akan bisa masuk lagi menggunakan PIN-nya.`}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            const res = await removeStaffMember(deleting.id)
            toast(res.ok ? `Staf ${deleting.name} dihapus` : res.message)
          }}
        />
      )}
    </div>
  )
}

function ResetPinModal({
  staff,
  onClose,
  onSaved,
}: {
  staff: StaffMember
  onClose: () => void
  onSaved: () => void
}) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const handleSubmitPin = async () => {
    if (busy || pin.length < 4) return
    setBusy(true)
    const res = await resetStaffPin(staff.id, pin)
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    onSaved()
  }

  return (
    <Modal
      title={`Reset PIN — ${staff.name}`}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button
            type="button"
            className="btn-primary flex-1 sm:flex-none"
            disabled={busy || pin.length < 4}
            onClick={() => void handleSubmitPin()}
          >
            {busy ? 'Menyimpan…' : 'Simpan PIN Baru'}
          </button>
        </div>
      }
    >
      <div className="space-y-3.5">
        <p className="text-sm text-mute">
          Masukkan PIN baru 4–6 angka. PIN lama langsung tidak berlaku di seluruh tablet.
        </p>
        <PinPad
          pin={pin}
          hideSubmit
          onChange={(v) => {
            setPin(v)
            setError(null)
          }}
          onSubmit={() => void handleSubmitPin()}
          disabled={busy}
          submitLabel={busy ? 'Menyimpan…' : 'Simpan PIN Baru'}
          error={error}
        />
      </div>
    </Modal>
  )
}

/* ------------------------------ Log aktivitas ------------------------------ */

function AuditLogPanel() {
  const logs = useAuditLogs()
  return (
    <div className="mx-auto max-w-4xl">
      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div>
            <h2 className="font-display text-2xl font-semibold">Catatan Aktivitas</h2>
            <p className="text-sm text-mute">
              Siapa mengubah apa dan kapan. Pelaku diambil dari sesi server, bukan dari ketikan klien.
            </p>
          </div>
          <span className="rounded-full bg-subtle px-3 py-1 text-xs font-bold tabular-nums text-ink">
            {logs.length} entri terbaru
          </span>
        </div>

        {logs.length === 0 ? (
          <p className="px-6 py-10 text-center text-base text-mute">Belum ada aktivitas yang tercatat.</p>
        ) : (
          <ul className="divide-y divide-line">
            {logs.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{l.summary}</p>
                  <p className="mt-0.5 text-xs text-mute">
                    Oleh <strong className="text-ink">{l.actorName || 'Sistem'}</strong>
                    {l.actorRole === 'registration' || l.actorRole === 'usher' || l.actorRole === 'customer_admin'
        ? ` (${roleLabel(l.actorRole)})`
        : ''}
                  </p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold tabular-nums text-mute">
                  <Clock size={13} aria-hidden />
                  {formatTime(l.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
