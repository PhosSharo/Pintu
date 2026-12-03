import {
  ArrowLeftRight,
  Circle,
  Copy,
  Crown,
  DoorOpen,
  Minus,
  Plus,
  RectangleHorizontal,
  Tag,
  Trash2,
  Users,
  Utensils,
  X,
} from 'lucide-react'
import {
  saveTable,
  updateFloorBlock,
  updateTableShape,
  type FloorBlock,
  type FloorBlockKind,
  type SeatTable,
} from '../../data/repository'

const KIND_OPTIONS: { kind: FloorBlockKind; label: string; Icon: React.ComponentType<{ size?: number }> }[] = [
  { kind: 'stage', label: 'Panggung', Icon: Crown },
  { kind: 'entrance', label: 'Pintu', Icon: DoorOpen },
  { kind: 'catering', label: 'Prasmanan', Icon: Utensils },
  { kind: 'label', label: 'Label', Icon: Tag },
]

export default function SelectionToolbar({
  selectedTable,
  selectedTableGuestCount,
  selectedBlock,
  onInspectTable,
  onDuplicateTable,
  onDeleteTable,
  onDuplicateBlock,
  onDeleteBlock,
  onClose,
}: {
  selectedTable: SeatTable | null
  selectedTableGuestCount: number
  selectedBlock: FloorBlock | null
  onInspectTable: (tableId: string) => void
  onDuplicateTable: (table: SeatTable) => void
  onDeleteTable: (table: SeatTable) => void
  onDuplicateBlock: (block: FloorBlock) => void
  onDeleteBlock: (block: FloorBlock) => void
  onClose: () => void
}) {
  if (!selectedTable && !selectedBlock) return null

  return (
    <div
      onPointerDown={(e) => e.stopPropagation()}
      className="no-print animate-pop absolute left-1/2 top-16 z-40 flex max-w-[calc(100%-2rem)] -translate-x-1/2 flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface/95 px-3 py-2 shadow-soft backdrop-blur-md"
    >
      {selectedTable && (
        <>
          <input
            type="text"
            aria-label="Nama meja"
            value={selectedTable.name}
            onChange={(e) => {
              const v = e.target.value
              if (v.trim()) void saveTable({ name: v, capacity: selectedTable.capacity }, selectedTable.id)
            }}
            className="h-9 w-32 rounded-xl border border-line bg-canvas px-2.5 text-sm font-bold text-ink"
          />

          {/* Bentuk Bundar / Persegi */}
          <div className="inline-flex items-center gap-0.5 rounded-xl bg-subtle p-0.5" role="group" aria-label="Bentuk meja">
            <button
              type="button"
              aria-pressed={(selectedTable.shape ?? 'round') === 'round'}
              onClick={() => void updateTableShape(selectedTable.id, 'round')}
              className={`inline-flex h-8 select-none items-center gap-1 rounded-lg px-2.5 text-xs font-bold transition-colors ${
                (selectedTable.shape ?? 'round') === 'round' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <Circle size={13} aria-hidden /> Bundar
            </button>
            <button
              type="button"
              aria-pressed={selectedTable.shape === 'rect'}
              onClick={() => void updateTableShape(selectedTable.id, 'rect')}
              className={`inline-flex h-8 select-none items-center gap-1 rounded-lg px-2.5 text-xs font-bold transition-colors ${
                selectedTable.shape === 'rect' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              <RectangleHorizontal size={13} aria-hidden /> Persegi
            </button>
          </div>

          {/* Stepper kapasitas langsung */}
          <div className="inline-flex items-center gap-1 rounded-xl border border-line bg-canvas px-2 py-0.5 text-xs font-bold tabular-nums text-ink">
            <button
              type="button"
              aria-label="Kurangi kursi"
              disabled={selectedTable.capacity <= 1}
              onClick={() => void saveTable({ name: selectedTable.name, capacity: Math.max(1, selectedTable.capacity - 1) }, selectedTable.id)}
              className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-subtle disabled:opacity-40"
            >
              <Minus size={13} aria-hidden />
            </button>
            <span className="px-1">{selectedTable.capacity} kursi</span>
            <button
              type="button"
              aria-label="Tambah kursi"
              onClick={() => void saveTable({ name: selectedTable.name, capacity: Math.min(60, selectedTable.capacity + 1) }, selectedTable.id)}
              className="flex h-7 w-7 items-center justify-center rounded-lg hover:bg-subtle"
            >
              <Plus size={13} aria-hidden />
            </button>
          </div>

          <span className="h-5 w-px bg-line" aria-hidden />

          <button
            type="button"
            onClick={() => onInspectTable(selectedTable.id)}
            className="inline-flex h-9 select-none items-center gap-1.5 rounded-xl bg-primary-bg px-3 text-xs font-bold text-primary-text hover:brightness-95"
          >
            <Users size={14} aria-hidden /> Tamu ({selectedTableGuestCount})
          </button>

          <button
            type="button"
            title="Duplikat meja"
            aria-label="Duplikat meja"
            onClick={() => onDuplicateTable(selectedTable)}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-ink hover:bg-subtle"
          >
            <Copy size={15} aria-hidden />
          </button>

          <button
            type="button"
            title="Hapus meja"
            aria-label="Hapus meja"
            onClick={() => onDeleteTable(selectedTable)}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-vip-bg text-vip-text hover:brightness-95"
          >
            <Trash2 size={15} aria-hidden />
          </button>

          <button
            type="button"
            aria-label="Batal pilih"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-mute hover:bg-subtle hover:text-ink"
          >
            <X size={16} aria-hidden />
          </button>
        </>
      )}

      {selectedBlock && (
        <>
          <input
            type="text"
            aria-label="Nama blok area"
            value={selectedBlock.label}
            onChange={(e) => void updateFloorBlock(selectedBlock.id, { label: e.target.value })}
            className="h-9 w-40 rounded-xl border border-line bg-canvas px-2.5 text-sm font-bold text-ink"
            placeholder="Nama area…"
          />

          <div className="inline-flex items-center gap-0.5 rounded-xl bg-subtle p-0.5" role="group" aria-label="Jenis blok">
            {KIND_OPTIONS.map((opt) => {
              const Icon = opt.Icon
              const active = selectedBlock.kind === opt.kind
              return (
                <button
                  key={opt.kind}
                  type="button"
                  aria-pressed={active}
                  onClick={() => void updateFloorBlock(selectedBlock.id, { kind: opt.kind })}
                  className={`inline-flex h-8 select-none items-center gap-1 rounded-lg px-2.5 text-xs font-bold transition-colors ${
                    active ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                  }`}
                >
                  <Icon size={13} /> {opt.label}
                </button>
              )
            })}
          </div>

          <button
            type="button"
            title="Putar arah memanjang / tegak"
            onClick={() => void updateFloorBlock(selectedBlock.id, { width: selectedBlock.height, height: selectedBlock.width })}
            className="inline-flex h-9 select-none items-center gap-1.5 rounded-xl border border-line bg-surface px-2.5 text-xs font-bold text-ink hover:bg-subtle"
          >
            <ArrowLeftRight size={14} aria-hidden /> Putar 90°
          </button>

          <button
            type="button"
            title="Duplikat area"
            aria-label="Duplikat area"
            onClick={() => onDuplicateBlock(selectedBlock)}
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-ink hover:bg-subtle"
          >
            <Copy size={15} aria-hidden />
          </button>

          <button
            type="button"
            title="Hapus area"
            aria-label="Hapus area"
            onClick={() => onDeleteBlock(selectedBlock)}
            className="flex h-9 w-9 items-center justify-center rounded-xl bg-vip-bg text-vip-text hover:brightness-95"
          >
            <Trash2 size={15} aria-hidden />
          </button>

          <button
            type="button"
            aria-label="Batal pilih"
            onClick={onClose}
            className="flex h-9 w-9 items-center justify-center rounded-xl text-mute hover:bg-subtle hover:text-ink"
          >
            <X size={16} aria-hidden />
          </button>
        </>
      )}
    </div>
  )
}
