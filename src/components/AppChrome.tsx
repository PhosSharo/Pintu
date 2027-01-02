/**
 * Kerangka navigasi tablet.
 *
 * Keputusan desain (Milestone 4):
 * - Identitas acara punya ruangnya sendiri: rail di lanskap, header dua baris di
 *   potret. Nama acara tidak lagi berbagi satu baris sempit dengan tab, pencarian,
 *   status, dan tombol aksi — penyebab utama judul terpotong di versi lama.
 * - Lanskap: rail kiri yang bisa diringkas menjadi rel ikon; area kerja mendapat
 *   sisa lebar penuh. Potret: bar bawah besar, tanpa baris ganda.
 * - Perpindahan petugas cukup 1–2 ketukan (PIN), tanpa memutus pasangan tablet.
 * - Semua target sentuh >= 44px, teks Bahasa Indonesia, tanpa emoji.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowLeft,
  ArrowRightLeft,
  CalendarClock,
  ChevronRight,
  Command as CommandIcon,
  Delete,
  KeyRound,
  LayoutGrid,
  Lock,
  LogOut,
  Map as MapIcon,
  Maximize2,
  Minimize2,
  PanelLeftClose,
  PanelLeftOpen,
  ShieldCheck,
  Users,
  WifiOff,
  X,
} from 'lucide-react'
import { useIsLeadUsher, roleLabel, type Role } from '../lib/session'
import { useCan } from '../lib/permissions'
import { useConnection } from '../lib/connection'
import { formatDateShort, initials } from '../lib/format'
import { GateIcon, LeadUsherIcon, RoundTableIcon } from '../icons'
import BrandMark from './BrandMark'
import { ThemeToggleButton } from './ThemeToggle'

export type Tab = 'pintu' | 'tamu' | 'meja' | 'ringkasan' | 'denah' | 'rundown'

export interface NavSpec {
  id: Tab
  /** Label pendek untuk rail & bar bawah. */
  label: string
  /** Satu kalimat yang menjelaskan isi layar. */
  sub: string
  Icon: React.ComponentType<{ size?: number }>
}

export const NAV_SPECS: NavSpec[] = [
  {
    id: 'pintu',
    label: 'Pintu',
    sub: 'Sambut tamu, catat kehadiran, dan tambah walk-in',
    Icon: GateIcon,
  },
  {
    id: 'tamu',
    label: 'Tamu',
    sub: 'Daftar undangan, kategori, dan tempat duduk',
    Icon: Users,
  },
  {
    id: 'meja',
    label: 'Meja',
    sub: 'Daftar meja dan penempatan tamu manual',
    Icon: RoundTableIcon,
  },
  {
    id: 'ringkasan',
    label: 'Ringkasan',
    sub: 'Papan meja, area, dan direktori tamu',
    Icon: LayoutGrid,
  },
  {
    id: 'denah',
    label: 'Denah',
    sub: 'Tata letak ruangan dan kondisi kursi',
    Icon: MapIcon,
  },
  {
    id: 'rundown',
    label: 'Rundown',
    sub: 'Susunan acara, PIC, dan sesi berjalan',
    Icon: CalendarClock,
  },
]

/** Tab yang boleh dilihat peran aktif; izin tetap ditegakkan database. */
export function useVisibleTabs(): NavSpec[] {
  const canPintu = useCan('view_pintu')
  const canTamu = useCan('view_tamu')
  const canDenah = useCan('view_denah')
  const canMeja = useCan('view_meja')
  const canRundown = useCan('view_rundown')
  const canRingkasan = useCan('view_ringkasan')
  return useMemo(() => {
    const allowed: Record<Tab, boolean> = {
      pintu: canPintu,
      tamu: canTamu,
      denah: canDenah,
      meja: canMeja,
      rundown: canRundown,
      ringkasan: canRingkasan,
    }
    return NAV_SPECS.filter((t) => allowed[t.id])
  }, [canPintu, canTamu, canDenah, canMeja, canRundown, canRingkasan])
}

/* ------------------------------- Elemen kecil ------------------------------- */

/** Status koneksi yang jujur tetapi tidak berteriak. */
export function ConnectionChip({
  compact = false,
  size = 'sm',
}: {
  compact?: boolean
  size?: 'sm' | 'xs'
}) {
  const connection = useConnection()
  const offline = connection.network === 'offline' || connection.realtime === 'disconnected'
  const isXs = size === 'xs'
  const sizing = isXs ? 'gap-1 px-1.5 py-px text-[10px] leading-tight' : 'gap-1.5 px-2.5 py-1 text-xs'
  if (offline) {
    return (
      <span
        className={`inline-flex shrink-0 items-center rounded-full bg-warn-bg font-bold text-warn-text ${sizing}`}
        title="Editan dijeda sampai tablet tersambung kembali"
      >
        <WifiOff size={isXs ? 10 : 13} aria-hidden /> {compact ? 'Luring' : 'Tidak ada koneksi'}
      </span>
    )
  }
  const connecting = connection.realtime !== 'subscribed'
  return (
    <span
      className={`inline-flex shrink-0 items-center rounded-full font-semibold ${sizing} ${
        connecting ? 'bg-subtle text-mute' : 'bg-primary-bg text-primary-text'
      }`}
      title={connecting ? 'Menyambungkan ke server acara' : 'Tersambung ke server acara'}
    >
      <span
        className={`rounded-full ${isXs ? 'h-1 w-1' : 'h-1.5 w-1.5'} ${connecting ? 'bg-warn-text' : 'bg-primary-solid'}`}
        aria-hidden
      />
      {connecting ? 'Menyambung…' : compact ? 'Sinkron' : 'Tersambung'}
    </span>
  )
}

/** Avatar tekstual: inisial di dalam bulatan. Tanpa gambar, tanpa emoji. */
export function StaffAvatar({ name, size = 36 }: { name: string; size?: number }) {
  const text = initials(name) || '?'
  return (
    <span
      className="flex shrink-0 items-center justify-center rounded-full bg-primary-bg font-bold text-primary-text"
      style={{ width: size, height: size, fontSize: Math.round(size * 0.38) }}
      aria-hidden
    >
      {text}
    </span>
  )
}

/* --------------------------------- Rail ---------------------------------- */

export function EventRail({
  eventName,
  eventDate,
  tabs,
  activeTab,
  lockedTabs,
  hasLiveRundown,
  isFullScreen,
  onToggleFullScreen,
  staffName,
  role,
  onNavigate,
  onSwitchStaff,
  onOpenAdmin,
  canOpenAdmin,
}: {
  eventName: string
  eventDate?: string | null
  tabs: NavSpec[]
  activeTab: Tab
  lockedTabs?: ReadonlySet<Tab>
  hasLiveRundown?: boolean
  isFullScreen: boolean
  onToggleFullScreen: () => void
  staffName: string
  role: Role | null
  onNavigate: (tab: Tab) => void
  onSwitchStaff: () => void
  onOpenAdmin: () => void
  canOpenAdmin: boolean
}) {
  // Panel ringkas adalah keadaan bawaan di lanskap: area kerja mendapat lebar penuh.
  const [collapsed, setCollapsed] = useState(true)
  const isLeadUsher = useIsLeadUsher()

  return (
    <aside
      aria-label="Navigasi utama"
      className={`no-print hidden shrink-0 flex-col overflow-hidden border-r border-line bg-transparent transition-[width] duration-200 md:landscape:flex lg:flex ${
        collapsed ? 'w-[80px]' : 'md:landscape:w-[232px] lg:w-[272px]'
      }`}
      style={{ transitionTimingFunction: 'var(--ease-out)' }}
    >
      {/* Identitas acara — satu-satunya tempat nama acara tinggal di lanskap. */}
      <div className="shrink-0 px-3 pb-3 pt-[max(0.85rem,env(safe-area-inset-top))]">
        <div className={`flex items-start gap-2.5 ${collapsed ? 'justify-center' : ''}`}>
          <BrandMark size={44} decorative={!collapsed} />
          {!collapsed && (
            <div className="min-w-0 flex-1 pt-0.5">
              <p className="text-[11px] font-semibold text-mute">NERO · Acara aktif</p>
              <h1
                className="line-clamp-2 text-[15px] font-bold leading-snug text-ink"
                title={eventName}
                translate="no"
              >
                {eventName}
              </h1>
            </div>
          )}
        </div>
        {!collapsed && (
          <div className="mt-2.5 flex flex-wrap items-center gap-1.5">
            {eventDate ? (
              <span className="inline-flex items-center rounded-full bg-subtle px-2.5 py-1 text-[11px] font-semibold text-ink">
                {formatDateShort(eventDate)}
              </span>
            ) : (
              <span className="inline-flex items-center rounded-full bg-warn-bg px-2.5 py-1 text-[11px] font-semibold text-warn-text">
                Tanggal belum diisi
              </span>
            )}
            <ConnectionChip compact />
          </div>
        )}
      </div>

      <div className="mx-3 h-px shrink-0 bg-line" />

      {/* Daftar layar sesuai urutan kerja di lapangan. */}
      <nav className="min-h-0 flex-1 overflow-y-auto px-2 py-2 [overscroll-behavior:contain]">
        <div className="space-y-1">
          {tabs.map(({ id, label, Icon }) => {
            const isCurrent = activeTab === id
            const isLocked = lockedTabs?.has(id) ?? false
            return (
              <button
                key={id}
                type="button"
                onClick={() => onNavigate(id)}
                aria-current={isCurrent ? 'page' : undefined}
                title={collapsed ? (isLocked ? `${label} (Terkunci)` : label) : undefined}
                className={`relative flex min-h-[48px] w-full select-none items-center gap-3 rounded-xl px-2.5 text-left text-sm font-semibold transition-[background-color,color,transform] active:scale-[0.985] ${
                  isCurrent
                    ? 'bg-surface text-primary-text shadow-soft'
                    : isLocked
                      ? 'text-mute/70 hover:bg-subtle hover:text-ink'
                      : 'text-mute hover:bg-subtle hover:text-ink'
                } ${collapsed ? 'justify-center px-0' : ''}`}
              >
                {isCurrent && !collapsed && (
                  <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-primary-solid" />
                )}
                <Icon size={19} />
                {!collapsed && <span className="min-w-0 flex-1 truncate">{label}</span>}
                {isLocked ? (
                  <Lock
                    size={12}
                    className={collapsed ? 'absolute right-2 top-2 text-mute' : 'shrink-0 text-mute'}
                    aria-label="Modul terkunci"
                  />
                ) : id === 'rundown' && hasLiveRundown ? (
                  <span
                    className="h-2 w-2 shrink-0 rounded-full bg-primary-solid"
                    title="Ada sesi acara sedang berlangsung"
                    aria-label="Ada sesi acara sedang berlangsung"
                  />
                ) : null}
              </button>
            )
          })}
        </div>
      </nav>

      {/* Kaki rail: petugas aktif, layar penuh, lalu panel admin selalu terlihat. */}
      <div className="shrink-0 space-y-2 border-t border-line p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
        <button
          type="button"
          onClick={onSwitchStaff}
          title="Ganti petugas dengan PIN"
          className={`flex min-h-[56px] w-full items-center gap-2.5 rounded-2xl border border-line bg-surface px-2.5 text-left transition-[background-color,transform] hover:bg-subtle active:scale-[0.985] ${
            collapsed ? 'justify-center px-0' : ''
          }`}
        >
          <StaffAvatar name={staffName} />
          {!collapsed && (
            <>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm font-bold text-ink">{staffName}</span>
                <span className="flex items-center gap-1 truncate text-[11px] font-semibold text-primary-text">
                  {role ? (isLeadUsher && role === 'usher' ? 'Usher Utama' : roleLabel(role)) : 'Petugas'}
                  {isLeadUsher && role === 'usher' && <LeadUsherIcon size={12} />}
                </span>
              </span>
              <span className="shrink-0 rounded-lg bg-primary-bg px-2 py-1 text-[11px] font-bold text-primary-text">
                Ganti
              </span>
            </>
          )}
        </button>

        <button
          type="button"
          onClick={onToggleFullScreen}
          aria-pressed={isFullScreen}
          aria-label={isFullScreen ? 'Keluar layar penuh' : 'Layar penuh'}
          title={isFullScreen ? 'Keluar layar penuh' : 'Layar penuh'}
          className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-2.5 text-xs font-semibold text-ink transition-colors hover:bg-subtle ${
            collapsed ? 'justify-center px-0' : ''
          }`}
        >
          {isFullScreen ? <Minimize2 size={17} aria-hidden /> : <Maximize2 size={17} aria-hidden />}
          {!collapsed && <span className="flex-1 text-left">{isFullScreen ? 'Keluar layar penuh' : 'Layar penuh'}</span>}
        </button>

        <ThemeToggleButton variant="rail" collapsed={collapsed} />

        <button
          type="button"
          onClick={onOpenAdmin}
          title="Panel Admin"
          aria-label="Panel Admin"
          className={`flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-2.5 text-xs font-semibold text-mute transition-colors hover:bg-subtle hover:text-ink ${
            collapsed ? 'justify-center px-0' : ''
          }`}
        >
          <ShieldCheck size={17} aria-hidden />
          {!collapsed && (
            <>
              <span className="flex-1 text-left">Panel Admin</span>
              {canOpenAdmin ? <ChevronRight size={14} aria-hidden /> : <KeyRound size={13} aria-hidden />}
            </>
          )}
        </button>

        <button
          type="button"
          onClick={() => setCollapsed((v) => !v)}
          aria-label={collapsed ? 'Lebarkan panel navigasi' : 'Ringkas panel navigasi'}
          title={collapsed ? 'Lebarkan panel navigasi' : 'Ringkas panel navigasi'}
          className={`flex min-h-[40px] w-full items-center gap-2.5 rounded-xl px-2.5 text-[11px] font-semibold text-mute transition-colors hover:bg-subtle hover:text-ink ${
            collapsed ? 'justify-center px-0' : ''
          }`}
        >
          {collapsed ? <PanelLeftOpen size={16} aria-hidden /> : <PanelLeftClose size={16} aria-hidden />}
          {!collapsed && <span className="flex-1 text-left">Ringkas panel</span>}
        </button>
      </div>
    </aside>
  )
}

/* ------------------------------ Bar bawah ------------------------------ */

export function BottomNav({
  tabs,
  activeTab,
  lockedTabs,
  hasLiveRundown,
  onNavigate,
}: {
  tabs: NavSpec[]
  activeTab: Tab
  lockedTabs?: ReadonlySet<Tab>
  hasLiveRundown?: boolean
  onNavigate: (tab: Tab) => void
}) {
  return (
    <nav
      aria-label="Navigasi utama"
      className="no-print chrome-glass flex shrink-0 items-stretch gap-0.5 overflow-x-auto border-t border-line px-1.5 pb-[max(0.4rem,env(safe-area-inset-bottom))] pt-1.5 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden md:landscape:hidden lg:hidden"
    >
      {tabs.map(({ id, label, Icon }) => {
        const isCurrent = activeTab === id
        const isLocked = lockedTabs?.has(id) ?? false
        return (
          <button
            key={id}
            type="button"
            onClick={() => onNavigate(id)}
            aria-current={isCurrent ? 'page' : undefined}
            className={`relative flex min-h-[52px] min-w-[4.25rem] flex-1 select-none flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-semibold transition-[background-color,color] active:scale-[0.97] ${
              isCurrent
                ? 'bg-primary-bg text-primary-text'
                : isLocked
                  ? 'text-mute/70 hover:bg-subtle hover:text-ink'
                  : 'text-mute hover:bg-subtle hover:text-ink'
            }`}
          >
            <Icon size={21} />
            <span className="max-w-full truncate">{label}</span>
            {isLocked ? (
              <Lock size={11} className="absolute right-2.5 top-1.5 text-mute" aria-hidden />
            ) : id === 'rundown' && hasLiveRundown ? (
              <span
                className="absolute right-3 top-2 h-1.5 w-1.5 rounded-full bg-primary-solid"
                aria-label="Ada sesi acara sedang berlangsung"
              />
            ) : null}
          </button>
        )
      })}
    </nav>
  )
}

/* ---------------------------- Lembar bawah umum ---------------------------- */

/**
 * Lembar bawah: dipakai untuk penggantian petugas, perintah cepat, dan gerbang
 * admin. Menutup lewat tombol, latar gelap, atau Escape. Fokus dipindah ke panel
 * agar papan ketik fisik tidak mengetik ke layar di belakangnya.
 */
export function BottomSheet({
  open,
  title,
  hint,
  onClose,
  children,
  footer,
  hideHeader = false,
}: {
  open: boolean
  title: string
  hint?: string
  onClose: () => void
  children: React.ReactNode
  /** Footer tetap di bagian bawah sheet agar tombol aksi utama selalu terjangkau di tablet. */
  footer?: React.ReactNode
  hideHeader?: boolean
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    const root = panelRef.current
    if (root && !root.contains(document.activeElement)) root.focus()
    return () => window.removeEventListener('keydown', onKey)
  }, [open])

  if (!open) return null

  return (
    <div className="no-print fixed inset-0 z-[70] flex items-end justify-center sm:items-center sm:p-4">
      <div className="sheet-backdrop absolute inset-0 bg-[var(--scrim-backdrop)]" onClick={onClose} aria-hidden />
      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="sheet-panel relative flex max-h-[90dvh] w-full flex-col overflow-hidden rounded-t-3xl border border-line bg-surface shadow-soft outline-none sm:max-w-lg sm:rounded-3xl"
      >
        {!hideHeader && (
          <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 pb-3 pt-4">
            <div className="min-w-0">
              <h2 className="font-display text-xl font-semibold leading-tight text-ink">{title}</h2>
              {hint && <p className="mt-0.5 text-sm text-mute">{hint}</p>}
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Tutup"
              className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-mute transition-[background-color,color,transform] hover:bg-subtle hover:text-ink active:scale-95"
            >
              <X size={19} aria-hidden />
            </button>
          </div>
        )}
        <div
          className={`min-h-0 flex-1 overflow-y-auto px-5 pt-4 [overscroll-behavior:contain] ${
            footer ? 'pb-4' : 'pb-[max(1rem,env(safe-area-inset-bottom))]'
          }`}
        >
          {children}
        </div>
        {footer && (
          <div className="shrink-0 border-t border-line bg-surface px-5 pb-[max(0.875rem,env(safe-area-inset-bottom))] pt-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}

/* --------------------------- Perintah cepat --------------------------- */

export interface CommandItem {
  id: string
  label: string
  hint?: string
  Icon: React.ComponentType<{ size?: number }>
  run: () => void
}

export function CommandSheet({
  open,
  onClose,
  tabs,
  activeTab,
  onNavigate,
  extra,
}: {
  open: boolean
  onClose: () => void
  tabs: NavSpec[]
  activeTab: Tab
  onNavigate: (tab: Tab) => void
  extra: CommandItem[]
}) {
  const [query, setQuery] = useState('')
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (open) {
      setQuery('')
      window.setTimeout(() => inputRef.current?.focus(), 60)
    }
  }, [open])

  const items = useMemo<CommandItem[]>(
    () => [
      ...tabs.map((t) => ({
        id: `nav:${t.id}`,
        label: t.label,
        hint: t.sub,
        Icon: t.Icon,
        run: () => onNavigate(t.id),
      })),
      ...extra,
    ],
    [tabs, extra, onNavigate],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return items
    return items.filter((i) => `${i.label} ${i.hint ?? ''}`.toLowerCase().includes(q))
  }, [items, query])

  return (
    <BottomSheet open={open} onClose={onClose} title="Perintah cepat" hint="Pindah layar tanpa mencari tombol.">
      <div className="relative mb-3">
        <CommandIcon
          size={17}
          className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
          aria-hidden
        />
        <input
          ref={inputRef}
          type="search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="Ketik nama layar atau tindakan…"
          aria-label="Cari perintah"
          autoComplete="off"
          className="field !pl-11 [&::-webkit-search-cancel-button]:hidden"
        />
      </div>
      <ul className="space-y-1">
        {filtered.map((item) => {
          const active = item.id === `nav:${activeTab}`
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => {
                  item.run()
                  onClose()
                }}
                className={`flex min-h-[56px] w-full items-center gap-3 rounded-xl px-3 text-left transition-colors ${
                  active ? 'bg-primary-bg text-primary-text' : 'text-ink hover:bg-subtle'
                }`}
              >
                <item.Icon size={19} />
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-base font-semibold">{item.label}</span>
                  {item.hint && <span className="block truncate text-xs text-mute">{item.hint}</span>}
                </span>
                {active && <span className="shrink-0 text-xs font-bold text-primary-text">Aktif</span>}
              </button>
            </li>
          )
        })}
        {filtered.length === 0 && (
          <li className="rounded-xl border border-dashed border-line px-4 py-6 text-center text-sm text-mute">
            Tidak ada perintah yang cocok.
          </li>
        )}
      </ul>
    </BottomSheet>
  )
}

/* ------------------------- Ganti petugas (PIN) ------------------------- */

export interface SwitchableStaff {
  id: string
  name: string
  role: Extract<Role, 'registration' | 'usher'>
}

/**
 * Ganti petugas dalam 1–2 ketukan: pilih peran (peran berjalan sudah terpilih)
 * lalu masukkan PIN. Tablet tetap terpasang ke acara; setiap catatan tetap
 * tercatat atas nama staf yang PIN-nya dipakai.
 */
export function StaffSwitcherSheet({
  open,
  onClose,
  currentName,
  currentRole,
  staff,
  staffCounts,
  eventName,
  eventCode,
  canLock = true,
  onLogin,
  onLock,
  onSwitchEvent,
  onAdminEntry,
}: {
  open: boolean
  onClose: () => void
  currentName: string
  currentRole: Role | null
  staff: SwitchableStaff[]
  staffCounts?: { registration: number; usher: number } | null
  eventName: string
  eventCode?: string | null
  canLock?: boolean
  onLogin: (
    role: Extract<Role, 'registration' | 'usher'>,
    pin: string,
  ) => Promise<{ ok: boolean; message?: string; lockedForSeconds?: number }>
  onLock: () => void
  onSwitchEvent?: () => void
  onAdminEntry?: () => void
}) {
  const [role, setRole] = useState<Extract<Role, 'registration' | 'usher'>>('registration')
  const [pin, setPin] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [lockSeconds, setLockSeconds] = useState(0)
  const [mode, setMode] = useState<'pilih' | 'pin'>('pilih')

  const regCount = useMemo(() => {
    const people = staff.filter((s) => s.role === 'registration').length
    return people > 0 ? people : staffCounts ? staffCounts.registration : null
  }, [staff, staffCounts])

  const usherCount = useMemo(() => {
    const people = staff.filter((s) => s.role === 'usher').length
    return people > 0 ? people : staffCounts ? staffCounts.usher : null
  }, [staff, staffCounts])

  const countForRole = (r: Extract<Role, 'registration' | 'usher'>) =>
    r === 'registration' ? regCount : usherCount

  // Peran default mengikuti petugas yang sedang bertugas bila tersedia; bila
  // peran itu belum punya petugas, alihkan ke peran lain yang punya petugas.
  useEffect(() => {
    if (!open) return
    setMode('pilih')
    setPin('')
    setError(null)
    setLockSeconds(0)
    setBusy(false)
    const preferred: Extract<Role, 'registration' | 'usher'> =
      currentRole === 'usher' ? 'usher' : 'registration'
    const other: Extract<Role, 'registration' | 'usher'> =
      preferred === 'usher' ? 'registration' : 'usher'
    const prefCount = preferred === 'registration' ? regCount : usherCount
    const otherCount = other === 'registration' ? regCount : usherCount
    if (prefCount === 0 && otherCount !== null && otherCount > 0) {
      setRole(other)
    } else {
      setRole(preferred)
    }
  }, [open, currentRole, regCount, usherCount])

  const selectedCount = countForRole(role)
  const bothRolesEmpty = regCount === 0 && usherCount === 0
  const showAdminEntry = Boolean(onAdminEntry && currentRole !== 'customer_admin')

  useEffect(() => {
    if (lockSeconds <= 0) return
    const id = window.setTimeout(() => setLockSeconds((s) => Math.max(0, s - 1)), 1000)
    return () => window.clearTimeout(id)
  }, [lockSeconds])

  const staffForRole = useMemo(() => staff.filter((s) => s.role === role), [staff, role])

  const submit = useCallback(async () => {
    if (busy || pin.length < 4 || lockSeconds > 0) return
    setBusy(true)
    setError(null)
    const res = await onLogin(role, pin)
    setBusy(false)
    if (!res.ok) {
      setError(res.message ?? 'PIN tidak diterima.')
      setPin('')
      if (res.lockedForSeconds) setLockSeconds(res.lockedForSeconds)
      return
    }
    onClose()
  }, [busy, pin, lockSeconds, onLogin, role, onClose])

  // Papan angka fisik (numpad / pemindai keyboard-wedge) tetap bekerja di sini.
  useEffect(() => {
    if (!open || mode !== 'pin') return
    const onKey = (e: KeyboardEvent) => {
      const tag = (e.target as HTMLElement | null)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
      if (/^\d$/.test(e.key)) {
        e.preventDefault()
        setPin((p) => (p.length < 6 ? p + e.key : p))
        setError(null)
      } else if (e.key === 'Backspace') {
        e.preventDefault()
        setPin((p) => p.slice(0, -1))
      } else if (e.key === 'Enter') {
        e.preventDefault()
        void submit()
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, mode, submit])

  const sheetFooter =
    mode === 'pilih' ? (
      <div className="space-y-2.5">
        {!bothRolesEmpty && (
          <button
            type="button"
            disabled={selectedCount === 0}
            onClick={() => setMode('pin')}
            className="btn-primary w-full !min-h-[52px]"
          >
            <KeyRound size={19} aria-hidden /> Masukkan PIN {roleLabel(role)}
          </button>
        )}
        {showAdminEntry && (
          <div className="flex justify-end">
            <button
              type="button"
              onClick={onAdminEntry}
              className="rounded-lg px-2 py-1 text-xs font-semibold text-mute underline underline-offset-2 transition-colors hover:text-ink"
            >
              Masuk Admin
            </button>
          </div>
        )}
      </div>
    ) : (
      <div className="space-y-2">
        <button
          type="button"
          disabled={busy || lockSeconds > 0 || pin.length < 4}
          onClick={() => void submit()}
          className="btn-primary w-full !min-h-[52px]"
        >
          {busy ? 'Memeriksa PIN…' : `Masuk sebagai ${roleLabel(role)}`}
        </button>
        <p className="text-center text-[11px] text-mute">
          Semua catatan kehadiran tetap tersimpan atas nama petugas yang PIN-nya dipakai.
        </p>
      </div>
    )

  return (
    <BottomSheet
      open={open}
      onClose={onClose}
      title="Ganti petugas"
      hint={mode === 'pilih' ? 'Tablet tetap terpasang ke acara ini.' : 'Masukkan PIN 4–6 angka milik Anda.'}
      footer={sheetFooter}
    >
      <div className="mb-4 rounded-2xl border border-line bg-canvas px-3.5 py-3">
        <div className="flex items-center gap-3">
          <StaffAvatar name={currentName} size={40} />
          <div className="min-w-0 flex-1">
            <p className="text-[11px] font-semibold text-mute">Sedang bertugas</p>
            <p className="truncate text-base font-bold text-ink">{currentName}</p>
            <p className="truncate text-xs font-semibold text-primary-text">
              {currentRole ? roleLabel(currentRole) : 'Petugas'}
            </p>
          </div>
          {canLock && (
            <button
              type="button"
              onClick={() => {
                onLock()
                onClose()
              }}
              className="btn-soft !min-h-[42px] shrink-0 !px-3 text-xs"
            >
              <LogOut size={15} aria-hidden /> Kunci
            </button>
          )}
        </div>

        <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 border-t border-line/80 pt-2.5">
          <div className="flex min-w-0 flex-1 items-center gap-2">
            {eventCode && (
              <span
                className="inline-flex shrink-0 items-center rounded-md border border-line bg-surface px-2 py-0.5 font-mono text-[11px] font-bold tracking-[0.12em] text-ink tabular-nums"
                translate="no"
              >
                {eventCode}
              </span>
            )}
            <span className="min-w-0 truncate text-xs font-semibold text-mute" translate="no">
              {eventName}
            </span>
          </div>
          {onSwitchEvent && (
            <button
              type="button"
              onClick={() => {
                onClose()
                onSwitchEvent()
              }}
              className="btn-soft !min-h-[38px] shrink-0 !px-2.5 text-xs"
            >
              <ArrowRightLeft size={14} aria-hidden /> Ganti Acara
            </button>
          )}
        </div>
      </div>

      {mode === 'pilih' ? (
        <>
          <p className="mb-2 text-sm font-semibold text-ink">Peran petugas berikutnya</p>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                { id: 'registration', label: 'Meja Registrasi', hint: 'Pintu, tamu, rundown', Icon: GateIcon },
                { id: 'usher', label: 'Usher', hint: 'Denah, kursi, meja', Icon: MapIcon },
              ] as const
            ).map((opt) => {
              const count = countForRole(opt.id)
              const empty = count === 0
              const active = role === opt.id && !empty
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={empty}
                  aria-pressed={active}
                  onClick={() => setRole(opt.id)}
                  className={`flex min-h-[88px] select-none flex-col items-start justify-center gap-1 rounded-2xl border-2 px-3.5 text-left transition-[background-color,border-color,transform] active:scale-[0.98] disabled:cursor-not-allowed disabled:opacity-55 disabled:active:scale-100 ${
                    active ? 'border-primary-solid bg-primary-bg' : 'border-line bg-surface hover:bg-subtle'
                  }`}
                >
                  <span
                    className={`flex items-center gap-1.5 text-sm font-bold ${active ? 'text-primary-text' : 'text-ink'}`}
                  >
                    <opt.Icon size={16} /> {opt.label}
                  </span>
                  <span className="text-[11px] font-medium text-mute">{opt.hint}</span>
                  <span className="text-[11px] font-semibold text-mute">
                    {count !== null
                      ? count > 0
                        ? `${count} petugas terdaftar`
                        : 'Belum ada petugas'
                      : 'Masukkan PIN Anda'}
                  </span>
                </button>
              )
            })}
          </div>

          {bothRolesEmpty ? (
            <div className="mt-4 rounded-xl border border-line bg-canvas px-4 py-3 text-center">
              <p className="text-xs font-medium leading-relaxed text-mute">
                Belum ada petugas terdaftar untuk acara ini.
                {currentRole === 'customer_admin'
                  ? ' Tambahkan petugas di Panel Admin pada tab Staf & PIN.'
                  : ' Hubungi Admin untuk menambahkan petugas.'}
              </p>
            </div>
          ) : (
            <>
              {staffForRole.length > 0 && (
                <div className="mt-4">
                  <p className="mb-1.5 text-[11px] font-semibold text-mute">
                    Petugas {roleLabel(role)} di acara ini
                  </p>
                  <ul className="space-y-1">
                    {staffForRole.map((s) => (
                      <li
                        key={s.id}
                        className="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2"
                      >
                        <StaffAvatar name={s.name} size={28} />
                        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{s.name}</span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}
            </>
          )}
        </>
      ) : (
        <PinPanel
          pin={pin}
          role={role}
          error={lockSeconds > 0 ? `Terlalu banyak percobaan. Coba lagi dalam ${lockSeconds} detik.` : error}
          disabled={busy || lockSeconds > 0}
          onBack={() => {
            setMode('pilih')
            setPin('')
            setError(null)
          }}
          onChange={(next) => {
            setPin(next)
            setError(null)
          }}
        />
      )}
    </BottomSheet>
  )
}

/** Papan angka besar khusus penggantian petugas (target sentuh 54–58px). */
function PinPanel({
  pin,
  role,
  error,
  disabled,
  onBack,
  onChange,
}: {
  pin: string
  role: Extract<Role, 'registration' | 'usher'>
  error: string | null
  disabled: boolean
  onBack: () => void
  onChange: (next: string) => void
}) {
  const press = (d: string) => {
    if (disabled || pin.length >= 6) return
    onChange(pin + d)
  }
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between gap-2">
        <button type="button" onClick={onBack} className="btn-ghost !min-h-[44px] !px-2.5 text-xs">
          <ArrowLeft size={16} aria-hidden /> Ganti peran
        </button>
        <span className="rounded-full bg-subtle px-2.5 py-1 text-xs font-bold text-ink">{roleLabel(role)}</span>
      </div>

      <div
        className="flex items-center justify-center gap-2.5 py-1"
        role="status"
        aria-label={`PIN terisi ${pin.length} angka`}
      >
        {Array.from({ length: 6 }, (_, i) => {
          const filled = i < pin.length
          const optional = i >= 4
          return (
            <span
              key={i}
              className={`flex h-10 w-10 items-center justify-center rounded-xl border-2 transition-colors ${
                filled
                  ? 'border-primary-solid bg-primary-solid'
                  : optional
                    ? 'border-dashed border-line bg-canvas'
                    : 'border-line bg-surface'
              }`}
            >
              {filled && <span className="h-2.5 w-2.5 rounded-full bg-white" />}
            </span>
          )
        })}
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-center text-sm font-semibold text-warn-text">
          {error}
        </p>
      )}

      <div className="grid grid-cols-3 gap-2" role="group" aria-label="Papan tombol PIN">
        {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
          <button
            key={d}
            type="button"
            disabled={disabled}
            onClick={() => press(d)}
            className="flex min-h-[54px] select-none items-center justify-center rounded-2xl border border-line bg-surface font-display text-2xl font-semibold tabular-nums text-ink transition-[transform,background-color] duration-100 hover:bg-subtle active:scale-[0.96] disabled:opacity-40 sm:min-h-[58px] [touch-action:manipulation]"
          >
            {d}
          </button>
        ))}
        <button
          type="button"
          disabled={disabled || pin.length === 0}
          onClick={() => onChange('')}
          className="flex min-h-[54px] select-none items-center justify-center rounded-2xl border border-line bg-subtle text-xs font-bold text-mute transition-transform active:scale-[0.96] disabled:opacity-35 sm:min-h-[58px]"
        >
          Ulangi
        </button>
        <button
          type="button"
          disabled={disabled}
          onClick={() => press('0')}
          className="flex min-h-[54px] select-none items-center justify-center rounded-2xl border border-line bg-surface font-display text-2xl font-semibold tabular-nums text-ink transition-[transform,background-color] duration-100 hover:bg-subtle active:scale-[0.96] disabled:opacity-40 sm:min-h-[58px] [touch-action:manipulation]"
        >
          0
        </button>
        <button
          type="button"
          disabled={disabled || pin.length === 0}
          onClick={() => onChange(pin.slice(0, -1))}
          aria-label="Hapus satu angka"
          className="flex min-h-[54px] select-none items-center justify-center rounded-2xl border border-line bg-subtle text-ink transition-[transform,background-color] duration-100 hover:bg-line/50 active:scale-[0.96] disabled:opacity-35 sm:min-h-[58px]"
        >
          <Delete size={22} aria-hidden />
        </button>
      </div>
    </div>
  )
}

/** Tombol petugas di header potret: ketuk = ganti petugas. */
export function StaffButton({
  name,
  role,
  onClick,
}: {
  name: string
  role: Role | null
  onClick: () => void
}) {
  const isLeadUsher = useIsLeadUsher()
  const shownRole = isLeadUsher && role === 'usher' ? 'Usher Utama' : role ? roleLabel(role) : 'Petugas'
  return (
    <button
      type="button"
      onClick={onClick}
      title="Ganti petugas"
      aria-label={`Ganti petugas — sekarang ${name}, ${shownRole}`}
      className="flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl border border-line bg-surface pl-1 pr-2.5 transition-[background-color,transform] hover:bg-subtle active:scale-95"
    >
      <StaffAvatar name={name} size={32} />
      <span className="hidden min-w-0 text-left sm:block">
        <span className="block max-w-[7.5rem] truncate text-xs font-bold leading-tight text-ink">{name}</span>
        <span className="block max-w-[7.5rem] truncate text-[10px] font-semibold text-primary-text">{shownRole}</span>
      </span>
    </button>
  )
}

/** Tombol layar penuh untuk header potret. */
export function FullScreenButton({
  isFullScreen,
  onToggle,
}: {
  isFullScreen: boolean
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      aria-pressed={isFullScreen}
      aria-label={isFullScreen ? 'Keluar dari mode layar penuh' : 'Buka mode layar penuh'}
      title={isFullScreen ? 'Keluar dari mode layar penuh' : 'Layar penuh tanpa panel navigasi'}
      className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink transition-[background-color,transform] hover:bg-subtle active:scale-95"
    >
      {isFullScreen ? <Minimize2 size={18} aria-hidden /> : <Maximize2 size={18} aria-hidden />}
    </button>
  )
}
