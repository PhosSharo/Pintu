/**
 * Tabel daftar tamu bergaya Notion / spreadsheet (dipakai bersama oleh
 * Portal Pengantin, Tinjauan Merge Admin, dan Panel Admin).
 *
 * 6 kolom inti persis sesuai template resmi NERO:
 *   Nama | Gelar | Jumlah Orang | Kategori | Tipe | No HP (+ Status & Aksi)
 *
 * Ergonomi papan ketik:
 * - Klik sel mana saja untuk langsung mengedit tanpa modal.
 * - `Tab` / `Shift+Tab` berpindah kolom secara horizontal (tombol +/- stepper dilewati).
 * - `Enter` pindah ke baris berikutnya pada kolom sama; di baris terakhir otomatis menambah baris baru.
 * - Tempel (Ctrl+V / Cmd+V) multi-baris TSV dari Excel / Google Sheets langsung mengisi banyak baris.
 */
import {
  useDeferredValue,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type ReactNode,
} from 'react'
import {
  ChevronDown,
  Download,
  FileSpreadsheet,
  FileText,
  FileUp,
  LayoutGrid,
  Minus,
  Plus,
  RotateCcw,
  Table2,
  Trash2,
} from 'lucide-react'
import { parseGuestCsv, parseGuestSheet } from '../lib/csvImport'
import { normalizeIndonesianPhone } from '../lib/waInvite'
import {
  downloadGuestCsv,
  downloadGuestTemplate,
  downloadGuestXlsx,
  parsePastedGuestRows,
} from '../lib/guestExport'
import { SearchBar, SelectDropdown, useToast, type SelectOption } from './ui'

export type NotionGuestBadgeTone = 'live' | 'new' | 'edited' | 'warn' | 'danger' | 'neutral'

export interface NotionGuestRow {
  id: string
  name: string
  title: string
  pax: number
  category: string
  tier: string
  phoneWa: string
  badgeLabel?: string
  badgeTone?: NotionGuestBadgeTone
  /** Penanda sub-baris opsional (mis. keterangan kecocokan duplikat di Tinjauan Admin). */
  subHint?: string | null
  canDelete?: boolean
  canRevert?: boolean
  dimmed?: boolean
}

export interface NotionGuestAppendInput {
  name: string
  title: string
  pax: number
  category: string
  tier: string
  phoneWa: string
}

export interface NotionGuestTableProps {
  rows: readonly NotionGuestRow[]
  categories: readonly string[]
  tiers: readonly string[]
  /** Peta warna opsional per nama kategori (untuk titik warna pada pill & daftar dropdown). */
  categoryColors?: Readonly<Record<string, string>>
  /** Peta warna opsional per nama tipe (untuk titik warna pada pill & daftar dropdown). */
  tierColors?: Readonly<Record<string, string>>
  defaultTier?: string
  eventName?: string
  readOnly?: boolean
  allowAddRow?: boolean
  allowImport?: boolean
  allowTemplateDownload?: boolean
  allowExport?: boolean
  /** Lebar minimum kolom aksi/status di kanan (mis. untuk pemilih resolusi duplikat Admin). */
  statusColumnLabel?: string
  emptyTitle?: string
  emptyHint?: string
  toolbarExtra?: ReactNode
  onUpdateRow?: (rowId: string, patch: Partial<NotionGuestAppendInput>) => void
  onAddBlankRow?: () => string | void
  onAppendRows?: (rows: NotionGuestAppendInput[]) => void
  onDeleteRow?: (rowId: string) => void
  onRevertRow?: (rowId: string) => void
  renderRowAction?: (row: NotionGuestRow) => ReactNode
}

type EditableCol = 'name' | 'title' | 'pax' | 'category' | 'tier' | 'phoneWa'

const ALL = '__all__'

function badgeClasses(tone: NotionGuestBadgeTone | undefined): string {
  switch (tone) {
    case 'live':
      return 'bg-primary-bg text-primary-text'
    case 'new':
      return 'bg-primary-solid text-white'
    case 'edited':
      return 'bg-vip-bg text-vip-text'
    case 'warn':
      return 'bg-warn-bg text-warn-text'
    case 'danger':
      return 'bg-absent-bg text-absent-text'
    default:
      return 'bg-subtle text-mute'
  }
}

/** Normalisasi ramah lokal pada blur: `62812...` / `+62 812...` -> `0812...`. */
function normalizePhoneOnBlur(raw: string): string {
  const trimmed = raw.trim()
  if (!trimmed) return ''
  const canonical = normalizeIndonesianPhone(trimmed)
  if (!canonical) return trimmed
  return `0${canonical.slice(2)}`
}

function isVipTierName(tier: string): boolean {
  return tier.trim().toLowerCase().includes('vip')
}

export default function NotionGuestTable({
  rows,
  categories,
  tiers,
  categoryColors,
  tierColors,
  defaultTier,
  eventName,
  readOnly = false,
  allowAddRow = true,
  allowImport = true,
  allowTemplateDownload = true,
  allowExport = true,
  statusColumnLabel = 'Status',
  emptyTitle = 'Belum ada daftar tamu',
  emptyHint = 'Klik "+ Tambah Baris", tempel langsung dari Excel/Google Sheets, atau impor berkas .xlsx/.csv.',
  toolbarExtra,
  onUpdateRow,
  onAddBlankRow,
  onAppendRows,
  onDeleteRow,
  onRevertRow,
  renderRowAction,
}: NotionGuestTableProps) {
  const toast = useToast()
  const fileInputRef = useRef<HTMLInputElement>(null)
  const exportMenuRef = useRef<HTMLDivElement>(null)
  const tableContainerRef = useRef<HTMLDivElement>(null)

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [categoryFilter, setCategoryFilter] = useState<string>(ALL)
  const [tierFilter, setTierFilter] = useState<string>(ALL)
  const [exportOpen, setExportOpen] = useState(false)
  const [importingFile, setImportingFile] = useState(false)
  const [mobileLayout, setMobileLayout] = useState<'cards' | 'table'>('cards')
  const [pendingFocus, setPendingFocus] = useState<{ rowId?: string; col: EditableCol; focusLast?: boolean } | null>(null)

  const resolvedDefaultTier = defaultTier || tiers[0] || ''

  // Gabungkan daftar kategori & tipe acara dengan nilai kustom yang sudah ada di baris.
  const categoryChoices = useMemo(() => {
    const set = new Set<string>()
    for (const c of categories) if (c.trim()) set.add(c.trim())
    for (const r of rows) if (r.category.trim()) set.add(r.category.trim())
    return Array.from(set)
  }, [categories, rows])

  const tierChoices = useMemo(() => {
    const set = new Set<string>()
    for (const t of tiers) if (t.trim()) set.add(t.trim())
    for (const r of rows) if (r.tier.trim()) set.add(r.tier.trim())
    return Array.from(set)
  }, [tiers, rows])

  const categoryFilterOptions = useMemo<SelectOption<string>[]>(
    () => [
      { value: ALL, label: 'Semua Kategori' },
      ...categoryChoices.map((c) => ({
        value: c,
        label: c,
        dotColor: categoryColors?.[c],
      })),
      { value: '__empty__', label: 'Tanpa Kategori', tone: 'muted' },
    ],
    [categoryChoices, categoryColors],
  )

  const tierFilterOptions = useMemo<SelectOption<string>[]>(
    () => [
      { value: ALL, label: 'Semua Tipe' },
      ...tierChoices.map((t): SelectOption<string> => ({
        value: t,
        label: t,
        dotColor: tierColors?.[t],
        tone: isVipTierName(t) ? 'vip' : undefined,
      })),
    ],
    [tierChoices, tierColors],
  )

  const rowCategoryOptions = useMemo<SelectOption<string>[]>(
    () => [
      { value: '', label: 'Tanpa Kategori', tone: 'muted' },
      ...categoryChoices.map((cat) => ({
        value: cat,
        label: cat,
        dotColor: categoryColors?.[cat],
      })),
    ],
    [categoryChoices, categoryColors],
  )

  const rowTierOptions = useMemo<SelectOption<string>[]>(
    () =>
      tierChoices.map((tier): SelectOption<string> => ({
        value: tier,
        label: tier,
        dotColor: tierColors?.[tier],
        tone: isVipTierName(tier) ? 'vip' : undefined,
      })),
    [tierChoices, tierColors],
  )

  const visibleRows = useMemo(() => {
    const q = deferredQuery.trim().toLowerCase()
    return rows.filter((row) => {
      if (categoryFilter !== ALL) {
        if (categoryFilter === '__empty__') {
          if (row.category.trim()) return false
        } else if (row.category.trim().toLowerCase() !== categoryFilter.toLowerCase()) {
          return false
        }
      }
      if (tierFilter !== ALL && row.tier.trim().toLowerCase() !== tierFilter.toLowerCase()) {
        return false
      }
      if (!q) return true
      const hay = `${row.title} ${row.name} ${row.category} ${row.tier} ${row.phoneWa} ${row.badgeLabel ?? ''}`.toLowerCase()
      return hay.includes(q)
    })
  }, [rows, deferredQuery, categoryFilter, tierFilter])

  const isFiltered = Boolean(deferredQuery.trim()) || categoryFilter !== ALL || tierFilter !== ALL

  // Tutup popover ekspor saat klik di luar atau tekan Escape.
  useEffect(() => {
    if (!exportOpen) return
    const onDown = (e: PointerEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setExportOpen(false)
      }
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') setExportOpen(false)
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
    }
  }, [exportOpen])

  // Fokus otomatis ke sel tujuan setelah baris baru ditambahkan (tanpa animasi agar terasa instan).
  useEffect(() => {
    if (!pendingFocus) return
    const container = tableContainerRef.current
    if (!container) {
      setPendingFocus(null)
      return
    }
    let targetRowId = pendingFocus.rowId
    if (!targetRowId && pendingFocus.focusLast && visibleRows.length > 0) {
      targetRowId = visibleRows[visibleRows.length - 1].id
    }
    if (targetRowId) {
      const selector = `[data-cell-row="${CSS.escape(targetRowId)}"][data-cell-col="${pendingFocus.col}"]`
      const candidates = Array.from(container.querySelectorAll<HTMLElement>(selector))
      const el = candidates.find((node) => node.offsetParent !== null) ?? candidates[0]
      if (el) {
        el.focus()
        if (el instanceof HTMLInputElement && el.type === 'text') {
          el.select()
        }
      }
    }
    setPendingFocus(null)
  }, [pendingFocus, visibleRows])

  const focusCellAt = (rowIndex: number, col: EditableCol) => {
    const targetRow = visibleRows[rowIndex]
    const container = tableContainerRef.current
    if (!targetRow || !container) return
    const el = container.querySelector<HTMLElement>(
      `[data-cell-row="${CSS.escape(targetRow.id)}"][data-cell-col="${col}"]`,
    )
    el?.focus()
  }

  const handleCellKeyDown = (
    e: KeyboardEvent<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>,
    rowIndex: number,
    col: EditableCol,
  ) => {
    if (e.key !== 'Enter') return
    e.preventDefault()
    if (rowIndex < visibleRows.length - 1) {
      focusCellAt(rowIndex + 1, col)
      return
    }
    if (!readOnly && allowAddRow && onAddBlankRow) {
      const createdId = onAddBlankRow()
      setPendingFocus({
        rowId: typeof createdId === 'string' ? createdId : undefined,
        col: 'name',
        focusLast: typeof createdId !== 'string',
      })
    }
  }

  const handleCellPaste = (e: ClipboardEvent<HTMLInputElement>) => {
    if (readOnly || !onAppendRows) return
    const text = e.clipboardData?.getData('text/plain') ?? ''
    if (!text.includes('\t') && !text.includes('\n')) return

    const parsed = parsePastedGuestRows(text, resolvedDefaultTier)
    if (parsed.length === 0) return

    e.preventDefault()
    onAppendRows(parsed)
    toast(`${parsed.length} baris ditempel dari papan klip`)
  }

  const handleFileImport = async (file?: File) => {
    if (!file || !onAppendRows || readOnly) return
    setImportingFile(true)
    try {
      let parsedRows: NotionGuestAppendInput[] = []
      if (/\.xlsx$/i.test(file.name)) {
        const { readSheet } = await import('read-excel-file/browser')
        const sheet = await readSheet(file)
        const parsed = parseGuestSheet(sheet)
        parsedRows = parsed.rows.map((r) => ({
          name: r.name,
          title: r.title ?? '',
          pax: r.peopleInvited,
          category: r.category ?? '',
          tier: r.tier ?? resolvedDefaultTier,
          phoneWa: r.phoneWa ? normalizePhoneOnBlur(r.phoneWa) : '',
        }))
      } else {
        const text = await file.text()
        const parsed = parseGuestCsv(text)
        parsedRows = parsed.rows.map((r) => ({
          name: r.name,
          title: r.title ?? '',
          pax: r.peopleInvited,
          category: r.category ?? '',
          tier: r.tier ?? resolvedDefaultTier,
          phoneWa: r.phoneWa ? normalizePhoneOnBlur(r.phoneWa) : '',
        }))
      }

      if (parsedRows.length === 0) {
        toast('Tidak ada baris tamu yang terbaca. Pastikan berkas memiliki kolom "Nama".')
        return
      }
      onAppendRows(parsedRows)
      toast(`${parsedRows.length} tamu dimuat dari ${file.name}`)
    } catch {
      toast('Berkas tidak dapat dibaca. Gunakan format .xlsx atau .csv yang valid.')
    } finally {
      setImportingFile(false)
    }
  }

  const exportRows = useMemo(() => {
    const source = isFiltered ? visibleRows : rows
    return source
      .filter((r) => r.name.trim().length > 0)
      .map((r) => ({
        name: r.name,
        title: r.title,
        pax: r.pax,
        category: r.category,
        tier: r.tier,
        phoneWa: r.phoneWa,
      }))
  }, [isFiltered, rows, visibleRows])

  const handleExport = (format: 'xlsx' | 'csv') => {
    setExportOpen(false)
    if (exportRows.length === 0) {
      toast('Belum ada baris tamu yang dapat diekspor.')
      return
    }
    if (format === 'xlsx') {
      downloadGuestXlsx(exportRows, eventName)
      toast(`${exportRows.length} tamu diekspor ke Excel (.xlsx)`)
    } else {
      downloadGuestCsv(exportRows, eventName)
      toast(`${exportRows.length} tamu diekspor ke CSV (.csv)`)
    }
  }

  const handleDownloadTemplate = async () => {
    await downloadGuestTemplate()
    toast('Template Excel NERO diunduh')
  }

  const handleAddRowClick = () => {
    if (readOnly || !onAddBlankRow) return
    const createdId = onAddBlankRow()
    setPendingFocus({
      rowId: typeof createdId === 'string' ? createdId : undefined,
      col: 'name',
      focusLast: typeof createdId !== 'string',
    })
  }

  const showStatusCol = Boolean(renderRowAction || onDeleteRow || onRevertRow || rows.some((r) => r.badgeLabel))

  return (
    <div ref={tableContainerRef} className="space-y-3">
      {/* Bilah Alat: Pencarian, Filter, Mode Tampilan HP, Template, Impor, Ekspor */}
      <div className="flex flex-col gap-2.5 lg:flex-row lg:items-center lg:justify-between">
        <div className="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
          <SearchBar
            compact
            value={query}
            onChange={setQuery}
            placeholder="Cari nama, gelar, kategori, atau No HP…"
            className="w-full sm:min-w-[12rem] sm:max-w-xs sm:flex-1"
          />

          <div className="flex flex-wrap items-center gap-2">
            <SelectDropdown
              variant="pill"
              ariaLabel="Filter kategori"
              value={categoryFilter}
              options={categoryFilterOptions}
              tone={
                categoryFilter === '__empty__'
                  ? 'muted'
                  : categoryFilter !== ALL
                    ? 'primary'
                    : 'default'
              }
              onChange={setCategoryFilter}
            />

            <SelectDropdown
              variant="pill"
              ariaLabel="Filter tipe tamu"
              value={tierFilter}
              options={tierFilterOptions}
              tone={
                tierFilter !== ALL
                  ? isVipTierName(tierFilter)
                    ? 'vip'
                    : 'primary'
                  : 'default'
              }
              onChange={setTierFilter}
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Pemilih mode Kartu / Tabel khusus layar HP & potret sempit */}
          <div
            role="group"
            aria-label="Mode tampilan daftar tamu"
            className="inline-flex items-center rounded-xl border border-line bg-subtle p-0.5 md:hidden"
          >
            <button
              type="button"
              aria-pressed={mobileLayout === 'cards'}
              onClick={() => setMobileLayout('cards')}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
                mobileLayout === 'cards'
                  ? 'bg-surface text-primary-text shadow-soft'
                  : 'text-mute hover:text-ink'
              }`}
            >
              <LayoutGrid size={13} aria-hidden />
              <span>Kartu</span>
            </button>
            <button
              type="button"
              aria-pressed={mobileLayout === 'table'}
              onClick={() => setMobileLayout('table')}
              className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
                mobileLayout === 'table'
                  ? 'bg-surface text-primary-text shadow-soft'
                  : 'text-mute hover:text-ink'
              }`}
            >
              <Table2 size={13} aria-hidden />
              <span>Tabel</span>
            </button>
          </div>

          {toolbarExtra}

          {allowTemplateDownload && (
            <button
              type="button"
              onClick={() => void handleDownloadTemplate()}
              className="btn-soft !min-h-[40px] !px-3 text-xs font-bold"
            >
              <Download size={14} aria-hidden />
              <span>Template</span>
              <span className="hidden sm:inline">Excel</span>
            </button>
          )}

          {allowImport && !readOnly && onAppendRows && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.csv,text/csv"
                className="sr-only"
                onChange={(e) => {
                  const file = e.target.files?.[0]
                  e.target.value = ''
                  void handleFileImport(file)
                }}
              />
              <button
                type="button"
                disabled={importingFile}
                onClick={() => fileInputRef.current?.click()}
                className="btn-soft !min-h-[40px] !px-3 text-xs font-bold"
              >
                <FileUp size={14} aria-hidden />
                <span>{importingFile ? 'Membaca…' : 'Impor'}</span>
                <span className="hidden sm:inline">Excel/CSV</span>
              </button>
            </>
          )}

          {allowExport && (
            <div ref={exportMenuRef} className="relative">
              <button
                type="button"
                aria-haspopup="menu"
                aria-expanded={exportOpen}
                onClick={() => setExportOpen((v) => !v)}
                className="btn-tint !min-h-[40px] !px-3 text-xs font-bold"
              >
                <FileSpreadsheet size={14} aria-hidden />
                <span>Ekspor</span>
                <ChevronDown
                  size={14}
                  aria-hidden
                  className={`transition-transform duration-150 ${exportOpen ? 'rotate-180' : ''}`}
                />
              </button>

              {exportOpen && (
                <div
                  role="menu"
                  aria-label="Format ekspor daftar tamu"
                  className="animate-pop absolute left-0 top-[calc(100%+0.35rem)] z-40 w-max min-w-[14.5rem] max-w-[calc(100vw-1rem)] origin-top-left space-y-0.5 rounded-2xl border border-line bg-surface p-1.5 shadow-island sm:left-auto sm:right-0 sm:origin-top-right"
                >
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleExport('xlsx')}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left transition-[background-color,transform] duration-150 hover:bg-subtle active:scale-[0.985]"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-primary-bg text-primary-text">
                      <FileSpreadsheet size={15} aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block whitespace-nowrap text-xs font-bold text-ink">Excel (.xlsx)</span>
                      <span className="block whitespace-nowrap text-[11px] font-normal text-mute">
                        Template resmi NERO
                      </span>
                    </span>
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    onClick={() => handleExport('csv')}
                    className="flex min-h-[44px] w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left transition-[background-color,transform] duration-150 hover:bg-subtle active:scale-[0.985]"
                  >
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-subtle text-mute">
                      <FileText size={15} aria-hidden />
                    </span>
                    <span className="min-w-0">
                      <span className="block whitespace-nowrap text-xs font-bold text-ink">CSV (.csv)</span>
                      <span className="block whitespace-nowrap text-[11px] font-normal text-mute">
                        Teks terpisah koma
                      </span>
                    </span>
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Mode Kartu Inline khusus Mobile / Potret (< md, tanpa gulir horizontal & tanpa auto-zoom iOS) */}
      {mobileLayout === 'cards' && (
        <div className="space-y-2.5 md:hidden">
          {visibleRows.length === 0 ? (
            <div className="card px-5 py-9 text-center">
              <p className="text-sm font-semibold text-ink">
                {isFiltered ? 'Tidak ada tamu yang cocok dengan filter.' : emptyTitle}
              </p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-mute">
                {isFiltered ? 'Ubah kata kunci pencarian atau pilih "Semua" pada filter.' : emptyHint}
              </p>
            </div>
          ) : (
            visibleRows.map((row, rowIndex) => {
              const isPriorityTier = isVipTierName(row.tier)
              const customAction = renderRowAction?.(row)
              return (
                <article
                  key={row.id}
                  className={`card space-y-2.5 p-3.5 ${row.dimmed ? 'opacity-65' : ''}`}
                >
                  {/* Baris Nama + Badge + Aksi Baris */}
                  <div className="flex items-start gap-2">
                    <div className="min-w-0 flex-1">
                      <input
                        type="text"
                        data-cell-row={row.id}
                        data-cell-col="name"
                        aria-label={`Nama baris ${rowIndex + 1}`}
                        value={row.name}
                        readOnly={readOnly}
                        placeholder="Nama lengkap tamu…"
                        onChange={(e) => onUpdateRow?.(row.id, { name: e.target.value })}
                        onPaste={handleCellPaste}
                        className="focus-inset min-h-[42px] w-full rounded-xl border border-line/80 bg-canvas px-3 text-base font-semibold text-ink placeholder:font-normal placeholder:text-mute/65 read-only:cursor-default"
                      />
                      {row.subHint && (
                        <p className="mt-1 px-0.5 text-[11px] font-semibold leading-snug text-warn-text">
                          {row.subHint}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1 pt-0.5">
                      {row.badgeLabel && (
                        <span
                          className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10.5px] font-bold ${badgeClasses(
                            row.badgeTone,
                          )}`}
                        >
                          {row.badgeLabel}
                        </span>
                      )}
                      {!readOnly && row.canRevert && onRevertRow && (
                        <button
                          type="button"
                          title="Batalkan perubahan baris ini"
                          aria-label={`Batalkan perubahan ${row.name || `baris ${rowIndex + 1}`}`}
                          onClick={() => onRevertRow(row.id)}
                          className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-canvas text-mute active:scale-[0.96]"
                        >
                          <RotateCcw size={15} aria-hidden />
                        </button>
                      )}
                      {!readOnly && row.canDelete && onDeleteRow && (
                        <button
                          type="button"
                          title="Hapus baris"
                          aria-label={`Hapus baris ${row.name || `baris ${rowIndex + 1}`}`}
                          onClick={() => onDeleteRow(row.id)}
                          className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-canvas text-mute hover:text-absent-text active:scale-[0.96]"
                        >
                          <Trash2 size={15} aria-hidden />
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Gelar & Jumlah Orang */}
                  <div className="grid grid-cols-[minmax(0,1fr)_auto] items-end gap-2">
                    <div className="min-w-0">
                      <label className="mb-1 block text-[11px] font-semibold text-mute">Gelar</label>
                      <input
                        type="text"
                        data-cell-row={row.id}
                        data-cell-col="title"
                        aria-label={`Gelar ${row.name || `baris ${rowIndex + 1}`}`}
                        value={row.title}
                        readOnly={readOnly}
                        placeholder="Bapak / Ibu"
                        onChange={(e) => onUpdateRow?.(row.id, { title: e.target.value })}
                        className="focus-inset min-h-[42px] w-full rounded-xl border border-line/80 bg-canvas px-3 text-base text-ink placeholder:text-mute/55 read-only:cursor-default"
                      />
                    </div>

                    <div>
                      <span className="mb-1 block text-center text-[11px] font-semibold text-mute">
                        Jumlah
                      </span>
                      <div className="flex items-center gap-1">
                        {!readOnly && (
                          <button
                            type="button"
                            aria-label={`Kurangi jumlah orang ${row.name || `baris ${rowIndex + 1}`}`}
                            disabled={row.pax <= 1}
                            onClick={() =>
                              onUpdateRow?.(row.id, { pax: Math.max(1, row.pax - 1) })
                            }
                            className="flex h-[42px] w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-ink active:scale-[0.95] disabled:opacity-35"
                          >
                            <Minus size={15} aria-hidden />
                          </button>
                        )}
                        <input
                          type="text"
                          inputMode="numeric"
                          data-cell-row={row.id}
                          data-cell-col="pax"
                          aria-label={`Jumlah orang ${row.name || `baris ${rowIndex + 1}`}`}
                          value={row.pax}
                          readOnly={readOnly}
                          onChange={(e) => {
                            const digits = e.target.value.replace(/\D/g, '')
                            const parsed = parseInt(digits, 10)
                            onUpdateRow?.(row.id, {
                              pax: Number.isFinite(parsed) && parsed >= 1 ? Math.min(999, parsed) : 1,
                            })
                          }}
                          onFocus={(e) => !readOnly && e.target.select()}
                          className="focus-inset h-[42px] w-12 rounded-xl border border-line/80 bg-canvas text-center text-base font-bold tabular-nums text-ink"
                        />
                        {!readOnly && (
                          <button
                            type="button"
                            aria-label={`Tambah jumlah orang ${row.name || `baris ${rowIndex + 1}`}`}
                            disabled={row.pax >= 999}
                            onClick={() =>
                              onUpdateRow?.(row.id, { pax: Math.min(999, row.pax + 1) })
                            }
                            className="flex h-[42px] w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-ink active:scale-[0.95] disabled:opacity-35"
                          >
                            <Plus size={15} aria-hidden />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Kategori & Tipe */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <label className="mb-1 block text-[11px] font-semibold text-mute">Kategori</label>
                      <SelectDropdown
                        variant="pill"
                        insetFocus
                        dataCellRow={row.id}
                        dataCellCol="category"
                        ariaLabel={`Kategori ${row.name || `baris ${rowIndex + 1}`}`}
                        value={row.category}
                        disabled={readOnly}
                        options={rowCategoryOptions}
                        tone={row.category ? 'default' : 'muted'}
                        className="w-full"
                        onChange={(next) => onUpdateRow?.(row.id, { category: next })}
                      />
                    </div>

                    <div className="min-w-0">
                      <label className="mb-1 block text-[11px] font-semibold text-mute">Tipe</label>
                      <SelectDropdown
                        variant="pill"
                        insetFocus
                        dataCellRow={row.id}
                        dataCellCol="tier"
                        ariaLabel={`Tipe ${row.name || `baris ${rowIndex + 1}`}`}
                        placeholder="Pilih Tipe"
                        value={row.tier}
                        disabled={readOnly}
                        options={rowTierOptions}
                        tone={isPriorityTier ? 'vip' : row.tier ? 'default' : 'muted'}
                        className="w-full"
                        onChange={(next) => onUpdateRow?.(row.id, { tier: next })}
                      />
                    </div>
                  </div>

                  {/* No HP + Keputusan opsional */}
                  <div className="space-y-2">
                    <div>
                      <label className="mb-1 block text-[11px] font-semibold text-mute">
                        No HP / WhatsApp <span className="font-normal">(opsional)</span>
                      </label>
                      <input
                        type="tel"
                        inputMode="tel"
                        data-cell-row={row.id}
                        data-cell-col="phoneWa"
                        aria-label={`No HP ${row.name || `baris ${rowIndex + 1}`}`}
                        value={row.phoneWa}
                        readOnly={readOnly}
                        placeholder="081234567890"
                        onChange={(e) => onUpdateRow?.(row.id, { phoneWa: e.target.value })}
                        onBlur={(e) => {
                          if (readOnly) return
                          const normalized = normalizePhoneOnBlur(e.target.value)
                          if (normalized !== row.phoneWa) {
                            onUpdateRow?.(row.id, { phoneWa: normalized })
                          }
                        }}
                        className="focus-inset min-h-[42px] w-full rounded-xl border border-line/80 bg-canvas px-3 text-base tabular-nums text-ink placeholder:text-mute/55 read-only:cursor-default"
                      />
                    </div>

                    {customAction && (
                      <div className="flex items-center justify-between gap-2 border-t border-line/70 pt-2">
                        <span className="text-[11px] font-semibold text-mute">{statusColumnLabel}</span>
                        <div>{customAction}</div>
                      </div>
                    )}
                  </div>
                </article>
              )
            })
          )}

          {!readOnly && allowAddRow && onAddBlankRow && (
            <button
              type="button"
              onClick={handleAddRowClick}
              className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-primary-solid/45 bg-primary-bg/30 px-4 text-sm font-bold text-primary-text transition-[transform,background-color] duration-150 active:scale-[0.98]"
            >
              <Plus size={16} aria-hidden />
              <span>Tambah Baris Tamu</span>
            </button>
          )}
        </div>
      )}

      {/* Wadah Tabel Bergaya Notion (selalu tampil di >= md, atau saat pengguna HP memilih mode Tabel) */}
      <div
        className={`overflow-hidden rounded-2xl border border-line bg-surface shadow-soft ${
          mobileLayout === 'cards' ? 'hidden md:block' : 'block'
        }`}
      >
        <div className="overflow-x-auto [overscroll-behavior-x:contain]">
          <table className="w-full min-w-[740px] border-collapse text-left text-sm">
            <thead>
              <tr className="border-b border-line bg-subtle/75 text-xs font-bold text-mute">
                <th
                  scope="col"
                  className="sticky left-0 z-20 min-w-[140px] max-w-[170px] border-r border-line bg-subtle px-3 py-2.5 text-ink sm:min-w-[200px] sm:max-w-none"
                >
                  Nama <span className="text-absent-text" aria-hidden>*</span>
                </th>
                <th scope="col" className="w-[108px] border-r border-line/70 px-2.5 py-2.5">
                  Gelar
                </th>
                <th scope="col" className="w-[126px] border-r border-line/70 px-2.5 py-2.5 text-center">
                  Jumlah Orang
                </th>
                <th scope="col" className="min-w-[168px] border-r border-line/70 px-2.5 py-2.5">
                  Kategori
                </th>
                <th scope="col" className="min-w-[128px] border-r border-line/70 px-2.5 py-2.5">
                  Tipe
                </th>
                <th scope="col" className="min-w-[156px] border-r border-line/70 px-2.5 py-2.5">
                  No HP
                </th>
                {showStatusCol && (
                  <th
                    scope="col"
                    className={`px-3 py-2.5 ${renderRowAction ? 'min-w-[310px]' : 'min-w-[164px]'}`}
                  >
                    {statusColumnLabel}
                  </th>
                )}
              </tr>
            </thead>

            <tbody className="divide-y divide-line/80">
              {visibleRows.length === 0 ? (
                <tr>
                  <td colSpan={showStatusCol ? 7 : 6} className="px-6 py-10 text-center">
                    <p className="text-sm font-semibold text-ink">
                      {isFiltered ? 'Tidak ada tamu yang cocok dengan filter.' : emptyTitle}
                    </p>
                    <p className="mx-auto mt-1 max-w-md text-xs text-mute">
                      {isFiltered ? 'Ubah kata kunci pencarian atau pilih "Semua" pada filter.' : emptyHint}
                    </p>
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, rowIndex) => {
                  const rowBg = row.dimmed ? 'bg-subtle/40 opacity-65' : 'bg-surface'
                  const isPriorityTier = isVipTierName(row.tier)
                  return (
                    <tr
                      key={row.id}
                      className={`group transition-colors duration-100 hover:bg-subtle/35 ${rowBg}`}
                    >
                      {/* 1. Nama (kolom lengket kiri, focus-inset agar cincin fokus tidak pernah terpotong) */}
                      <td className="sticky left-0 z-10 border-r border-line bg-surface p-0 group-hover:bg-subtle/35">
                        <div className="flex flex-col">
                          <input
                            type="text"
                            data-cell-row={row.id}
                            data-cell-col="name"
                            aria-label={`Nama baris ${rowIndex + 1}`}
                            value={row.name}
                            readOnly={readOnly}
                            placeholder="Nama lengkap tamu…"
                            onChange={(e) => onUpdateRow?.(row.id, { name: e.target.value })}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'name')}
                            onPaste={handleCellPaste}
                            className="focus-inset min-h-[42px] w-full bg-transparent px-3 py-2 text-sm font-semibold text-ink placeholder:font-normal placeholder:text-mute/65 read-only:cursor-default"
                          />
                          {row.subHint && (
                            <span className="px-3 pb-1.5 text-[11px] font-medium leading-tight text-warn-text">
                              {row.subHint}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 2. Gelar */}
                      <td className="border-r border-line/60 p-0">
                        <input
                          type="text"
                          data-cell-row={row.id}
                          data-cell-col="title"
                          aria-label={`Gelar ${row.name || `baris ${rowIndex + 1}`}`}
                          value={row.title}
                          readOnly={readOnly}
                          placeholder="Bapak / Ibu"
                          onChange={(e) => onUpdateRow?.(row.id, { title: e.target.value })}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'title')}
                          onPaste={handleCellPaste}
                          className="focus-inset min-h-[42px] w-full bg-transparent px-2.5 py-2 text-sm text-ink placeholder:text-mute/55 read-only:cursor-default"
                        />
                      </td>

                      {/* 3. Jumlah Orang */}
                      <td className="border-r border-line/60 px-1.5 py-1">
                        <div className="flex items-center justify-center gap-1">
                          {!readOnly && (
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-label={`Kurangi jumlah orang ${row.name || `baris ${rowIndex + 1}`}`}
                              disabled={row.pax <= 1}
                              onClick={() =>
                                onUpdateRow?.(row.id, { pax: Math.max(1, row.pax - 1) })
                              }
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-canvas text-mute transition-[transform,background-color,color] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.95] disabled:opacity-35"
                            >
                              <Minus size={13} aria-hidden />
                            </button>
                          )}
                          <input
                            type="text"
                            inputMode="numeric"
                            data-cell-row={row.id}
                            data-cell-col="pax"
                            aria-label={`Jumlah orang ${row.name || `baris ${rowIndex + 1}`}`}
                            value={row.pax}
                            readOnly={readOnly}
                            onChange={(e) => {
                              const digits = e.target.value.replace(/\D/g, '')
                              const parsed = parseInt(digits, 10)
                              onUpdateRow?.(row.id, {
                                pax: Number.isFinite(parsed) && parsed >= 1 ? Math.min(999, parsed) : 1,
                              })
                            }}
                            onFocus={(e) => !readOnly && e.target.select()}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'pax')}
                            className="focus-inset h-8 w-11 rounded-lg bg-transparent text-center text-sm font-bold tabular-nums text-ink"
                          />
                          {!readOnly && (
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-label={`Tambah jumlah orang ${row.name || `baris ${rowIndex + 1}`}`}
                              disabled={row.pax >= 999}
                              onClick={() =>
                                onUpdateRow?.(row.id, { pax: Math.min(999, row.pax + 1) })
                              }
                              className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg border border-line bg-canvas text-mute transition-[transform,background-color,color] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.95] disabled:opacity-35"
                            >
                              <Plus size={13} aria-hidden />
                            </button>
                          )}
                        </div>
                      </td>

                      {/* 4. Kategori */}
                      <td className="border-r border-line/60 px-2 py-1.5 align-middle">
                        <SelectDropdown
                          variant="pill"
                          compact
                          noTruncate
                          insetFocus
                          dataCellRow={row.id}
                          dataCellCol="category"
                          ariaLabel={`Kategori ${row.name || `baris ${rowIndex + 1}`}`}
                          value={row.category}
                          disabled={readOnly}
                          options={rowCategoryOptions}
                          tone={row.category ? 'default' : 'muted'}
                          onChange={(next) => onUpdateRow?.(row.id, { category: next })}
                          onTriggerKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'category')}
                        />
                      </td>

                      {/* 5. Tipe */}
                      <td className="border-r border-line/60 px-2 py-1.5 align-middle">
                        <SelectDropdown
                          variant="pill"
                          compact
                          noTruncate
                          insetFocus
                          dataCellRow={row.id}
                          dataCellCol="tier"
                          ariaLabel={`Tipe ${row.name || `baris ${rowIndex + 1}`}`}
                          placeholder="Pilih Tipe"
                          value={row.tier}
                          disabled={readOnly}
                          options={rowTierOptions}
                          tone={isPriorityTier ? 'vip' : row.tier ? 'default' : 'muted'}
                          onChange={(next) => onUpdateRow?.(row.id, { tier: next })}
                          onTriggerKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'tier')}
                        />
                      </td>

                      {/* 6. No HP */}
                      <td className="border-r border-line/60 p-0">
                        <input
                          type="tel"
                          inputMode="tel"
                          data-cell-row={row.id}
                          data-cell-col="phoneWa"
                          aria-label={`No HP ${row.name || `baris ${rowIndex + 1}`}`}
                          value={row.phoneWa}
                          readOnly={readOnly}
                          placeholder="0812…"
                          onChange={(e) => onUpdateRow?.(row.id, { phoneWa: e.target.value })}
                          onBlur={(e) => {
                            if (readOnly) return
                            const normalized = normalizePhoneOnBlur(e.target.value)
                            if (normalized !== row.phoneWa) {
                              onUpdateRow?.(row.id, { phoneWa: normalized })
                            }
                          }}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'phoneWa')}
                          onPaste={handleCellPaste}
                          className="focus-inset min-h-[42px] w-full bg-transparent px-2.5 py-2 text-sm tabular-nums text-ink placeholder:text-mute/55 read-only:cursor-default"
                        />
                      </td>

                      {/* 7. Status & Aksi */}
                      {showStatusCol && (
                        <td className="px-2.5 py-1.5 align-middle">
                          <div
                            className={`flex items-center justify-between gap-2 ${
                              renderRowAction ? 'flex-nowrap' : 'flex-wrap'
                            }`}
                          >
                            {row.badgeLabel && (
                              <span
                                className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-full px-2.5 py-1 text-[11px] font-bold leading-none ${badgeClasses(
                                  row.badgeTone,
                                )}`}
                              >
                                {row.badgeLabel}
                              </span>
                            )}

                            <div className="ml-auto flex items-center gap-1">
                              {renderRowAction?.(row)}
                              {!readOnly && row.canRevert && onRevertRow && (
                                <button
                                  type="button"
                                  title="Batalkan perubahan baris ini"
                                  aria-label={`Batalkan perubahan ${row.name || `baris ${rowIndex + 1}`}`}
                                  onClick={() => onRevertRow(row.id)}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg text-mute transition-colors hover:bg-subtle hover:text-ink"
                                >
                                  <RotateCcw size={14} aria-hidden />
                                </button>
                              )}
                              {!readOnly && row.canDelete && onDeleteRow && (
                                <button
                                  type="button"
                                  title="Hapus baris"
                                  aria-label={`Hapus baris ${row.name || rowIndex + 1}`}
                                  onClick={() => onDeleteRow(row.id)}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg text-mute transition-colors hover:bg-absent-bg hover:text-absent-text"
                                >
                                  <Trash2 size={14} aria-hidden />
                                </button>
                              )}
                            </div>
                          </div>
                        </td>
                      )}
                    </tr>
                  )
                })
              )}
            </tbody>

            {/* Baris Hantu "+ Tambah Baris" bergaya Notion */}
            {!readOnly && allowAddRow && onAddBlankRow && (
              <tfoot>
                <tr className="border-t border-line bg-canvas/60">
                  <td colSpan={showStatusCol ? 7 : 6} className="p-0">
                    <button
                      type="button"
                      onClick={handleAddRowClick}
                      className="focus-inset flex min-h-[44px] w-full items-center gap-2 px-3.5 text-left text-xs font-bold text-primary-text transition-colors hover:bg-primary-bg/45"
                    >
                      <Plus size={15} aria-hidden />
                      <span>Tambah Baris</span>
                      <span className="ml-1 hidden font-normal text-mute sm:inline">
                        · Tekan Enter di baris terakhir atau tempel langsung dari Excel / Google Sheets
                      </span>
                    </button>
                  </td>
                </tr>
              </tfoot>
            )}
          </table>
        </div>
      </div>
    </div>
  )
}
