/**
 * Kerangka aplikasi tablet.
 *
 * Prinsip yang dijaga (Milestone 4):
 * - Identitas acara punya ruangnya sendiri (rail di lanskap, header dua baris di
 *   potret). Nama acara tidak pernah dipaksa muat satu baris bersama tab & aksi.
 * - Perpindahan layar satu ketukan; perpindahan petugas 1–2 ketukan lewat PIN.
 * - Tidak ada kerangka ganda: navigasi, layar penuh, dan ganti petugas hanya hidup
 *   di chrome. Layar di dalamnya fokus pada isi.
 * - Umpan balik koneksi memakai toast tenang, bukan spanduk yang menggeser tata
 *   letak setiap kali sinyal tenda goyang.
 */
import { Suspense, lazy, useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRightLeft,
  Loader2,
  Lock,
  LogOut,
  Minimize2,
  ShieldAlert,
  ShieldCheck,
  SunMoon,
  UserCheck,
  WifiOff,
} from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useEvent, useEventSnapshot, useRundownItems, useStaff, useStaffCounts } from './data/repository'
import { useSession, useRole, signOut, roleLabel, type Role } from './lib/session'
import { canDo } from './lib/permissions'
import { loginStaffWithPin } from './lib/staffAuth'
import { switchEventSession } from './lib/eventPass'
import { isAdminPinSet, resolveTenantId } from './lib/adminPin'
import { signInAdmin } from './lib/onboarding'
import { useConnection } from './lib/connection'
import { formatDateShort } from './lib/format'
import MobileBlocker from './components/MobileBlocker'
import { AdminPinModal } from './components/AdminPinModal'
import { CanvasSkeleton, ListSkeleton, Modal, useFullScreen, useToast } from './components/ui'
import { useEventRealtime } from './data/realtime'
import { endSupportMode, useSupportSession } from './lib/console'
import { usePairedDevice } from './data/device'
import { ThemeToggleButton } from './components/ThemeToggle'
import { THEME_LABEL, toggleTheme } from './lib/theme'
import {
  canUseSeating,
  resolveEventEntitlements,
  resolveEventPackagePreset,
} from './lib/entitlements'
import AdminModuleUpgradeCard from './features/admin/AdminModuleUpgradeCard'
import {
  BottomNav,
  CommandSheet,
  ConnectionChip,
  EventRail,
  FullScreenButton,
  StaffButton,
  StaffSwitcherSheet,
  NAV_SPECS,
  useVisibleTabs,
  type CommandItem,
  type SwitchableStaff,
  type Tab,
} from './components/AppChrome'
// Route-level code splitting: setiap layar operasional utama diunduh malas
// saat tabnya dibuka agar bundel awal cepat dan Pintu/QR scanner terpisah dari Denah & Meja.
import type { SeatFocusRequest } from './features/floorplan/FloorPlanScreen'
import type { FloorBlock, Guest } from './data/repository'

const Checkin = lazy(() => import('./screens/Checkin'))
const Guests = lazy(() => import('./screens/Guests'))
const Tables = lazy(() => import('./screens/Tables'))
const RundownScreen = lazy(() => import('./screens/RundownScreen'))
const OverviewScreen = lazy(() => import('./features/overview/OverviewScreen'))
const FloorPlanScreen = lazy(() => import('./features/floorplan/FloorPlanScreen'))

export type { Tab }

const readRawHashTab = (): string => location.hash.replace(/^#\/?/, '').split('?')[0] || ''

const subscribeHash = (cb: () => void) => {
  window.addEventListener('hashchange', cb)
  return () => window.removeEventListener('hashchange', cb)
}

export default function App() {
  return (
    <div className="print-shell flex h-dvh flex-col overflow-hidden">
      <MobileBlocker />
      <SupportModeBanner />
      <AppShell />
    </div>
  )
}

/**
 * Spanduk "Mode Dukungan" — satu-satunya spanduk yang menggeser tata letak,
 * karena superadmin sedang berada di dalam acara pelanggan dan itu tidak boleh
 * terlewat oleh siapa pun yang memegang tablet.
 */
function SupportModeBanner() {
  const support = useSupportSession()
  const [leaving, setLeaving] = useState(false)
  if (!support) return null

  const exit = async () => {
    setLeaving(true)
    const res = await endSupportMode()
    setLeaving(false)
    if (!res.ok) location.hash = '/console'
  }

  return (
    <div
      className="no-print flex shrink-0 flex-wrap items-center justify-between gap-2 bg-absent-solid px-4 pb-2 pt-[max(0.5rem,env(safe-area-inset-top))] text-sm font-semibold text-white"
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
        className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-lg bg-white/15 px-3 text-xs font-bold text-white transition-transform active:scale-95 disabled:opacity-60"
      >
        <LogOut size={14} aria-hidden /> {leaving ? 'Keluar…' : 'Keluar dari Mode Dukungan'}
      </button>
    </div>
  )
}

function AppShell() {
  const { isFullScreen, toggleFullScreen, exitFullScreen } = useFullScreen()
  const event = useEvent()
  const session = useSession()
  const role = useRole()
  const paired = usePairedDevice()
  const staff = useStaff()
  const toast = useToast()
  const rundownItems = useRundownItems()
  const { eventId, isLoading } = useEventSnapshot()
  const staffCounts = useStaffCounts(eventId)
  const rawTab = useSyncExternalStore(subscribeHash, readRawHashTab)
  const queryClient = useQueryClient()
  const connection = useConnection()

  // Saluran langsung: perubahan dari tablet lain langsung terlihat di sini.
  useEventRealtime(eventId, queryClient)

  const [tableFocus, setTableFocus] = useState<{ tableId: string | null; seq: number } | null>(null)
  const [seatFocusRequest, setSeatFocusRequest] = useState<SeatFocusRequest | null>(null)
  const [areaFilterRequest, setAreaFilterRequest] = useState<{ areaId: string; seq: number } | null>(null)
  const [switcherOpen, setSwitcherOpen] = useState(false)
  const [commandOpen, setCommandOpen] = useState(false)
  const [adminGateOpen, setAdminGateOpen] = useState(false)
  const [switchEventOpen, setSwitchEventOpen] = useState(false)
  const [switchingEvent, setSwitchingEvent] = useState(false)
  const hasOpenModal = switcherOpen || commandOpen || adminGateOpen || switchEventOpen

  const roleTabs = useVisibleTabs()
  const isAdmin = role === 'customer_admin'
  const entitlements = useMemo(() => resolveEventEntitlements(event), [event])
  const packagePreset = useMemo(() => resolveEventPackagePreset(event), [event])
  const guestbookEnabled = !event || entitlements.guestbook
  const seatingEnabled = !event || canUseSeating(entitlements)

  const lockedTabs = useMemo<ReadonlySet<Tab>>(() => {
    const set = new Set<Tab>()
    if (!event || !isAdmin) return set
    if (!guestbookEnabled) {
      set.add('pintu')
      set.add('meja')
      set.add('denah')
      set.add('ringkasan')
    } else if (!seatingEnabled) {
      set.add('meja')
      set.add('denah')
      set.add('ringkasan')
    }
    return set
  }, [event, isAdmin, guestbookEnabled, seatingEnabled])

  const visibleTabs = useMemo(() => {
    if (isAdmin) return roleTabs
    return roleTabs.filter((t) => {
      if (!guestbookEnabled && (t.id === 'pintu' || t.id === 'meja' || t.id === 'denah' || t.id === 'ringkasan')) {
        return false
      }
      if (!seatingEnabled && (t.id === 'meja' || t.id === 'denah' || t.id === 'ringkasan')) {
        return false
      }
      return true
    })
  }, [roleTabs, isAdmin, guestbookEnabled, seatingEnabled])

  // Layar pendaratan: **Pintu** — item pertama di navigasi — atau tab aktif pertama bila Pintu terkunci.
  const defaultTab: Tab = !guestbookEnabled && isAdmin ? 'tamu' : (visibleTabs[0]?.id ?? 'pintu')

  const hasRunningRundown = useMemo(
    () => rundownItems.some((item) => item.status === 'berlangsung'),
    [rundownItems],
  )

  // Hash kosong atau rute yang tidak dikenal → pendaratan baku, tanpa dianggap
  // "rute terlarang" (itu hanya untuk tab yang ada tapi tidak boleh dibuka peran ini).
  const requestedTab = rawTab || defaultTab
  const matchedSpec = visibleTabs.find((t) => t.id === requestedTab)
  const activeTab: Tab = matchedSpec ? matchedSpec.id : defaultTab
  const isBlockedRoute = Boolean(rawTab) && NAV_SPECS.some((t) => t.id === rawTab) && !matchedSpec

  const go = useCallback((t: Tab) => {
    location.hash = `/${t}`
  }, [])

  // ---------------------------------------------------------------
  // Umpan balik koneksi: toast tenang, tanpa menggeser tata letak.
  // ---------------------------------------------------------------
  const connectionRef = useRef<'online' | 'offline' | 'unknown'>('unknown')
  useEffect(() => {
    const nowState: 'online' | 'offline' | 'unknown' =
      connection.network === 'offline' || connection.realtime === 'disconnected'
        ? 'offline'
        : connection.realtime === 'subscribed'
          ? 'online'
          : 'unknown'
    const prev = connectionRef.current
    connectionRef.current = nowState
    // Toast hanya saat status benar-benar berubah — bukan saat sambungan pertama
    // sedang dibangun, supaya layar tidak berisik setiap kali dibuka.
    if (prev === 'unknown') return
    if (prev === 'online' && nowState === 'offline') {
      toast('Tidak ada koneksi. Editan dijeda sampai tablet tersambung kembali.')
    } else if (prev === 'offline' && nowState === 'online') {
      toast('Tersambung kembali. Data acara dimuat ulang.')
    }
  }, [connection.network, connection.realtime, toast])

  // Ctrl/Cmd+K membuka perintah cepat.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key.toLowerCase() === 'k' && (e.ctrlKey || e.metaKey)) {
        e.preventDefault()
        setCommandOpen((v) => !v)
      }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  const switchableStaff: SwitchableStaff[] = useMemo(
    () => staff.filter((s) => s.active).map((s) => ({ id: s.id, name: s.name, role: s.role })),
    [staff],
  )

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

  const eventName = event?.name ?? paired?.eventName ?? 'Memuat acara…'
  const eventCode = event?.eventCode ?? paired?.eventCode ?? null
  const staffName = session?.staffName ?? 'Petugas'
  const canLockToPin = Boolean(paired?.authMode === 'pin' && session?.staffId)

  const handleConfirmSwitchEvent = useCallback(async () => {
    if (switchingEvent) return
    setSwitchingEvent(true)
    await switchEventSession(queryClient)
    setSwitchingEvent(false)
    setSwitchEventOpen(false)
  }, [queryClient, switchingEvent])

  const openAdmin = useCallback(() => {
    if (isAdmin) {
      location.hash = '/admin'
      return
    }
    setAdminGateOpen(true)
  }, [isAdmin])

  const commandExtras: CommandItem[] = useMemo(
    () => [
      {
        id: 'switch-staff',
        label: 'Ganti petugas',
        hint: 'Masukkan PIN petugas berikutnya tanpa melepas tablet',
        Icon: UserCheck,
        run: () => setSwitcherOpen(true),
      },
      {
        id: 'switch-event',
        label: 'Ganti Acara',
        hint: 'Keluar dari acara aktif dan masukkan Kode Acara lain',
        Icon: ArrowRightLeft,
        run: () => setSwitchEventOpen(true),
      },
      {
        id: 'fullscreen',
        label: isFullScreen ? 'Keluar layar penuh' : 'Layar penuh',
        hint: 'Sembunyikan navigasi agar area kerja maksimal',
        Icon: ShieldCheck,
        run: toggleFullScreen,
      },
      {
        id: 'theme',
        label: 'Ganti tema tampilan',
        hint: 'Beralih antara tema Terang dan Gelap',
        Icon: SunMoon,
        run: () => {
          const next = toggleTheme()
          toast(`Tema diubah ke ${THEME_LABEL[next]}`)
        },
      },
      {
        id: 'admin',
        label: isAdmin ? 'Panel Admin' : 'Masuk Admin',
        hint: 'Staf, rundown, catatan aktivitas, pengaturan acara',
        Icon: ShieldCheck,
        run: openAdmin,
      },
    ],
    [isFullScreen, isAdmin, toggleFullScreen, openAdmin, toast],
  )

  const workspace = (
    <main className="print-unlock flex min-h-0 flex-1 flex-col overflow-hidden">
      {isBlockedRoute ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <BlockedRouteNotice role={role} onBack={() => go(defaultTab)} />
        </div>
      ) : lockedTabs.has(activeTab) ? (
        <div className="flex flex-1 items-center justify-center p-6">
          <div className="w-full max-w-2xl space-y-4">
            {activeTab === 'pintu' ? (
              <AdminModuleUpgradeCard
                moduleName="Meja Regis & QR Check-in"
                description="Sambut tamu di pintu, pindai QR Check-in instan, catat tamu walk-in, dan pantau absensi kehadiran real-time."
                unlockRequirement="Tersedia di paket Guestbook Only, Full Suite, atau add-on Digital Guestbook."
                currentPreset={packagePreset}
              />
            ) : (
              <AdminModuleUpgradeCard
                moduleName="Interactive Seating & Denah Meja"
                description="Atur penempatan kursi, peta denah ruangan interaktif, papan ringkasan meja, dan navigasi usher di lokasi."
                unlockRequirement={
                  guestbookEnabled
                    ? 'Tersedia di paket Guestbook Only, Full Suite, atau add-on Interactive Seating.'
                    : 'Tersedia di paket Guestbook Only, Full Suite, atau add-on Digital Guestbook + Interactive Seating.'
                }
                currentPreset={packagePreset}
              />
            )}
            <div className="flex justify-center gap-2">
              <button type="button" onClick={() => go('tamu')} className="btn-soft">
                Buka Daftar Tamu
              </button>
              <button type="button" onClick={openAdmin} className="btn-primary">
                Kembali ke Panel Admin
              </button>
            </div>
          </div>
        </div>
      ) : (
        <div
          className={`flex min-h-0 flex-1 flex-col ${
            isFullScreen
              ? 'p-2 pt-[max(0.5rem,env(safe-area-inset-top))]'
              : activeTab === 'denah'
                ? 'px-3 pb-2 pt-2 sm:px-4 sm:pb-3 sm:pt-3'
                : 'px-3 pb-2 pt-2 sm:px-4 sm:pb-3 sm:pt-3 lg:px-6'
          }`}
        >
          {isLoading ? (
            // Kerangka mengikuti layar yang akan dibuka: daftar tetap setinggi
            // daftar, kanvas tetap setinggi kanvas. Tidak ada lompatan tata letak
            // saat data tiba, dan tidak ada teks "Memuat…" yang berkedip.
            <div className="flex min-h-0 flex-1 flex-col p-1">
              {activeTab === 'denah' ? (
                <CanvasSkeleton />
              ) : activeTab === 'meja' || activeTab === 'ringkasan' ? (
                <div className="grid min-h-0 flex-1 grid-cols-1 gap-3 lg:grid-cols-2">
                  <ListSkeleton rows={7} rowHeight={72} />
                  <ListSkeleton rows={7} rowHeight={72} />
                </div>
              ) : (
                <ListSkeleton rows={8} rowHeight={activeTab === 'pintu' ? 64 : 68} />
              )}
            </div>
          ) : (
            // `key` mengganti simpul layar saat tab berubah sehingga animasi pudar
            // masuk berjalan sekali per perpindahan — layar berikutnya langsung
            // dapat disentuh, tidak ada penundaan.
            <div key={activeTab} className="screen-in flex min-h-0 flex-1 flex-col">
              <Suspense
                fallback={
                  activeTab === 'denah' ? (
                    <CanvasSkeleton />
                  ) : (
                    <div className="p-1">
                      <ListSkeleton rows={7} rowHeight={68} />
                    </div>
                  )
                }
              >
                {activeTab === 'pintu' && (
                  <Checkin
                    onNavigate={go}
                    areaFilterRequest={areaFilterRequest}
                    onClearAreaFilter={() => setAreaFilterRequest(null)}
                    modalOpen={hasOpenModal}
                  />
                )}
                {activeTab === 'tamu' && (
                  <Guests
                    areaFilterRequest={areaFilterRequest}
                    onClearAreaFilter={() => setAreaFilterRequest(null)}
                    onJumpToSeat={seatingEnabled && canDo(role, 'manage_seating') ? handleJumpToSeat : undefined}
                  />
                )}
                {activeTab === 'meja' && canDo(role, 'view_meja') && (
                  <Tables focusRequest={tableFocus} onFocusHandled={clearTableFocus} />
                )}
                {activeTab === 'denah' && canDo(role, 'view_denah') && (
                  <FloorPlanScreen
                    seatFocusRequest={seatFocusRequest}
                    onSeatFocusHandled={() => setSeatFocusRequest(null)}
                  />
                )}
                {activeTab === 'rundown' && <RundownScreen />}
                {activeTab === 'ringkasan' && (
                  <OverviewScreen
                    onOpenAreaGuests={handleOpenAreaGuests}
                    onJumpToBlock={canDo(role, 'view_denah') ? handleJumpToBlock : undefined}
                  />
                )}
              </Suspense>
            </div>
          )}
        </div>
      )}
    </main>
  )

  return (
    <>
      <div className="print-shell app-shell-guarded min-h-0 flex-1 flex-col overflow-hidden print:flex md:landscape:flex-row lg:flex-row">
        {!isFullScreen && (
          <EventRail
            eventName={eventName}
            eventDate={event?.date}
            tabs={visibleTabs}
            activeTab={activeTab}
            lockedTabs={lockedTabs}
            hasLiveRundown={hasRunningRundown}
            isFullScreen={isFullScreen}
            onToggleFullScreen={toggleFullScreen}
            staffName={staffName}
            role={role}
            onNavigate={go}
            onSwitchStaff={() => setSwitcherOpen(true)}
            onOpenAdmin={openAdmin}
            canOpenAdmin={isAdmin}
          />
        )}

        <div className="flex min-h-0 min-w-0 flex-1 flex-col">
          {/* Header potret: nama acara mendapat dua baris penuh, bukan dipotong. */}
          {!isFullScreen && (
            <header className="no-print shrink-0 border-b border-line bg-surface px-3 pb-2.5 pt-[max(0.5rem,env(safe-area-inset-top))] md:landscape:hidden lg:hidden">
              <div className="flex items-start gap-2.5">
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
                    <p className="shrink-0 text-[11px] font-semibold text-mute">Acara aktif</p>
                    <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                      {event?.date ? (
                        <span className="inline-flex items-center rounded-full bg-subtle px-2.5 py-1 text-[11px] font-semibold text-ink">
                          {formatDateShort(event.date)}
                        </span>
                      ) : (
                        <span className="inline-flex items-center rounded-full bg-warn-bg px-2.5 py-1 text-[11px] font-semibold text-warn-text">
                          Tanggal belum diisi
                        </span>
                      )}
                      <ConnectionChip compact />
                    </div>
                  </div>
                  <h1 className="mt-0.5 line-clamp-2 text-lg font-bold leading-snug text-ink" translate="no">
                    {eventName}
                  </h1>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <StaffButton name={staffName} role={role} onClick={() => setSwitcherOpen(true)} />
                  <ThemeToggleButton variant="icon" />
                  <FullScreenButton isFullScreen={isFullScreen} onToggle={toggleFullScreen} />
                </div>
              </div>
            </header>
          )}

          {isFullScreen && activeTab !== 'denah' && (
            <div className="no-print flex shrink-0 items-center justify-between gap-2 px-3 pt-[max(0.45rem,env(safe-area-inset-top))]">
              <span className="min-w-0 truncate text-xs font-semibold text-mute" translate="no">
                {eventName}
              </span>
              <button
                type="button"
                onClick={exitFullScreen}
                aria-label="Keluar Layar Penuh"
                title="Keluar Layar Penuh"
                className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-ink shadow-soft transition-[background-color,transform] hover:bg-subtle active:scale-95"
              >
                <Minimize2 size={18} aria-hidden />
              </button>
            </div>
          )}

          {workspace}

          {!isFullScreen && (
            <BottomNav
              tabs={visibleTabs}
              activeTab={activeTab}
              lockedTabs={lockedTabs}
              hasLiveRundown={hasRunningRundown}
              onNavigate={go}
            />
          )}
        </div>
      </div>

      <StaffSwitcherSheet
        open={switcherOpen}
        onClose={() => setSwitcherOpen(false)}
        currentName={staffName}
        currentRole={role}
        staff={switchableStaff}
        staffCounts={staffCounts}
        eventName={eventName}
        eventCode={eventCode}
        canLock={canLockToPin}
        onLogin={async (nextRole, pin) => {
          const res = await loginStaffWithPin({ eventId: eventId ?? '', role: nextRole, pin })
          if (res.ok) {
            // Petugas baru langsung dibawa ke rumah perannya — tanpa layar kosong
            // karena tab lama tidak lagi tersedia. Usher mulai dari Pintu.
            setCommandOpen(false)
            location.hash = '/pintu'
          }
          return res
        }}
        onLock={() => void signOut()}
        onSwitchEvent={() => setSwitchEventOpen(true)}
        onAdminEntry={
          isAdmin
            ? undefined
            : () => {
                setSwitcherOpen(false)
                openAdmin()
              }
        }
      />

      <AdminGateSheet
        open={adminGateOpen}
        eventName={event?.name ?? paired?.eventName}
        onClose={() => setAdminGateOpen(false)}
      />

      {switchEventOpen && (
        <Modal
          title="Ganti Acara?"
          onClose={() => !switchingEvent && setSwitchEventOpen(false)}
          footer={
            <div className="flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                className="btn-soft"
                onClick={() => setSwitchEventOpen(false)}
                disabled={switchingEvent}
                autoFocus
              >
                Batal
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void handleConfirmSwitchEvent()}
                disabled={switchingEvent}
              >
                <ArrowRightLeft size={17} aria-hidden /> {switchingEvent ? 'Memutus…' : 'Ganti Acara'}
              </button>
            </div>
          }
        >
          <p className="text-base leading-relaxed text-ink">
            Perangkat ini akan diputus dari <strong className="text-ink">{eventName}</strong> dan kembali ke layar{' '}
            <strong className="text-ink">Kode Acara</strong>.
          </p>
          <p className="mt-2 text-sm text-mute">
            Seluruh data tamu dan kehadiran acara tetap tersimpan aman di server. Anda bisa masuk kembali kapan saja
            dengan Kode Acara.
          </p>
        </Modal>
      )}

      <CommandSheet
        open={commandOpen}
        onClose={() => setCommandOpen(false)}
        tabs={visibleTabs}
        activeTab={activeTab}
        onNavigate={go}
        extra={commandExtras}
      />
    </>
  )
}

/**
 * Gerbang Panel Admin untuk tablet yang sedang dipegang petugas.
 *
 * - Bila instansi mengaktifkan PIN Admin, tampilkan numpad 6 angka terlebih dulu
 *   supaya peramban tablet tidak menawarkan autofill kredensial admin.
 * - Bila PIN tidak aktif atau petugas menekan "Lupa PIN? Masuk dengan Email atau
 *   Nomor HP", beralih di tempat ke formulir `Masuk Admin` tanpa keluar dari
 *   Layar Petugas dan tanpa pernah menampilkan tab `Aktivasi`.
 */
function AdminGateSheet({
  open,
  eventName,
  onClose,
}: {
  open: boolean
  eventName?: string
  onClose: () => void
}) {
  const connection = useConnection()
  const offline = connection.network === 'offline'

  const [tenantId, setTenantId] = useState<string | null>(null)
  const [pinAvailable, setPinAvailable] = useState<boolean | null>(null)
  const [mode, setMode] = useState<'pin' | 'password'>('pin')
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    let cancelled = false
    setTenantId(null)
    setPinAvailable(null)
    setMode('pin')
    setIdentifier('')
    setPassword('')
    setBusy(false)
    setError(null)
    void resolveTenantId().then((id) => {
      if (cancelled) return
      setTenantId(id)
      if (!id) {
        setPinAvailable(false)
        setMode('password')
        return
      }
      void isAdminPinSet(id).then((hasPin) => {
        if (cancelled) return
        setPinAvailable(hasPin)
        if (!hasPin) setMode('password')
      })
    })
    return () => {
      cancelled = true
    }
  }, [open])

  const handlePasswordSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || offline || !identifier.trim() || !password) return
    setBusy(true)
    setError(null)
    try {
      const res = await signInAdmin(identifier, password)
      if (!res.ok) {
        setError(res.message ?? 'Email/Nomor HP atau kata sandi salah.')
        return
      }
      onClose()
      location.hash = '/admin'
    } catch {
      setError('Gagal menghubungi server. Periksa sambungan internet lalu coba lagi.')
    } finally {
      setBusy(false)
    }
  }

  if (!open) return null

  if (pinAvailable === true && mode === 'pin') {
    return (
      <AdminPinModal
        open
        mode="masuk"
        tenantId={tenantId}
        onClose={onClose}
        onVerified={() => {
          onClose()
          location.hash = '/admin'
        }}
        title="Masuk Panel Admin"
        footer={
          <button
            type="button"
            onClick={() => {
              setError(null)
              setMode('password')
            }}
            className="text-xs font-semibold text-mute underline underline-offset-2 transition-colors hover:text-ink"
          >
            Lupa PIN? Masuk dengan Email atau Nomor HP
          </button>
        }
      />
    )
  }

  if (pinAvailable === null) return null

  return (
    <Modal
      title="Masuk Admin"
      onClose={() => !busy && onClose()}
      dismissOnBackdrop={!busy}
      footer={
        <div className="flex flex-wrap items-center justify-between gap-2">
          {pinAvailable ? (
            <button
              type="button"
              className="btn-soft"
              onClick={() => {
                setError(null)
                setMode('pin')
              }}
              disabled={busy}
            >
              <ArrowLeft size={16} aria-hidden /> Kembali ke PIN
            </button>
          ) : (
            <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
              Batal
            </button>
          )}
          <button
            type="submit"
            form="inapp-admin-login-form"
            className="btn-primary flex-1 sm:flex-none"
            disabled={busy || offline || !identifier.trim() || !password}
          >
            {busy ? (
              <>
                <Loader2 size={17} className="animate-spin" aria-hidden />
                <span>Memeriksa…</span>
              </>
            ) : (
              <>
                <Lock size={17} aria-hidden />
                <span>Masuk</span>
              </>
            )}
          </button>
        </div>
      }
    >
      <form id="inapp-admin-login-form" className="space-y-4" onSubmit={handlePasswordSubmit}>
        <p className="text-sm text-mute">
          {eventName
            ? `Masuk dengan email atau nomor HP dan kata sandi untuk mengelola ${eventName}.`
            : 'Masuk dengan email atau nomor HP dan kata sandi akun penyelenggara Anda.'}
        </p>

        {offline && (
          <p
            role="status"
            className="flex items-center gap-2 rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text"
          >
            <WifiOff size={16} className="shrink-0" aria-hidden />
            <span>Sambungkan perangkat ke internet untuk melanjutkan.</span>
          </p>
        )}

        <div>
          <label className="label" htmlFor="inapp-admin-identifier">
            Email atau Nomor HP
          </label>
          <input
            id="inapp-admin-identifier"
            type="text"
            inputMode="text"
            className="field"
            value={identifier}
            onChange={(e) => {
              setIdentifier(e.target.value)
              if (error) setError(null)
            }}
            placeholder="nama@layanan.id atau 081234567890"
            autoComplete="username"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            disabled={busy}
            autoFocus
            required
          />
        </div>

        <div>
          <label className="label" htmlFor="inapp-admin-password">
            Kata sandi
          </label>
          <input
            id="inapp-admin-password"
            type="password"
            className="field"
            value={password}
            onChange={(e) => {
              setPassword(e.target.value)
              if (error) setError(null)
            }}
            autoComplete="current-password"
            disabled={busy}
            required
          />
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
      </form>
    </Modal>
  )
}

function BlockedRouteNotice({ role, onBack }: { role: Role | null; onBack: () => void }) {
  const isUsher = role === 'usher'
  return (
    <div className="card max-w-md space-y-4 p-7 text-center">
      <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-warn-bg text-warn-text">
        <AlertTriangle size={28} aria-hidden />
      </span>
      <h2 className="font-display text-2xl font-semibold text-ink">
        Halaman ini bukan untuk {role ? roleLabel(role) : 'petugas ini'}
      </h2>
      <p className="text-base text-mute">
        {isUsher
          ? 'Sebagai Usher, layar yang tersedia adalah Pintu, Tamu, Denah, dan Meja.'
          : 'Peran ini dapat membuka Pintu, Tamu, Rundown, dan Ringkasan. Denah dan penempatan kursi khusus Usher.'}
      </p>
      <button type="button" className="btn-primary w-full" onClick={onBack}>
        <UserCheck size={19} aria-hidden /> {isUsher ? 'Kembali ke Denah' : 'Kembali ke Pintu'}
      </button>
    </div>
  )
}
