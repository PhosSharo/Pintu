import { useMemo, useState } from 'react'
import { Armchair, Check, Circle, Layers, Loader2, RectangleHorizontal } from 'lucide-react'
import {
  createBulkChairRowsOnFloor,
  createBulkTablesOnFloor,
  useChairs,
  useTables,
  type ChairKind,
  type TableShape,
} from '../../data/repository'
import { formatMixedCapacitySummary } from '../../data/geometry'
import { generateBulkTableNames, generateChairRowLabels } from '../../lib/seatingLayout'
import { Modal, SelectDropdown, Stepper, type SelectOption } from '../../components/ui'

type AddTab = 'meja' | 'kursi'
type StandaloneChairChoice = 'single' | 'sofa2' | 'sofa3'

/* ------------------- Mini SVG Siluet Ringan (Selaras Denah) ------------------- */

function TablePresetSvg({
  variant,
}: {
  variant: 'round8' | 'round10' | 'rect8' | 'long12' | 'vip_sofa' | 'empty'
}) {
  const stroke = 'var(--floor-outline-strong)'
  const chairFill = 'var(--floor-chair-blueprint-back)'
  const chairStroke = 'var(--floor-facility-border)'

  if (variant === 'round8' || variant === 'round10') {
    const n = variant === 'round10' ? 10 : 8
    return (
      <svg width="40" height="28" viewBox="0 0 46 32" aria-hidden className="shrink-0">
        {Array.from({ length: n }, (_, i) => {
          const ang = (Math.PI * 2 * i) / n - Math.PI / 2
          return (
            <circle
              key={i}
              cx={23 + Math.cos(ang) * 12.2}
              cy={16 + Math.sin(ang) * 12.2}
              r="2.2"
              fill={chairFill}
              stroke={chairStroke}
              strokeWidth="0.9"
            />
          )
        })}
        <circle cx="23" cy="16" r="8.2" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.4" />
      </svg>
    )
  }

  if (variant === 'rect8') {
    return (
      <svg width="40" height="28" viewBox="0 0 46 32" aria-hidden className="shrink-0">
        {[15, 23, 31].map((x) => (
          <rect key={`t${x}`} x={x - 2.3} y="3" width="4.6" height="3.6" rx="1.4" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        ))}
        {[15, 23, 31].map((x) => (
          <rect key={`b${x}`} x={x - 2.3} y="25.4" width="4.6" height="3.6" rx="1.4" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        ))}
        <rect x="6" y="13.7" width="3.6" height="4.6" rx="1.4" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        <rect x="36.4" y="13.7" width="3.6" height="4.6" rx="1.4" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        <rect x="11.5" y="8.5" width="23" height="15" rx="3.5" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.4" />
      </svg>
    )
  }

  if (variant === 'long12') {
    return (
      <svg width="40" height="28" viewBox="0 0 46 32" aria-hidden className="shrink-0">
        {[11, 17, 23, 29, 35].map((x) => (
          <rect key={`t${x}`} x={x - 2} y="4" width="4" height="3.4" rx="1.2" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        ))}
        {[11, 17, 23, 29, 35].map((x) => (
          <rect key={`b${x}`} x={x - 2} y="24.6" width="4" height="3.4" rx="1.2" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        ))}
        <rect x="3" y="14" width="3.2" height="4" rx="1.2" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        <rect x="39.8" y="14" width="3.2" height="4" rx="1.2" fill={chairFill} stroke={chairStroke} strokeWidth="0.9" />
        <rect x="8" y="9.5" width="30" height="13" rx="3" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.4" />
      </svg>
    )
  }

  if (variant === 'vip_sofa') {
    return (
      <svg width="40" height="28" viewBox="0 0 46 32" aria-hidden className="shrink-0">
        <rect x="11" y="3" width="24" height="4.5" rx="2" fill="var(--accent-primary-bg)" stroke="var(--accent-primary-solid)" strokeWidth="1" />
        <rect x="11" y="24.5" width="24" height="4.5" rx="2" fill="var(--accent-primary-bg)" stroke="var(--accent-primary-solid)" strokeWidth="1" />
        <rect x="10" y="9.5" width="26" height="13" rx="3.5" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.4" />
      </svg>
    )
  }

  return (
    <svg width="40" height="28" viewBox="0 0 46 32" aria-hidden className="shrink-0">
      <circle cx="23" cy="16" r="9.5" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.4" strokeDasharray="3 2" />
    </svg>
  )
}

function ChairPresetSvg({ variant }: { variant: 'single' | 'row6' | 'sofa2' | 'sofa3' }) {
  const stroke = 'var(--floor-outline-strong)'
  const back = 'var(--floor-chair-blueprint-back)'

  if (variant === 'single') {
    return (
      <svg width="40" height="26" viewBox="0 0 44 28" aria-hidden className="shrink-0">
        <rect x="16" y="19" width="12" height="3.5" rx="1.6" fill={back} stroke={stroke} strokeWidth="1.1" />
        <rect x="15" y="6" width="14" height="12.5" rx="4" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.3" />
      </svg>
    )
  }

  if (variant === 'row6') {
    return (
      <svg width="40" height="26" viewBox="0 0 44 28" aria-hidden className="shrink-0">
        {[5, 11.5, 18, 24.5, 31, 37.5].map((x) => (
          <g key={x}>
            <rect x={x - 2} y="17.5" width="4" height="2.2" rx="1" fill={back} stroke={stroke} strokeWidth="0.8" />
            <rect x={x - 2.3} y="10" width="4.6" height="7" rx="1.6" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1" />
          </g>
        ))}
      </svg>
    )
  }

  const slots = variant === 'sofa3' ? 3 : 2
  const w = variant === 'sofa3' ? 34 : 26
  const x0 = (44 - w) / 2
  return (
    <svg width="40" height="26" viewBox="0 0 44 28" aria-hidden className="shrink-0">
      <rect x={x0 + 1} y="18.5" width={w - 2} height="3.5" rx="1.6" fill={back} stroke={stroke} strokeWidth="1.1" />
      <rect x={x0} y="7" width={w} height="11" rx="3.5" fill="var(--bg-surface)" stroke={stroke} strokeWidth="1.3" />
      {Array.from({ length: slots - 1 }, (_, i) => {
        const lx = x0 + ((i + 1) * w) / slots
        return <line key={i} x1={lx} y1="9" x2={lx} y2="16" stroke={stroke} strokeOpacity="0.45" strokeWidth="1" />
      })}
    </svg>
  )
}

const TABLE_PRESETS: {
  id: string
  label: string
  sub: string
  preview: 'round8' | 'round10' | 'rect8' | 'long12' | 'vip_sofa' | 'empty'
  shape?: TableShape
  singleChairCount: number
  benchCount: number
  benchSeatCount?: 2 | 3
}[] = [
  { id: 'round8', label: 'Bundar 8', sub: '8 kursi', preview: 'round8', shape: 'round', singleChairCount: 8, benchCount: 0 },
  { id: 'round10', label: 'Bundar 10', sub: '10 kursi', preview: 'round10', shape: 'round', singleChairCount: 10, benchCount: 0 },
  { id: 'rect8', label: 'Persegi 8', sub: '8 kursi', preview: 'rect8', shape: 'rect', singleChairCount: 8, benchCount: 0 },
  { id: 'long12', label: 'Panjang 12', sub: '12 kursi', preview: 'long12', shape: 'long', singleChairCount: 12, benchCount: 0 },
  { id: 'vip_sofa', label: 'VIP Sofa', sub: '2×3D', preview: 'vip_sofa', shape: 'rect', singleChairCount: 0, benchCount: 2, benchSeatCount: 3 },
  { id: 'empty', label: 'Meja Saja', sub: '0 kursi', preview: 'empty', singleChairCount: 0, benchCount: 0 },
]

const CHAIR_PRESETS: {
  id: string
  label: string
  sub: string
  preview: 'single' | 'row6' | 'sofa2' | 'sofa3'
  choice: StandaloneChairChoice
  chairsPerRow: number
  rowCount: number
  prefix: string
}[] = [
  { id: 'single1', label: '1 Kursi', sub: '1 dudukan', preview: 'single', choice: 'single', chairsPerRow: 1, rowCount: 1, prefix: '' },
  { id: 'row6', label: 'Baris 6', sub: '6 × 1D', preview: 'row6', choice: 'single', chairsPerRow: 6, rowCount: 1, prefix: 'Baris' },
  { id: 'sofa2', label: 'Kursi Panjang 2D', sub: '2 dudukan', preview: 'sofa2', choice: 'sofa2', chairsPerRow: 1, rowCount: 1, prefix: '' },
  { id: 'sofa3', label: 'Kursi Panjang 3D', sub: '3 dudukan', preview: 'sofa3', choice: 'sofa3', chairsPerRow: 1, rowCount: 1, prefix: '' },
]

/**
 * Popup terpadu `+ Tambah` di layar Meja:
 * - Tab `Meja`: preset 1-ketuk, buat massal (1–30 meja), dan kursi campuran (biasa + panjang).
 * - Tab `Kursi Mandiri`: preset 1-ketuk, buat baris/massal (`Baris A`, `Baris B`, …).
 * Seluruh hasil otomatis ditempatkan rapi tanpa tumpang tindih pada Denah aktif.
 */
export default function AddSeatingModal({
  rooms,
  defaultRoomId,
  initialTab = 'meja',
  onClose,
  onSaved,
}: {
  rooms: { id: string; name: string }[]
  defaultRoomId: string
  initialTab?: AddTab
  onClose: () => void
  onSaved: (msg: string) => void
}) {
  const tables = useTables()
  const chairs = useChairs()

  const [tab, setTab] = useState<AddTab>(initialTab)
  const [roomId, setRoomId] = useState(defaultRoomId)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // State Tab 1: Meja
  const [tableName, setTableName] = useState('')
  const [tableCount, setTableCount] = useState(1)
  const [shape, setShape] = useState<TableShape>('round')
  const [singleChairCount, setSingleChairCount] = useState(10)
  const [benchCount, setBenchCount] = useState(0)
  const [benchSeatCount, setBenchSeatCount] = useState<2 | 3>(3)

  // State Tab 2: Kursi Mandiri
  const [chairChoice, setChairChoice] = useState<StandaloneChairChoice>('single')
  const [chairsPerRow, setChairsPerRow] = useState(6)
  const [rowCount, setRowCount] = useState(1)
  const [rowPrefix, setRowPrefix] = useState('Baris')

  const roomOpts: SelectOption<string>[] = useMemo(
    () => rooms.map((r) => ({ value: r.id, label: r.name })),
    [rooms],
  )

  const existingTableNames = useMemo(() => tables.map((t) => t.name), [tables])
  const existingLooseLabels = useMemo(
    () => chairs.filter((c) => !c.tableId).map((c) => c.label),
    [chairs],
  )

  // Pratinjau Tab Meja
  const seatsPerTable = singleChairCount + benchCount * benchSeatCount
  const perTableSummary = formatMixedCapacitySummary({
    singleChairCount,
    benchCount,
    benchSeatCount,
  })
  const suggestedSingleName = useMemo(
    () => generateBulkTableNames({ prefix: '', count: 1, existingTableNames })[0] ?? 'Meja 1',
    [existingTableNames],
  )
  const previewTableNames = useMemo(
    () => generateBulkTableNames({ prefix: tableName, count: tableCount, existingTableNames }),
    [tableName, tableCount, existingTableNames],
  )
  const tablePreviewText = useMemo(() => {
    const first = previewTableNames[0] ?? 'Meja 1'
    const last = previewTableNames[previewTableNames.length - 1] ?? first
    const range = tableCount > 1 ? `${first} – ${last}` : first
    const totalSeats = seatsPerTable * tableCount
    return totalSeats === 0
      ? `Akan dibuat: ${range} · Meja saja (0 dudukan)`
      : `Akan dibuat: ${range} · ${totalSeats} dudukan`
  }, [previewTableNames, tableCount, seatsPerTable])

  // Pratinjau Tab Kursi Mandiri
  const resolvedChairKind: ChairKind = chairChoice === 'single' ? 'single' : 'sofa'
  const resolvedChairSeats = chairChoice === 'sofa3' ? 3 : chairChoice === 'sofa2' ? 2 : 1
  const previewChairRows = useMemo(
    () =>
      generateChairRowLabels({
        prefix: rowPrefix,
        rowCount,
        chairsPerRow,
        existingChairLabels: existingLooseLabels,
        chairKind: resolvedChairKind,
      }),
    [rowPrefix, rowCount, chairsPerRow, existingLooseLabels, resolvedChairKind],
  )
  const totalStandaloneChairs = rowCount * chairsPerRow
  const totalStandaloneSeats = totalStandaloneChairs * resolvedChairSeats
  const chairPreviewText = useMemo(() => {
    const unitWord =
      chairChoice === 'single'
        ? 'kursi'
        : chairChoice === 'sofa2'
          ? 'kursi panjang 2D'
          : 'kursi panjang 3D'
    if (rowCount === 1 && chairsPerRow === 1) {
      const onlyLabel = previewChairRows[0]?.chairLabels[0] ?? 'K-1'
      return `Akan dibuat: 1 ${unitWord} (${totalStandaloneSeats} dudukan) · ${onlyLabel}`
    }
    const firstRow = previewChairRows[0]?.rowName ?? 'Baris A'
    const lastRow = previewChairRows[previewChairRows.length - 1]?.rowName ?? firstRow
    const rowRange = rowCount > 1 ? `${firstRow} – ${lastRow}` : firstRow
    return `Akan dibuat: ${rowCount} baris × ${chairsPerRow} ${unitWord} (${totalStandaloneSeats} dudukan) · ${rowRange}`
  }, [chairChoice, rowCount, chairsPerRow, previewChairRows, totalStandaloneSeats])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)

    if (tab === 'meja') {
      const res = await createBulkTablesOnFloor({
        prefix: tableName,
        count: tableCount,
        shape,
        singleChairCount,
        benchCount,
        benchSeatCount,
        roomId,
      })
      setBusy(false)
      if (!res.ok) {
        setError(res.message)
        return
      }
      const names = res.data.tableNames
      const msg =
        names.length > 1
          ? `${names.length} meja (${names[0]} – ${names[names.length - 1]} · ${res.data.totalSeats} dudukan) ditambahkan ke Denah`
          : `${names[0] ?? 'Meja'} (${res.data.totalSeats} dudukan) ditambahkan ke Denah`
      onSaved(msg)
      return
    }

    const res = await createBulkChairRowsOnFloor({
      prefix: rowPrefix,
      rowCount,
      chairsPerRow,
      chairKind: resolvedChairKind,
      seatCountPerChair: resolvedChairSeats,
      roomId,
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    const rNames = res.data.rowNames
    const msg =
      rowCount === 1 && chairsPerRow === 1
        ? `1 kursi mandiri (${res.data.totalSeats} dudukan) ditambahkan ke Denah`
        : `${rowCount} baris (${res.data.totalChairs} kursi · ${res.data.totalSeats} dudukan${
            rNames.length > 1 ? ` · ${rNames[0]}–${rNames[rNames.length - 1]}` : rNames[0] ? ` · ${rNames[0]}` : ''
          }) ditambahkan ke Denah`
    onSaved(msg)
  }

  return (
    <Modal
      wide
      dismissOnBackdrop={false}
      title="Tambah Meja / Kursi"
      onClose={onClose}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-soft !min-h-[42px] !px-4 text-sm" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button type="submit" form="add-seating-form" className="btn-primary !min-h-[42px] !px-5 text-sm" disabled={busy}>
            {busy ? (
              <>
                <Loader2 size={16} className="animate-spin" aria-hidden /> Menyimpan…
              </>
            ) : tab === 'meja' ? (
              <>
                <Check size={16} aria-hidden /> {tableCount > 1 ? `Buat ${tableCount} Meja` : 'Simpan Meja'}
              </>
            ) : (
              <>
                <Check size={16} aria-hidden />{' '}
                {rowCount > 1
                  ? `Buat ${rowCount} Baris (${totalStandaloneChairs} Kursi)`
                  : `Tambah ${totalStandaloneChairs} Kursi`}
              </>
            )}
          </button>
        </div>
      }
    >
      <form id="add-seating-form" onSubmit={handleSubmit} className="space-y-4">
        {/* Pengalih Segmen Atas: Meja | Kursi Mandiri */}
        <div
          role="tablist"
          aria-label="Pilih jenis tempat duduk"
          className="grid grid-cols-2 gap-1 rounded-xl bg-subtle p-1"
        >
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'meja'}
            onClick={() => {
              setTab('meja')
              setError(null)
            }}
            className={`flex min-h-[40px] items-center justify-center gap-2 rounded-lg text-sm font-bold transition-[background-color,color] duration-150 ease-out ${
              tab === 'meja' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
            }`}
          >
            <Circle size={15} strokeWidth={2} aria-hidden /> Meja
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={tab === 'kursi'}
            onClick={() => {
              setTab('kursi')
              setError(null)
            }}
            className={`flex min-h-[40px] items-center justify-center gap-2 rounded-lg text-sm font-bold transition-[background-color,color] duration-150 ease-out ${
              tab === 'kursi' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
            }`}
          >
            <Armchair size={15} strokeWidth={2} aria-hidden /> Kursi Mandiri
          </button>
        </div>

        {/* ======================= TAB 1: MEJA ======================= */}
        {tab === 'meja' && (
          <div className="space-y-4">
            {/* Preset 1-Ketuk */}
            <div>
              <div className="mb-1.5 flex items-baseline justify-between gap-2">
                <span className="text-xs font-bold text-ink">Preset Cepat</span>
                <span className="text-[11px] font-medium text-mute">Ketuk untuk mengisi form seketika</span>
              </div>
              <div className="grid grid-cols-3 gap-1.5 sm:grid-cols-6">
                {TABLE_PRESETS.map((p) => {
                  const matched =
                    (p.shape ? shape === p.shape : true) &&
                    singleChairCount === p.singleChairCount &&
                    benchCount === p.benchCount &&
                    (p.benchSeatCount ? benchSeatCount === p.benchSeatCount : true)
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={matched}
                      onClick={() => {
                        if (p.shape) setShape(p.shape)
                        setSingleChairCount(p.singleChairCount)
                        setBenchCount(p.benchCount)
                        if (p.benchSeatCount) setBenchSeatCount(p.benchSeatCount)
                      }}
                      className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-2 text-center transition-[transform,border-color,background-color] duration-[120ms] ease-out active:scale-[0.97] ${
                        matched
                          ? 'border-primary-solid bg-primary-bg/50 ring-1 ring-primary-solid/35'
                          : 'border-line bg-canvas hover:border-primary-solid/60 hover:bg-subtle'
                      }`}
                    >
                      <TablePresetSvg variant={p.preview} />
                      <span className="text-[11px] font-bold leading-tight text-ink">{p.label}</span>
                      <span className="text-[10px] font-bold tabular-nums text-primary-text">{p.sub}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Nama / Awalan + Jumlah Meja (+ Lantai jika >1) */}
            <div className={`grid grid-cols-1 gap-3 ${rooms.length > 1 ? 'sm:grid-cols-[minmax(0,1fr)_auto_minmax(0,0.75fr)]' : 'sm:grid-cols-[minmax(0,1fr)_auto]'}`}>
              <div>
                <label className="mb-1.5 block text-xs font-bold text-ink" htmlFor="add-table-name">
                  {tableCount > 1 ? 'Awalan Nama Meja' : 'Nama Meja'}
                </label>
                <input
                  id="add-table-name"
                  name="nama-meja"
                  autoComplete="off"
                  className="field !min-h-[44px] text-sm font-semibold"
                  value={tableName}
                  onChange={(e) => setTableName(e.target.value)}
                  placeholder={tableCount > 1 ? 'Meja (otomatis lanjut nomor)' : suggestedSingleName}
                  autoFocus
                />
              </div>

              <div>
                <span className="mb-1.5 block text-xs font-bold text-ink">Jumlah Meja</span>
                <Stepper
                  min={1}
                  max={30}
                  value={tableCount}
                  onChange={setTableCount}
                  label="Jumlah meja yang dibuat"
                />
              </div>

              {rooms.length > 1 && (
                <div>
                  <span className="mb-1.5 block text-xs font-bold text-ink">Lantai / Ruangan</span>
                  <SelectDropdown
                    value={roomId}
                    onChange={setRoomId}
                    options={roomOpts}
                    leadingIcon={<Layers size={14} />}
                    ariaLabel="Pilih lantai atau ruangan"
                    compact
                  />
                </div>
              )}
            </div>

            {/* Bentuk Meja */}
            <div>
              <span className="mb-1.5 block text-xs font-bold text-ink">Bentuk Meja</span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'round', label: 'Bundar', Icon: Circle },
                    { id: 'rect', label: 'Persegi', Icon: RectangleHorizontal },
                    { id: 'long', label: 'Panjang', Icon: RectangleHorizontal },
                  ] as const
                ).map((sh) => {
                  const Icon = sh.Icon
                  const active = shape === sh.id
                  return (
                    <button
                      key={sh.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setShape(sh.id)}
                      className={`flex min-h-[40px] items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-[transform,background-color,border-color,color] duration-[120ms] ease-out active:scale-[0.97] sm:text-sm ${
                        active
                          ? 'border-primary-solid bg-primary-solid text-white'
                          : 'border-line bg-surface text-ink hover:bg-subtle'
                      }`}
                    >
                      <Icon size={14} aria-hidden /> {sh.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Komposisi Kursi Campuran (Independen: Kursi Biasa + Kursi Panjang) */}
            <div className="space-y-3 rounded-2xl border border-line bg-canvas/80 p-3.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-ink">Kursi pada Setiap Meja</span>
                <span className="rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-primary-text">
                  {perTableSummary}
                </span>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {/* Stepper Kursi Biasa (1D) */}
                <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2">
                  <div className="min-w-0">
                    <span className="block text-xs font-bold text-ink">Kursi Biasa</span>
                    <span className="block text-[11px] font-medium text-mute">1 dudukan / unit</span>
                  </div>
                  <Stepper
                    min={0}
                    max={60}
                    value={singleChairCount}
                    onChange={setSingleChairCount}
                    label="Jumlah kursi biasa per meja"
                  />
                </div>

                {/* Stepper Kursi Panjang (2D / 3D) */}
                <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="text-xs font-bold text-ink">Kursi Panjang</span>
                      {benchCount > 0 && (
                        <div
                          role="group"
                          aria-label="Kapasitas kursi panjang"
                          className="inline-flex items-center rounded-lg bg-subtle p-0.5"
                        >
                          {([2, 3] as const).map((sz) => (
                            <button
                              key={sz}
                              type="button"
                              aria-pressed={benchSeatCount === sz}
                              onClick={() => setBenchSeatCount(sz)}
                              className={`h-6 rounded-md px-1.5 text-[10px] font-extrabold tabular-nums transition-[background-color,color] duration-[120ms] ease-out ${
                                benchSeatCount === sz
                                  ? 'bg-surface text-primary-text shadow-soft'
                                  : 'text-mute hover:text-ink'
                              }`}
                            >
                              {sz}D
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                    <span className="block text-[11px] font-medium text-mute">
                      {benchSeatCount} dudukan / unit
                    </span>
                  </div>
                  <Stepper
                    min={0}
                    max={20}
                    value={benchCount}
                    onChange={setBenchCount}
                    label="Jumlah kursi panjang per meja"
                  />
                </div>
              </div>

              <p className="text-xs font-medium text-mute tabular-nums">
                Total kapasitas per meja: <strong className="text-ink">{perTableSummary}</strong>.
                {singleChairCount > 0 && benchCount > 0 && ' Kursi panjang ditata di sisi utama, kursi biasa mengisi keliling sisanya.'}
              </p>
            </div>

            {/* Pratinjau Tenang */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary-solid/25 bg-primary-bg/40 px-3.5 py-2 text-xs font-semibold text-primary-text tabular-nums">
              <span>{tablePreviewText}</span>
              <span className="text-[11px] font-medium text-primary-text/80">Otomatis rapi di Denah</span>
            </div>
          </div>
        )}

        {/* ======================= TAB 2: KURSI MANDIRI ======================= */}
        {tab === 'kursi' && (
          <div className="space-y-4">
            {/* Preset 1-Ketuk Kursi Mandiri */}
            <div>
              <div className="mb-1.5 flex items-baseline justify-between gap-2">
                <span className="text-xs font-bold text-ink">Preset Cepat</span>
                <span className="text-[11px] font-medium text-mute">Selaras dengan Denah</span>
              </div>
              <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
                {CHAIR_PRESETS.map((p) => {
                  const matched =
                    chairChoice === p.choice &&
                    chairsPerRow === p.chairsPerRow &&
                    rowCount === p.rowCount
                  return (
                    <button
                      key={p.id}
                      type="button"
                      aria-pressed={matched}
                      onClick={() => {
                        setChairChoice(p.choice)
                        setChairsPerRow(p.chairsPerRow)
                        setRowCount(p.rowCount)
                        setRowPrefix(p.prefix)
                      }}
                      className={`flex flex-col items-center gap-1 rounded-xl border px-2 py-2 text-center transition-[transform,border-color,background-color] duration-[120ms] ease-out active:scale-[0.97] ${
                        matched
                          ? 'border-primary-solid bg-primary-bg/50 ring-1 ring-primary-solid/35'
                          : 'border-line bg-canvas hover:border-primary-solid/60 hover:bg-subtle'
                      }`}
                    >
                      <ChairPresetSvg variant={p.preview} />
                      <span className="text-[11px] font-bold leading-tight text-ink">{p.label}</span>
                      <span className="text-[10px] font-bold tabular-nums text-primary-text">{p.sub}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Jenis Kursi Mandiri */}
            <div>
              <span className="mb-1.5 block text-xs font-bold text-ink">Jenis Kursi</span>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    { id: 'single', label: 'Kursi Biasa (1D)' },
                    { id: 'sofa2', label: 'Kursi Panjang 2D' },
                    { id: 'sofa3', label: 'Kursi Panjang 3D' },
                  ] as const
                ).map((opt) => {
                  const active = chairChoice === opt.id
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setChairChoice(opt.id)}
                      className={`flex min-h-[40px] items-center justify-center rounded-xl border px-2.5 text-xs font-bold transition-[transform,background-color,border-color,color] duration-[120ms] ease-out active:scale-[0.97] ${
                        active
                          ? 'border-primary-solid bg-primary-solid text-white'
                          : 'border-line bg-surface text-ink hover:bg-subtle'
                      }`}
                    >
                      {opt.label}
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Jumlah per Baris, Jumlah Baris, Awalan & Lantai */}
            <div className="space-y-3 rounded-2xl border border-line bg-canvas/80 p-3.5">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2">
                  <div className="min-w-0">
                    <span className="block text-xs font-bold text-ink">Jumlah per Baris</span>
                    <span className="block text-[11px] font-medium text-mute">Kursi sejajar ke samping</span>
                  </div>
                  <Stepper
                    min={1}
                    max={30}
                    value={chairsPerRow}
                    onChange={(n) => {
                      setChairsPerRow(n)
                      if (n > 1 && !rowPrefix.trim()) setRowPrefix('Baris')
                    }}
                    label="Jumlah kursi per baris"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3 py-2">
                  <div className="min-w-0">
                    <span className="block text-xs font-bold text-ink">Jumlah Baris</span>
                    <span className="block text-[11px] font-medium text-mute">Berurutan ke belakang</span>
                  </div>
                  <Stepper
                    min={1}
                    max={20}
                    value={rowCount}
                    onChange={(n) => {
                      setRowCount(n)
                      if (n > 1 && !rowPrefix.trim()) setRowPrefix('Baris')
                    }}
                    label="Jumlah baris kursi"
                  />
                </div>
              </div>

              <div className={`grid grid-cols-1 gap-3 ${rooms.length > 1 ? 'sm:grid-cols-2' : ''}`}>
                <div>
                  <label className="mb-1.5 block text-xs font-bold text-ink" htmlFor="add-row-prefix">
                    Awalan Baris <span className="font-normal text-mute">(opsional)</span>
                  </label>
                  <input
                    id="add-row-prefix"
                    name="awalan-baris"
                    autoComplete="off"
                    className="field !min-h-[42px] text-sm font-semibold"
                    value={rowPrefix}
                    onChange={(e) => setRowPrefix(e.target.value)}
                    placeholder="Baris (otomatis A, B, C…)"
                  />
                </div>

                {rooms.length > 1 && (
                  <div>
                    <span className="mb-1.5 block text-xs font-bold text-ink">Lantai / Ruangan</span>
                    <SelectDropdown
                      value={roomId}
                      onChange={setRoomId}
                      options={roomOpts}
                      leadingIcon={<Layers size={14} />}
                      ariaLabel="Pilih lantai atau ruangan"
                      compact
                    />
                  </div>
                )}
              </div>
            </div>

            {/* Pratinjau Tenang */}
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-primary-solid/25 bg-primary-bg/40 px-3.5 py-2 text-xs font-semibold text-primary-text tabular-nums">
              <span>{chairPreviewText}</span>
              <span className="text-[11px] font-medium text-primary-text/80">Otomatis rapi di Denah</span>
            </div>
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
      </form>
    </Modal>
  )
}
