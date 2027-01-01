import { useEffect, useMemo, useState } from 'react'
import {
  AlignCenterHorizontal,
  AlignCenterVertical,
  AlignEndHorizontal,
  AlignEndVertical,
  AlignHorizontalSpaceAround,
  AlignStartHorizontal,
  AlignStartVertical,
  AlignVerticalSpaceAround,
  Armchair,
  ArrowRightLeft,
  Building2,
  ChevronUp,
  Circle,
  Clock,
  Copy,
  Crown,
  DoorOpen,
  FlipHorizontal2,
  FlipVertical2,
  GripVertical,
  LayoutGrid,
  Link2,
  Lock,
  MapPin,
  Minus,
  Pencil,
  Plus,
  RectangleHorizontal,
  RotateCw,
  Sparkles,
  Square,
  Trash2,
  Unlink2,
  Unlock,
  UserCheck,
  UserMinus,
  Users,
  Utensils,
  Wand2,
  X,
} from 'lucide-react'
import {
  assignGuest,
  assignGuestToChairSlot,
  addChairToTable,
  attachChairsToTable,
  autoLayoutTableChairs,
  detachChairsFromTable,
  moveOrSwapGuestChair,
  releaseAllGuestChairs,
  type AutoLayoutPreset,
  type Chair,
  type FloorBlock,
  type FloorBlockKind,
  type FloorElementType,
  type Guest,
  type SeatTable,
  type SeatedState,
  type TableShape,
} from '../../data/repository'
import { markChairSeated, releaseChairSeat } from '../../data/actions'
import { getChairSlots } from '../../data/geometry'
import { formatTime, fullName, matchesGuestNameQuery } from '../../lib/guests'
import { useTapGuard } from '../../lib/useTapGuard'
import { GuestPills, SelectDropdown, StatusPill } from '../../components/ui'

export type AlignAction =
  | 'left'
  | 'center_x'
  | 'right'
  | 'top'
  | 'center_y'
  | 'bottom'
  | 'distribute_x'
  | 'distribute_y'
  | 'tidy_grid'

export type MoveGuestScope =
  | { scope: 'single_seat'; guest: Guest; fromChairId: string; seatIndex: number; seatTotal: number }
  | { scope: 'bundle'; guest: Guest }

const ID_NAME_COLLATOR = new Intl.Collator('id')
const EMPTY_GUEST_MAP = new Map<string, Guest>()

const FACILITY_KINDS: { kind: FloorBlockKind; label: string; Icon: React.ComponentType<{ size?: number; strokeWidth?: number }> }[] = [
  { kind: 'stage', label: 'Pelaminan', Icon: Crown },
  { kind: 'catering', label: 'Prasmanan', Icon: Utensils },
  { kind: 'entrance', label: 'Pintu Masuk', Icon: DoorOpen },
  { kind: 'custom', label: 'Fasilitas Lain', Icon: Sparkles },
]

const SHAPE_OPTIONS: { shape: TableShape; label: string; Icon: React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }> }[] = [
  { shape: 'round', label: 'Bundar', Icon: Circle },
  { shape: 'rect', label: 'Persegi', Icon: Square },
  { shape: 'long', label: 'Panjang', Icon: RectangleHorizontal },
]

export interface PopoverPlacement {
  left: number
  top: number
  width: number
  maxHeight: number
}

type ActiveSubPanel = null | 'edit' | 'align' | 'layout' | 'attach' | 'pantau'

export default function SelectionToolbar({
  pantauMode,
  popover: _popover,
  seatedTrackingEnabled,
  multiCount,
  selectionLocked,
  multiAttachCandidate,
  roomTables,
  looseChairsInRoom,
  selectedTable,
  selectedTableChairs,
  selectedChair,
  selectedChairGuest,
  selectedChairSlotIdx,
  onSelectChairSlot,
  allChairsById,
  allGuests,
  arrivedByGuest,
  latestRequestByGuest: _latestRequestByGuest,
  selectedBlock,
  onToggleLockSelected,
  onAlignSelected,
  onAttachMultiToTable,
  onSelectChair,
  onSelectParentTable,
  onStartMoveGuestMode,
  onStartSeatDrag,
  onPushUndo,
  onEnableSeatedTracking,
  onQuickCheckIn,
  onSetSeated,
  onRenameTable,
  onChangeTableShape,
  onChangeSofaSeats,
  onToggleOrientation90,
  onFlipHorizontal,
  onFlipVertical,
  onDuplicateTable,
  onDeleteTable,
  onRenameBlock,
  onChangeBlockType,
  onChangeBlockKind,
  onDuplicateBlock,
  onDeleteBlock,
  onDeleteChair,
  onDeleteMulti,
  onClose,
}: {
  pantauMode: boolean
  popover?: PopoverPlacement | null
  seatedTrackingEnabled: boolean
  multiCount: number
  selectionLocked: boolean
  multiAttachCandidate?: { table: SeatTable; chairIds: string[] } | null
  roomTables: SeatTable[]
  looseChairsInRoom: Chair[]
  selectedTable: SeatTable | null
  selectedTableChairs: Chair[]
  selectedChair: Chair | null
  selectedChairGuest?: Guest
  selectedChairSlotIdx?: number | null
  onSelectChairSlot?: (slotIdx: number | null) => void
  allChairsById: Map<string, Chair>
  allGuests: Guest[]
  arrivedByGuest: Map<string, number>
  latestRequestByGuest?: Map<string, never>
  selectedBlock: FloorBlock | null
  onToggleLockSelected: () => void
  onAlignSelected: (action: AlignAction) => void
  onAttachMultiToTable?: (tableId: string, chairIds: string[]) => void
  onSelectChair: (chairId: string) => void
  onSelectParentTable?: (tableId: string) => void
  onStartMoveGuestMode?: (mode: MoveGuestScope) => void
  onStartSeatDrag?: (
    guest: Guest,
    fromChairId: string,
    clientX: number,
    clientY: number,
    fromSlotIndex?: number,
  ) => void
  onPushUndo: () => Promise<void>
  onEnableSeatedTracking?: () => Promise<void>
  onQuickCheckIn?: (guestId: string, people: number) => Promise<{ ok: boolean; message: string }>
  onSetSeated?: (chairId: string, state: SeatedState) => void
  onRenameTable: (table: SeatTable, name: string) => void
  onChangeTableShape: (table: SeatTable, shape: TableShape) => void
  onChangeSofaSeats: (chair: Chair, seatCount: number) => void
  onToggleOrientation90: () => void
  onFlipHorizontal?: () => void
  onFlipVertical?: () => void
  onDuplicateTable: (table: SeatTable) => void
  onDeleteTable: (table: SeatTable) => void
  onRenameBlock: (block: FloorBlock, label: string) => void
  onChangeBlockType: (block: FloorBlock, elementType: FloorElementType) => void
  onChangeBlockKind: (block: FloorBlock, kind: FloorBlockKind) => void
  onDuplicateBlock: (block: FloorBlock) => void
  onDeleteBlock: (block: FloorBlock) => void
  onDeleteChair: (chair: Chair) => void
  onDeleteMulti: () => void
  onClose: () => void
}) {
  const isSelectedSofa = Boolean(
    selectedChair && (selectedChair.kind === 'sofa' || (selectedChair.seatCount ?? 1) >= 2),
  )

  const selectionIdentity = `${pantauMode ? 'p' : 'a'}:${multiCount}:${selectedTable?.id ?? ''}:${selectedChair?.id ?? ''}:${selectedBlock?.id ?? ''}`
  const shouldAutoOpenPantau = Boolean(
    pantauMode &&
      (selectedTable ||
        isSelectedSofa ||
        (selectedChair && (!selectedChairGuest || selectedChairGuest.attendanceStatus === 'tidak_hadir'))),
  )

  const tapGuard = useTapGuard()
  const [assignSearch, setAssignSearch] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [inlineNotice, setInlineNotice] = useState<string | null>(null)
  const [sofaSeats, setSofaSeats] = useState(3)
  const [subPanel, setSubPanel] = useState<ActiveSubPanel>(() => (shouldAutoOpenPantau ? 'pantau' : null))

  useEffect(() => {
    setConfirmDelete(false)
    setAssignSearch('')
    setSubPanel(shouldAutoOpenPantau ? 'pantau' : null)
  }, [selectionIdentity, shouldAutoOpenPantau])

  const guestById = useMemo(
    () => (pantauMode ? new Map(allGuests.map((g) => [g.id, g])) : EMPTY_GUEST_MAP),
    [pantauMode, allGuests],
  )

  const tableSeatUnits = useMemo(
    () => selectedTableChairs.reduce((sum, c) => sum + Math.max(1, c.seatCount || 1), 0),
    [selectedTableChairs],
  )

  const selectedSofaSlots = useMemo(
    () => (selectedChair && isSelectedSofa ? getChairSlots(selectedChair, selectedChairGuest?.peopleInvited) : []),
    [selectedChair, isSelectedSofa, selectedChairGuest?.peopleInvited],
  )

  const candidates = useMemo(() => {
    if (!pantauMode || (!selectedTable && !selectedChair)) return []
    return allGuests
      .filter(
        (g) =>
          (isSelectedSofa
            ? !selectedSofaSlots.every((s) => s.guestId === g.id)
            : g.id !== selectedChairGuest?.id) &&
          g.attendanceStatus !== 'tidak_hadir' &&
          matchesGuestNameQuery(g, assignSearch),
      )
      .sort((a, b) => {
        const aUn = a.chairIds.length === 0 && !a.tableId ? 0 : 1
        const bUn = b.chairIds.length === 0 && !b.tableId ? 0 : 1
        if (aUn !== bUn) return aUn - bUn
        const aArr = (arrivedByGuest.get(a.id) ?? 0) > 0 ? 0 : 1
        const bArr = (arrivedByGuest.get(b.id) ?? 0) > 0 ? 0 : 1
        if (aArr !== bArr) return aArr - bArr
        return ID_NAME_COLLATOR.compare(a.name, b.name)
      })
  }, [pantauMode, selectedTable, selectedChair, allGuests, selectedChairGuest?.id, isSelectedSofa, selectedSofaSlots, assignSearch, arrivedByGuest])

  const pantauTableStats = useMemo(() => {
    if (!selectedTable) return { totalUnits: 0, occupiedUnits: 0, hasSofaAtTable: false, hasAnyArrivedUnseated: false }
    const totalUnits = selectedTableChairs.reduce((s, c) => s + Math.max(1, c.seatCount || 1), 0)
    const hasSofaAtTable = selectedTableChairs.some((c) => c.kind === 'sofa' || (c.seatCount ?? 1) >= 2)
    let occupiedUnits = 0
    let hasAnyArrivedUnseated = false
    for (const ch of selectedTableChairs) {
      const ownerHint = ch.guestId ? guestById.get(ch.guestId)?.peopleInvited : undefined
      for (const sl of getChairSlots(ch, ownerHint)) {
        if (!sl.guestId) continue
        occupiedUnits++
        const g = guestById.get(sl.guestId)
        if (
          g &&
          g.attendanceStatus !== 'tidak_hadir' &&
          (arrivedByGuest.get(g.id) ?? 0) > 0 &&
          sl.seatedState !== 'duduk'
        ) {
          hasAnyArrivedUnseated = true
        }
      }
    }
    return { totalUnits, occupiedUnits, hasSofaAtTable, hasAnyArrivedUnseated }
  }, [selectedTable, selectedTableChairs, guestById, arrivedByGuest])

  // Semua hook selesai di atas — barulah pengecekan early return dilakukan.
  if (pantauMode && selectedBlock && !selectedTable && !selectedChair) return null
  if (multiCount === 0 && !selectedTable && !selectedChair && !selectedBlock) return null

  const flashNotice = (msg: string) => {
    setInlineNotice(msg)
    window.setTimeout(() => setInlineNotice((cur) => (cur === msg ? null : cur)), 2400)
  }

  const toggleSub = (panel: Exclude<ActiveSubPanel, null>) => {
    setSubPanel((cur) => (cur === panel ? null : panel))
  }

  const handleAddChair = async (kind: 'single' | 'sofa') => {
    if (!selectedTable) return
    await onPushUndo()
    try {
      await addChairToTable({
        tableId: selectedTable.id,
        chairKind: kind,
        seatCount: kind === 'sofa' ? sofaSeats : 1,
        table: selectedTable,
        existingChairs: selectedTableChairs,
      })
      flashNotice(
        kind === 'sofa'
          ? `+1 Kursi Panjang (${sofaSeats}D) di ${selectedTable.name}`
          : `+1 Kursi di ${selectedTable.name}`,
      )
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Gagal menambah kursi')
    }
  }

  const seatsShortOnSelectedTable = (g: Guest) => {
    if (!selectedTable) return 0
    const here = selectedTableChairs.filter((ch) => getChairSlots(ch).some((s) => s.guestId === g.id)).length
    return Math.max(0, g.peopleInvited - here)
  }

  const updateSeatedWithAutoEnable = async (chairId: string, nextState: SeatedState, slotIndex?: number) => {
    await tapGuard.once(`seat:${chairId}:${slotIndex ?? 'all'}`, async () => {
      if (nextState !== 'untracked' && !seatedTrackingEnabled && onEnableSeatedTracking) {
        void onEnableSeatedTracking()
      }
      const res = await markChairSeated(chairId, nextState, slotIndex)
      if (!res.ok) flashNotice(res.message)
    })
  }

  const chairArrived = selectedChairGuest ? (arrivedByGuest.get(selectedChairGuest.id) ?? 0) : 0
  const isChairAbsent = selectedChairGuest?.attendanceStatus === 'tidak_hadir'
  const partyChairIds = selectedChairGuest ? selectedChairGuest.chairIds.filter((id) => allChairsById.has(id)) : []
  const partySeatTotal = partyChairIds.length
  const partySeatIndex =
    selectedChair && partyChairIds.length > 0 ? Math.max(1, partyChairIds.indexOf(selectedChair.id) + 1) : 1

  const markAllTableArrivedSeated = async () => {
    if (!selectedTable) return
    const tasks: Promise<void>[] = []
    for (const ch of selectedTableChairs) {
      const ownerHint = ch.guestId ? guestById.get(ch.guestId)?.peopleInvited : undefined
      const slots = getChairSlots(ch, ownerHint)
      for (let sIdx = 0; sIdx < slots.length; sIdx++) {
        const sl = slots[sIdx]
        const g = sl.guestId ? guestById.get(sl.guestId) : undefined
        if (g && g.attendanceStatus !== 'tidak_hadir' && (arrivedByGuest.get(g.id) ?? 0) > 0) {
          tasks.push(updateSeatedWithAutoEnable(ch.id, 'duduk', sIdx))
        }
      }
    }
    await Promise.all(tasks)
    flashNotice(`Tamu hadir di ${selectedTable.name} ditandai Duduk`)
  }

  const sofaOccupiedCount = selectedSofaSlots.filter((s) => Boolean(s.guestId)).length
  const sofaCanMarkAllSeated = selectedSofaSlots.some((s) => {
    const sg = s.guestId ? guestById.get(s.guestId) : undefined
    return sg && sg.attendanceStatus !== 'tidak_hadir' && (arrivedByGuest.get(sg.id) ?? 0) > 0 && s.seatedState !== 'duduk'
  })

  const barIconBtn =
    'inline-flex h-8 w-8 items-center justify-center rounded-lg text-ink transition-[transform,background-color,color] duration-[120ms] ease-out hover:bg-subtle active:scale-[0.97] disabled:pointer-events-none disabled:opacity-35'

  return (
    <div
      data-floor-overlay
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      className={`no-print pointer-events-none absolute left-1/2 z-30 flex max-w-[calc(100%-1.5rem)] -translate-x-1/2 flex-col items-center gap-2 ${
        pantauMode ? 'bottom-3' : 'bottom-[4.25rem]'
      }`}
    >
      {/* ==================== POPOVER RINGKAS DI ATAS BILAH KONTEKSTUAL ==================== */}
      {subPanel !== null && (
        <div
          className={`floor-island floor-pop-up pointer-events-auto flex w-[min(21.5rem,calc(100vw-1.5rem))] flex-col overflow-hidden rounded-2xl ${
            pantauMode ? 'max-h-[min(25rem,calc(100dvh-11rem))]' : 'max-h-[min(23rem,calc(100dvh-14rem))]'
          }`}
        >
          {inlineNotice && (
            <div
              role="status"
              aria-live="polite"
              className="shrink-0 border-b border-primary-solid/25 bg-primary-bg px-3 py-1.5 text-[11px] font-bold text-primary-text"
            >
              {inlineNotice}
            </div>
          )}

          <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto p-3 [overscroll-behavior:contain]">
            {/* ---- ATUR DENAH: EDIT MEJA ---- */}
            {!pantauMode && subPanel === 'edit' && multiCount <= 1 && selectedTable && (
              <div className="space-y-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-bold text-mute">Ubah meja</span>
                  <span className="text-[11px] font-bold tabular-nums text-ink">
                    {selectedTableChairs.length} kursi · {tableSeatUnits} dudukan
                  </span>
                </div>

                <input
                  type="text"
                  value={selectedTable.name}
                  onChange={(e) => onRenameTable(selectedTable, e.target.value)}
                  aria-label="Nama meja"
                  placeholder="Nama meja…"
                  className="field !min-h-[38px] text-sm font-bold"
                />

                <div>
                  <span className="mb-1 block text-[11px] font-bold text-mute">Bentuk meja</span>
                  <div className="grid grid-cols-3 gap-1 rounded-xl bg-subtle p-0.5" role="group" aria-label="Bentuk meja">
                    {SHAPE_OPTIONS.map((opt) => {
                      const Icon = opt.Icon
                      const active = (selectedTable.shape ?? 'round') === opt.shape
                      return (
                        <button
                          key={opt.shape}
                          type="button"
                          disabled={selectionLocked}
                          aria-pressed={active}
                          onClick={() => onChangeTableShape(selectedTable, opt.shape)}
                          className={`flex h-8 items-center justify-center gap-1.5 rounded-lg text-[11px] font-bold transition-[background-color,color] duration-[120ms] ease-out disabled:opacity-40 ${
                            active ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                          }`}
                        >
                          <Icon size={12} strokeWidth={1.9} aria-hidden />
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                <div className="space-y-1.5 rounded-xl border border-line bg-canvas p-2">
                  <span className="block text-[11px] font-bold text-mute">Tambah kursi ke meja ini</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={selectionLocked}
                      onClick={() => void handleAddChair('single')}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary-bg px-2.5 text-[11px] font-bold text-primary-text transition-[transform,filter] duration-[120ms] ease-out hover:brightness-95 active:scale-[0.97] disabled:opacity-40"
                    >
                      <Plus size={12} strokeWidth={2.2} aria-hidden /> 1 Kursi
                    </button>
                    <button
                      type="button"
                      disabled={selectionLocked}
                      onClick={() => void handleAddChair('sofa')}
                      className="inline-flex h-8 min-w-0 flex-1 items-center justify-center gap-1 rounded-lg border border-primary-solid/35 bg-surface px-2 text-[11px] font-bold text-primary-text transition-[transform,background-color] duration-[120ms] ease-out hover:bg-primary-bg/50 active:scale-[0.97] disabled:opacity-40"
                    >
                      <Armchair size={12} strokeWidth={1.9} aria-hidden /> Panjang ({sofaSeats}D)
                    </button>
                    <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-surface p-0.5 font-bold tabular-nums">
                      <button
                        type="button"
                        aria-label="Kurangi dudukan kursi panjang"
                        onClick={() => setSofaSeats((v) => Math.max(2, v - 1))}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-ink hover:bg-subtle"
                      >
                        <Minus size={11} strokeWidth={2} aria-hidden />
                      </button>
                      <button
                        type="button"
                        aria-label="Tambah dudukan kursi panjang"
                        onClick={() => setSofaSeats((v) => Math.min(10, v + 1))}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-ink hover:bg-subtle"
                      >
                        <Plus size={11} strokeWidth={2} aria-hidden />
                      </button>
                    </div>
                  </div>
                </div>

                {looseChairsInRoom.length > 0 && (
                  <div className="flex items-center gap-1.5 rounded-xl border border-dashed border-primary-solid/45 bg-primary-bg/20 p-1.5">
                    <Link2 size={12} strokeWidth={2} className="shrink-0 text-primary-text" aria-hidden />
                    <SelectDropdown
                      compact
                      className="min-w-0 flex-1"
                      ariaLabel="Pilih kursi mandiri untuk dipasang ke meja ini"
                      value=""
                      placeholder="Pasang kursi mandiri…"
                      disabled={selectionLocked}
                      onChange={async (cid) => {
                        if (!cid) return
                        await onPushUndo()
                        await attachChairsToTable([cid], selectedTable.id, true)
                        flashNotice(`Kursi dipasang ke ${selectedTable.name}`)
                      }}
                      options={looseChairsInRoom.map((ch) => ({
                        value: ch.id,
                        label: ch.label,
                        badge: ch.kind === 'sofa' || (ch.seatCount ?? 1) >= 2 ? `${ch.seatCount}D` : '1D',
                      }))}
                    />
                    <button
                      type="button"
                      disabled={selectionLocked}
                      onClick={async () => {
                        await onPushUndo()
                        await attachChairsToTable(looseChairsInRoom.map((c) => c.id), selectedTable.id, true)
                        flashNotice(`${looseChairsInRoom.length} kursi dipasang ke ${selectedTable.name}`)
                      }}
                      className="shrink-0 rounded-lg bg-primary-bg px-2 py-1 text-[10px] font-extrabold text-primary-text disabled:opacity-40"
                    >
                      Semua
                    </button>
                  </div>
                )}

                {selectedTableChairs.length > 1 && (
                  <div className="space-y-1">
                    <span className="block text-[10px] font-bold text-mute">Pilih kursi individual</span>
                    <div className="flex flex-wrap gap-1">
                      {selectedTableChairs.map((ch, idx) => (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => onSelectChair(ch.id)}
                          title={`Pilih ${ch.label}`}
                          className="rounded-md border border-line bg-canvas px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-ink hover:border-primary-solid hover:bg-subtle"
                        >
                          #{idx + 1}
                        </button>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* ---- ATUR DENAH: SUSUN OTOMATIS KURSI MEJA ---- */}
            {!pantauMode && subPanel === 'layout' && multiCount <= 1 && selectedTable && (
              <div className="space-y-2">
                <span className="flex items-center gap-1.5 text-[11px] font-bold text-mute">
                  <Wand2 size={12} strokeWidth={1.9} className="text-primary-text" aria-hidden /> Susun kursi otomatis
                </span>
                <div className="grid grid-cols-3 gap-1.5">
                  {(
                    [
                      { id: 'around', label: 'Keliling' },
                      { id: 'two_sides', label: '2 Sisi' },
                      { id: 'one_side', label: '1 Sisi' },
                    ] as { id: AutoLayoutPreset; label: string }[]
                  ).map((pr) => (
                    <button
                      key={pr.id}
                      type="button"
                      disabled={selectionLocked}
                      onClick={async () => {
                        await onPushUndo()
                        await autoLayoutTableChairs(selectedTable.id, pr.id)
                        flashNotice(`Kursi ${selectedTable.name} dirapikan (${pr.label})`)
                      }}
                      className="min-h-[34px] rounded-xl border border-line bg-canvas px-2 text-xs font-bold text-ink transition-[transform,border-color,background-color] duration-[120ms] ease-out hover:border-primary-solid hover:bg-primary-bg/40 active:scale-[0.97] disabled:opacity-40"
                    >
                      {pr.label}
                    </button>
                  ))}
                </div>
              </div>
            )}

            {/* ---- ATUR DENAH: PASANG KURSI MANDIRI KE MEJA ---- */}
            {!pantauMode && subPanel === 'attach' && multiCount <= 1 && selectedChair && !selectedChair.tableId && (
              <div className="space-y-1.5">
                <span className="block text-[11px] font-bold text-mute">Pasang {selectedChair.label} ke meja</span>
                <SelectDropdown
                  compact
                  ariaLabel="Pasang kursi ini ke meja"
                  value=""
                  placeholder="Pilih meja tujuan…"
                  disabled={selectionLocked}
                  onChange={async (tid) => {
                    if (!tid) return
                    await onPushUndo()
                    await attachChairsToTable([selectedChair.id], tid, true)
                    setSubPanel(null)
                    flashNotice('Kursi dipasang & ukuran meja disesuaikan')
                  }}
                  options={roomTables.map((tb) => ({
                    value: tb.id,
                    label: tb.name,
                    badge: `${tb.capacity} dudukan`,
                  }))}
                />
              </div>
            )}

            {/* ---- ATUR DENAH: EDIT BLOK FASILITAS / AREA ---- */}
            {!pantauMode && subPanel === 'edit' && multiCount <= 1 && selectedBlock && (
              <div className="space-y-2.5">
                <div className="grid grid-cols-2 gap-1 rounded-xl bg-subtle p-0.5" role="group">
                  <button
                    type="button"
                    aria-pressed={selectedBlock.elementType === 'area'}
                    onClick={() => onChangeBlockType(selectedBlock, 'area')}
                    className={`flex h-8 items-center justify-center gap-1 rounded-lg text-[11px] font-bold ${
                      selectedBlock.elementType === 'area' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                    }`}
                  >
                    <MapPin size={12} strokeWidth={1.9} aria-hidden /> Area
                  </button>
                  <button
                    type="button"
                    aria-pressed={selectedBlock.elementType === 'fasilitas'}
                    onClick={() => onChangeBlockType(selectedBlock, 'fasilitas')}
                    className={`flex h-8 items-center justify-center gap-1 rounded-lg text-[11px] font-bold ${
                      selectedBlock.elementType === 'fasilitas' ? 'bg-surface text-ink shadow-soft' : 'text-mute hover:text-ink'
                    }`}
                  >
                    <Building2 size={12} strokeWidth={1.9} aria-hidden /> Fasilitas
                  </button>
                </div>

                <input
                  id="insp-blabel"
                  type="text"
                  value={selectedBlock.label}
                  onChange={(e) => onRenameBlock(selectedBlock, e.target.value)}
                  aria-label={selectedBlock.elementType === 'fasilitas' ? 'Nama fasilitas' : 'Nama area'}
                  placeholder={selectedBlock.elementType === 'fasilitas' ? 'Pelaminan, Prasmanan…' : 'Keluarga, Sahabat…'}
                  className="field !min-h-[38px] text-sm font-bold"
                />

                {selectedBlock.elementType === 'fasilitas' && (
                  <div className="grid grid-cols-4 gap-1.5">
                    {FACILITY_KINDS.map((fk) => {
                      const Icon = fk.Icon
                      const active = selectedBlock.kind === fk.kind
                      return (
                        <button
                          key={fk.kind}
                          type="button"
                          aria-pressed={active}
                          title={fk.label}
                          aria-label={fk.label}
                          onClick={() => onChangeBlockKind(selectedBlock, fk.kind)}
                          className={`flex h-9 items-center justify-center rounded-xl border transition-colors ${
                            active
                              ? 'border-primary-solid bg-primary-bg text-primary-text'
                              : 'border-line bg-canvas text-ink hover:bg-subtle'
                          }`}
                        >
                          <Icon size={15} strokeWidth={1.9} />
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>
            )}

            {/* ---- ATUR DENAH: PERATAAN MULTI-SELECT ---- */}
            {!pantauMode && subPanel === 'align' && multiCount > 1 && (
              <div className="space-y-2">
                <span className="block text-[11px] font-bold text-mute">Perataan & distribusi</span>
                <div className="grid grid-cols-6 gap-1 rounded-xl bg-subtle p-1">
                  {(
                    [
                      { act: 'left' as AlignAction, title: 'Rata kiri', Icon: AlignStartVertical },
                      { act: 'center_x' as AlignAction, title: 'Rata tengah horizontal', Icon: AlignCenterVertical },
                      { act: 'right' as AlignAction, title: 'Rata kanan', Icon: AlignEndVertical },
                      { act: 'top' as AlignAction, title: 'Rata atas', Icon: AlignStartHorizontal },
                      { act: 'center_y' as AlignAction, title: 'Rata tengah vertikal', Icon: AlignCenterHorizontal },
                      { act: 'bottom' as AlignAction, title: 'Rata bawah', Icon: AlignEndHorizontal },
                    ]
                  ).map((a) => (
                    <button
                      key={a.act}
                      type="button"
                      disabled={selectionLocked}
                      onClick={() => onAlignSelected(a.act)}
                      title={a.title}
                      aria-label={a.title}
                      className="flex h-8 items-center justify-center rounded-lg text-ink hover:bg-surface active:scale-[0.95] disabled:opacity-40"
                    >
                      <a.Icon size={14} strokeWidth={1.9} aria-hidden />
                    </button>
                  ))}
                </div>
                <div className="grid grid-cols-3 gap-1 rounded-xl bg-subtle p-1">
                  <button
                    type="button"
                    disabled={selectionLocked || multiCount < 3}
                    onClick={() => onAlignSelected('distribute_x')}
                    title="Bagi jarak horizontal merata (min. 3 objek)"
                    aria-label="Bagi jarak horizontal"
                    className="flex h-8 items-center justify-center gap-1 rounded-lg text-[11px] font-bold text-ink hover:bg-surface disabled:opacity-40"
                  >
                    <AlignHorizontalSpaceAround size={14} strokeWidth={1.9} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked || multiCount < 3}
                    onClick={() => onAlignSelected('distribute_y')}
                    title="Bagi jarak vertikal merata (min. 3 objek)"
                    aria-label="Bagi jarak vertikal"
                    className="flex h-8 items-center justify-center gap-1 rounded-lg text-[11px] font-bold text-ink hover:bg-surface disabled:opacity-40"
                  >
                    <AlignVerticalSpaceAround size={14} strokeWidth={1.9} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked}
                    onClick={() => onAlignSelected('tidy_grid')}
                    title="Rapikan baris / grid pilihan"
                    aria-label="Rapikan baris atau grid"
                    className="flex h-8 items-center justify-center gap-1 rounded-lg text-[11px] font-bold text-primary-text hover:bg-surface disabled:opacity-40"
                  >
                    <LayoutGrid size={14} strokeWidth={1.9} aria-hidden />
                  </button>
                </div>
              </div>
            )}

            {/* ---- PANTAU ACARA: MEJA ---- */}
            {pantauMode && subPanel === 'pantau' && selectedTable && (
              <div className="space-y-2.5">
                {pantauTableStats.occupiedUnits < pantauTableStats.totalUnits && (
                  <div>
                    <span className="mb-1 block text-[11px] font-bold text-mute">
                      Masukkan tamu ke {selectedTable.name}
                    </span>
                    <SelectDropdown
                      compact
                      ariaLabel={`Masukkan tamu ke ${selectedTable.name}`}
                      value=""
                      placeholder="Pilih tamu belum duduk…"
                      onChange={async (gid) => {
                        if (!gid) return
                        const g = guestById.get(gid)
                        await onPushUndo()
                        await assignGuest(gid, selectedTable.id)
                        if (g) flashNotice(`${fullName(g)} ditempatkan di ${selectedTable.name}`)
                      }}
                      options={candidates
                        .filter((g) => seatsShortOnSelectedTable(g) > 0)
                        .map((g) => {
                          const arr = arrivedByGuest.get(g.id) ?? 0
                          const short = seatsShortOnSelectedTable(g)
                          return {
                            value: g.id,
                            label: fullName(g),
                            sub: `${short} dari ${g.peopleInvited} org belum berkursi · ${g.category ?? 'Umum'}`,
                            badge: arr > 0 ? 'HADIR' : undefined,
                          }
                        })}
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  {selectedTableChairs.map((ch, idx) => {
                    const isSofaChair = ch.kind === 'sofa' || (ch.seatCount ?? 1) >= 2
                    if (isSofaChair) {
                      const chSlots = getChairSlots(ch, ch.guestId ? guestById.get(ch.guestId)?.peopleInvited : undefined)
                      const occCount = chSlots.filter((s) => Boolean(s.guestId)).length
                      const uniqNames = Array.from(
                        new Set(
                          chSlots
                            .map((s) => (s.guestId ? guestById.get(s.guestId) : undefined))
                            .filter((x): x is Guest => Boolean(x))
                            .map((x) => fullName(x)),
                        ),
                      )
                      const hasAbs = chSlots.some((s) => {
                        const sg = s.guestId ? guestById.get(s.guestId) : undefined
                        return sg?.attendanceStatus === 'tidak_hadir'
                      })
                      const hasUnseatedArrived = chSlots.some((s) => {
                        const sg = s.guestId ? guestById.get(s.guestId) : undefined
                        return sg && sg.attendanceStatus !== 'tidak_hadir' && (arrivedByGuest.get(sg.id) ?? 0) > 0 && s.seatedState !== 'duduk'
                      })

                      return (
                        <button
                          key={ch.id}
                          type="button"
                          onClick={() => onSelectChair(ch.id)}
                          className={`flex w-full items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-left text-xs transition-colors ${
                            hasAbs
                              ? 'border-absent-text/45 bg-absent-bg/35'
                              : hasUnseatedArrived
                                ? 'border-warn-text/45 bg-warn-bg/45'
                                : occCount > 0
                                  ? 'border-line bg-canvas hover:border-primary-solid'
                                  : 'border-dashed border-line bg-surface hover:border-primary-solid'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="rounded bg-subtle px-1.5 py-px text-[10px] font-extrabold tabular-nums text-mute">
                                #{idx + 1} · {chSlots.length}D
                              </span>
                              <p className={`truncate font-bold ${occCount > 0 ? 'text-ink' : 'text-mute'}`}>
                                {uniqNames.length > 0 ? uniqNames.join(', ') : `Sofa Kosong (${chSlots.length}D)`}
                              </p>
                            </div>
                            <p className="mt-0.5 text-[10px] font-semibold tabular-nums text-mute">
                              {occCount}/{chSlots.length} dudukan terisi · Ketuk atur per dudukan
                            </p>
                          </div>
                        </button>
                      )
                    }

                    const g = ch.guestId ? guestById.get(ch.guestId) : undefined
                    const isAbs = g?.attendanceStatus === 'tidak_hadir'
                    const arr = g && !isAbs ? (arrivedByGuest.get(g.id) ?? 0) : 0
                    const arrivedNotSeated = Boolean(g && !isAbs && arr > 0 && ch.seatedState !== 'duduk')
                    const gValidChairs = g ? g.chairIds.filter((cid) => allChairsById.has(cid)) : []
                    const gIdx = g && gValidChairs.length > 1 ? gValidChairs.indexOf(ch.id) + 1 : 0

                    return (
                      <div
                        key={ch.id}
                        className={`rounded-xl border px-2.5 py-2 text-xs transition-colors ${
                          isAbs
                            ? 'border-absent-text/45 bg-absent-bg/35'
                            : arrivedNotSeated
                              ? 'border-warn-text/45 bg-warn-bg/45'
                              : g
                                ? 'border-line bg-canvas'
                                : 'border-dashed border-line bg-surface hover:border-primary-solid'
                        }`}
                      >
                        <div className="flex items-start gap-1.5">
                          {g && onStartSeatDrag && (
                            <span
                              onPointerDown={(e) => {
                                e.stopPropagation()
                                onStartSeatDrag(g, ch.id, e.clientX, e.clientY)
                              }}
                              title="Seret untuk memindahkan kursi ini"
                              className="mt-0.5 flex h-5 w-4 shrink-0 cursor-grab items-center justify-center text-mute hover:text-ink [touch-action:none]"
                            >
                              <GripVertical size={13} strokeWidth={1.9} />
                            </span>
                          )}
                          <button
                            type="button"
                            onClick={() => onSelectChair(ch.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-start gap-1.5">
                              <span className="mt-0.5 shrink-0 rounded bg-subtle px-1.5 py-px text-[10px] font-extrabold tabular-nums text-mute">
                                #{idx + 1}
                              </span>
                              <p className={`min-w-0 flex-1 break-words font-bold leading-snug ${g ? 'text-ink' : 'text-mute'}`}>
                                {g
                                  ? `${fullName(g)}${gIdx > 0 ? ` (${gIdx}/${gValidChairs.length})` : ''}`
                                  : 'Kursi kosong — ketuk untuk isi'}
                              </p>
                            </div>
                          </button>
                        </div>

                        {g && (
                          <div className={`mt-1.5 flex items-center justify-between gap-2 ${onStartSeatDrag ? 'pl-5' : ''}`}>
                            <span className="shrink-0 whitespace-nowrap text-[10px] font-semibold text-mute">
                              {isAbs ? 'Tidak hadir' : arr > 0 || g.attendanceStatus === 'hadir' ? 'Hadir' : 'Belum hadir'}
                            </span>
                            <div className="flex shrink-0 items-center gap-1">
                              {isAbs ? (
                                <button
                                  type="button"
                                  onClick={() => onSelectChair(ch.id)}
                                  className="rounded-lg bg-absent-solid px-2 py-1 text-[10px] font-bold text-white"
                                >
                                  Alihkan
                                </button>
                              ) : (
                                <>
                                  {onQuickCheckIn && arr === 0 && g.attendanceStatus !== 'hadir' && (
                                    <button
                                      type="button"
                                      onClick={async (e) => {
                                        e.stopPropagation()
                                        const res = await onQuickCheckIn(g.id, g.peopleInvited)
                                        flashNotice(res.message)
                                      }}
                                      className="flex min-h-[26px] shrink-0 items-center gap-1 rounded-lg bg-primary-bg px-2 text-[10px] font-extrabold text-primary-text"
                                    >
                                      <UserCheck size={11} strokeWidth={2} aria-hidden /> Hadir
                                    </button>
                                  )}
                                  {(arr > 0 || g.attendanceStatus === 'hadir') && (
                                    <div
                                      className="inline-flex shrink-0 items-center gap-0.5 rounded-lg bg-subtle p-0.5"
                                      role="group"
                                      aria-label={`Status duduk ${fullName(g)}`}
                                    >
                                      {(
                                        [
                                          { id: 'untracked', label: 'Belum' },
                                          { id: 'duduk', label: 'Duduk' },
                                          { id: 'sedang_pergi', label: 'Pergi' },
                                        ] as { id: SeatedState; label: string }[]
                                      ).map((st) => (
                                        <button
                                          key={st.id}
                                          type="button"
                                          aria-pressed={ch.seatedState === st.id}
                                          onClick={() => {
                                            if (ch.seatedState === st.id) return
                                            if (onSetSeated) onSetSeated(ch.id, st.id)
                                            else void updateSeatedWithAutoEnable(ch.id, st.id)
                                          }}
                                          className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold transition-colors ${
                                            ch.seatedState === st.id
                                              ? st.id === 'duduk'
                                                ? 'bg-primary-solid text-white'
                                                : 'bg-surface text-primary-text shadow-soft'
                                              : 'text-ink/75 hover:text-ink'
                                          }`}
                                        >
                                          {st.label}
                                        </button>
                                      ))}
                                    </div>
                                  )}
                                </>
                              )}
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                </div>
              </div>
            )}

            {/* ---- PANTAU ACARA: SOFA / KURSI PANJANG ---- */}
            {pantauMode && subPanel === 'pantau' && selectedChair && isSelectedSofa && (() => {
              const slots = selectedSofaSlots
              const freeCount = slots.length - sofaOccupiedCount
              const firstEmptyIdx = slots.findIndex((s) => !s.guestId)
              const firstRedIdx = slots.findIndex((s) => {
                const sg = s.guestId ? guestById.get(s.guestId) : undefined
                return Boolean(s.guestId && (!sg || sg.attendanceStatus === 'tidak_hadir'))
              })
              const hasRedSlot = firstRedIdx >= 0
              const validSelectedSlot =
                selectedChairSlotIdx !== null &&
                selectedChairSlotIdx !== undefined &&
                selectedChairSlotIdx >= 0 &&
                selectedChairSlotIdx < slots.length
                  ? selectedChairSlotIdx
                  : null
              const focusedSlotIdx =
                validSelectedSlot !== null ? validSelectedSlot : firstEmptyIdx >= 0 ? firstEmptyIdx : hasRedSlot ? firstRedIdx : 0
              const targetFillSlotIdx =
                validSelectedSlot !== null &&
                (!slots[validSelectedSlot].guestId ||
                  guestById.get(slots[validSelectedSlot].guestId!)?.attendanceStatus === 'tidak_hadir')
                  ? validSelectedSlot
                  : firstEmptyIdx >= 0
                    ? firstEmptyIdx
                    : firstRedIdx

              return (
                <div className="space-y-2.5">
                  <div className="space-y-1.5">
                    {slots.map((sl, idx) => {
                      const sg = sl.guestId ? guestById.get(sl.guestId) : undefined
                      const isAbs = Boolean(sl.guestId && (!sg || sg.attendanceStatus === 'tidak_hadir'))
                      const arr = sg && !isAbs ? (arrivedByGuest.get(sg.id) ?? 0) : 0
                      const isFocused = focusedSlotIdx === idx

                      if (!sl.guestId) {
                        return (
                          <button
                            key={idx}
                            type="button"
                            onClick={() => onSelectChairSlot?.(idx)}
                            className={`flex w-full items-center justify-between gap-2 rounded-xl border border-dashed px-2.5 py-2 text-left text-xs transition-colors ${
                              isFocused
                                ? 'border-primary-solid bg-primary-bg/30 text-primary-text'
                                : 'border-line bg-surface text-mute hover:border-primary-solid hover:text-ink'
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums text-mute">
                                #{idx + 1}
                              </span>
                              <span className="font-bold">Dudukan kosong</span>
                            </div>
                            <span className="text-[10px] font-bold text-primary-text">
                              {isFocused ? 'Target aktif' : 'Pilih'}
                            </span>
                          </button>
                        )
                      }

                      return (
                        <div
                          key={idx}
                          onClick={() => onSelectChairSlot?.(idx)}
                          className={`space-y-1.5 rounded-xl border p-2 text-xs transition-colors ${
                            isAbs
                              ? 'border-absent-text/45 bg-absent-bg/40'
                              : arr > 0 && sl.seatedState !== 'duduk'
                                ? 'border-warn-text/45 bg-warn-bg/40'
                                : isFocused
                                  ? 'border-primary-solid bg-canvas'
                                  : 'border-line bg-canvas'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-1.5">
                            <div className="flex min-w-0 flex-1 items-center gap-1.5">
                              {sg && onStartSeatDrag && (
                                <span
                                  onPointerDown={(e) => {
                                    e.stopPropagation()
                                    onStartSeatDrag(sg, selectedChair.id, e.clientX, e.clientY, idx)
                                  }}
                                  title={`Seret untuk memindahkan dudukan #${idx + 1}`}
                                  className="flex h-5 w-4 shrink-0 cursor-grab items-center justify-center text-mute hover:text-ink [touch-action:none]"
                                >
                                  <GripVertical size={13} strokeWidth={1.9} />
                                </span>
                              )}
                              <span className="rounded bg-subtle px-1.5 py-px text-[10px] font-extrabold tabular-nums text-mute">
                                #{idx + 1}
                              </span>
                              <p className="truncate font-bold text-ink">{sg ? fullName(sg) : 'Tamu'}</p>
                            </div>
                            <button
                              type="button"
                              onClick={async (e) => {
                                e.stopPropagation()
                                await onPushUndo()
                                const res = await releaseChairSeat(selectedChair.id, idx)
                                flashNotice(res.ok ? `Dudukan #${idx + 1} dikosongkan` : res.message)
                              }}
                              className="rounded-lg border border-line bg-surface px-2 py-0.5 text-[10px] font-bold text-mute hover:bg-warn-bg hover:text-warn-text"
                            >
                              Lepas
                            </button>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold text-mute">
                              {isAbs
                                ? 'Tidak hadir'
                                : arr > 0
                                  ? sl.seatedState === 'duduk'
                                    ? 'Hadir · Duduk'
                                    : sl.seatedState === 'sedang_pergi'
                                      ? 'Hadir · Pergi'
                                      : 'Hadir · Blm duduk'
                                  : 'Belum hadir'}
                            </span>

                            {!isAbs ? (
                              sg && (arr > 0 || sg.attendanceStatus === 'hadir') ? (
                                <div className="inline-flex rounded-lg bg-subtle p-0.5">
                                  {(
                                    [
                                      { id: 'untracked', label: 'Blm' },
                                      { id: 'duduk', label: 'Duduk' },
                                      { id: 'sedang_pergi', label: 'Pergi' },
                                    ] as { id: SeatedState; label: string }[]
                                  ).map((st) => (
                                    <button
                                      key={st.id}
                                      type="button"
                                      aria-pressed={sl.seatedState === st.id}
                                      onClick={(e) => {
                                        e.stopPropagation()
                                        void updateSeatedWithAutoEnable(selectedChair.id, st.id, idx)
                                      }}
                                      className={`rounded-md px-1.5 py-0.5 text-[10px] font-extrabold ${
                                        sl.seatedState === st.id
                                          ? st.id === 'duduk'
                                            ? 'bg-primary-solid text-white'
                                            : 'bg-surface text-primary-text shadow-soft'
                                          : 'text-ink/75 hover:text-ink'
                                      }`}
                                    >
                                      {st.label}
                                    </button>
                                  ))}
                                </div>
                              ) : (
                                sg && onQuickCheckIn && (
                                  <button
                                    type="button"
                                    onClick={async (e) => {
                                      e.stopPropagation()
                                      const res = await onQuickCheckIn(sg.id, sg.peopleInvited)
                                      flashNotice(res.message)
                                    }}
                                    className="inline-flex min-h-[24px] items-center gap-1 rounded-lg bg-primary-bg px-2 text-[10px] font-extrabold text-primary-text"
                                  >
                                    <UserCheck size={11} strokeWidth={2} aria-hidden /> Hadir
                                  </button>
                                )
                              )
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation()
                                  onSelectChairSlot?.(idx)
                                }}
                                className="rounded-lg bg-absent-solid px-2 py-0.5 text-[10px] font-bold text-white"
                              >
                                Alihkan ↓
                              </button>
                            )}
                          </div>
                        </div>
                      )
                    })}
                  </div>

                  {(freeCount > 0 || hasRedSlot) && (
                    <div className="space-y-1.5 border-t border-line pt-2.5">
                      <span className="block text-[11px] font-bold text-ink">
                        {targetFillSlotIdx >= 0 ? `Isi dudukan #${targetFillSlotIdx + 1}` : 'Pilih tamu'}
                      </span>
                      <input
                        type="search"
                        value={assignSearch}
                        onChange={(e) => setAssignSearch(e.target.value)}
                        placeholder="Cari nama tamu..."
                        className="field !min-h-[34px] text-xs [&::-webkit-search-cancel-button]:hidden"
                      />
                      <div className="max-h-40 space-y-1 overflow-y-auto [overscroll-behavior:contain]">
                        {candidates.slice(0, 30).map((g) => {
                          const arr = arrivedByGuest.get(g.id) ?? 0
                          const alreadySeatedElsewhere = g.chairIds.length > 0 || Boolean(g.tableId)
                          const canSingleSlotBtn =
                            targetFillSlotIdx >= 0 && g.peopleInvited > 1 && !alreadySeatedElsewhere && freeCount >= 2

                          return (
                            <div key={g.id} className="flex items-stretch gap-1">
                              <button
                                type="button"
                                onClick={async () => {
                                  await onPushUndo()
                                  if (targetFillSlotIdx >= 0 && (alreadySeatedElsewhere || validSelectedSlot !== null)) {
                                    await assignGuestToChairSlot(g.id, selectedChair.id, targetFillSlotIdx)
                                    flashNotice(`${fullName(g)} masuk dudukan #${targetFillSlotIdx + 1}`)
                                  } else {
                                    const moveRes = await moveOrSwapGuestChair(g.id, selectedChair.id)
                                    flashNotice(
                                      moveRes.status === 'occupied'
                                        ? `Kursi sudah ditempati oleh ${moveRes.occupiedBy}`
                                        : `${fullName(g)} ditempatkan di ${selectedChair.label}`,
                                    )
                                  }
                                }}
                                className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2.5 py-1.5 text-left text-xs hover:border-primary-solid hover:bg-subtle"
                              >
                                <div className="min-w-0">
                                  <p className="truncate font-bold text-ink">{fullName(g)}</p>
                                  <p className="text-[10px] text-mute">
                                    {arr > 0 ? 'Sudah hadir' : 'Belum hadir'}
                                    {alreadySeatedElsewhere ? ' · +1 dudukan' : ''}
                                  </p>
                                </div>
                                <span
                                  className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold tabular-nums ${
                                    arr > 0 ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-ink'
                                  }`}
                                >
                                  {alreadySeatedElsewhere ? '1 slot' : `${g.peopleInvited} org`}
                                </span>
                              </button>
                              {canSingleSlotBtn && (
                                <button
                                  type="button"
                                  title={`Masukkan 1 orang ke dudukan #${targetFillSlotIdx + 1}`}
                                  onClick={async () => {
                                    await onPushUndo()
                                    await assignGuestToChairSlot(g.id, selectedChair.id, targetFillSlotIdx)
                                    flashNotice(`1 dudukan (${fullName(g)}) di #${targetFillSlotIdx + 1}`)
                                  }}
                                  className="shrink-0 rounded-xl border border-primary-solid/40 bg-primary-bg/60 px-2 text-[10px] font-extrabold text-primary-text hover:bg-primary-bg"
                                >
                                  +1
                                </button>
                              )}
                            </div>
                          )
                        })}
                        {candidates.length === 0 && (
                          <p className="py-2 text-center text-xs text-mute">Tidak ada tamu yang cocok.</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            })()}

            {/* ---- PANTAU ACARA: KURSI TUNGGAL ---- */}
            {pantauMode && subPanel === 'pantau' && selectedChair && !isSelectedSofa && (
              <div className="space-y-2.5">
                {selectedChairGuest && (
                  <div
                    className={`rounded-xl border p-2.5 ${
                      isChairAbsent
                        ? 'border-absent-text/45 bg-absent-bg/50'
                        : chairArrived > 0 && selectedChair.seatedState !== 'duduk'
                          ? 'border-warn-text/45 bg-warn-bg/40'
                          : 'border-line bg-subtle/45'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div>
                        <p className="font-display text-sm font-bold leading-snug text-ink">
                          {fullName(selectedChairGuest)}
                        </p>
                        {partySeatTotal > 1 && (
                          <p className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-primary-bg px-2 py-0.5 text-[10px] font-extrabold text-primary-text">
                            <Users size={10} strokeWidth={2} aria-hidden />
                            Rombongan {partySeatIndex}/{partySeatTotal}
                          </p>
                        )}
                      </div>
                      <StatusPill
                        arrived={chairArrived}
                        invited={selectedChairGuest.peopleInvited}
                        attendanceStatus={selectedChairGuest.attendanceStatus}
                      />
                    </div>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1">
                      <GuestPills g={selectedChairGuest} />
                    </div>
                    {selectedChairGuest.note && (
                      <p className="mt-1.5 text-xs text-ink">Catatan: {selectedChairGuest.note}</p>
                    )}
                    {selectedChair.seatedUpdatedAt && selectedChair.seatedState !== 'untracked' && (
                      <p className="mt-1.5 inline-flex items-center gap-1 text-[10px] tabular-nums text-mute">
                        <Clock size={10} strokeWidth={2} aria-hidden /> Diperbarui {formatTime(selectedChair.seatedUpdatedAt)}
                      </p>
                    )}

                    {partySeatTotal > 1 && (
                      <div className="mt-2 space-y-1.5 border-t border-line pt-2">
                        <div className="flex items-center justify-between">
                          <span className="text-[10px] font-bold text-mute">Kursi rombongan</span>
                          {!isChairAbsent && (chairArrived > 0 || selectedChairGuest.attendanceStatus === 'hadir') && (
                            <button
                              type="button"
                              onClick={async () => {
                                await Promise.all(partyChairIds.map((cid) => updateSeatedWithAutoEnable(cid, 'duduk')))
                                flashNotice(`Seluruh ${partySeatTotal} kursi ${selectedChairGuest.name} ditandai Duduk`)
                              }}
                              className="text-[10px] font-extrabold text-primary-text underline underline-offset-2"
                            >
                              Semua {partySeatTotal} Duduk
                            </button>
                          )}
                        </div>
                        <div className="flex flex-wrap gap-1">
                          {partyChairIds.map((cid, i) => {
                            const ch = allChairsById.get(cid)
                            const isThis = cid === selectedChair.id
                            return (
                              <button
                                key={cid}
                                type="button"
                                onClick={() => onSelectChair(cid)}
                                className={`rounded-lg border px-2 py-0.5 text-[10px] font-extrabold tabular-nums ${
                                  isThis
                                    ? 'border-primary-solid bg-primary-solid text-white'
                                    : 'border-line bg-surface text-ink hover:border-primary-solid'
                                }`}
                              >
                                #{i + 1} · {ch?.label ?? cid}
                              </button>
                            )
                          })}
                        </div>
                        <div className="grid grid-cols-2 gap-1.5 pt-1">
                          {onStartMoveGuestMode && (
                            <button
                              type="button"
                              onClick={() =>
                                onStartMoveGuestMode({
                                  scope: 'bundle',
                                  guest: selectedChairGuest,
                                })
                              }
                              className="btn-tint !min-h-[32px] !px-2 text-[11px]"
                            >
                              <Users size={12} strokeWidth={2} aria-hidden /> Pindah semua ({partySeatTotal})
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              await onPushUndo()
                              await releaseAllGuestChairs(selectedChairGuest.id)
                              flashNotice(`Seluruh ${partySeatTotal} kursi ${selectedChairGuest.name} dikosongkan`)
                            }}
                            className="btn-soft !min-h-[32px] !px-2 text-[11px]"
                          >
                            <UserMinus size={12} strokeWidth={2} aria-hidden /> Lepas semua
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                )}

                {(!selectedChairGuest || isChairAbsent) && (
                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-bold text-ink">
                      {isChairAbsent ? 'Alihkan kursi merah ke tamu lain' : `Isi kursi ${selectedChair.label}`}
                    </span>
                    <input
                      type="search"
                      value={assignSearch}
                      onChange={(e) => setAssignSearch(e.target.value)}
                      placeholder="Cari nama tamu..."
                      className="field !min-h-[34px] text-xs [&::-webkit-search-cancel-button]:hidden"
                    />
                    <div className="max-h-44 space-y-1 overflow-y-auto [overscroll-behavior:contain]">
                      {candidates.slice(0, 30).map((g) => {
                        const arr = arrivedByGuest.get(g.id) ?? 0
                        const alreadySeatedElsewhere = g.chairIds.length > 0 || Boolean(g.tableId)
                        return (
                          <button
                            key={g.id}
                            type="button"
                            onClick={async () => {
                              await onPushUndo()
                              const moveRes = await moveOrSwapGuestChair(g.id, selectedChair.id)
                              flashNotice(
                                moveRes.status === 'occupied'
                                  ? `Kursi sudah ditempati oleh ${moveRes.occupiedBy}`
                                  : `${fullName(g)} ditempatkan di ${selectedChair.label}`,
                              )
                            }}
                            className="flex w-full items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2.5 py-1.5 text-left text-xs hover:border-primary-solid hover:bg-subtle"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-bold text-ink">{fullName(g)}</p>
                              <p className="text-[10px] text-mute">
                                {arr > 0 ? 'Sudah hadir' : 'Belum hadir'}
                                {alreadySeatedElsewhere ? ' · Pindah kursi' : ''}
                              </p>
                            </div>
                            <span
                              className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-extrabold tabular-nums ${
                                arr > 0 ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-ink'
                              }`}
                            >
                              {g.peopleInvited} org
                            </span>
                          </button>
                        )
                      })}
                      {candidates.length === 0 && (
                        <p className="py-2 text-center text-xs text-mute">Tidak ada tamu yang cocok.</p>
                      )}
                    </div>
                  </div>
                )}

                {selectedChair.tableId && onSelectParentTable && (
                  <button
                    type="button"
                    onClick={() => onSelectParentTable(selectedChair.tableId!)}
                    className="w-full rounded-xl border border-line bg-canvas py-1.5 text-center text-[11px] font-bold text-primary-text hover:bg-subtle"
                  >
                    Lihat seluruh kursi meja ini
                  </button>
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* ==================== BILAH KONTEKSTUAL MELAYANG (TANPA SIDEBAR KANAN) ==================== */}
      <div
        role="toolbar"
        aria-label="Aksi cepat objek terpilih"
        className="floor-island floor-pop-up pointer-events-auto flex max-w-full flex-wrap items-center justify-center gap-1 rounded-2xl p-1"
      >
        {/* ---------- ATUR DENAH: MULTI-SELECT ---------- */}
        {!pantauMode && multiCount > 1 && (
          <>
            <span className="px-2 text-xs font-extrabold tabular-nums text-ink">{multiCount} objek</span>

            {multiAttachCandidate && onAttachMultiToTable && (
              <button
                type="button"
                onClick={() =>
                  onAttachMultiToTable(multiAttachCandidate.table.id, multiAttachCandidate.chairIds)
                }
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary-solid px-2.5 text-xs font-bold text-white transition-[transform,filter] duration-[120ms] ease-out hover:brightness-95 active:scale-[0.97]"
              >
                <Link2 size={13} strokeWidth={2} aria-hidden /> Pasang ke {multiAttachCandidate.table.name}
              </button>
            )}

            <button
              type="button"
              aria-expanded={subPanel === 'align'}
              onClick={() => toggleSub('align')}
              title="Perataan & distribusi objek"
              className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-bold transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
                subPanel === 'align' ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
              }`}
            >
              <LayoutGrid size={14} strokeWidth={1.9} aria-hidden />
              <span>Rata</span>
            </button>

            <span className="h-5 w-px bg-line" aria-hidden />

            <button type="button" disabled={selectionLocked} onClick={onToggleOrientation90} title="Putar 90° (R)" aria-label="Putar 90 derajat" className={barIconBtn}>
              <RotateCw size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button type="button" disabled={selectionLocked || !onFlipHorizontal} onClick={onFlipHorizontal} title="Balik horizontal (Shift+H)" aria-label="Balik horizontal" className={barIconBtn}>
              <FlipVertical2 size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button type="button" disabled={selectionLocked || !onFlipVertical} onClick={onFlipVertical} title="Balik vertikal (Shift+V)" aria-label="Balik vertikal" className={barIconBtn}>
              <FlipHorizontal2 size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button
              type="button"
              onClick={onToggleLockSelected}
              title={selectionLocked ? 'Buka kunci posisi' : 'Kunci posisi'}
              aria-label={selectionLocked ? 'Buka kunci posisi' : 'Kunci posisi'}
              aria-pressed={selectionLocked}
              className={`${barIconBtn} ${selectionLocked ? '!bg-warn-bg !text-warn-text' : ''}`}
            >
              {selectionLocked ? <Lock size={15} strokeWidth={1.9} aria-hidden /> : <Unlock size={15} strokeWidth={1.9} aria-hidden />}
            </button>

            <span className="h-5 w-px bg-line" aria-hidden />

            <button
              type="button"
              disabled={selectionLocked}
              onClick={onDeleteMulti}
              title={`Hapus ${multiCount} objek terpilih`}
              aria-label={`Hapus ${multiCount} objek terpilih`}
              className={`${barIconBtn} hover:!bg-warn-bg hover:!text-warn-text`}
            >
              <Trash2 size={15} strokeWidth={1.9} aria-hidden />
            </button>
          </>
        )}

        {/* ---------- ATUR DENAH: MEJA TUNGGAL ---------- */}
        {!pantauMode && multiCount <= 1 && selectedTable && (
          <>
            <span className="max-w-[8rem] truncate pl-2 pr-1 text-xs font-extrabold text-ink">{selectedTable.name}</span>
            <span className="rounded-full bg-subtle px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-mute">
              {tableSeatUnits}k
            </span>

            <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />

            <button
              type="button"
              aria-expanded={subPanel === 'edit'}
              onClick={() => toggleSub('edit')}
              title="Ubah nama, bentuk, dan kursi meja"
              className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-bold transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
                subPanel === 'edit' ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
              }`}
            >
              <Pencil size={13} strokeWidth={1.9} aria-hidden />
              <span>Ubah</span>
            </button>

            <button
              type="button"
              disabled={selectionLocked}
              onClick={() => void handleAddChair('single')}
              title="Tambah 1 kursi biasa mengelilingi meja"
              className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary-bg px-2 text-xs font-bold text-primary-text transition-[transform,filter] duration-[120ms] ease-out hover:brightness-95 active:scale-[0.97] disabled:opacity-35"
            >
              <Plus size={13} strokeWidth={2.2} aria-hidden />
              <span>Kursi</span>
            </button>

            {selectedTableChairs.length > 0 && (
              <button
                type="button"
                disabled={selectionLocked}
                aria-expanded={subPanel === 'layout'}
                onClick={() => toggleSub('layout')}
                title="Susun kursi otomatis (Keliling, 2 Sisi, 1 Sisi)"
                aria-label="Susun kursi otomatis"
                className={`${barIconBtn} ${subPanel === 'layout' ? '!bg-primary-solid !text-white' : ''}`}
              >
                <Wand2 size={15} strokeWidth={1.9} aria-hidden />
              </button>
            )}

            <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />

            <button type="button" disabled={selectionLocked} onClick={onToggleOrientation90} title="Putar 90° (R)" aria-label="Putar meja 90 derajat" className={barIconBtn}>
              <RotateCw size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button type="button" disabled={selectionLocked || !onFlipHorizontal} onClick={onFlipHorizontal} title="Balik horizontal (Shift+H)" aria-label="Balik horizontal" className={barIconBtn}>
              <FlipVertical2 size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button type="button" disabled={selectionLocked || !onFlipVertical} onClick={onFlipVertical} title="Balik vertikal (Shift+V)" aria-label="Balik vertikal" className={barIconBtn}>
              <FlipHorizontal2 size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button
              type="button"
              onClick={onToggleLockSelected}
              title={selectionLocked ? 'Buka kunci posisi meja' : 'Kunci posisi meja'}
              aria-label={selectionLocked ? 'Buka kunci posisi meja' : 'Kunci posisi meja'}
              aria-pressed={selectionLocked}
              className={`${barIconBtn} ${selectionLocked ? '!bg-warn-bg !text-warn-text' : ''}`}
            >
              {selectionLocked ? <Lock size={15} strokeWidth={1.9} aria-hidden /> : <Unlock size={15} strokeWidth={1.9} aria-hidden />}
            </button>

            <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />

            <button type="button" onClick={() => onDuplicateTable(selectedTable)} title="Duplikat meja" aria-label="Duplikat meja" className={barIconBtn}>
              <Copy size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button
              type="button"
              disabled={selectionLocked}
              onClick={() => (confirmDelete ? onDeleteTable(selectedTable) : setConfirmDelete(true))}
              title={confirmDelete ? `Ketuk lagi untuk menghapus ${selectedTable.name}` : 'Hapus meja'}
              aria-label={confirmDelete ? 'Konfirmasi hapus meja' : 'Hapus meja'}
              className={`${barIconBtn} ${confirmDelete ? '!bg-warn-text !text-white' : 'hover:!bg-warn-bg hover:!text-warn-text'}`}
            >
              <Trash2 size={15} strokeWidth={1.9} aria-hidden />
            </button>
          </>
        )}

        {/* ---------- ATUR DENAH: KURSI TUNGGAL / SOFA ---------- */}
        {!pantauMode && multiCount <= 1 && selectedChair && (
          <>
            <span className="max-w-[7rem] truncate pl-2 pr-1 text-xs font-extrabold text-ink">{selectedChair.label}</span>

            <div className="inline-flex items-center gap-0.5 rounded-lg bg-subtle px-1 py-0.5 font-bold tabular-nums">
              <button
                type="button"
                aria-label="Kurangi dudukan"
                disabled={selectionLocked || (selectedChair.seatCount || 1) <= 1}
                onClick={() => onChangeSofaSeats(selectedChair, Math.max(1, (selectedChair.seatCount || 1) - 1))}
                className="flex h-6 w-6 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-35"
              >
                <Minus size={11} strokeWidth={2} aria-hidden />
              </button>
              <span className="min-w-[1.5rem] text-center text-[11px] text-ink">{selectedChair.seatCount || 1}D</span>
              <button
                type="button"
                aria-label="Tambah dudukan"
                disabled={selectionLocked || (selectedChair.seatCount || 1) >= 10}
                onClick={() => onChangeSofaSeats(selectedChair, Math.min(10, (selectedChair.seatCount || 1) + 1))}
                className="flex h-6 w-6 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-35"
              >
                <Plus size={11} strokeWidth={2} aria-hidden />
              </button>
            </div>

            {selectedChair.tableId ? (
              <button
                type="button"
                disabled={selectionLocked}
                onClick={async () => {
                  await onPushUndo()
                  await detachChairsFromTable([selectedChair.id])
                  flashNotice('Kursi dilepas menjadi kursi mandiri')
                }}
                title="Lepas kursi dari meja"
                aria-label="Lepas kursi dari meja"
                className={barIconBtn}
              >
                <Unlink2 size={15} strokeWidth={1.9} aria-hidden />
              </button>
            ) : roomTables.length > 0 ? (
              <button
                type="button"
                disabled={selectionLocked}
                aria-expanded={subPanel === 'attach'}
                onClick={() => toggleSub('attach')}
                title="Pasang kursi mandiri ke meja"
                aria-label="Pasang kursi ke meja"
                className={`${barIconBtn} ${subPanel === 'attach' ? '!bg-primary-solid !text-white' : ''}`}
              >
                <Link2 size={15} strokeWidth={1.9} aria-hidden />
              </button>
            ) : null}

            <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />

            <button type="button" disabled={selectionLocked} onClick={onToggleOrientation90} title="Putar 90° (R)" aria-label="Putar 90 derajat" className={barIconBtn}>
              <RotateCw size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button type="button" disabled={selectionLocked || !onFlipHorizontal} onClick={onFlipHorizontal} title="Balik horizontal (Shift+H)" aria-label="Balik horizontal" className={barIconBtn}>
              <FlipVertical2 size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button type="button" disabled={selectionLocked || !onFlipVertical} onClick={onFlipVertical} title="Balik vertikal (Shift+V)" aria-label="Balik vertikal" className={barIconBtn}>
              <FlipHorizontal2 size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button
              type="button"
              onClick={onToggleLockSelected}
              title={selectionLocked ? 'Buka kunci posisi kursi' : 'Kunci posisi kursi'}
              aria-label={selectionLocked ? 'Buka kunci posisi kursi' : 'Kunci posisi kursi'}
              aria-pressed={selectionLocked}
              className={`${barIconBtn} ${selectionLocked ? '!bg-warn-bg !text-warn-text' : ''}`}
            >
              {selectionLocked ? <Lock size={15} strokeWidth={1.9} aria-hidden /> : <Unlock size={15} strokeWidth={1.9} aria-hidden />}
            </button>

            <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />

            <button
              type="button"
              disabled={selectionLocked}
              onClick={() => (confirmDelete ? onDeleteChair(selectedChair) : setConfirmDelete(true))}
              title={confirmDelete ? 'Ketuk lagi untuk menghapus kursi' : 'Hapus kursi'}
              aria-label="Hapus kursi"
              className={`${barIconBtn} ${confirmDelete ? '!bg-warn-text !text-white' : 'hover:!bg-warn-bg hover:!text-warn-text'}`}
            >
              <Trash2 size={15} strokeWidth={1.9} aria-hidden />
            </button>
          </>
        )}

        {/* ---------- ATUR DENAH: FASILITAS / AREA ---------- */}
        {!pantauMode && multiCount <= 1 && selectedBlock && (
          <>
            <span className="max-w-[9rem] truncate pl-2 pr-1 text-xs font-extrabold text-ink">{selectedBlock.label}</span>

            <button
              type="button"
              aria-expanded={subPanel === 'edit'}
              onClick={() => toggleSub('edit')}
              title="Ubah label & jenis fasilitas/area"
              className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-bold transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
                subPanel === 'edit' ? 'bg-primary-solid text-white' : 'text-ink hover:bg-subtle'
              }`}
            >
              <Pencil size={13} strokeWidth={1.9} aria-hidden />
              <span>Ubah</span>
            </button>

            <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />

            <button type="button" disabled={selectionLocked} onClick={onToggleOrientation90} title="Putar 90° (R)" aria-label="Putar 90 derajat" className={barIconBtn}>
              <RotateCw size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button type="button" disabled={selectionLocked || !onFlipHorizontal} onClick={onFlipHorizontal} title="Balik horizontal (Shift+H)" aria-label="Balik horizontal" className={barIconBtn}>
              <FlipVertical2 size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button type="button" disabled={selectionLocked || !onFlipVertical} onClick={onFlipVertical} title="Balik vertikal (Shift+V)" aria-label="Balik vertikal" className={barIconBtn}>
              <FlipHorizontal2 size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button
              type="button"
              onClick={onToggleLockSelected}
              title={selectionLocked ? 'Buka kunci posisi' : 'Kunci posisi'}
              aria-label={selectionLocked ? 'Buka kunci posisi' : 'Kunci posisi'}
              aria-pressed={selectionLocked}
              className={`${barIconBtn} ${selectionLocked ? '!bg-warn-bg !text-warn-text' : ''}`}
            >
              {selectionLocked ? <Lock size={15} strokeWidth={1.9} aria-hidden /> : <Unlock size={15} strokeWidth={1.9} aria-hidden />}
            </button>

            <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />

            <button type="button" onClick={() => onDuplicateBlock(selectedBlock)} title="Duplikat" aria-label="Duplikat elemen" className={barIconBtn}>
              <Copy size={15} strokeWidth={1.9} aria-hidden />
            </button>
            <button
              type="button"
              disabled={selectionLocked}
              onClick={() => (confirmDelete ? onDeleteBlock(selectedBlock) : setConfirmDelete(true))}
              title={confirmDelete ? 'Ketuk lagi untuk menghapus' : 'Hapus'}
              aria-label="Hapus elemen"
              className={`${barIconBtn} ${confirmDelete ? '!bg-warn-text !text-white' : 'hover:!bg-warn-bg hover:!text-warn-text'}`}
            >
              <Trash2 size={15} strokeWidth={1.9} aria-hidden />
            </button>
          </>
        )}

        {/* ---------- PANTAU ACARA: MEJA ---------- */}
        {pantauMode && selectedTable && (
          <>
            <span className="max-w-[8rem] truncate pl-2 pr-1 text-xs font-extrabold text-ink">{selectedTable.name}</span>
            <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] font-extrabold tabular-nums text-ink">
              {pantauTableStats.occupiedUnits}/{pantauTableStats.totalUnits}
            </span>

            {pantauTableStats.hasAnyArrivedUnseated && (
              <button
                type="button"
                onClick={() => void markAllTableArrivedSeated()}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary-solid px-2.5 text-xs font-bold text-white transition-[transform,filter] duration-[120ms] ease-out hover:brightness-95 active:scale-[0.97]"
              >
                <UserCheck size={13} strokeWidth={2} aria-hidden /> Semua Duduk
              </button>
            )}

            <button
              type="button"
              aria-expanded={subPanel === 'pantau'}
              onClick={() => toggleSub('pantau')}
              className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-bold transition-[transform,background-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
                subPanel === 'pantau' ? 'bg-primary-bg text-primary-text' : 'text-ink hover:bg-subtle'
              }`}
            >
              <span>Kursi</span>
              <ChevronUp
                size={13}
                strokeWidth={2}
                className={`transition-transform duration-[150ms] ease-out ${subPanel === 'pantau' ? 'rotate-180' : ''}`}
                aria-hidden
              />
            </button>
          </>
        )}

        {/* ---------- PANTAU ACARA: SOFA ---------- */}
        {pantauMode && selectedChair && isSelectedSofa && (
          <>
            <span className="max-w-[7rem] truncate pl-2 pr-1 text-xs font-extrabold text-ink">{selectedChair.label}</span>
            <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] font-extrabold tabular-nums text-ink">
              {sofaOccupiedCount}/{selectedSofaSlots.length}D
            </span>

            {sofaCanMarkAllSeated && (
              <button
                type="button"
                onClick={async () => {
                  const tasks: Promise<void>[] = []
                  for (let i = 0; i < selectedSofaSlots.length; i++) {
                    const sg = selectedSofaSlots[i].guestId ? guestById.get(selectedSofaSlots[i].guestId!) : undefined
                    if (
                      sg &&
                      sg.attendanceStatus !== 'tidak_hadir' &&
                      (arrivedByGuest.get(sg.id) ?? 0) > 0 &&
                      selectedSofaSlots[i].seatedState !== 'duduk'
                    ) {
                      tasks.push(updateSeatedWithAutoEnable(selectedChair.id, 'duduk', i))
                    }
                  }
                  await Promise.all(tasks)
                  flashNotice(`Tamu hadir di ${selectedChair.label} ditandai Duduk`)
                }}
                className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary-solid px-2.5 text-xs font-bold text-white active:scale-[0.97]"
              >
                <UserCheck size={13} strokeWidth={2} aria-hidden /> Semua Duduk
              </button>
            )}

            <button
              type="button"
              aria-expanded={subPanel === 'pantau'}
              onClick={() => toggleSub('pantau')}
              className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-bold ${
                subPanel === 'pantau' ? 'bg-primary-bg text-primary-text' : 'text-ink hover:bg-subtle'
              }`}
            >
              <span>Dudukan</span>
              <ChevronUp
                size={13}
                strokeWidth={2}
                className={`transition-transform duration-[150ms] ease-out ${subPanel === 'pantau' ? 'rotate-180' : ''}`}
                aria-hidden
              />
            </button>
          </>
        )}

        {/* ---------- PANTAU ACARA: KURSI TUNGGAL ---------- */}
        {pantauMode && selectedChair && !isSelectedSofa && (
          <>
            <span className="max-w-[9rem] truncate pl-2 pr-1 text-xs font-extrabold text-ink">
              {selectedChairGuest ? fullName(selectedChairGuest) : `${selectedChair.label} · Kosong`}
            </span>

            {selectedChairGuest && !isChairAbsent && (
              <>
                <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
                {chairArrived > 0 || selectedChairGuest.attendanceStatus === 'hadir' ? (
                  <div className="inline-flex items-center gap-0.5 rounded-lg bg-subtle p-0.5" role="group" aria-label="Status duduk">
                    {(
                      [
                        { id: 'untracked', label: 'Belum' },
                        { id: 'duduk', label: 'Duduk' },
                        { id: 'sedang_pergi', label: 'Pergi' },
                      ] as { id: SeatedState; label: string }[]
                    ).map((st) => (
                      <button
                        key={st.id}
                        type="button"
                        aria-pressed={selectedChair.seatedState === st.id}
                        onClick={() => {
                          if (selectedChair.seatedState === st.id) return
                          if (onSetSeated) onSetSeated(selectedChair.id, st.id)
                          else void updateSeatedWithAutoEnable(selectedChair.id, st.id)
                        }}
                        className={`h-7 rounded-md px-2 text-[11px] font-bold transition-colors ${
                          selectedChair.seatedState === st.id
                            ? st.id === 'duduk'
                              ? 'bg-primary-solid text-white'
                              : 'bg-surface text-primary-text shadow-soft'
                            : 'text-mute hover:text-ink'
                        }`}
                      >
                        {st.label}
                      </button>
                    ))}
                  </div>
                ) : (
                  onQuickCheckIn && (
                    <button
                      type="button"
                      onClick={async () => {
                        const res = await onQuickCheckIn(selectedChairGuest.id, selectedChairGuest.peopleInvited)
                        flashNotice(res.message)
                      }}
                      className="inline-flex h-8 items-center gap-1 rounded-lg bg-primary-bg px-2.5 text-xs font-bold text-primary-text active:scale-[0.97]"
                    >
                      <UserCheck size={13} strokeWidth={2} aria-hidden /> Hadir
                    </button>
                  )
                )}

                {onStartMoveGuestMode && (
                  <button
                    type="button"
                    onClick={() =>
                      onStartMoveGuestMode(
                        partySeatTotal > 1
                          ? {
                              scope: 'single_seat',
                              guest: selectedChairGuest,
                              fromChairId: selectedChair.id,
                              seatIndex: partySeatIndex,
                              seatTotal: partySeatTotal,
                            }
                          : { scope: 'bundle', guest: selectedChairGuest },
                      )
                    }
                    title={partySeatTotal > 1 ? `Pindah kursi #${partySeatIndex}` : 'Pindah kursi'}
                    aria-label="Pindah kursi"
                    className={barIconBtn}
                  >
                    <ArrowRightLeft size={14} strokeWidth={1.9} aria-hidden />
                  </button>
                )}

                <button
                  type="button"
                  onClick={async () => {
                    await onPushUndo()
                    const res = await releaseChairSeat(selectedChair.id)
                    flashNotice(res.ok ? `Kursi ${selectedChair.label} dikosongkan` : res.message)
                  }}
                  title="Kosongkan kursi ini"
                  aria-label="Kosongkan kursi ini"
                  className={`${barIconBtn} hover:!bg-warn-bg hover:!text-warn-text`}
                >
                  <UserMinus size={14} strokeWidth={1.9} aria-hidden />
                </button>
              </>
            )}

            <button
              type="button"
              aria-expanded={subPanel === 'pantau'}
              onClick={() => toggleSub('pantau')}
              title={selectedChairGuest ? 'Detail tamu & rombongan' : 'Pilih tamu untuk kursi ini'}
              className={`inline-flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-bold ${
                subPanel === 'pantau' ? 'bg-primary-bg text-primary-text' : 'text-ink hover:bg-subtle'
              }`}
            >
              <span>{!selectedChairGuest ? 'Isi' : isChairAbsent ? 'Alihkan' : 'Detail'}</span>
              <ChevronUp
                size={13}
                strokeWidth={2}
                className={`transition-transform duration-[150ms] ease-out ${subPanel === 'pantau' ? 'rotate-180' : ''}`}
                aria-hidden
              />
            </button>
          </>
        )}

        {/* Tombol tutup seragam */}
        <span className="h-5 w-px bg-line" aria-hidden />
        <button
          type="button"
          onClick={onClose}
          title="Tutup seleksi (Esc)"
          aria-label="Tutup seleksi"
          className={`${barIconBtn} !text-mute hover:!text-ink`}
        >
          <X size={15} strokeWidth={2} aria-hidden />
        </button>
      </div>
    </div>
  )
}
