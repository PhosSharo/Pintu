import { useState } from 'react'
import { Armchair, Check, Circle, Minus, Plus, RectangleHorizontal, X } from 'lucide-react'
import type { BulkFloorAddSpec } from '../../data/repository'
import type { ChairKind, TableShape } from '../../data/types'

const QUICK_PRESETS: {
  title: string
  sub: string
  spec: Omit<BulkFloorAddSpec, 'originX' | 'originY'>
}[] = [
  {
    title: 'Meja Bundar Saja (Tanpa Kursi)',
    sub: 'Pasang kursi manual / auto-layout nanti',
    spec: { includeTable: true, tableShape: 'round', chairCount: 0, chairKind: 'single' },
  },
  {
    title: 'Meja Persegi Saja (Tanpa Kursi)',
    sub: 'Pasang kursi biasa / kursi panjang sesuai kebutuhan',
    spec: { includeTable: true, tableShape: 'rect', chairCount: 0, chairKind: 'single' },
  },
  {
    title: 'Meja Bundar + 8 Kursi',
    sub: 'VIP / Keluarga',
    spec: { includeTable: true, tableShape: 'round', chairCount: 8, chairKind: 'single' },
  },
  {
    title: 'Meja Bundar + 10 Kursi',
    sub: 'Standar resepsi',
    spec: { includeTable: true, tableShape: 'round', chairCount: 10, chairKind: 'single' },
  },
  {
    title: 'Meja Panjang + 12 Kursi',
    sub: 'Jamuan keluarga',
    spec: { includeTable: true, tableShape: 'long', chairCount: 12, chairKind: 'single' },
  },
  {
    title: '6 Kursi Tanpa Meja',
    sub: 'Barisan kursi mandiri (bisa ditempel ke meja)',
    spec: { includeTable: false, chairCount: 6, chairKind: 'single' },
  },
  {
    title: 'Kursi Panjang (3 Dudukan)',
    sub: 'Kursi panjang VIP / keluarga',
    spec: { includeTable: false, chairCount: 1, chairKind: 'sofa', seatCountPerChair: 3 },
  },
]

export default function BulkAddSeatingPanel({
  freeRotateEnabled,
  onToggleFreeRotate,
  onAutoArrange,
  canAutoArrange,
  onClose,
  onConfirm,
}: {
  freeRotateEnabled: boolean
  onToggleFreeRotate: () => void
  onAutoArrange: () => void
  canAutoArrange: boolean
  onClose: () => void
  onConfirm: (spec: Omit<BulkFloorAddSpec, 'originX' | 'originY'>) => Promise<void>
}) {
  const [includeTable, setIncludeTable] = useState(true)
  const [tableShape, setTableShape] = useState<TableShape>('round')
  const [tableName, setTableName] = useState('')
  const [chairKind, setChairKind] = useState<ChairKind>('single')
  const [chairCount, setChairCount] = useState(8)
  const [sofaSeats, setSofaSeats] = useState(3)
  const [busy, setBusy] = useState(false)
  const [confirmingArrange, setConfirmingArrange] = useState(false)

  const run = async (spec: Omit<BulkFloorAddSpec, 'originX' | 'originY'>) => {
    setBusy(true)
    try {
      await onConfirm(spec)
    } finally {
      setBusy(false)
    }
  }

  return (
    <aside
      onPointerDown={(e) => e.stopPropagation()}
      onWheel={(e) => e.stopPropagation()}
      aria-label="Alat lanjutan denah"
      className="no-print absolute bottom-16 right-3 top-3 z-30 flex min-h-0 w-80 flex-col overflow-hidden rounded-2xl border border-line bg-surface shadow-soft"
    >
      <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-3">
        <div>
          <p className="text-[11px] font-bold text-mute">Alat Lanjutan</p>
          <h3 className="font-display text-lg font-bold text-ink">Lainnya & Paket Kursi</h3>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup panel lainnya"
          className="flex h-9 w-9 items-center justify-center rounded-xl text-mute hover:bg-subtle hover:text-ink"
        >
          <X size={18} aria-hidden />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-4 [overscroll-behavior:contain]">
        <div className="space-y-2">
          <p className="text-xs font-bold text-mute">Kendali Lanjutan</p>
          <button
            type="button"
            role="switch"
            aria-checked={freeRotateEnabled}
            onClick={onToggleFreeRotate}
            className="flex min-h-[44px] w-full items-center justify-between rounded-xl border border-line bg-canvas px-3.5 py-2 text-left text-xs font-bold text-ink hover:bg-subtle"
          >
            <span>Putar Sudut Bebas (Gagang Putar)</span>
            <span
              className={`rounded-full px-2.5 py-0.5 text-[11px] font-extrabold ${
                freeRotateEnabled ? 'bg-primary-solid text-white' : 'bg-subtle text-mute'
              }`}
            >
              {freeRotateEnabled ? 'Aktif' : 'Mati'}
            </span>
          </button>

          {canAutoArrange &&
            (confirmingArrange ? (
              <div className="space-y-2 rounded-xl border border-warn-text/35 bg-warn-bg p-3">
                <p className="text-xs font-semibold text-warn-text">
                  Susun ulang seluruh meja tidak terkunci di ruangan ini ke baris grid? (Bisa Undo)
                </p>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmingArrange(false)}
                    className="btn-soft !min-h-[36px] flex-1 !px-2 text-xs"
                  >
                    Batal
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setConfirmingArrange(false)
                      onAutoArrange()
                    }}
                    className="btn-primary !min-h-[36px] flex-1 !px-2 text-xs"
                  >
                    <Check size={14} aria-hidden /> Ya, Rapikan
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setConfirmingArrange(true)}
                className="flex min-h-[42px] w-full items-center justify-between rounded-xl border border-line bg-canvas px-3.5 py-2 text-left text-xs font-bold text-ink hover:bg-subtle"
              >
                <span>Rapikan Meja Ruangan Ini ke Grid</span>
                <span className="text-[11px] font-semibold text-primary-text">Susun</span>
              </button>
            ))}
        </div>

        <div className="border-t border-line pt-3">
          <p className="mb-2 text-xs font-bold text-mute">Paket Cepat (1 Ketukan)</p>
          <div className="grid grid-cols-1 gap-1.5">
            {QUICK_PRESETS.map((p) => (
              <button
                key={p.title}
                type="button"
                disabled={busy}
                onClick={() => void run(p.spec)}
                className="flex min-h-[50px] select-none items-center justify-between rounded-xl border border-line bg-canvas px-3 py-2 text-left transition-colors hover:border-primary-solid hover:bg-subtle"
              >
                <div>
                  <p className="text-xs font-bold text-ink">{p.title}</p>
                  <p className="text-[11px] text-mute">{p.sub}</p>
                </div>
                <Plus size={16} className="shrink-0 text-primary-text" aria-hidden />
              </button>
            ))}
          </div>
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            void run({
              includeTable,
              tableShape: includeTable ? tableShape : undefined,
              tableName: includeTable && tableName.trim() ? tableName.trim() : undefined,
              chairCount: includeTable ? chairCount : Math.max(1, chairCount),
              chairKind,
              seatCountPerChair: chairKind === 'sofa' ? sofaSeats : 1,
            })
          }}
          className="space-y-3 border-t border-line pt-3"
        >
          <p className="text-xs font-bold text-mute">Tambah Kustom</p>

          <div className="grid grid-cols-2 gap-1 rounded-xl bg-subtle p-1">
            <button
              type="button"
              aria-pressed={includeTable}
              onClick={() => setIncludeTable(true)}
              className={`min-h-[36px] rounded-lg text-xs font-bold ${
                includeTable ? 'bg-surface text-primary-text shadow-soft' : 'text-mute'
              }`}
            >
              Meja (+ Kursi Opsional)
            </button>
            <button
              type="button"
              aria-pressed={!includeTable}
              onClick={() => {
                setIncludeTable(false)
                if (chairCount === 0) setChairCount(4)
              }}
              className={`min-h-[36px] rounded-lg text-xs font-bold ${
                !includeTable ? 'bg-surface text-primary-text shadow-soft' : 'text-mute'
              }`}
            >
              Kursi / Kursi Panjang Saja
            </button>
          </div>

          {includeTable && (
            <>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'round', label: 'Bundar', Icon: Circle },
                    { id: 'rect', label: 'Persegi', Icon: RectangleHorizontal },
                    { id: 'long', label: 'Panjang', Icon: RectangleHorizontal },
                  ] as const
                ).map((sh) => {
                  const Icon = sh.Icon
                  return (
                    <button
                      key={sh.id}
                      type="button"
                      aria-pressed={tableShape === sh.id}
                      onClick={() => setTableShape(sh.id)}
                      className={`flex min-h-[38px] items-center justify-center gap-1 rounded-xl border text-xs font-bold ${
                        tableShape === sh.id
                          ? 'border-primary-solid bg-primary-solid text-white'
                          : 'border-line bg-surface text-ink'
                      }`}
                    >
                      <Icon size={12} aria-hidden /> {sh.label}
                    </button>
                  )
                })}
              </div>
              <input
                type="text"
                value={tableName}
                onChange={(e) => setTableName(e.target.value)}
                placeholder="Nama meja (opsional)…"
                className="field !min-h-[40px] text-xs"
              />
            </>
          )}

          <div className="grid grid-cols-2 gap-1.5">
            <button
              type="button"
              aria-pressed={chairKind === 'single'}
              onClick={() => setChairKind('single')}
              className={`flex min-h-[38px] items-center justify-center gap-1 rounded-xl border text-xs font-bold ${
                chairKind === 'single'
                  ? 'border-primary-solid bg-primary-bg text-primary-text'
                  : 'border-line bg-surface text-ink'
              }`}
            >
              <Armchair size={13} aria-hidden /> Kursi Tunggal
            </button>
            <button
              type="button"
              aria-pressed={chairKind === 'sofa'}
              onClick={() => setChairKind('sofa')}
              className={`flex min-h-[38px] items-center justify-center gap-1 rounded-xl border text-xs font-bold ${
                chairKind === 'sofa'
                  ? 'border-primary-solid bg-primary-bg text-primary-text'
                  : 'border-line bg-surface text-ink'
              }`}
            >
              <Armchair size={13} aria-hidden /> Kursi Panjang
            </button>
          </div>

          <div className="flex items-center justify-between rounded-xl border border-line bg-canvas px-3 py-2">
            <span className="text-xs font-bold text-ink">
              Jumlah {chairKind === 'sofa' ? 'Kursi Panjang' : 'Kursi'} {includeTable && chairCount === 0 && '(Meja Saja)'}
            </span>
            <div className="inline-flex items-center gap-1.5 font-bold tabular-nums">
              <button
                type="button"
                onClick={() => setChairCount((c) => Math.max(includeTable ? 0 : 1, c - 1))}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface"
                aria-label="Kurangi"
              >
                <Minus size={14} aria-hidden />
              </button>
              <span className="min-w-[2rem] text-center text-sm">{chairCount}</span>
              <button
                type="button"
                onClick={() => setChairCount((c) => Math.min(60, c + 1))}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface"
                aria-label="Tambah"
              >
                <Plus size={14} aria-hidden />
              </button>
            </div>
          </div>

          {chairKind === 'sofa' && chairCount > 0 && (
            <div className="flex items-center justify-between rounded-xl border border-line bg-canvas px-3 py-2">
              <span className="text-xs font-bold text-ink">Dudukan / Kursi Panjang</span>
              <div className="inline-flex items-center gap-1.5 font-bold tabular-nums">
                <button
                  type="button"
                  onClick={() => setSofaSeats((s) => Math.max(2, s - 1))}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface"
                  aria-label="Kurangi dudukan"
                >
                  <Minus size={14} aria-hidden />
                </button>
                <span className="min-w-[2rem] text-center text-sm">{sofaSeats}</span>
                <button
                  type="button"
                  onClick={() => setSofaSeats((s) => Math.min(10, s + 1))}
                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface"
                  aria-label="Tambah dudukan"
                >
                  <Plus size={14} aria-hidden />
                </button>
              </div>
            </div>
          )}

          <button type="submit" disabled={busy} className="btn-primary !min-h-[44px] w-full text-xs">
            <Plus size={16} aria-hidden />
            {includeTable
              ? chairCount === 0
                ? 'Tambahkan Meja Saja (Tanpa Kursi)'
                : `Tambahkan Meja + ${chairCount} ${chairKind === 'sofa' ? `Kursi Panjang (${sofaSeats} Dudukan)` : 'Kursi'}`
              : `Tambahkan ${chairCount} ${chairKind === 'sofa' ? `Kursi Panjang (${sofaSeats} Dudukan)` : 'Kursi'}`}
          </button>
        </form>
      </div>
    </aside>
  )
}
