/**
 * Shell Panel Admin NERO yang ramping dan modular.
 *
 * Menu operasional utama di sidebar (ramping & terfokus):
 * 1. Acara            -> Kelola acara, Identitas acara, & Akses Portal Pengantin
 * 2. Kru              -> Akses Kru Hari-H, PIN Admin, Tambah/Daftar Staf, Tangga Peran, & Pengaturan Tambahan
 * 3. Daftar Tamu      -> Tabel Tamu & Ekspor (Notion) + Pengajuan Tamu dari Pengantin (+ lencana live)
 * 4. Moderasi         -> Antrean 2-langkah Foto Album & Ucapan / Wish (+ lencana live)
 * 5. Undangan & WA    -> Template WA, Kuota Blast WA, Status Undangan & Cetak Kartu QR
 * 6. Album & Layar TV -> Album Acara, Latar Layar Sapa TV, 1-ketuk TV & Proyektor
 * 7. Akun & Tampilan  -> Akun Login Nomor HP & Tema (Terang | Gelap)
 *
 * Footer sidebar bersih: tombol peluncur `Studio Undangan` (halaman penuh mandiri
 * `100vw × 100dvh`), tepat di atas `← Ke Layar Petugas` dan `Keluar dari akun`.
 */
import { Suspense, lazy, useCallback, useEffect, useRef, useState } from 'react'
import {
  ArrowLeft,
  Building2,
  Check,
  ChevronDown,
  Lock,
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
import { useEvent, useEventId, useMediaRetentionPolicy } from '../data/repository'
import { useEventRealtime } from '../data/realtime'
import { accountLabel, useAuth } from '../lib/session'
import { signOutToFrontDoor } from '../lib/eventPass'
import { useAdminEvents } from '../lib/adminEvents'
import { formatDate } from '../lib/guests'
import NeroLoadingScreen from '../components/NeroLoadingScreen'
import RetentionWarningBanner from '../components/RetentionWarningBanner'
import { useModerationPendingCounts } from '../features/admin/useModerationBadge'
import { PackagePresetPill } from '../features/console/ConsolePackageControlCenter'
import {
  canUseWelcomeScreen,
  resolveEventEntitlements,
  resolveEventPackagePreset,
} from '../lib/entitlements'

const AdminEventCrewSection = lazy(() => import('../features/admin/AdminEventCrewSection'))
const AdminCrewSection = lazy(() => import('../features/admin/AdminCrewSection'))
const AdminGuestsTabSection = lazy(() => import('../features/admin/AdminGuestsTabSection'))
const AdminModerationSection = lazy(() => import('../features/admin/AdminModerationSection'))
const AdminStudioSection = lazy(() => import('../features/admin/AdminStudioSection'))
const AdminInvitationWaSection = lazy(() => import('../features/admin/AdminInvitationWaSection'))
const AdminDisplayAlbumSection = lazy(() => import('../features/admin/AdminDisplayAlbumSection'))
const AdminAccountSection = lazy(() => import('../features/admin/AdminAccountSection'))

type AdminSectionId =
  | 'acara'
  | 'kru'
  | 'tamu'
  | 'moderasi'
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
  { id: 'undangan', label: 'Undangan & WA', hint: 'Template WA, kuota & kartu QR', Icon: MessageSquareText },
  { id: 'layar', label: 'Album & Layar TV', hint: 'Album, latar TV & proyektor', Icon: Monitor },
  { id: 'akun', label: 'Akun & Tampilan', hint: 'Login nomor HP & tema', Icon: UserCircle2 },
]

export default function AdminScreen() {
  const { session, claims, ready } = useAuth()
  const event = useEvent()
  const eventId = useEventId()
  const retentionPolicy = useMediaRetentionPolicy()
  const queryClient = useQueryClient()
  const adminEvents = useAdminEvents()

  const [section, setSection] = useState<AdminSectionId>('acara')
  const [studioOpen, setStudioOpen] = useState(false)
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [waHandoffGuestIds, setWaHandoffGuestIds] = useState<string[]>([])

  // Langganan Realtime untuk potret acara (staf, kategori, identitas acara, dsb.)
  useEventRealtime(eventId, queryClient)

  // Lencana jumlah antrean moderasi tertunda (live via Realtime di semua seksi)
  const moderationBadge = useModerationPendingCounts(eventId)

  // Kosongkan handoff WA bila acara aktif berganti agar ID tamu lintas acara tidak pernah bercampur.
  useEffect(() => {
    setWaHandoffGuestIds([])
  }, [eventId])

  const handleSendInvitationsFromTable = useCallback((guestIds: string[]) => {
    setWaHandoffGuestIds(guestIds)
    setSection('undangan')
    setDrawerOpen(false)
  }, [])

  const handleClearWaHandoff = useCallback(() => {
    setWaHandoffGuestIds([])
  }, [])

  const handleRemoveWaHandoffGuest = useCallback((guestId: string) => {
    setWaHandoffGuestIds((prev) => prev.filter((id) => id !== guestId))
  }, [])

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

  const handleOpenStudio = () => {
    setDrawerOpen(false)
    setStudioOpen(true)
  }

  if (!ready) {
    return <NeroLoadingScreen label="Memeriksa sesi admin" />
  }

  if (!session || claims.role !== 'customer_admin') {
    return <NeroLoadingScreen label="Mengarahkan ke Portal Admin" />
  }

  if (adminEvents.loading || (adminEvents.events.length > 0 && !adminEvents.selectedEventId)) {
    return <NeroLoadingScreen label="Menyiapkan Panel Admin" />
  }

  if (studioOpen) {
    return (
      <div className="app-shell-guarded flex h-dvh w-full min-h-0 flex-col overflow-hidden bg-canvas">
        <Suspense fallback={<NeroLoadingScreen contained label="Menyiapkan Studio Undangan" />}>
          <AdminStudioSection onExit={() => setStudioOpen(false)} />
        </Suspense>
      </div>
    )
  }

  const activeEventName =
    event?.name ??
    adminEvents.events.find((e) => e.id === adminEvents.selectedEventId)?.name ??
    'Belum ada acara'

  const activeMeta = ADMIN_SECTIONS.find((s) => s.id === section) ?? ADMIN_SECTIONS[0]
  const entitlements = resolveEventEntitlements(event)
  const packagePreset = resolveEventPackagePreset(event)
  const welcomeEnabled = canUseWelcomeScreen(entitlements)

  const isSectionLocked = (id: AdminSectionId): boolean => {
    if (!event) return false
    if (id === 'kru') return !entitlements.guestbook
    if (id === 'undangan') return !entitlements.invitation
    if (id === 'layar') return !entitlements.album && !welcomeEnabled
    if (id === 'moderasi') return !entitlements.album && !entitlements.invitation
    return false
  }

  const badgeCountFor = (id: AdminSectionId): number => {
    if (id === 'tamu') return moderationBadge.pendingMerges
    if (id === 'moderasi') return moderationBadge.pendingModerationTotal
    return 0
  }

  const renderSidebarNav = () => (
    <nav
      aria-label="Bagian Panel Admin"
      className="min-h-0 flex-1 space-y-1 overflow-y-auto px-2 py-3 [overscroll-behavior:contain]"
    >
      {ADMIN_SECTIONS.map((item) => {
        const isCurrent = section === item.id
        const locked = isSectionLocked(item.id)
        const badgeCount = locked ? 0 : badgeCountFor(item.id)
        const showBadge = badgeCount > 0
        return (
          <button
            key={item.id}
            type="button"
            onClick={() => handleSelectSection(item.id)}
            aria-current={isCurrent ? 'page' : undefined}
            className={`relative flex min-h-[52px] w-full items-center gap-3 rounded-xl px-2.5 text-left transition-[transform,background-color,color] duration-150 active:scale-[0.985] ${
              isCurrent
                ? 'bg-surface text-primary-text shadow-soft'
                : locked
                  ? 'text-mute/75 hover:bg-subtle hover:text-ink'
                  : 'text-mute hover:bg-subtle hover:text-ink'
            }`}
          >
            {isCurrent && (
              <span aria-hidden className="absolute inset-y-2 left-0 w-[3px] rounded-full bg-primary-solid" />
            )}
            <span className="relative flex shrink-0 items-center justify-center">
              <item.Icon size={19} />
            </span>
            <span className="min-w-0 flex-1">
              <span className="flex items-center justify-between gap-2">
                <span className="truncate text-sm font-semibold">{item.label}</span>
                {locked ? (
                  <Lock size={13} className="shrink-0 text-mute" aria-label="Modul terkunci" />
                ) : showBadge ? (
                  <span
                    className="inline-flex min-w-[22px] shrink-0 items-center justify-center rounded-full bg-warn-bg px-1.5 py-0.5 text-[11px] font-bold tabular-nums leading-none text-warn-text"
                    aria-label={`${badgeCount} menunggu konfirmasi`}
                  >
                    {badgeCount > 99 ? '99+' : badgeCount}
                  </span>
                ) : null}
              </span>
              <span className="block truncate text-[11px] font-medium text-mute">{item.hint}</span>
            </span>
          </button>
        )
      })}
    </nav>
  )

  const renderSidebarFooter = () => (
    <div className="shrink-0 space-y-1.5 border-t border-line p-2.5 pb-[max(0.625rem,env(safe-area-inset-bottom))]">
      <button
        type="button"
        onClick={handleOpenStudio}
        className="flex min-h-[48px] w-full items-center gap-2.5 rounded-xl border border-line bg-surface px-2.5 text-sm font-bold text-ink shadow-soft transition-[transform,background-color,border-color] duration-150 hover:border-[var(--border-hover)] hover:bg-subtle active:scale-[0.985]"
      >
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-bg text-primary-text">
          <Palette size={15} aria-hidden />
        </span>
        <span className="flex-1 text-left">Studio Undangan</span>
        {event && !entitlements.invitation && (
          <Lock size={13} className="shrink-0 text-mute" aria-label="Studio Undangan terkunci" />
        )}
      </button>
      <button
        type="button"
        onClick={goToStaffScreen}
        className="flex min-h-[48px] w-full items-center gap-2.5 rounded-xl bg-primary-bg px-2.5 text-sm font-bold text-primary-text transition-transform duration-150 active:scale-[0.985]"
      >
        <ArrowLeft size={18} aria-hidden />
        <span className="flex-1 text-left">Ke Layar Petugas</span>
        {event && !entitlements.guestbook && (
          <Lock size={13} className="shrink-0 opacity-75" aria-label="Guestbook terkunci" />
        )}
      </button>
      <button
        type="button"
        onClick={() => void leaveAdmin()}
        className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-2.5 text-xs font-semibold text-mute transition-colors duration-150 hover:bg-subtle hover:text-ink"
      >
        <LogOut size={17} aria-hidden />
        <span className="flex-1 text-left">Keluar dari akun</span>
      </button>
    </div>
  )

  return (
    <div className="app-shell-guarded flex h-dvh w-full min-h-0 flex-col overflow-hidden lg:flex-row">
      {/* Sidebar Desktop / Tablet Lanskap */}
      <aside
        aria-label="Navigasi Panel Admin"
        className="no-print hidden shrink-0 flex-col overflow-hidden border-r border-line bg-canvas lg:flex lg:w-[272px]"
      >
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
          </div>
          <div className="mt-2 flex items-center justify-between gap-2">
            <p className="min-w-0 truncate text-[11px] font-semibold text-mute">{accountLabel(session)}</p>
            {event && <PackagePresetPill preset={packagePreset} size="xs" />}
          </div>
        </div>

        <div className="mx-3 h-px shrink-0 bg-line" />
        {renderSidebarNav()}
        {renderSidebarFooter()}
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
            <div className="flex items-center justify-between gap-2 px-3 pb-2.5">
              <p className="min-w-0 truncate text-[11px] font-semibold text-mute">{accountLabel(session)}</p>
              {event && <PackagePresetPill preset={packagePreset} size="xs" />}
            </div>
            <div className="mx-3 h-px shrink-0 bg-line" />
            {renderSidebarNav()}
            {renderSidebarFooter()}
          </aside>
        </div>
      )}

      {/* Kolom Konten Utama */}
      <div className="flex min-h-0 min-w-0 flex-1 flex-col bg-canvas">
        <header className="no-print relative z-30 shrink-0 border-b border-line bg-surface px-3 pb-2.5 pt-[max(0.5rem,env(safe-area-inset-top))] sm:px-4 lg:px-5 lg:pb-3">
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
                onClick={handleOpenStudio}
                className="btn-tint !min-h-[44px] !px-3 text-xs lg:hidden"
              >
                <Palette size={15} aria-hidden /> Studio
              </button>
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
              const locked = isSectionLocked(item.id)
              const badgeCount = locked ? 0 : badgeCountFor(item.id)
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
                  {locked ? (
                    <Lock size={12} className="text-mute" aria-hidden />
                  ) : showBadge ? (
                    <span className="inline-flex min-w-[18px] items-center justify-center rounded-full bg-warn-bg px-1.5 py-0.5 text-[10px] font-bold tabular-nums leading-none text-warn-text">
                      {badgeCount > 99 ? '99+' : badgeCount}
                    </span>
                  ) : null}
                </button>
              )
            })}
          </nav>
        </header>

        <main className="min-h-0 flex-1 overflow-y-auto px-3 py-3 sm:px-5 sm:py-4 lg:px-6 lg:py-5 [overscroll-behavior:contain]">
          <RetentionWarningBanner
            event={event}
            policy={retentionPolicy}
            audience="admin"
            onOpenAlbum={entitlements.album ? () => handleSelectSection('layar') : undefined}
            onOpenGuests={() => handleSelectSection('tamu')}
            className="mx-auto mb-4 max-w-6xl"
          />
          <Suspense fallback={<NeroLoadingScreen contained label={`Menyiapkan ${activeMeta.label}`} />}>
            {section === 'acara' && <AdminEventCrewSection />}
            {section === 'kru' && <AdminCrewSection />}
            {section === 'tamu' && (
              <AdminGuestsTabSection
                onPendingMergeCountChange={moderationBadge.setMergeCount}
                onSendInvitations={handleSendInvitationsFromTable}
              />
            )}
            {section === 'moderasi' && (
              <AdminModerationSection onPendingCountsChange={moderationBadge.setModerationCounts} />
            )}
            {section === 'undangan' && (
              <AdminInvitationWaSection
                onOpenStudio={handleOpenStudio}
                preselectedGuestIds={waHandoffGuestIds}
                onClearPreselectedGuests={handleClearWaHandoff}
                onRemovePreselectedGuest={handleRemoveWaHandoffGuest}
                onOpenGuestTable={() => handleSelectSection('tamu')}
              />
            )}
            {section === 'layar' && <AdminDisplayAlbumSection />}
            {section === 'akun' && <AdminAccountSection />}
          </Suspense>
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
