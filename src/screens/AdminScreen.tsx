/**
 * Shell Panel Admin NERO yang ramping dan modular.
 *
 * 8 seksi terfokus di sidebar:
 * 1. Acara            -> Kelola acara, Identitas acara, & Akses Portal Pengantin
 * 2. Kru              -> Akses Kru Hari-H, PIN Admin, Tambah/Daftar Staf, Tangga Peran, & Pengaturan Tambahan
 * 3. Daftar Tamu      -> Tabel Tamu & Ekspor (Notion) + Pengajuan Tamu dari Pengantin (+ lencana live)
 * 4. Moderasi         -> Antrean 2-langkah Foto Album & Ucapan / Wish (+ lencana live)
 * 5. Studio Undangan  -> Katalog tema & editor kanvas penuh layar (edge-to-edge workbench)
 * 6. Undangan & WA    -> Template WA, Kuota Blast WA, Status Undangan & Cetak Kartu QR
 * 7. Album & Layar TV -> Album Acara, Latar Layar Sapa TV, 1-ketuk TV & Proyektor
 * 8. Akun & Tampilan  -> Akun Login Nomor HP & Tema (Terang | Gelap)
 *
 * Footer sidebar bersih: HANYA `← Ke Layar Petugas` dan `Keluar dari akun`.
 */
import { useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Building2,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  LogOut,
  Menu,
  MessageSquareText,
  Monitor,
  Palette,
  ShieldCheck,
  Sparkles,
  Table2,
  UserCircle2,
  Users,
  X,
} from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useEvent, useEventId } from '../data/repository'
import { useEventRealtime } from '../data/realtime'
import { accountLabel, useAuth } from '../lib/session'
import { signOutToFrontDoor } from '../lib/eventPass'
import { useAdminEvents } from '../lib/adminEvents'
import { formatDate } from '../lib/guests'
import { LoadingBlock } from '../components/ui'
import AdminEventCrewSection from '../features/admin/AdminEventCrewSection'
import AdminCrewSection from '../features/admin/AdminCrewSection'
import AdminGuestsTabSection from '../features/admin/AdminGuestsTabSection'
import AdminModerationSection from '../features/admin/AdminModerationSection'
import AdminStudioSection from '../features/admin/AdminStudioSection'
import AdminInvitationWaSection from '../features/admin/AdminInvitationWaSection'
import AdminDisplayAlbumSection from '../features/admin/AdminDisplayAlbumSection'
import AdminAccountSection from '../features/admin/AdminAccountSection'
import { useModerationPendingCounts } from '../features/admin/useModerationBadge'

type AdminSectionId =
  | 'acara'
  | 'kru'
  | 'tamu'
  | 'moderasi'
  | 'studio'
  | 'undangan'
  | 'layar'
  | 'akun'

const ADMIN_SECTIONS: {
  id: AdminSectionId
  label: string
  hint: string
  Icon: React.ComponentType<{ size?: number }>
}[] = [
  { id: 'acara', label: 'Acara', hint: 'Kelola acara, identitas & pengantin', Icon: Building2 },
  { id: 'kru', label: 'Kru', hint: 'Akses kru, PIN, staf & tambahan', Icon: Users },
  { id: 'tamu', label: 'Daftar Tamu', hint: 'Tabel tamu, ekspor & pengajuan', Icon: Table2 },
  { id: 'moderasi', label: 'Moderasi', hint: 'Foto album & ucapan tamu', Icon: Sparkles },
  { id: 'studio', label: 'Studio Undangan', hint: 'Katalog tema & editor kanvas', Icon: Palette },
  { id: 'undangan', label: 'Undangan & WA', hint: 'Template WA, kuota & kartu QR', Icon: MessageSquareText },
  { id: 'layar', label: 'Album & Layar TV', hint: 'Album, latar TV & proyektor', Icon: Monitor },
  { id: 'akun', label: 'Akun & Tampilan', hint: 'Login nomor HP & tema', Icon: UserCircle2 },
]

export default function AdminScreen() {
  const { session, claims, ready } = useAuth()
  const event = useEvent()
  const eventId = useEventId()
  const queryClient = useQueryClient()
  const adminEvents = useAdminEvents()

  const [section, setSection] = useState<AdminSectionId>('acara')
  const [drawerOpen, setDrawerOpen] = useState(false)
  // Bilah samping ringkas khusus saat Studio Undangan aktif (laptop 1280–1366px): ikon saja,
  // dengan 1 klik untuk membuka label penuh kembali.
  const [railExpanded, setRailExpanded] = useState(false)
  const isStudio = section === 'studio'
  const railCollapsed = isStudio && !railExpanded

  // Setiap masuk ke Studio Undangan, bilah samping kembali ringkas otomatis.
  useEffect(() => {
    if (isStudio) setRailExpanded(false)
  }, [isStudio])

  // Langganan Realtime untuk potret acara (staf, kategori, identitas acara, dsb.)
  useEventRealtime(eventId, queryClient)

  // Lencana jumlah antrean moderasi tertunda (live via Realtime di semua seksi)
  const moderationBadge = useModerationPendingCounts(eventId)

  useEffect(() => {
    if (!drawerOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen])

  const goToStaffScreen = () => {
    location.hash = '/pintu'
  }

  const leaveAdmin = async () => {
    await signOutToFrontDoor(queryClient)
  }

  const handleSelectSection = (next: AdminSectionId) => {
    setSection(next)
    setDrawerOpen(false)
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

  const activeEventName =
    event?.name ??
    adminEvents.events.find((e) => e.id === adminEvents.selectedEventId)?.name ??
    'Belum ada acara'

  const activeMeta = ADMIN_SECTIONS.find((s) => s.id === section) ?? ADMIN_SECTIONS[0]

  const badgeCountFor = (id: AdminSectionId): number => {
    if (id === 'tamu') return moderationBadge.pendingMerges
    if (id === 'moderasi') return moderationBadge.pendingModerationTotal
    return 0
  }

  const renderSidebarNav = (collapsed = railCollapsed) => (
    <nav
      aria-label="Bagian Panel Admin"
      className={`min-h-0 flex-1 space-y-1 overflow-y-auto py-3 [overscroll-behavior:contain] ${
        collapsed ? 'px-2' : 'px-2'
      }`}
    >
      {ADMIN_SECTIONS.map((item) => {
        const isCurrent = section === item.id
        const badgeCount = badgeCountFor(item.id)
        const showBadge = badgeCount > 0
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => handleSelectSection(item.id)}
            aria-current={isCurrent ? 'page' : undefined}
            aria-label={collapsed ? `${item.label}: ${item.hint}` : undefined}
            title={collapsed ? `${item.label} — ${item.hint}` : undefined}
            className={`relative flex w-full items-center rounded-xl text-left transition-[transform,background-color,color] duration-150 active:scale-[0.985] ${
              collapsed
                ? 'min-h-[46px] justify-center px-0'
                : 'min-h-[52px] gap-3 px-2.5'
            } ${
              isCurrent
                ? 'bg-surface text-primary-text shadow-soft'
                : 'text-mute hover:bg-subtle hover:text-ink'
            }`}
          >
            {isCurrent && (
              <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-primary-solid" />
            )}
            <span className="relative flex shrink-0 items-center justify-center">
              <item.Icon size={collapsed ? 20 : 19} />
              {collapsed && showBadge && (
                <span
                  aria-hidden
                  className="absolute -right-1.5 -top-1.5 h-2 w-2 rounded-full bg-warn-text ring-2 ring-surface"
                />
              )}
            </span>
            {!collapsed && (
              <span className="min-w-0 flex-1">
                <span className="flex items-center justify-between gap-2">
                  <span className="truncate text-sm font-semibold">{item.label}</span>
                  {showBadge && (
                    <span
                      className="inline-flex min-w-[22px] shrink-0 items-center justify-center rounded-full bg-warn-bg px-1.5 py-0.5 text-[11px] font-bold tabular-nums leading-none text-warn-text"
                      aria-label={`${badgeCount} menunggu konfirmasi`}
                    >
                      {badgeCount > 99 ? '99+' : badgeCount}
                    </span>
                  )}
                </span>
                <span className="block truncate text-[11px] font-medium text-mute">{item.hint}</span>
              </span>
            )}
          </button>
        )
      })}
    </nav>
  )

  const renderSidebarFooter = (collapsed = railCollapsed) => (
    <div
      className={`shrink-0 space-y-1.5 border-t border-line pb-[max(0.625rem,env(safe-area-inset-bottom))] ${
        collapsed ? 'p-2' : 'p-2.5'
      }`}
    >
      <button
        type="button"
        onClick={goToStaffScreen}
        aria-label={collapsed ? 'Ke Layar Petugas' : undefined}
        title={collapsed ? 'Ke Layar Petugas' : undefined}
        className={`flex w-full items-center rounded-xl bg-primary-bg text-primary-text transition-transform duration-150 active:scale-[0.985] ${
          collapsed
            ? 'min-h-[46px] justify-center px-0'
            : 'min-h-[48px] gap-2.5 px-2.5 text-sm font-bold'
        }`}
      >
        <ArrowLeft size={18} aria-hidden />
        {!collapsed && <span className="flex-1 text-left">Ke Layar Petugas</span>}
      </button>
      <button
        type="button"
        onClick={() => void leaveAdmin()}
        aria-label={collapsed ? 'Keluar dari akun' : undefined}
        title={collapsed ? 'Keluar dari akun' : undefined}
        className={`flex w-full items-center rounded-xl text-mute transition-colors duration-150 hover:bg-subtle hover:text-ink ${
          collapsed
            ? 'min-h-[42px] justify-center px-0'
            : 'min-h-[44px] gap-2.5 px-2.5 text-xs font-semibold'
        }`}
      >
        <LogOut size={17} aria-hidden />
        {!collapsed && <span className="flex-1 text-left">Keluar dari akun</span>}
      </button>
    </div>
  )

  return (
    <div className="app-shell-guarded flex h-dvh w-full min-h-0 flex-col overflow-hidden lg:flex-row">
      {/* Sidebar Desktop / Tablet Lanskap — menyempit jadi rel ikon saat Studio Undangan aktif */}
      <aside
        aria-label="Navigasi Panel Admin"
        className={`no-print hidden shrink-0 flex-col overflow-hidden border-r border-line bg-canvas transition-[width] duration-200 ease-out lg:flex ${
          railCollapsed ? 'lg:w-16' : 'lg:w-[272px]'
        }`}
      >
        {railCollapsed ? (
          <div className="flex shrink-0 flex-col items-center gap-2 pb-2 pt-[max(0.85rem,env(safe-area-inset-top))]">
            <span
              className="flex h-10 w-10 items-center justify-center rounded-2xl bg-primary-bg text-primary-text"
              title={`NERO · Panel Admin · ${activeEventName}`}
            >
              <ShieldCheck size={20} aria-hidden />
            </span>
            <button
              type="button"
              onClick={() => setRailExpanded(true)}
              aria-label="Buka label navigasi lengkap"
              title="Buka navigasi"
              className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-mute transition-colors hover:bg-subtle hover:text-ink"
            >
              <ChevronRight size={15} aria-hidden />
            </button>
          </div>
        ) : (
          <div className="shrink-0 px-3 pb-3 pt-[max(0.85rem,env(safe-area-inset-top))]">
            <div className="flex items-start gap-2.5">
              <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
                <ShieldCheck size={22} aria-hidden />
              </span>
              <div className="min-w-0 flex-1 pt-0.5">
                <p className="text-[11px] font-semibold text-mute">NERO · Panel Admin</p>
                <h1 className="line-clamp-2 text-[15px] font-bold leading-snug text-ink">
                  {activeEventName}
                </h1>
              </div>
              {isStudio && (
                <button
                  type="button"
                  onClick={() => setRailExpanded(false)}
                  aria-label="Ringkas navigasi menjadi ikon"
                  title="Ringkas navigasi"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-line bg-surface text-mute transition-colors hover:bg-subtle hover:text-ink"
                >
                  <ChevronLeft size={15} aria-hidden />
                </button>
              )}
            </div>
            <p className="mt-2 truncate text-[11px] font-semibold text-mute">{accountLabel(session)}</p>
          </div>
        )}

        <div className={`h-px shrink-0 bg-line ${railCollapsed ? 'mx-2' : 'mx-3'}`} />
        {renderSidebarNav(railCollapsed)}
        {renderSidebarFooter(railCollapsed)}
      </aside>

      {/* Laci Navigasi Tablet Potret / Layar Sempit */}
      {drawerOpen && (
        <div className="no-print fixed inset-0 z-[70] flex lg:hidden">
          <div
            className="animate-fade absolute inset-0 bg-[var(--scrim-backdrop)]"
            onClick={() => setDrawerOpen(false)}
            aria-hidden
          />
          <aside
            role="dialog"
            aria-modal="true"
            aria-label="Menu Panel Admin"
            className="relative flex h-full w-[min(19rem,84vw)] flex-col border-r border-line bg-canvas shadow-soft"
          >
            <div className="flex shrink-0 items-start justify-between gap-2 px-3 pb-3 pt-[max(0.85rem,env(safe-area-inset-top))]">
              <div className="flex min-w-0 items-start gap-2.5">
                <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
                  <ShieldCheck size={20} aria-hidden />
                </span>
                <div className="min-w-0">
                  <p className="text-[11px] font-semibold text-mute">NERO · Panel Admin</p>
                  <p className="line-clamp-2 text-sm font-bold leading-snug text-ink">
                    {activeEventName}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setDrawerOpen(false)}
                aria-label="Tutup menu admin"
                className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-mute hover:bg-subtle hover:text-ink"
              >
                <X size={18} aria-hidden />
              </button>
            </div>
            <p className="px-3 pb-2.5 truncate text-[11px] font-semibold text-mute">{accountLabel(session)}</p>
            <div className="mx-3 h-px shrink-0 bg-line" />
            {renderSidebarNav()}
            {renderSidebarFooter()}
          </aside>
        </div>
      )}

      {/* Kolom Konten Utama */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
        <header className="no-print shrink-0 border-b border-line bg-surface px-3 pb-2.5 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-4 lg:px-5 lg:pb-3">
          <div className="flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex min-w-0 items-center gap-2.5">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Buka navigasi Panel Admin"
                aria-expanded={drawerOpen}
                className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-ink transition-[transform,background-color] duration-150 hover:bg-subtle active:scale-[0.97] lg:hidden"
              >
                <Menu size={20} aria-hidden />
                {moderationBadge.pendingTotal > 0 && (
                  <span
                    aria-hidden
                    className="absolute right-2 top-2 h-2 w-2 rounded-full bg-warn-text"
                  />
                )}
              </button>

              <div className="min-w-0">
                <p className="text-[11px] font-semibold text-mute">NERO · Panel Admin</p>
                <h1 className="truncate font-display text-xl font-semibold leading-tight text-ink">
                  {activeMeta.label}
                </h1>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              <EventSwitcher currentName={activeEventName} />
              <button
                type="button"
                onClick={goToStaffScreen}
                className="btn-soft !min-h-[44px] !px-3 text-xs lg:hidden"
              >
                <ArrowLeft size={15} aria-hidden /> Petugas
              </button>
            </div>
          </div>

          {/* Bilah cepat 6 seksi untuk tablet potret */}
          <nav
            aria-label="Bagian Panel Admin"
            className="-mx-3 mt-2 flex gap-1.5 overflow-x-auto px-3 pb-0.5 [scrollbar-width:none] lg:hidden [&::-webkit-scrollbar]:hidden"
          >
            {ADMIN_SECTIONS.map((item) => {
              const isCurrent = section === item.id
              const badgeCount = badgeCountFor(item.id)
              const showBadge = badgeCount > 0
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelectSection(item.id)}
                  aria-current={isCurrent ? 'page' : undefined}
                  className={`flex min-h-[42px] shrink-0 items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-colors ${
                    isCurrent ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-ink'
                  }`}
                >
                  <item.Icon size={15} />
                  <span>{item.label}</span>
                  {showBadge && (
                    <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-warn-bg px-1.5 py-0.5 text-[10px] font-bold tabular-nums leading-none text-warn-text">
                      {badgeCount > 99 ? '99+' : badgeCount}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>
        </header>

        <main
          className={
            section === 'studio'
              ? 'flex min-h-0 w-full flex-1 flex-col overflow-hidden p-0'
              : 'min-h-0 flex-1 overflow-y-auto p-3 sm:p-4 lg:p-5 [overscroll-behavior:contain]'
          }
        >
          {section === 'acara' && <AdminEventCrewSection />}
          {section === 'kru' && <AdminCrewSection />}
          {section === 'tamu' && (
            <AdminGuestsTabSection onPendingMergeCountChange={moderationBadge.setMergeCount} />
          )}
          {section === 'moderasi' && (
            <AdminModerationSection onPendingCountsChange={moderationBadge.setModerationCounts} />
          )}
          {section === 'studio' && <AdminStudioSection />}
          {section === 'undangan' && (
            <AdminInvitationWaSection onOpenStudio={() => handleSelectSection('studio')} />
          )}
          {section === 'layar' && <AdminDisplayAlbumSection />}
          {section === 'akun' && <AdminAccountSection />}
        </main>
      </div>
    </div>
  )
}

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
        className="flex min-h-[44px] max-w-[min(20rem,56vw)] items-center gap-2 rounded-xl border border-line bg-canvas px-2.5 text-left transition-colors hover:bg-subtle"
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
