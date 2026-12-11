import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  Info,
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
 * Batang kiri-atas TETAP (bukan bagian dari dok bawah): Lantai, Tamu
 * (Pantau Acara), dan Alat kanvas. Semua dropdown-nya memakai `DockPopover`
 * yang sama dengan dok bawah, sehingga gaya menu seragam di seluruh Denah.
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
  const [legendOpen, setLegendOpen] = useState(false)
  const canPrint = useCan('print_denah')

  const closeMenu = () => setOpenMenu(null)

  const handlePrint = () => {
    closeMenu()
    setLegendOpen(false)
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
      className="no-print absolute left-3 top-3 z-40 flex max-w-[min(100vw-1.5rem,28rem)] flex-col items-start gap-1.5"
    >
    <div
      className="flex w-full items-center gap-1 rounded-2xl border border-line bg-surface/95 p-1 shadow-soft backdrop-blur-sm"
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
        className={`inline-flex h-10 items-center gap-1.5 rounded-xl px-2.5 text-xs font-bold transition-colors ${
          openMenu === 'lantai' ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
        }`}
      >
        <Layers size={15} className={openMenu === 'lantai' ? 'text-white' : 'text-primary-text'} aria-hidden />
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
          aria-hidden
          className={openMenu === 'lantai' ? 'rotate-180 text-white transition-transform' : 'transition-transform'}
        />
      </button>

      {pantauMode && (
        <>
          <span className="h-6 w-px bg-line" aria-hidden />
          <button
            type="button"
            onClick={onToggleGuestPanel}
            aria-pressed={guestPanelOpen}
            title="Daftar tamu & kursi"
            className={`inline-flex h-10 items-center gap-1.5 rounded-xl px-2.5 text-xs font-bold transition-colors ${
              guestPanelOpen ? 'bg-primary-solid text-white' : 'bg-primary-bg text-primary-text hover:brightness-95'
            }`}
          >
            <Users size={15} aria-hidden /> Tamu
            {arrivedUnseatedCount > 0 && (
              <span className="rounded-full bg-warn-bg px-1.5 py-0.5 text-[10px] font-extrabold leading-none tabular-nums text-warn-text">
                {arrivedUnseatedCount}
              </span>
            )}
          </button>
        </>
      )}

      <span className="h-6 w-px bg-line" aria-hidden />

      <DockIconButton
        label="Alat kanvas: kunci, pelacakan duduk, cetak"
        active={openMenu === 'alat'}
        triggerRef={alatRef}
        onClick={() => setOpenMenu((cur) => (cur === 'alat' ? null : 'alat'))}
      >
        <SlidersHorizontal size={16} aria-hidden />
      </DockIconButton>

      {canPrint && (
        <>
          <span className="h-6 w-px bg-line" aria-hidden />
          <button
            type="button"
            onClick={handlePrint}
            title="Cetak denah ruangan"
            aria-label="Cetak denah ruangan"
            className="inline-flex h-10 items-center gap-1.5 rounded-xl px-2.5 text-xs font-bold text-ink transition-colors hover:bg-subtle"
          >
            <Printer size={15} className="text-primary-text" aria-hidden />
            <span className="hidden sm:inline">Cetak</span>
          </button>
        </>
      )}

      <span className="h-6 w-px bg-line" aria-hidden />

      <button
        type="button"
        aria-pressed={legendOpen}
        onClick={() => setLegendOpen((v) => !v)}
        title="Legenda warna kursi"
        aria-label="Legenda warna kursi"
        className={`inline-flex h-10 w-10 items-center justify-center rounded-xl transition-colors ${
          legendOpen ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
        }`}
      >
        <Info size={16} aria-hidden />
      </button>
    </div>

      {/* ---------- DROPDOWN: LANTAI ---------- */}
      {openMenu === 'lantai' && (
        <DockPopover anchor={anchorEl} width={296} className="space-y-1.5">
          <p className="px-1 text-[10px] font-extrabold uppercase tracking-wide text-mute">Lantai & ruangan</p>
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
                    className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface px-2 text-sm font-bold text-ink outline-none focus:border-primary-solid"
                  />
                  <button
                    type="submit"
                    aria-label="Simpan nama"
                    className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-solid text-white"
                  >
                    <Check size={15} aria-hidden />
                  </button>
                </form>
              )
            }
            if (confirmDeleteRoomId === rm.id) {
              return (
                <div
                  key={rm.id}
                  className="flex items-center gap-1 rounded-lg bg-warn-bg px-2 py-1.5 text-xs font-bold text-warn-text"
                >
                  <span className="min-w-0 flex-1 truncate">Hapus {rm.name}?</span>
                  <button
                    type="button"
                    onClick={async () => {
                      setConfirmDeleteRoomId(null)
                      await onDeleteRoom(rm.id)
                    }}
                    className="h-8 rounded-md bg-warn-text px-2 text-[11px] font-bold text-white"
                  >
                    Hapus
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmDeleteRoomId(null)}
                    className="h-8 rounded-md bg-surface px-2 text-[11px] font-bold text-ink"
                  >
                    Batal
                  </button>
                </div>
              )
            }
            return (
              <div
                key={rm.id}
                className={`flex items-center gap-1 rounded-lg px-1 ${
                  isCurrent ? 'bg-primary-bg text-primary-text' : 'hover:bg-subtle'
                }`}
              >
                <button
                  type="button"
                  onClick={() => {
                    onSelectRoom(rm.id)
                    closeMenu()
                  }}
                  className="h-9 min-w-0 flex-1 truncate rounded-md px-1.5 text-left text-sm font-bold"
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
                      className="flex h-8 w-8 items-center justify-center rounded-md text-mute hover:bg-surface hover:text-ink"
                    >
                      <Pencil size={14} aria-hidden />
                    </button>
                    {rooms.length > 1 && (
                      <button
                        type="button"
                        title="Hapus lantai"
                        aria-label={`Hapus ${rm.name}`}
                        onClick={() => setConfirmDeleteRoomId(rm.id)}
                        className="flex h-8 w-8 items-center justify-center rounded-md text-mute hover:bg-warn-bg hover:text-warn-text"
                      >
                        <Trash2 size={14} aria-hidden />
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
                placeholder="Lantai baru…"
                aria-label="Nama lantai baru"
                className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-canvas px-2 text-sm font-semibold text-ink outline-none focus:border-primary-solid"
              />
              <button
                type="submit"
                aria-label="Tambah lantai"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-primary-solid text-white"
              >
                <Plus size={15} aria-hidden />
              </button>
            </form>
          )}
        </DockPopover>
      )}

      {/* ---------- DROPDOWN: ALAT KANVAS ---------- */}
      {openMenu === 'alat' && (
        <DockPopover anchor={anchorEl} width={300} className="space-y-1.5">
          <button
            type="button"
            onClick={onToggleCanvasLock}
            aria-pressed={canvasLocked}
            className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-bold ${
              canvasLocked
                ? 'border-warn-text/45 bg-warn-bg text-warn-text'
                : 'border-line bg-canvas text-ink hover:bg-subtle'
            }`}
          >
            <span className="inline-flex items-center gap-1.5">
              {canvasLocked ? <Lock size={14} aria-hidden /> : <SlidersHorizontal size={14} aria-hidden />}
              Kunci kanvas
            </span>
            <span className="text-[10px] font-extrabold">{canvasLocked ? 'AKTIF' : 'MATI'}</span>
          </button>

          <button
            type="button"
            onClick={onToggleSeatedTracking}
            aria-pressed={seatedTrackingEnabled}
            className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs font-bold ${
              seatedTrackingEnabled
                ? 'border-primary-solid bg-primary-bg text-primary-text'
                : 'border-line bg-canvas text-ink hover:bg-subtle'
            }`}
          >
            <span>Pelacakan duduk</span>
            <span className="text-[10px] font-extrabold">{seatedTrackingEnabled ? 'AKTIF' : 'MATI'}</span>
          </button>

          {onAutoArrange && (
            <button
              type="button"
              onClick={async () => {
                closeMenu()
                await onAutoArrange()
              }}
              className="flex w-full items-center gap-1.5 rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink hover:bg-subtle"
            >
              <Wand2 size={14} className="text-primary-text" aria-hidden /> Rapikan meja ke grid
            </button>
          )}

          {onMarkAllSeated && (
            <button
              type="button"
              onClick={async () => {
                closeMenu()
                await onMarkAllSeated()
              }}
              className="flex w-full items-center gap-1.5 rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink hover:bg-subtle"
            >
              <Check size={14} className="text-primary-text" aria-hidden /> Semua tamu hadir → duduk
            </button>
          )}

          {canPrint && (
            <button
              type="button"
              onClick={handlePrint}
              className="flex w-full items-center gap-1.5 rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs font-bold text-ink hover:bg-subtle"
            >
              <Printer size={14} className="text-primary-text" aria-hidden /> Cetak denah
            </button>
          )}
        </DockPopover>
      )}

      {legendOpen && (
        <div
          className={`animate-pop flex flex-col gap-1 rounded-2xl border border-line bg-surface/95 p-2.5 text-[11px] font-semibold text-ink shadow-soft backdrop-blur-sm ${
            pantauMode && guestPanelOpen
              ? 'pointer-events-auto absolute left-[calc(19rem+0.5rem)] top-[4.25rem] z-50 w-[min(17rem,calc(100vw-1.5rem-19rem-1rem))]'
              : 'w-full'
          }`}
        >
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 shrink-0 rounded-sm border border-[#6A6158] bg-surface" /> Kosong
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 shrink-0 rounded-sm border border-[#6A6158] bg-[#DDD4C8]" /> Terisi, belum hadir
          </span>
          <span className="inline-flex items-center gap-1.5 font-bold text-warn-text">
            <span className="relative h-3 w-3 shrink-0 rounded-sm border-2 border-primary-text bg-primary-bg">
              <span className="absolute -right-1 -top-1 h-2 w-2 rounded-full bg-[#D97706]" />
            </span>
            Hadir, belum duduk
          </span>
          <span className="inline-flex items-center gap-1.5 font-bold text-primary-text">
            <span className="h-3 w-3 shrink-0 rounded-sm bg-primary-text" /> Sudah duduk
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 shrink-0 rounded-sm border-2 border-dashed border-primary-text bg-surface" /> Sedang pergi
          </span>
          <span className="inline-flex items-center gap-1.5 font-bold text-absent-text">
            <span className="h-3 w-3 shrink-0 rounded-sm bg-absent-solid" /> Tidak hadir
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-3 w-3 shrink-0 rounded-sm border border-vip-text bg-vip-bg" /> VIP
          </span>
        </div>
      )}
    </div>
  )
}
