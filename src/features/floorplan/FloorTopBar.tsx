import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  Layers,
  Lock,
  Pencil,
  Plus,
  Printer,
  SlidersHorizontal,
  Trash2,
  Users,
  Wand2,
} from 'lucide-react'
import type { Room } from '../../data/repository'
import { useCan } from '../../lib/permissions'
import { DockIconButton, DockPopover } from './ModularCreationDock'

/**
 * Pulau melayang kiri-atas (gaya Excalidraw/FigJam solid): Lantai, Tamu
 * (Pantau Acara), pengaturan kanvas (ikon saja), dan Cetak.
 */
export default function FloorTopBar({
  pantauMode,
  rooms,
  activeRoomId,
  activeRoomName,
  onSelectRoom,
  onAddRoom,
  onRenameRoom,
  onDeleteRoom,
  guestPanelOpen,
  onToggleGuestPanel,
  arrivedUnseatedCount,
  canvasLocked,
  onToggleCanvasLock,
  seatedTrackingEnabled,
  onToggleSeatedTracking,
  onAutoArrange,
  onMarkAllSeated,
  onPrint,
}: {
  pantauMode: boolean
  rooms: Room[]
  activeRoomId: string
  activeRoomName: string
  onSelectRoom: (roomId: string) => void
  onAddRoom: (name: string) => Promise<void>
  onRenameRoom: (roomId: string, name: string) => Promise<void>
  onDeleteRoom: (roomId: string) => Promise<void>
  guestPanelOpen: boolean
  onToggleGuestPanel: () => void
  arrivedUnseatedCount: number
  canvasLocked: boolean
  onToggleCanvasLock: () => void
  seatedTrackingEnabled: boolean
  onToggleSeatedTracking: () => void
  onAutoArrange?: () => Promise<void>
  onMarkAllSeated?: () => Promise<void>
  onPrint: () => void
}) {
  const [openMenu, setOpenMenu] = useState<'lantai' | 'alat' | null>(null)
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null)
  const barRef = useRef<HTMLDivElement>(null)
  const lantaiRef = useRef<HTMLButtonElement>(null)
  const alatRef = useRef<HTMLButtonElement>(null)

  const [renamingRoomId, setRenamingRoomId] = useState<string | null>(null)
  const [roomNameDraft, setRoomNameDraft] = useState('')
  const [confirmDeleteRoomId, setConfirmDeleteRoomId] = useState<string | null>(null)
  const [newRoomName, setNewRoomName] = useState('')
  const canPrint = useCan('print_denah')

  const closeMenu = () => setOpenMenu(null)

  const handlePrint = () => {
    closeMenu()
    onPrint()
  }

  useLayoutEffect(() => {
    setAnchorEl(openMenu === 'lantai' ? lantaiRef.current : openMenu === 'alat' ? alatRef.current : null)
  }, [openMenu])

  useEffect(() => {
    if (!openMenu) return
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (barRef.current?.contains(target)) return
      if ((target as HTMLElement)?.closest?.('[data-dock-menu]')) return
      closeMenu()
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeMenu()
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [openMenu])

  return (
    <div
      ref={barRef}
      data-floor-overlay
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className={`floor-top-bar no-print pointer-events-none flex max-w-[min(100%,28rem)] shrink-0 flex-col items-start gap-1.5 ${
        guestPanelOpen ? 'floor-top-bar--drawer-open' : ''
      }`}
    >
      <div
        className="floor-island pointer-events-auto flex w-fit items-center gap-1 rounded-2xl p-1"
        role="toolbar"
        aria-label="Lantai, tamu, dan alat kanvas"
      >
        {/* LANTAI */}
        <button
          ref={lantaiRef}
          type="button"
          onClick={() => setOpenMenu((cur) => (cur === 'lantai' ? null : 'lantai'))}
          aria-expanded={openMenu === 'lantai'}
          title="Pilih lantai atau ruangan"
          className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs font-bold transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
            openMenu === 'lantai' ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
          }`}
        >
          <Layers
            size={15}
            strokeWidth={1.9}
            className={openMenu === 'lantai' ? 'text-white' : 'text-primary-text'}
            aria-hidden
          />
          <span className="max-w-[7.5rem] truncate">{activeRoomName}</span>
          {rooms.length > 1 && (
            <span
              className={`rounded-full px-1.5 text-[10px] font-extrabold tabular-nums ${
                openMenu === 'lantai' ? 'bg-white/20 text-white' : 'bg-subtle text-mute'
              }`}
            >
              {rooms.findIndex((r) => r.id === activeRoomId) + 1}/{rooms.length}
            </span>
          )}
          <ChevronDown
            size={13}
            strokeWidth={2}
            aria-hidden
            className={`transition-transform duration-[160ms] ease-out ${openMenu === 'lantai' ? 'rotate-180 text-white' : 'text-mute'}`}
          />
        </button>

        {pantauMode && (
          <>
            <span className="h-5 w-px bg-line" aria-hidden />
            <button
              type="button"
              onClick={onToggleGuestPanel}
              aria-pressed={guestPanelOpen}
              aria-expanded={guestPanelOpen}
              title={guestPanelOpen ? 'Tutup daftar tamu' : 'Buka daftar tamu & penempatan kursi'}
              className={`inline-flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs font-bold transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
                guestPanelOpen
                  ? 'bg-primary-solid text-white'
                  : arrivedUnseatedCount > 0
                    ? 'bg-primary-bg text-primary-text hover:brightness-95'
                    : 'text-ink hover:bg-subtle'
              }`}
            >
              <Users size={15} strokeWidth={1.9} aria-hidden />
              <span>Tamu</span>
              {arrivedUnseatedCount > 0 && (
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10px] font-extrabold leading-none tabular-nums ${
                    guestPanelOpen
                      ? 'bg-warn-bg text-warn-text'
                      : 'bg-warn-bg text-warn-text ring-1 ring-warn-text/30'
                  }`}
                >
                  {arrivedUnseatedCount}
                </span>
              )}
            </button>
          </>
        )}

        <span className="h-5 w-px bg-line" aria-hidden />

        <DockIconButton
          label="Pengaturan kanvas: kunci, pelacakan duduk, rapikan"
          active={openMenu === 'alat'}
          triggerRef={alatRef}
          onClick={() => setOpenMenu((cur) => (cur === 'alat' ? null : 'alat'))}
        >
          <SlidersHorizontal size={16} strokeWidth={1.9} aria-hidden />
        </DockIconButton>

        {canPrint && (
          <>
            <span className="h-5 w-px bg-line" aria-hidden />
            <button
              type="button"
              onClick={handlePrint}
              title="Cetak denah ruangan"
              aria-label="Cetak denah ruangan"
              className="inline-flex h-9 items-center gap-1.5 rounded-xl px-2.5 text-xs font-bold text-ink transition-[transform,background-color] duration-[120ms] ease-out hover:bg-subtle active:scale-[0.97]"
            >
              <Printer size={15} strokeWidth={1.9} className="text-primary-text" aria-hidden />
              <span className="hidden sm:inline">Cetak</span>
            </button>
          </>
        )}
      </div>

      {/* ---------- DROPDOWN: LANTAI ---------- */}
      {openMenu === 'lantai' && (
        <DockPopover anchor={anchorEl} width={296} preferSide="below" className="space-y-1.5">
          <p className="px-1 text-[11px] font-bold text-mute">Lantai & ruangan</p>
          {rooms.map((rm) => {
            const isCurrent = rm.id === activeRoomId
            if (renamingRoomId === rm.id) {
              return (
                <form
                  key={rm.id}
                  onSubmit={async (e) => {
                    e.preventDefault()
                    if (roomNameDraft.trim()) await onRenameRoom(rm.id, roomNameDraft)
                    setRenamingRoomId(null)
                  }}
                  className="flex items-center gap-1"
                >
                  <input
                    autoFocus
                    value={roomNameDraft}
                    onChange={(e) => setRoomNameDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setRenamingRoomId(null)
                    }}
                    aria-label="Nama lantai atau ruangan"
                    className="h-9 min-w-0 flex-1 rounded-xl border border-line bg-surface px-2.5 text-sm font-bold text-ink outline-none focus:border-primary-solid"
                  />
                  <button
                    type="submit"
                    aria-label="Simpan nama"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-solid text-white transition-transform duration-[120ms] ease-out active:scale-[0.97]"
                  >
                    <Check size={15} strokeWidth={2} aria-hidden />
                  </button>
                </form>
              )
            }
            if (confirmDeleteRoomId === rm.id) {
              return (
                <div
                  key={rm.id}
                  className="flex items-center gap-1 rounded-xl bg-warn-bg px-2.5 py-1.5 text-xs font-bold text-warn-text"
                >
                  <span className="min-w-0 flex-1 truncate">Hapus {rm.name}?</span>
                  <button
                    type="button"
                    onClick={async () => {
                      setConfirmDeleteRoomId(null)
                      await onDeleteRoom(rm.id)
                    }}
                    className="h-8 rounded-lg bg-warn-text px-2.5 text-[11px] font-bold text-white active:scale-[0.97]"
                  >
                    Hapus
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteRoomId(null)}
                    className="h-8 rounded-lg bg-surface px-2.5 text-[11px] font-bold text-ink active:scale-[0.97]"
                  >
                    Batal
                  </button>
                </div>
              )
            }
            return (
              <div
                key={rm.id}
                className={`flex items-center gap-1 rounded-xl px-1 ${
                  isCurrent ? 'bg-primary-bg text-primary-text' : 'hover:bg-subtle'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectRoom(rm.id)
                    closeMenu()
                  }}
                  className="h-9 min-w-0 flex-1 truncate rounded-lg px-2 text-left text-sm font-bold"
                >
                  {rm.name}
                </button>
                {!pantauMode && (
                  <>
                    <button
                      type="button"
                      title="Ubah nama lantai"
                      aria-label={`Ubah nama ${rm.name}`}
                      onClick={() => {
                        setRoomNameDraft(rm.name)
                        setRenamingRoomId(rm.id)
                      }}
                      className="flex h-8 w-8 items-center justify-center rounded-lg text-mute transition-colors hover:bg-surface hover:text-ink"
                    >
                      <Pencil size={14} strokeWidth={1.9} aria-hidden />
                    </button>
                    {rooms.length > 1 && (
                      <button
                        type="button"
                        title="Hapus lantai"
                        aria-label={`Hapus ${rm.name}`}
                        onClick={() => setConfirmDeleteRoomId(rm.id)}
                        className="flex h-8 w-8 items-center justify-center rounded-lg text-mute transition-colors hover:bg-warn-bg hover:text-warn-text"
                      >
                        <Trash2 size={14} strokeWidth={1.9} aria-hidden />
                      </button>
                    )}
                  </>
                )}
              </div>
            )
          })}

          {!pantauMode && (
            <form
              onSubmit={async (e) => {
                e.preventDefault()
                await onAddRoom(newRoomName.trim())
                setNewRoomName('')
                closeMenu()
              }}
              className="flex items-center gap-1 border-t border-line pt-1.5"
            >
              <input
                value={newRoomName}
                onChange={(e) => setNewRoomName(e.target.value)}
                placeholder="Tambah lantai baru…"
                aria-label="Nama lantai baru"
                className="h-9 min-w-0 flex-1 rounded-xl border border-line bg-canvas px-2.5 text-sm font-semibold text-ink outline-none focus:border-primary-solid"
              />
              <button
                type="submit"
                aria-label="Tambah lantai"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-solid text-white transition-transform duration-[120ms] ease-out active:scale-[0.97]"
              >
                <Plus size={15} strokeWidth={2} aria-hidden />
              </button>
            </form>
          )}
        </DockPopover>
      )}

      {/* ---------- DROPDOWN: ALAT KANVAS ---------- */}
      {openMenu === 'alat' && (
        <DockPopover anchor={anchorEl} width={288} preferSide="below" className="space-y-1.5">
          <button
            type="button"
            onClick={onToggleCanvasLock}
            aria-pressed={canvasLocked}
            className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-bold transition-[transform,background-color] duration-[120ms] ease-out active:scale-[0.98] ${
              canvasLocked
                ? 'border-warn-text/45 bg-warn-bg text-warn-text'
                : 'border-line bg-canvas text-ink hover:bg-subtle'
            }`}
          >
            <span className="inline-flex items-center gap-2">
              {canvasLocked ? (
                <Lock size={14} strokeWidth={1.9} aria-hidden />
              ) : (
                <SlidersHorizontal size={14} strokeWidth={1.9} className="text-mute" aria-hidden />
              )}
              Kunci kanvas
            </span>
            <span className="text-[10px] font-extrabold">{canvasLocked ? 'Aktif' : 'Mati'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleSeatedTracking}
            aria-pressed={seatedTrackingEnabled}
            className={`flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs font-bold transition-[transform,background-color] duration-[120ms] ease-out active:scale-[0.98] ${
              seatedTrackingEnabled
                ? 'border-primary-solid/45 bg-primary-bg text-primary-text'
                : 'border-line bg-canvas text-ink hover:bg-subtle'
            }`}
          >
            <span>Pelacakan duduk</span>
            <span className="text-[10px] font-extrabold">{seatedTrackingEnabled ? 'Aktif' : 'Mati'}</span>
          </button>

          {onAutoArrange && (
            <button
              type="button"
              onClick={async () => {
                closeMenu()
                await onAutoArrange()
              }}
              className="flex w-full items-center gap-2 rounded-xl border border-line bg-canvas px-3 py-2 text-left text-xs font-bold text-ink transition-[transform,background-color] duration-[120ms] ease-out hover:bg-subtle active:scale-[0.98]"
            >
              <Wand2 size={14} strokeWidth={1.9} className="text-primary-text" aria-hidden /> Rapikan meja ke grid
            </button>
          )}

          {onMarkAllSeated && (
            <button
              type="button"
              onClick={async () => {
                closeMenu()
                await onMarkAllSeated()
              }}
              className="flex w-full items-center gap-2 rounded-xl border border-line bg-canvas px-3 py-2 text-left text-xs font-bold text-ink transition-[transform,background-color] duration-[120ms] ease-out hover:bg-subtle active:scale-[0.98]"
            >
              <Check size={14} strokeWidth={2} className="text-primary-text" aria-hidden /> Semua tamu hadir → duduk
            </button>
          )}

          {canPrint && (
            <button
              type="button"
              onClick={handlePrint}
              className="flex w-full items-center gap-2 rounded-xl border border-line bg-canvas px-3 py-2 text-left text-xs font-bold text-ink transition-[transform,background-color] duration-[120ms] ease-out hover:bg-subtle active:scale-[0.98]"
            >
              <Printer size={14} strokeWidth={1.9} className="text-primary-text" aria-hidden /> Cetak denah
            </button>
          )}
        </DockPopover>
      )}
    </div>
  )
}
