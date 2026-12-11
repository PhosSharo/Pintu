import { useMemo, useState } from 'react'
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
import { formatTime, fullName, matchesQuery } from '../../lib/guests'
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

const FACILITY_KINDS: { kind: FloorBlockKind; label: string; Icon: React.ComponentType<{ size?: number }> }[] = [
  { kind: 'stage', label: 'Pelaminan', Icon: Crown },
  { kind: 'catering', label: 'Prasmanan', Icon: Utensils },
  { kind: 'entrance', label: 'Pintu Masuk', Icon: DoorOpen },
  { kind: 'custom', label: 'Fasilitas Lain', Icon: Sparkles },
]

const SHAPE_OPTIONS: { shape: TableShape; label: string; Icon: React.ComponentType<{ size?: number; className?: string }> }[] = [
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

export default function SelectionToolbar({
  pantauMode,
  popover,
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
  /**
   * Bila diisi, inspektor tampil sebagai popover kontekstual yang menempel pada
   * objek terpilih (bukan panel setinggi layar di tepi kanan). Posisi sudah
   * dijepit ke dalam kanvas oleh pemanggil sehingga objek terpilih tidak
   * pernah tertutup dan peta tetap terbaca.
   */
  popover?: PopoverPlacement | null
  seatedTrackingEnabled: boolean
  multiCount: number
  selectionLocked: boolean
  /** Terisi bila multi-select di Atur Denah mencakup tepat 1 meja + >=1 kursi mandiri yang siap ditempel ke meja itu. */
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
  /** Mengaktifkan pelacakan duduk saat Usher menandai kursi pertama kali. */
  onEnableSeatedTracking?: () => Promise<void>
  /** Tandai tamu hadir langsung dari Denah (aksi satu ketukan). */
  onQuickCheckIn?: (guestId: string, people: number) => Promise<{ ok: boolean; message: string }>
  /** Tandai status duduk tamu pada kursi terpilih, dengan auto-aktifkan pelacakan. */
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
  const [assignSearch, setAssignSearch] = useState('')
  const [confirmDelete, setConfirmDelete] = useState(false)
  const [inlineNotice, setInlineNotice] = useState<string | null>(null)
  /** Jumlah dudukan untuk kursi panjang yang akan ditambahkan ke meja terpilih. */
  const [sofaSeats, setSofaSeats] = useState(3)

  const guestById = useMemo(() => new Map(allGuests.map((g) => [g.id, g])), [allGuests])

  /** Total dudukan meja terpilih (kursi panjang dihitung sesuai dudukannya). */
  const tableSeatUnits = useMemo(
    () => selectedTableChairs.reduce((sum, c) => sum + Math.max(1, c.seatCount || 1), 0),
    [selectedTableChairs],
  )

  /**
   * Tambah satu kursi ke meja terpilih: hitung posisi dulu, simpan optimistis,
   * lalu susun ulang seluruh kursi mengelilingi meja. Kursi langsung tampil
   * rapi — tidak pernah melompat dari sudut kanvas.
   */
  const handleAddChair = async (kind: 'single' | 'sofa') => {
    if (!selectedTable) return
    await onPushUndo()
    try {
      await addChairToTable({
        tableId: selectedTable.id,
        chairKind: kind,
        seatCount: kind === 'sofa' ? sofaSeats : 1,
        // Data tersegar dari layar: kursi yang baru ditambah beberapa detik lalu
        // mungkin belum sampai ke cache tulis.
        table: selectedTable,
        existingChairs: selectedTableChairs,
      })
      flashNotice(
        kind === 'sofa'
          ? `+1 Kursi Panjang (${sofaSeats} dudukan) di ${selectedTable.name}`
          : `+1 Kursi di ${selectedTable.name}`,
      )
    } catch (err) {
      flashNotice(err instanceof Error ? err.message : 'Gagal menambah kursi')
    }
  }

  const isSelectedSofa = Boolean(
    selectedChair && (selectedChair.kind === 'sofa' || (selectedChair.seatCount ?? 1) >= 2),
  )
  const selectedSofaSlots = useMemo(
    () => (selectedChair && isSelectedSofa ? getChairSlots(selectedChair, selectedChairGuest?.peopleInvited) : []),
    [selectedChair, isSelectedSofa, selectedChairGuest?.peopleInvited],
  )

  const candidates = useMemo(() => {
    return allGuests
      .filter(
        (g) =>
          (isSelectedSofa
            ? !selectedSofaSlots.every((s) => s.guestId === g.id)
            : g.id !== selectedChairGuest?.id) &&
          g.attendanceStatus !== 'tidak_hadir' &&
          matchesQuery(g, assignSearch),
      )
      .sort((a, b) => {
        const aUn = a.chairIds.length === 0 && !a.tableId ? 0 : 1
        const bUn = b.chairIds.length === 0 && !b.tableId ? 0 : 1
        if (aUn !== bUn) return aUn - bUn
        const aArr = (arrivedByGuest.get(a.id) ?? 0) > 0 ? 0 : 1
        const bArr = (arrivedByGuest.get(b.id) ?? 0) > 0 ? 0 : 1
        if (aArr !== bArr) return aArr - bArr
        return a.name.localeCompare(b.name, 'id')
      })
  }, [allGuests, selectedChairGuest?.id, isSelectedSofa, selectedSofaSlots, assignSearch, arrivedByGuest])

  /**
   * Berapa orang pada undangan ini yang belum punya kursi DI MEJA INI.
   * Rombongan boleh terbagi antar meja, jadi yang dihitung hanya kursi meja ini —
   * Meja 3 tetap menawarkan 2 orang sisa walau 2 lainnya duduk di Meja 2.
   */
  const seatsShortOnSelectedTable = (g: Guest) => {
    if (!selectedTable) return 0
    const here = selectedTableChairs.filter((ch) =>
      getChairSlots(ch).some((s) => s.guestId === g.id),
    ).length
    return Math.max(0, g.peopleInvited - here)
  }

  if (pantauMode && selectedBlock && !selectedTable && !selectedChair) return null
  if (multiCount === 0 && !selectedTable && !selectedChair && !selectedBlock) return null

  const flashNotice = (msg: string) => {
    setInlineNotice(msg)
    setTimeout(() => setInlineNotice((cur) => (cur === msg ? null : cur)), 2500)
  }

  const tapGuard = useTapGuard()

  /**
   * Angkat segmen status duduk pada kursi. Key mencakup dudukan sehingga
   * pengaturan sofa per-dudukan tetap bisa berjalan berurutan, sementara
   * ketukan ganda pada segmen yang sama diabaikan.
   */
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

  // Informasi rombongan (bundle) untuk kursi yang sedang dipilih
  const partyChairIds = selectedChairGuest ? selectedChairGuest.chairIds.filter((id) => allChairsById.has(id)) : []
  const partySeatTotal = partyChairIds.length
  const partySeatIndex =
    selectedChair && partyChairIds.length > 0 ? Math.max(1, partyChairIds.indexOf(selectedChair.id) + 1) : 1

  const headerSub =
    multiCount > 1
      ? 'Pilihan Ganda'
      : selectedTable
        ? pantauMode
          ? 'Kursi & Tamu Meja'
          : 'Tata Letak Meja'
        : selectedChair
          ? selectedChair.kind === 'sofa' || (selectedChair.seatCount ?? 1) >= 2
            ? `Kursi Panjang (${selectedChair.seatCount} Dudukan)`
            : 'Kursi Biasa (1 Dudukan)'
          : selectedBlock?.elementType === 'fasilitas'
            ? 'Fasilitas Ruangan'
            : 'Area Tempat Duduk'

  const headerTitle =
    multiCount > 1
      ? `${multiCount} Objek Dipilih`
      : selectedTable
        ? selectedTable.name
        : selectedChair
          ? selectedChair.label
          : selectedBlock?.label ?? ''

  return (
    <aside
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      aria-label="Inspektor elemen terpilih"
      style={
        popover
          ? { left: popover.left, top: popover.top, width: popover.width, maxHeight: popover.maxHeight }
          : undefined
      }
      className={
        popover
          ? 'no-print animate-pop absolute z-30 flex min-h-0 flex-col overflow-hidden rounded-2xl border border-line bg-surface/98 shadow-soft backdrop-blur-[2px]'
          : 'no-print absolute right-3 top-16 z-30 flex min-h-0 w-[19.5rem] flex-col overflow-hidden rounded-2xl border border-line bg-surface/97 shadow-soft backdrop-blur-[2px]'
      }
    >
      {/* Header tetap */}
      <div
        className={`flex shrink-0 items-center justify-between gap-2 border-b border-line px-3 pb-2 ${pantauMode ? 'pt-4' : 'pt-3'}`}
      >
        <div className="min-w-0 flex-1">
          <p className="truncate text-[10px] font-bold uppercase tracking-wide text-mute">{headerSub}</p>
          {multiCount <= 1 && selectedTable && !pantauMode ? (
            <input
              type="text"
              value={selectedTable.name}
              onChange={(e) => onRenameTable(selectedTable, e.target.value)}
              aria-label="Nama meja"
              title="Ketuk untuk mengubah nama meja"
              className="group/header mt-0.5 w-full min-w-0 truncate rounded-md border border-transparent bg-transparent px-0.5 py-0.5 font-display text-base font-bold leading-tight text-ink outline-none transition-colors hover:border-line/60 hover:bg-canvas/80 focus:border-primary-solid/50 focus:bg-canvas focus:ring-2 focus:ring-primary-solid/25"
            />
          ) : (
            <h3 className="truncate font-display text-base font-bold leading-tight text-ink">{headerTitle}</h3>
          )}
          {selectedChair?.tableId && onSelectParentTable && (
            <button
              type="button"
              onClick={() => onSelectParentTable(selectedChair.tableId!)}
              className="text-[10px] font-bold text-primary-text underline underline-offset-2"
            >
              Lihat seluruh kursi meja ini
            </button>
          )}
        </div>

        <div className="flex shrink-0 items-center gap-0.5">
          {!pantauMode && (
            <button
              type="button"
              onClick={onToggleLockSelected}
              title={selectionLocked ? 'Buka kunci posisi objek ini' : 'Kunci posisi agar tidak tergeser'}
              aria-label={selectionLocked ? 'Buka kunci posisi' : 'Kunci posisi'}
              aria-pressed={selectionLocked}
              className={`flex h-8 w-8 items-center justify-center rounded-lg transition-colors ${
                selectionLocked ? 'bg-warn-bg text-warn-text' : 'text-mute hover:bg-subtle hover:text-ink'
              }`}
            >
              {selectionLocked ? <Lock size={15} aria-hidden /> : <Unlock size={15} aria-hidden />}
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup panel"
            title="Tutup panel"
            className="flex h-8 w-8 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink"
          >
            <X size={16} aria-hidden />
          </button>
        </div>
      </div>

      {inlineNotice && (
        <div
          role="status"
          aria-live="polite"
          className="shrink-0 border-b border-primary-solid/25 bg-primary-bg px-3 py-1.5 text-[11px] font-bold text-primary-text"
        >
          {inlineNotice}
        </div>
      )}

      {/* Badan: kendali Atur Denah muat tanpa gulir; daftar tamu Pantau boleh menggulir sendiri. */}
      <div
        className={`min-h-0 flex-1 space-y-2.5 p-3 [overscroll-behavior:contain] ${
          pantauMode ? 'overflow-y-auto' : 'overflow-hidden'
        }`}
      >
        {/* ===================================================================== */}
        {/*                       MODE 1: ATUR DENAH (MURNI LAYOUT)               */}
        {/* ===================================================================== */}
        {!pantauMode && (
          <>
            {selectionLocked && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-warn-text/40 bg-warn-bg/60 px-2.5 py-1.5 text-[11px] text-warn-text">
                <span className="inline-flex items-center gap-1 font-bold">
                  <Lock size={12} aria-hidden /> Posisi dikunci
                </span>
                <button
                  type="button"
                  onClick={onToggleLockSelected}
                  className="rounded-md bg-surface px-2 py-0.5 text-[10px] font-extrabold text-ink shadow-soft"
                >
                  Buka
                </button>
              </div>
            )}

            {/* ---------- MULTI-SELECT: PERATAAN (ALIGN), DISTRIBUSI & PASANG KE MEJA ---------- */}
            {multiCount > 1 && (
              <div className="space-y-2">
                {multiAttachCandidate && onAttachMultiToTable && (
                  <div className="space-y-1.5 rounded-xl border border-primary-solid/45 bg-primary-bg/35 p-2">
                    <p className="text-[11px] font-bold text-ink">
                      Pasang {multiAttachCandidate.chairIds.length} kursi ke{' '}
                      <span className="text-primary-text">{multiAttachCandidate.table.name}</span>?
                    </p>
                    <button
                      type="button"
                      onClick={() =>
                        onAttachMultiToTable(multiAttachCandidate.table.id, multiAttachCandidate.chairIds)
                      }
                      className="btn-primary !min-h-[32px] w-full text-[11px]"
                    >
                      <Link2 size={12} aria-hidden /> Pasang & susun otomatis
                    </button>
                  </div>
                )}

                <div className="space-y-1">
                  <span className="block text-[10px] font-bold uppercase tracking-wide text-mute">Perataan</span>
                  <div className="grid grid-cols-6 gap-0.5 rounded-xl bg-subtle p-0.5">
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
                        className="flex h-7 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-40"
                      >
                        <a.Icon size={13} aria-hidden />
                      </button>
                    ))}
                  </div>
                </div>

                <div className="grid grid-cols-3 gap-0.5 rounded-xl bg-subtle p-0.5">
                  <button
                    type="button"
                    disabled={selectionLocked || multiCount < 3}
                    onClick={() => onAlignSelected('distribute_x')}
                    title="Bagi jarak horizontal merata (min. 3 objek)"
                    aria-label="Bagi jarak horizontal"
                    className="flex h-7 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-40"
                  >
                    <AlignHorizontalSpaceAround size={13} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked || multiCount < 3}
                    onClick={() => onAlignSelected('distribute_y')}
                    title="Bagi jarak vertikal merata (min. 3 objek)"
                    aria-label="Bagi jarak vertikal"
                    className="flex h-7 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-40"
                  >
                    <AlignVerticalSpaceAround size={13} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked}
                    onClick={() => onAlignSelected('tidy_grid')}
                    title="Rapikan baris / grid pilihan"
                    aria-label="Rapikan baris atau grid"
                    className="flex h-7 items-center justify-center rounded-md text-primary-text hover:bg-surface disabled:opacity-40"
                  >
                    <LayoutGrid size={13} aria-hidden />
                  </button>
                </div>

                <div className="flex items-center gap-0.5 rounded-xl bg-subtle p-0.5">
                  <button
                    type="button"
                    disabled={selectionLocked}
                    onClick={onToggleOrientation90}
                    title="Putar 90°"
                    aria-label="Putar 90 derajat"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-primary-text hover:bg-surface disabled:opacity-40"
                  >
                    <RotateCw size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked || !onFlipHorizontal}
                    onClick={onFlipHorizontal}
                    title="Balik horizontal (kiri ↔ kanan)"
                    aria-label="Balik horizontal"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-40"
                  >
                    <FlipVertical2 size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked || !onFlipVertical}
                    onClick={onFlipVertical}
                    title="Balik vertikal (atas ↕ bawah)"
                    aria-label="Balik vertikal"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-40"
                  >
                    <FlipHorizontal2 size={14} aria-hidden />
                  </button>
                  <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
                  <button
                    type="button"
                    disabled={selectionLocked}
                    onClick={onDeleteMulti}
                    title={`Hapus ${multiCount} objek terpilih`}
                    aria-label={`Hapus ${multiCount} objek terpilih`}
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-mute hover:bg-warn-bg hover:text-warn-text disabled:opacity-40"
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                </div>
              </div>
            )}

            {/* ---------- MEJA TUNGGAL DI ATUR DENAH ---------- */}
            {multiCount <= 1 && selectedTable && (
              <div className="space-y-2.5">
                <div>
                  <span className="mb-0.5 block text-[10px] font-bold uppercase tracking-wide text-mute">Bentuk</span>
                  <div className="grid grid-cols-3 gap-0.5 rounded-xl bg-subtle p-0.5" role="group" aria-label="Bentuk meja">
                    {SHAPE_OPTIONS.map((opt) => {
                      const Icon = opt.Icon
                      const active = (selectedTable.shape ?? 'round') === opt.shape
                      return (
                        <button
                          key={opt.shape}
                          type="button"
                          disabled={selectionLocked}
                          aria-pressed={active}
                          title={`Bentuk ${opt.label}`}
                          aria-label={`Bentuk ${opt.label}`}
                          onClick={() => onChangeTableShape(selectedTable, opt.shape)}
                          className={`flex h-8 items-center justify-center gap-1.5 rounded-lg text-[11px] font-bold disabled:opacity-40 ${
                            active ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                          }`}
                        >
                          <Icon
                            size={opt.shape === 'rect' ? 11 : 12}
                            className={opt.shape === 'rect' ? 'aspect-square shrink-0' : undefined}
                            aria-hidden
                          />
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                </div>

                {/* TAMBAH KURSI INSTAN + AUTO-LAYOUT.
                    Satu jendela dudukan tetap: Kursi Biasa selalu 1 dudukan,
                    Kursi Panjang memakai pemilih `dudukan` di sebelahnya. */}
                <div className="space-y-1 rounded-xl border border-line bg-canvas p-1.5">
                  <div className="flex items-center justify-between px-0.5">
                    <span className="text-[10px] font-bold uppercase tracking-wide text-mute">
                      Kursi di meja ini
                    </span>
                    <span className="text-[10px] font-bold tabular-nums text-ink">
                      {selectedTableChairs.length} kursi · {tableSeatUnits} dudukan
                    </span>
                  </div>
                  <button
                    type="button"
                    disabled={selectionLocked}
                    onClick={() => void handleAddChair('single')}
                    title="Tambah 1 kursi biasa — langsung tersusun di meja"
                    className="flex min-h-[34px] w-full items-center justify-center gap-1 rounded-lg border border-primary-solid/40 bg-primary-bg/60 px-2 text-[11px] font-bold text-primary-text hover:bg-primary-bg disabled:opacity-40"
                  >
                    <Plus size={12} aria-hidden /> Kursi
                  </button>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      disabled={selectionLocked}
                      onClick={() => void handleAddChair('sofa')}
                      title={`Tambah 1 kursi panjang ${sofaSeats} dudukan — langsung tersusun di meja`}
                      className="flex min-h-[34px] min-w-0 flex-1 items-center justify-center gap-1 rounded-lg border border-primary-solid/40 bg-primary-bg/60 px-2 text-[11px] font-bold text-primary-text hover:bg-primary-bg disabled:opacity-40"
                    >
                      <Armchair size={12} aria-hidden /> Panjang
                    </button>
                    <div className="inline-flex shrink-0 items-center gap-0.5 rounded-lg border border-line bg-surface px-1 py-0.5 font-bold tabular-nums">
                      <button
                        type="button"
                        aria-label="Kurangi dudukan kursi panjang"
                        onClick={() => setSofaSeats((v) => Math.max(2, v - 1))}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-ink hover:bg-subtle"
                      >
                        <Minus size={11} aria-hidden />
                      </button>
                      <span className="min-w-[1.25rem] text-center text-[11px] text-ink">{sofaSeats}</span>
                      <button
                        type="button"
                        aria-label="Tambah dudukan kursi panjang"
                        onClick={() => setSofaSeats((v) => Math.min(10, v + 1))}
                        className="flex h-6 w-6 items-center justify-center rounded-md text-ink hover:bg-subtle"
                      >
                        <Plus size={11} aria-hidden />
                      </button>
                    </div>
                  </div>
                </div>

                {/* AUTO-LAYOUT PRESET — satu baris ikon, tanpa duplikasi. */}
                {selectedTableChairs.length > 0 && (
                  <div className="space-y-1" role="group" aria-label="Susun kursi otomatis">
                    <span className="flex items-center gap-1 px-0.5 text-[10px] font-bold uppercase tracking-wide text-mute">
                      <Wand2 size={11} aria-hidden /> Susun otomatis
                    </span>
                    <div className="flex items-center gap-1">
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
                          title={`Susun kursi: ${pr.label}`}
                          onClick={async () => {
                            await onPushUndo()
                            await autoLayoutTableChairs(selectedTable.id, pr.id)
                            flashNotice(`Kursi & ukuran ${selectedTable.name} disesuaikan (${pr.label})`)
                          }}
                          className="min-h-[30px] flex-1 rounded-full border border-line bg-canvas px-2 text-[10px] font-bold text-ink shadow-soft transition-colors hover:border-primary-solid/45 hover:bg-primary-bg/40 active:scale-[0.98] disabled:opacity-40"
                        >
                          {pr.label}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* Pasang kursi mandiri — hanya muncul bila memang ada. */}
                {looseChairsInRoom.length > 0 && (
                  <div className="flex items-center gap-1 rounded-xl border border-dashed border-primary-solid/45 bg-primary-bg/20 p-1.5">
                    <Link2 size={12} className="shrink-0 text-primary-text" aria-hidden />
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
                      title={`Pasang semua ${looseChairsInRoom.length} kursi mandiri`}
                      className="shrink-0 rounded-lg bg-primary-bg px-2 py-1 text-[10px] font-extrabold text-primary-text disabled:opacity-40"
                    >
                      Semua
                    </button>
                  </div>
                )}

                {/* SATU baris aksi objek: putar 90°, balik H/V, duplikat, hapus. */}
                <div className="flex items-center gap-0.5 rounded-xl bg-subtle p-0.5">
                  <button
                    type="button"
                    disabled={selectionLocked}
                    onClick={onToggleOrientation90}
                    title="Putar 90°"
                    aria-label="Putar meja 90 derajat"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-primary-text hover:bg-surface disabled:opacity-40"
                  >
                    <RotateCw size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked || !onFlipHorizontal}
                    onClick={onFlipHorizontal}
                    title="Balik horizontal (kiri ↔ kanan)"
                    aria-label="Balik horizontal"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-40"
                  >
                    <FlipVertical2 size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked || !onFlipVertical}
                    onClick={onFlipVertical}
                    title="Balik vertikal (atas ↕ bawah)"
                    aria-label="Balik vertikal"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-40"
                  >
                    <FlipHorizontal2 size={14} aria-hidden />
                  </button>
                  <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
                  <button
                    type="button"
                    onClick={() => onDuplicateTable(selectedTable)}
                    title="Duplikat meja"
                    aria-label="Duplikat meja"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-ink hover:bg-surface"
                  >
                    <Copy size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked}
                    onClick={() => (confirmDelete ? onDeleteTable(selectedTable) : setConfirmDelete(true))}
                    title={confirmDelete ? `Ketuk lagi untuk menghapus ${selectedTable.name}` : 'Hapus meja'}
                    aria-label={confirmDelete ? 'Konfirmasi hapus meja' : 'Hapus meja'}
                    className={`flex h-8 flex-1 items-center justify-center rounded-md disabled:opacity-40 ${
                      confirmDelete ? 'bg-warn-text text-white' : 'text-mute hover:bg-warn-bg hover:text-warn-text'
                    }`}
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                </div>

                {/* Pilih kursi individual bila meja punya lebih dari satu kursi. */}
                {selectedTableChairs.length > 1 && (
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
                )}
              </div>
            )}

            {/* ---------- KURSI BIASA / KURSI PANJANG TUNGGAL DI ATUR DENAH ---------- */}
            {multiCount <= 1 && selectedChair && (
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2 py-1.5">
                  <span className="text-[11px] font-bold text-ink">
                    {selectedChair.kind === 'sofa' || (selectedChair.seatCount ?? 1) >= 2
                      ? `Kursi Panjang · ${selectedChair.seatCount} dudukan`
                      : 'Kursi Biasa · 1 dudukan'}
                  </span>
                  <div className="inline-flex items-center gap-1 font-bold tabular-nums">
                    <button
                      type="button"
                      aria-label="Kurangi dudukan"
                      disabled={selectionLocked || (selectedChair.seatCount || 1) <= 1}
                      onClick={() => onChangeSofaSeats(selectedChair, Math.max(1, (selectedChair.seatCount || 1) - 1))}
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface disabled:opacity-40"
                    >
                      <Minus size={12} aria-hidden />
                    </button>
                    <span className="min-w-[1.25rem] text-center text-[11px] text-ink">{selectedChair.seatCount || 1}</span>
                    <button
                      type="button"
                      aria-label="Tambah dudukan"
                      disabled={selectionLocked || (selectedChair.seatCount || 1) >= 10}
                      onClick={() => onChangeSofaSeats(selectedChair, Math.min(10, (selectedChair.seatCount || 1) + 1))}
                      className="flex h-7 w-7 items-center justify-center rounded-md border border-line bg-surface disabled:opacity-40"
                    >
                      <Plus size={12} aria-hidden />
                    </button>
                  </div>
                </div>

                {/* Pasang ke meja atau lepas dari meja — satu kendali, bukan dua. */}
                {selectedChair.tableId ? (
                  <button
                    type="button"
                    disabled={selectionLocked}
                    onClick={async () => {
                      await onPushUndo()
                      await detachChairsFromTable([selectedChair.id])
                      flashNotice('Kursi dilepas menjadi kursi mandiri')
                    }}
                    className="flex w-full items-center justify-center gap-1.5 rounded-xl border border-line bg-canvas px-2 py-1.5 text-[11px] font-bold text-ink hover:bg-subtle disabled:opacity-40"
                  >
                    <Unlink2 size={12} aria-hidden /> Lepas dari meja
                  </button>
                ) : roomTables.length > 0 ? (
                  <SelectDropdown
                    compact
                    ariaLabel="Pasang kursi ini ke meja"
                    value=""
                    placeholder="Pasang ke meja…"
                    disabled={selectionLocked}
                    onChange={async (tid) => {
                      if (!tid) return
                      await onPushUndo()
                      await attachChairsToTable([selectedChair.id], tid, true)
                      flashNotice('Kursi dipasang & ukuran meja disesuaikan')
                    }}
                    options={roomTables.map((tb) => ({
                      value: tb.id,
                      label: tb.name,
                      badge: `${tb.capacity} dudukan`,
                    }))}
                  />
                ) : null}

                <div className="flex items-center gap-0.5 rounded-xl bg-subtle p-0.5">
                  <button
                    type="button"
                    disabled={selectionLocked}
                    onClick={onToggleOrientation90}
                    title="Putar 90°"
                    aria-label="Putar 90 derajat"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-primary-text hover:bg-surface disabled:opacity-40"
                  >
                    <RotateCw size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked || !onFlipHorizontal}
                    onClick={onFlipHorizontal}
                    title="Balik horizontal (kiri ↔ kanan)"
                    aria-label="Balik horizontal"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-40"
                  >
                    <FlipVertical2 size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked || !onFlipVertical}
                    onClick={onFlipVertical}
                    title="Balik vertikal (atas ↕ bawah)"
                    aria-label="Balik vertikal"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-40"
                  >
                    <FlipHorizontal2 size={14} aria-hidden />
                  </button>
                  <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
                  <button
                    type="button"
                    disabled={selectionLocked}
                    onClick={() => (confirmDelete ? onDeleteChair(selectedChair) : setConfirmDelete(true))}
                    title={confirmDelete ? 'Ketuk lagi untuk menghapus kursi' : 'Hapus kursi'}
                    aria-label="Hapus kursi"
                    className={`flex h-8 flex-1 items-center justify-center rounded-md disabled:opacity-40 ${
                      confirmDelete ? 'bg-warn-text text-white' : 'text-mute hover:bg-warn-bg hover:text-warn-text'
                    }`}
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                </div>
              </div>
            )}

            {/* ---------- AREA / FASILITAS DI ATUR DENAH ---------- */}
            {multiCount <= 1 && selectedBlock && (
              <div className="space-y-2">
                <div className="grid grid-cols-2 gap-0.5 rounded-xl bg-subtle p-0.5" role="group">
                  <button
                    type="button"
                    aria-pressed={selectedBlock.elementType === 'area'}
                    onClick={() => onChangeBlockType(selectedBlock, 'area')}
                    className={`flex h-8 items-center justify-center gap-1 rounded-lg text-[11px] font-bold ${
                      selectedBlock.elementType === 'area' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                    }`}
                  >
                    <MapPin size={12} aria-hidden /> Area
                  </button>
                  <button
                    type="button"
                    aria-pressed={selectedBlock.elementType === 'fasilitas'}
                    onClick={() => onChangeBlockType(selectedBlock, 'fasilitas')}
                    className={`flex h-8 items-center justify-center gap-1 rounded-lg text-[11px] font-bold ${
                      selectedBlock.elementType === 'fasilitas' ? 'bg-surface text-ink shadow-soft' : 'text-mute hover:text-ink'
                    }`}
                  >
                    <Building2 size={12} aria-hidden /> Fasilitas
                  </button>
                </div>

                <input
                  id="insp-blabel"
                  type="text"
                  value={selectedBlock.label}
                  onChange={(e) => onRenameBlock(selectedBlock, e.target.value)}
                  aria-label={selectedBlock.elementType === 'fasilitas' ? 'Nama fasilitas' : 'Nama area'}
                  placeholder={selectedBlock.elementType === 'fasilitas' ? 'Pelaminan, Prasmanan…' : 'Keluarga, Sahabat…'}
                  className="field !min-h-[36px] text-sm font-bold"
                />

                {selectedBlock.elementType === 'fasilitas' && (
                  <div className="grid grid-cols-4 gap-1">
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
                          className={`flex h-8 items-center justify-center rounded-lg border ${
                            active
                              ? 'border-primary-solid bg-primary-bg text-primary-text'
                              : 'border-line bg-canvas text-ink hover:bg-subtle'
                          }`}
                        >
                          <Icon size={14} />
                        </button>
                      )
                    })}
                  </div>
                )}

                <div className="flex items-center gap-0.5 rounded-xl bg-subtle p-0.5">
                  <button
                    type="button"
                    disabled={selectionLocked}
                    onClick={onToggleOrientation90}
                    title="Putar 90°"
                    aria-label="Putar 90 derajat"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-primary-text hover:bg-surface disabled:opacity-40"
                  >
                    <RotateCw size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked || !onFlipHorizontal}
                    onClick={onFlipHorizontal}
                    title="Balik horizontal (kiri ↔ kanan)"
                    aria-label="Balik horizontal"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-40"
                  >
                    <FlipVertical2 size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked || !onFlipVertical}
                    onClick={onFlipVertical}
                    title="Balik vertikal (atas ↕ bawah)"
                    aria-label="Balik vertikal"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-ink hover:bg-surface disabled:opacity-40"
                  >
                    <FlipHorizontal2 size={14} aria-hidden />
                  </button>
                  <span className="mx-0.5 h-5 w-px bg-line" aria-hidden />
                  <button
                    type="button"
                    onClick={() => onDuplicateBlock(selectedBlock)}
                    title="Duplikat"
                    aria-label="Duplikat elemen"
                    className="flex h-8 flex-1 items-center justify-center rounded-md text-ink hover:bg-surface"
                  >
                    <Copy size={14} aria-hidden />
                  </button>
                  <button
                    type="button"
                    disabled={selectionLocked}
                    onClick={() => (confirmDelete ? onDeleteBlock(selectedBlock) : setConfirmDelete(true))}
                    title={confirmDelete ? 'Ketuk lagi untuk menghapus' : 'Hapus'}
                    aria-label="Hapus elemen"
                    className={`flex h-8 flex-1 items-center justify-center rounded-md disabled:opacity-40 ${
                      confirmDelete ? 'bg-warn-text text-white' : 'text-mute hover:bg-warn-bg hover:text-warn-text'
                    }`}
                  >
                    <Trash2 size={14} aria-hidden />
                  </button>
                </div>
              </div>
            )}
          </>
        )}

        {/* ===================================================================== */}
        {/*          MODE 2: PANTAU ACARA (MURNI ORANG, ROMBONGAN & KURSI)        */}
        {/* ===================================================================== */}
        {pantauMode && (
          <>

            {/* ---------- MEJA DIPILIH DI PANTAU ACARA ---------- */}
            {selectedTable && (() => {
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
                  if (g && g.attendanceStatus !== 'tidak_hadir' && (arrivedByGuest.get(g.id) ?? 0) > 0 && sl.seatedState !== 'duduk') {
                    hasAnyArrivedUnseated = true
                  }
                }
              }

              return (
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-2 rounded-xl bg-subtle/60 px-3 py-2 text-xs">
                  <span className="font-bold text-ink">
                    Terisi {occupiedUnits} / {totalUnits} {hasSofaAtTable ? 'dudukan' : 'kursi'}
                  </span>
                  {hasAnyArrivedUnseated && (
                    <button
                      type="button"
                      onClick={async () => {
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
                        flashNotice(`Tamu hadir di ${selectedTable.name} ditandai Sudah Duduk`)
                      }}
                      className="font-extrabold text-primary-text underline underline-offset-2"
                    >
                      Semua Hadir → Duduk
                    </button>
                  )}
                </div>

                {occupiedUnits < totalUnits && (
                  <div>
                    <span className="mb-1 block text-[11px] font-bold text-mute">
                      Masukkan Tamu ke {selectedTable.name}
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
                            sub: `${short} dari ${g.peopleInvited} org belum berkursi di meja ini · ${g.category ?? 'Tanpa kategori'}`,
                            badge: arr > 0 ? 'HADIR' : undefined,
                          }
                        })}
                    />
                  </div>
                )}

                <div className="space-y-1.5">
                  <span className="block text-[11px] font-bold text-mute">Daftar Kursi</span>
                  {/* Tinggi dibatasi ±5 kursi agar inspektur tetap ringkas; sisanya digulir. */}
                  <div className="max-h-[19rem] space-y-1.5 overflow-y-auto pr-0.5 [overscroll-behavior:contain]">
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
                                ? 'border-warn-text/50 bg-warn-bg/35'
                                : occCount > 0
                                  ? 'border-line bg-canvas hover:border-primary-solid'
                                  : 'border-dashed border-line bg-surface hover:border-primary-solid'
                          }`}
                        >
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5">
                              <span className="rounded bg-subtle px-1.5 py-0.2 text-[10px] font-extrabold tabular-nums text-mute">
                                #{idx + 1} · {chSlots.length}D
                              </span>
                              <p className={`truncate font-bold ${occCount > 0 ? 'text-ink' : 'text-mute'}`}>
                                {uniqNames.length > 0 ? uniqNames.join(', ') : `Sofa Kosong (${chSlots.length} dudukan)`}
                              </p>
                            </div>
                            <p className="mt-0.5 text-[10px] font-semibold text-mute tabular-nums">
                              Terisi {occCount}/{chSlots.length} dudukan · Ketuk untuk atur per dudukan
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
                              ? 'border-warn-text/50 bg-warn-bg/35'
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
                              className="mt-0.5 flex h-6 w-4 shrink-0 cursor-grab items-center justify-center text-mute hover:text-ink [touch-action:none]"
                            >
                              <GripVertical size={14} />
                            </span>
                          )}

                          <button
                            type="button"
                            onClick={() => onSelectChair(ch.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <div className="flex items-start gap-1.5">
                              <span className="mt-0.5 shrink-0 rounded bg-subtle px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums text-mute">
                                #{idx + 1}
                              </span>
                              <p
                                className={`min-w-0 flex-1 break-words font-bold leading-snug ${g ? 'text-ink' : 'text-mute'}`}
                              >
                                {g
                                  ? `${fullName(g)}${gIdx > 0 ? ` (${gIdx}/${gValidChairs.length})` : ''}`
                                  : 'Kursi Kosong — Ketuk untuk isi'}
                              </p>
                            </div>
                          </button>
                        </div>

                        {g && (
                          <div
                            className={`mt-1.5 flex items-center justify-between gap-2 ${g && onStartSeatDrag ? 'pl-5' : ''}`}
                          >
                            <span className="shrink-0 whitespace-nowrap text-[10px] font-semibold text-mute">
                              {isAbs
                                ? 'Tidak hadir'
                                : arr > 0 || g.attendanceStatus === 'hadir'
                                  ? 'Hadir'
                                  : 'Belum hadir'}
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
                                      title={`Tandai ${fullName(g)} hadir`}
                                      onClick={async (e) => {
                                        e.stopPropagation()
                                        const res = await onQuickCheckIn(g.id, g.peopleInvited)
                                        flashNotice(res.message)
                                      }}
                                      className="flex min-h-[28px] shrink-0 items-center gap-1 rounded-lg bg-primary-bg px-2 text-[10px] font-extrabold text-primary-text"
                                    >
                                      <UserCheck size={12} aria-hidden /> Hadir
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
                                          className={`rounded-md px-1.5 py-1 text-[10px] font-extrabold transition-colors ${
                                            ch.seatedState === st.id
                                              ? st.id === 'duduk'
                                                ? 'bg-primary-text text-white'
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
              </div>
              )
            })()}

            {/* ---------- KURSI PANJANG / SOFA DIPILIH DI PANTAU ACARA (BERTAHAP PER DUDUKAN) ---------- */}
            {selectedChair && isSelectedSofa && (() => {
              const slots = selectedSofaSlots
              const occupiedCount = slots.filter((s) => Boolean(s.guestId)).length
              const freeCount = slots.length - occupiedCount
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

              const canMarkAnyArrivedSeated = slots.some((s) => {
                const sg = s.guestId ? guestById.get(s.guestId) : undefined
                return sg && sg.attendanceStatus !== 'tidak_hadir' && (arrivedByGuest.get(sg.id) ?? 0) > 0 && s.seatedState !== 'duduk'
              })

              return (
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2 rounded-xl bg-subtle/60 px-3 py-2 text-xs">
                    <span className="font-bold text-ink tabular-nums">
                      Terisi {occupiedCount} / {slots.length} dudukan
                    </span>
                    {canMarkAnyArrivedSeated && (
                      <button
                        type="button"
                        onClick={async () => {
                          const tasks: Promise<void>[] = []
                          for (let i = 0; i < slots.length; i++) {
                            const sg = slots[i].guestId ? guestById.get(slots[i].guestId!) : undefined
                            if (sg && sg.attendanceStatus !== 'tidak_hadir' && (arrivedByGuest.get(sg.id) ?? 0) > 0 && slots[i].seatedState !== 'duduk') {
                              tasks.push(updateSeatedWithAutoEnable(selectedChair.id, 'duduk', i))
                            }
                          }
                          await Promise.all(tasks)
                          flashNotice(`Tamu hadir di ${selectedChair.label} ditandai Duduk`)
                        }}
                        className="font-extrabold text-primary-text underline underline-offset-2"
                      >
                        Semua Hadir → Duduk
                      </button>
                    )}
                  </div>

                  {/* Daftar Dudukan #1 .. #N pada Sofa */}
                  <div className="space-y-1.5">
                    <span className="block text-[11px] font-bold text-mute">
                      Dudukan Sofa (atur satu per satu):
                    </span>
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
                                ? 'border-primary-solid bg-primary-bg/25 text-primary-text'
                                : 'border-line bg-surface text-mute hover:border-primary-solid hover:text-ink'
                            }`}
                          >
                            <div className="flex items-center gap-1.5">
                              <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums text-mute">
                                #{idx + 1}
                              </span>
                              <span className="font-bold">Dudukan Kosong</span>
                            </div>
                            <span className="text-[10px] font-bold text-primary-text">
                              {isFocused ? 'Target aktif ↓' : 'Pilih'}
                            </span>
                          </button>
                        )
                      }

                      return (
                        <div
                          key={idx}
                          onClick={() => onSelectChairSlot?.(idx)}
                          className={`space-y-1.5 rounded-xl border p-2.5 text-xs transition-colors ${
                            isAbs
                              ? 'border-absent-text/45 bg-absent-bg/40'
                              : arr > 0 && sl.seatedState !== 'duduk'
                                ? 'border-warn-text/50 bg-warn-bg/35'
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
                                  className="flex h-6 w-4 shrink-0 cursor-grab items-center justify-center text-mute hover:text-ink [touch-action:none]"
                                >
                                  <GripVertical size={14} />
                                </span>
                              )}
                              <span className="rounded bg-subtle px-1.5 py-0.5 text-[10px] font-extrabold tabular-nums text-mute">
                                #{idx + 1}
                              </span>
                              <p className="truncate font-bold text-ink">{sg ? fullName(sg) : 'Tamu'}</p>
                            </div>

                            <div className="flex shrink-0 items-center gap-1">
                              <button
                                type="button"
                                onClick={async (e) => {
                                  e.stopPropagation()
                                  await onPushUndo()
                                  const res = await releaseChairSeat(selectedChair.id, idx)
                                  flashNotice(res.ok ? `Dudukan #${idx + 1} (${selectedChair.label}) dikosongkan` : res.message)
                                }}
                                title={`Kosongkan dudukan #${idx + 1}`}
                                className="rounded-lg border border-line bg-surface px-2 py-1 text-[10px] font-bold text-mute hover:bg-warn-bg hover:text-warn-text"
                              >
                                Lepas
                              </button>
                            </div>
                          </div>

                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[10px] font-semibold text-mute">
                              {isAbs
                                ? 'Tidak Hadir (Merah)'
                                : arr > 0
                                  ? sl.seatedState === 'duduk'
                                    ? 'Hadir · Duduk'
                                    : sl.seatedState === 'sedang_pergi'
                                      ? 'Hadir · Pergi'
                                      : 'Hadir · Blm Duduk'
                                  : 'Belum Hadir'}
                            </span>

                            {!isAbs ? (
                              sg && (arr > 0 || sg.attendanceStatus === 'hadir') ? (
                                <div className="inline-flex rounded-lg border border-line bg-subtle p-0.5">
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
                                      className={`rounded-md px-2 py-0.5 text-[10px] font-extrabold ${
                                        sl.seatedState === st.id
                                          ? st.id === 'duduk'
                                            ? 'bg-primary-text text-white'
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
                                    className="inline-flex min-h-[26px] items-center gap-1 rounded-lg bg-primary-bg px-2 text-[10px] font-extrabold text-primary-text"
                                  >
                                    <UserCheck size={11} aria-hidden /> Hadir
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

                  {/* Isi Dudukan Kosong / Alihkan Dudukan Merah */}
                  {(freeCount > 0 || hasRedSlot) && (
                    <div className="space-y-2 border-t border-line pt-3">
                      <span className="block text-xs font-bold text-ink">
                        {targetFillSlotIdx >= 0
                          ? `Isi Dudukan #${targetFillSlotIdx + 1} (${freeCount} kosong):`
                          : 'Pilih Tamu untuk Sofa Ini:'}
                      </span>
                      <input
                        type="search"
                        value={assignSearch}
                        onChange={(e) => setAssignSearch(e.target.value)}
                        placeholder="Cari nama tamu…"
                        className="field !min-h-[38px] text-xs [&::-webkit-search-cancel-button]:hidden"
                      />
                      <div className="max-h-56 space-y-1 overflow-y-auto [overscroll-behavior:contain]">
                        {candidates.slice(0, 35).map((g) => {
                          const arr = arrivedByGuest.get(g.id) ?? 0
                          const alreadySeatedElsewhere = g.chairIds.length > 0 || Boolean(g.tableId)
                          const canSingleSlotBtn = targetFillSlotIdx >= 0 && g.peopleInvited > 1 && !alreadySeatedElsewhere && freeCount >= 2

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
                                className="flex min-w-0 flex-1 items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs hover:border-primary-solid hover:bg-subtle"
                              >
                                <div className="min-w-0">
                                  <p className="truncate font-bold text-ink">{fullName(g)}</p>
                                  <p className="text-[10px] text-mute">
                                    {arr > 0 ? 'Sudah Hadir' : 'Belum Hadir'}
                                    {alreadySeatedElsewhere ? ' · +1 dudukan' : ' · Belum ada kursi'}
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
                                  title={`Masukkan hanya 1 orang ke dudukan #${targetFillSlotIdx + 1}`}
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
                          <p className="py-3 text-center text-xs text-mute">Tidak ada tamu yang cocok.</p>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              )
            })()}

            {/* ---------- KURSI TUNGGAL DIPILIH DI PANTAU ACARA (DENGAN KONTROL ROMBONGAN JELAS!) ---------- */}
            {selectedChair && !isSelectedSofa && (
              <div className="space-y-3">
                {selectedChairGuest ? (
                  <>
                    <div
                      className={`rounded-xl border p-3 ${
                        isChairAbsent
                          ? 'border-absent-text/45 bg-absent-bg/50'
                          : chairArrived > 0 && selectedChair.seatedState !== 'duduk'
                            ? 'border-warn-text/50 bg-warn-bg/35'
                            : 'border-line bg-subtle/45'
                      }`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className="font-display text-base font-bold leading-snug text-ink">
                            {fullName(selectedChairGuest)}
                          </p>
                          {partySeatTotal > 1 && (
                            <p className="mt-0.5 inline-flex items-center gap-1 rounded-full bg-primary-bg px-2 py-0.5 text-[11px] font-extrabold text-primary-text">
                              <Users size={11} aria-hidden />
                              Anggota Rombongan {partySeatIndex} dari {partySeatTotal} kursi
                            </p>
                          )}
                        </div>
                        <StatusPill
                          arrived={chairArrived}
                          invited={selectedChairGuest.peopleInvited}
                          attendanceStatus={selectedChairGuest.attendanceStatus}
                        />
                      </div>

                      <div className="mt-2 flex flex-wrap items-center gap-1">
                        <GuestPills g={selectedChairGuest} />
                        {chairArrived === 0 && onQuickCheckIn && (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await onQuickCheckIn(selectedChairGuest.id, selectedChairGuest.peopleInvited)
                              flashNotice(res.message)
                            }}
                            className="inline-flex min-h-[30px] items-center gap-1 rounded-full bg-primary-bg px-2.5 text-[11px] font-extrabold text-primary-text"
                          >
                            <UserCheck size={12} aria-hidden /> Tandai Hadir
                          </button>
                        )}
                      </div>

                      {/* Navigasi antar kursi dalam 1 rombongan (Hendri #1, #2, #3, #4) */}
                      {partySeatTotal > 1 && (
                        <div className="mt-2.5 border-t border-line/70 pt-2">
                          <span className="mb-1 block text-[10px] font-bold text-mute">
                            Kursi Rombongan Ini (ketuk untuk berpindah):
                          </span>
                          <div className="flex flex-wrap gap-1">
                            {partyChairIds.map((cid, i) => {
                              const ch = allChairsById.get(cid)
                              const isThis = cid === selectedChair.id
                              return (
                                <button
                                  key={cid}
                                  type="button"
                                  onClick={() => onSelectChair(cid)}
                                  className={`rounded-lg border px-2 py-1 text-[11px] font-extrabold tabular-nums transition-colors ${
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
                        </div>
                      )}

                      {selectedChairGuest.note && (
                        <p className="mt-2 text-xs text-ink">Catatan: {selectedChairGuest.note}</p>
                      )}
                    </div>

                    {/* Kondisi di Kursi (1 Kursi vs Seluruh Rombongan) — hanya aktif bila tamu sudah hadir */}
                    {!isChairAbsent && (
                      chairArrived > 0 || selectedChairGuest.attendanceStatus === 'hadir' ? (
                        <div className="space-y-1.5">
                          <div className="flex items-center justify-between">
                            <span className="text-xs font-bold text-mute">
                              Kondisi {partySeatTotal > 1 ? `Kursi #${partySeatIndex}` : 'di Kursi'}
                            </span>
                            {partySeatTotal > 1 && (
                              <button
                                type="button"
                                onClick={async () => {
                                  await Promise.all(partyChairIds.map((cid) => updateSeatedWithAutoEnable(cid, 'duduk')))
                                  flashNotice(`Seluruh ${partySeatTotal} kursi ${selectedChairGuest.name} ditandai Duduk`)
                                }}
                                className="text-[11px] font-extrabold text-primary-text underline underline-offset-2"
                              >
                                Semua {partySeatTotal} Duduk
                              </button>
                            )}
                          </div>
                          <div className="grid grid-cols-3 gap-1 rounded-xl bg-subtle p-1" role="group" aria-label="Status duduk">
                            {(
                              [
                                { id: 'untracked', label: 'Blm Duduk' },
                                { id: 'duduk', label: 'Duduk' },
                                { id: 'sedang_pergi', label: 'Pergi' },
                              ] as { id: SeatedState; label: string }[]
                            ).map((st) => (
                              <button
                                key={st.id}
                                type="button"
                                aria-pressed={selectedChair.seatedState === st.id}
                                disabled={selectedChair.seatedState === st.id}
                                onClick={() => {
                                  // Pilihan aktif tidak membatalkan dirinya sendiri.
                                  if (selectedChair.seatedState === st.id) return
                                  if (onSetSeated) onSetSeated(selectedChair.id, st.id)
                                  else void updateSeatedWithAutoEnable(selectedChair.id, st.id)
                                }}
                                className={`min-h-[38px] rounded-lg text-xs font-bold transition-colors ${
                                  selectedChair.seatedState === st.id
                                    ? st.id === 'duduk'
                                      ? 'bg-primary-text text-white shadow-soft'
                                      : 'bg-surface text-primary-text shadow-soft'
                                    : 'text-mute hover:text-ink'
                                }`}
                              >
                                {st.label}
                              </button>
                            ))}
                          </div>
                          {selectedChair.seatedUpdatedAt && selectedChair.seatedState !== 'untracked' && (
                            <p className="inline-flex items-center gap-1 text-[11px] text-mute tabular-nums">
                              <Clock size={11} aria-hidden /> Diperbarui {formatTime(selectedChair.seatedUpdatedAt)}
                            </p>
                          )}
                        </div>
                      ) : (
                        onQuickCheckIn && (
                          <button
                            type="button"
                            onClick={async () => {
                              const res = await onQuickCheckIn(selectedChairGuest.id, selectedChairGuest.peopleInvited)
                              flashNotice(res.message)
                            }}
                            className="inline-flex min-h-[36px] w-full items-center justify-center gap-1.5 rounded-xl bg-primary-bg px-3 text-xs font-extrabold text-primary-text"
                          >
                            <UserCheck size={13} aria-hidden /> Tandai Hadir
                          </button>
                        )
                      )
                    )}

                    {/* PINDAHKAN & KOSONGKAN: dibedakan secara eksplisit antara 1 kursi ini vs seluruh rombongan! */}
                    <div className="space-y-2 rounded-xl border border-line bg-canvas p-2.5">
                      <span className="block text-[11px] font-extrabold text-ink">Pindahkan atau Kosongkan</span>

                      {partySeatTotal > 1 ? (
                        <div className="space-y-1.5">
                          {onStartMoveGuestMode && (
                            <div className="grid grid-cols-2 gap-1.5">
                              <button
                                type="button"
                                onClick={() =>
                                  onStartMoveGuestMode({
                                    scope: 'single_seat',
                                    guest: selectedChairGuest,
                                    fromChairId: selectedChair.id,
                                    seatIndex: partySeatIndex,
                                    seatTotal: partySeatTotal,
                                  })
                                }
                                className="btn-tint !min-h-[38px] !px-2 text-[11px]"
                              >
                                <ArrowRightLeft size={13} aria-hidden /> Pindah #{partySeatIndex} Saja
                              </button>
                              <button
                                type="button"
                                onClick={() =>
                                  onStartMoveGuestMode({
                                    scope: 'bundle',
                                    guest: selectedChairGuest,
                                  })
                                }
                                className="btn-tint !min-h-[38px] !px-2 text-[11px]"
                              >
                                <Users size={13} aria-hidden /> Pindah Semua ({partySeatTotal})
                              </button>
                            </div>
                          )}

                          <div className="grid grid-cols-2 gap-1.5">
                            <button
                              type="button"
                              onClick={async () => {
                                await onPushUndo()
                                const res = await releaseChairSeat(selectedChair.id)
                                flashNotice(res.ok ? `Kursi #${partySeatIndex} (${selectedChair.label}) dikosongkan` : res.message)
                              }}
                              className="btn-soft !min-h-[38px] !px-2 text-[11px]"
                            >
                              <UserMinus size={13} aria-hidden /> Lepas #{partySeatIndex} Saja
                            </button>
                            <button
                              type="button"
                              onClick={async () => {
                                await onPushUndo()
                                await releaseAllGuestChairs(selectedChairGuest.id)
                                flashNotice(`Seluruh ${partySeatTotal} kursi ${selectedChairGuest.name} dikosongkan`)
                              }}
                              className="btn-soft !min-h-[38px] !px-2 text-[11px]"
                            >
                              <UserMinus size={13} aria-hidden /> Lepas Semua ({partySeatTotal})
                            </button>
                          </div>
                        </div>
                      ) : (
                        <div className="grid grid-cols-2 gap-2">
                          {onStartMoveGuestMode && (
                            <button
                              type="button"
                              onClick={() =>
                                onStartMoveGuestMode({
                                  scope: 'bundle',
                                  guest: selectedChairGuest,
                                })
                              }
                              className="btn-tint !min-h-[38px] !px-2.5 text-xs"
                            >
                              <ArrowRightLeft size={14} aria-hidden /> Pindah Kursi
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={async () => {
                              await onPushUndo()
                              const res = await releaseChairSeat(selectedChair.id)
                              flashNotice(res.ok ? `Kursi ${selectedChair.label} dikosongkan` : res.message)
                            }}
                            className="btn-soft !min-h-[38px] !px-2.5 text-xs"
                          >
                            <UserMinus size={14} aria-hidden /> Kosongkan
                          </button>
                        </div>
                      )}
                    </div>

                  </>
                ) : null}

                {/* Isi Kursi Kosong ATAU Alihkan Kursi Merah */}
                {(!selectedChairGuest || isChairAbsent) && (
                  <div className="space-y-2 border-t border-line pt-3">
                    <span className="block text-xs font-bold text-ink">
                      {isChairAbsent ? 'Alihkan Kursi Merah ke Tamu Lain:' : 'Pilih Tamu untuk Kursi Ini:'}
                    </span>
                    <input
                      type="search"
                      value={assignSearch}
                      onChange={(e) => setAssignSearch(e.target.value)}
                      placeholder="Cari nama tamu…"
                      className="field !min-h-[38px] text-xs [&::-webkit-search-cancel-button]:hidden"
                    />
                    <div className="max-h-56 space-y-1 overflow-y-auto [overscroll-behavior:contain]">
                      {candidates.slice(0, 35).map((g) => {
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
                            className="flex w-full items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2.5 py-2 text-left text-xs hover:border-primary-solid hover:bg-subtle"
                          >
                            <div className="min-w-0">
                              <p className="truncate font-bold text-ink">{fullName(g)}</p>
                              <p className="text-[10px] text-mute">
                                {arr > 0 ? 'Sudah Hadir' : 'Belum Hadir'}
                                {alreadySeatedElsewhere ? ' · Pindah dari kursi lain' : ' · Belum ada kursi'}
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
                        <p className="py-3 text-center text-xs text-mute">Tidak ada tamu yang cocok.</p>
                      )}
                    </div>
                  </div>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </aside>
  )
}
