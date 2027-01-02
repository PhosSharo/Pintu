/**
 * Tabel daftar tamu bergaya database Notion / spreadsheet (dipakai bersama oleh
 * Portal Pengantin, Tinjauan Merge Admin, dan Panel Admin).
 *
 * 6 kolom inti sesuai template resmi NERO:
 *   Nama | Gelar | Jumlah Orang | Kategori | Tipe | No HP (+ Status / Deteksi & Keputusan)
 *
 * Fitur & ergonomi:
 * - Grid arsitektural bersudut tajam (`0px`), garis rambut 1px, cincin fokus inset aksen (`:focus-visible`).
 * - Kolom dapat diubah lebar via seret mouse/sentuhan (`Pointer Events`), klik ganda untuk pas otomatis,
 *   dan preferensi lebar tersimpan rapi di `localStorage` per varian tabel (+ tombol `Reset Lebar`).
 * - Kolom `Nama` lengket di kiri (`sticky left-0`) dengan bayangan tepi kanan saat digulir horizontal.
 * - Navigasi papan ketik: `Enter` (turun baris / tambah baris baru), `ArrowUp`/`ArrowDown` (pindah baris),
 *   `Tab`/`Shift+Tab` (pindah kolom), dan tempel multi-baris TSV dari Excel/Google Sheets.
 */
import {
  useCallback,
  useDeferredValue,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from 'react'
import { createPortal } from 'react-dom'
import {
  AlertCircle,
  Check,
  CheckCheck,
  ChevronDown,
  Clock3,
  Columns3,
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
import type { GuestSessionScope, WaInviteStatus } from '../data/types'
import { parseGuestCsv, parseGuestSheet } from '../lib/csvImport'
import {
  formatGuestSessionLabel,
  normalizeGuestSessionScope,
  type GuestSessionFilter,
} from '../lib/guestSession'
import {
  isWaInviteSent,
  normalizeIndonesianPhone,
  resolveWaStatusDisplay,
  type WaStatusFilter,
} from '../lib/waInvite'
import {
  downloadGuestCsv,
  downloadGuestTemplate,
  downloadGuestXlsx,
  parsePastedGuestRows,
} from '../lib/guestExport'
import {
  NOTION_CHECKBOX_COL_WIDTH,
  clampNotionColumnWidth,
  clearPersistedNotionColumnWidths,
  computeAutoFitColumnWidth,
  computeEffectiveNotionColumnWidths,
  hasCustomNotionColumnWidths,
  loadPersistedNotionColumnWidths,
  savePersistedNotionColumnWidths,
  type NotionColumnId,
  type NotionColumnWidths,
  type NotionTableVariant,
} from '../lib/notionTableColumns'
import {
  computeNotionSelectAllState,
  filterAndOrderNotionGuestRows,
  getSelectableNotionRowIds,
  toggleSelectAllNotionRows,
  toggleSelectNotionRow,
} from '../lib/notionTableRows'
import { SearchBar, SelectDropdown, useToast, type SelectOption } from './ui'

export type NotionGuestBadgeTone = 'live' | 'new' | 'edited' | 'warn' | 'danger' | 'neutral'

export interface NotionGuestRow {
  id: string
  name: string
  title: string
  pax: number
  category: string
  tier: string
  /** Sesi undangan tamu untuk Split Invitation (`'all' | 'akad' | 'resepsi'`, bawaan `'all'`). */
  sessionScope?: GuestSessionScope
  phoneWa: string
  /** Status & waktu kirim undangan WhatsApp nyata (hanya ditampilkan bila `showWaColumn` aktif). */
  waInviteStatus?: WaInviteStatus | null
  waSentAt?: string | null
  /** Apakah baris dapat dicentang saat `enableBulkSelection` aktif (bawaan true kecuali `deleteMarked`). */
  selectable?: boolean
  badgeLabel?: string
  badgeTone?: NotionGuestBadgeTone
  /** Penanda sub-baris opsional (mis. keterangan kecocokan duplikat di Tinjauan Admin). */
  subHint?: string | null
  canDelete?: boolean
  canRevert?: boolean
  /** Kunci penyuntingan inline untuk baris tertentu (mis. baris yang ditandai untuk dihapus). */
  rowReadOnly?: boolean
  /** Tandai baris sebagai akan dihapus (coret nama & warna latar merah lembut). */
  deleteMarked?: boolean
  deleteTitle?: string
  revertTitle?: string
  dimmed?: boolean
}

export interface NotionGuestAppendInput {
  name: string
  title: string
  pax: number
  category: string
  tier: string
  sessionScope?: GuestSessionScope
  phoneWa: string
}

export interface NotionGuestTableProps {
  rows: readonly NotionGuestRow[]
  categories: readonly string[]
  tiers: readonly string[]
  /** Kunci varian tabel untuk menyimpan lebar kolom di localStorage. */
  tableVariant?: NotionTableVariant
  /** Peta warna opsional per nama kategori (untuk titik warna pada tag & daftar dropdown). */
  categoryColors?: Readonly<Record<string, string>>
  /** Peta warna opsional per nama tipe (untuk titik warna pada tag & daftar dropdown). */
  tierColors?: Readonly<Record<string, string>>
  defaultTier?: string
  eventName?: string
  readOnly?: boolean
  allowAddRow?: boolean
  allowImport?: boolean
  allowTemplateDownload?: boolean
  allowExport?: boolean
  /** Tampilkan kolom WA read-only tepat setelah No HP & filter `Semua WA` (khusus Daftar Tamu Admin). */
  showWaColumn?: boolean
  /** Sembunyikan kolom & filter Tipe/VIP (mis. untuk paket Undangan Digital tanpa Buku Tamu/Seating). */
  hideTierColumn?: boolean
  /** Aktifkan kolom checkbox seleksi massal baris + checkbox Pilih Semua terfilter (khusus Daftar Tamu Admin). */
  enableBulkSelection?: boolean
  /** ID baris terpilih (terkontrol dari induk). */
  selectedRowIds?: ReadonlySet<string>
  onSelectedRowIdsChange?: (next: Set<string>) => void
  /** Bilah aksi kontekstual di atas header tabel ketika ada >= 1 baris terpilih. */
  renderBulkBar?: (ctx: { selectedIds: string[]; clearSelection: () => void }) => ReactNode
  /** Label kolom aksi/status di kanan (mis. untuk pemilih resolusi duplikat Admin). */
  statusColumnLabel?: string
  /** Urutkan baris otomatis secara alfabetis (bawaan aktif kecuali pada tinjauan merge). */
  autoSort?: boolean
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

type EditableCol = 'name' | 'title' | 'pax' | 'category' | 'tier' | 'sessionScope' | 'phoneWa'

const EDITABLE_COL_ORDER: readonly EditableCol[] = [
  'name',
  'title',
  'pax',
  'category',
  'tier',
  'sessionScope',
  'phoneWa',
]

const ALL = '__all__'

const ROW_SESSION_OPTIONS: SelectOption<GuestSessionScope>[] = [
  { value: 'all', label: 'Semua' },
  { value: 'akad', label: 'Akad', tone: 'primary' },
  { value: 'resepsi', label: 'Resepsi', tone: 'warn' },
]

const SESSION_FILTER_OPTIONS: SelectOption<GuestSessionFilter>[] = [
  { value: ALL, label: 'Semua Sesi' },
  { value: 'all', label: 'Semua (Akad & Resepsi)' },
  { value: 'akad', label: 'Akad', tone: 'primary' },
  { value: 'resepsi', label: 'Resepsi', tone: 'warn' },
]

function sessionScopeTone(scope: GuestSessionScope): 'default' | 'primary' | 'warn' {
  if (scope === 'akad') return 'primary'
  if (scope === 'resepsi') return 'warn'
  return 'default'
}

function badgeTagClasses(tone: NotionGuestBadgeTone | undefined): string {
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

let measureCanvasCtx: CanvasRenderingContext2D | null = null

function measureTextPx(text: string, font: string): number {
  if (!text) return 0
  if (typeof document === 'undefined') return text.length * 8
  if (!measureCanvasCtx) {
    const canvas = document.createElement('canvas')
    measureCanvasCtx = canvas.getContext('2d')
  }
  if (!measureCanvasCtx) return text.length * 8
  measureCanvasCtx.font = font
  return measureCanvasCtx.measureText(text).width
}

interface ResizeDragState {
  colId: NotionColumnId
  pointerId: number
  startX: number
  startWidth: number
  currentWidth: number
  otherColsTotal: number
}

export default function NotionGuestTable({
  rows,
  categories,
  tiers,
  tableVariant,
  categoryColors,
  tierColors,
  defaultTier,
  eventName,
  readOnly = false,
  allowAddRow = true,
  allowImport = true,
  allowTemplateDownload = true,
  allowExport = true,
  showWaColumn = false,
  hideTierColumn = false,
  enableBulkSelection = false,
  selectedRowIds,
  onSelectedRowIdsChange,
  renderBulkBar,
  statusColumnLabel = 'Status',
  autoSort,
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
  const exportBtnRef = useRef<HTMLButtonElement>(null)
  const exportPanelRef = useRef<HTMLDivElement>(null)
  const tableContainerRef = useRef<HTMLDivElement>(null)
  const scrollWrapRef = useRef<HTMLDivElement>(null)
  const tableElRef = useRef<HTMLTableElement>(null)
  const selectAllCheckboxRef = useRef<HTMLInputElement>(null)
  const colElRefs = useRef<Partial<Record<NotionColumnId, HTMLTableColElement | null>>>({})
  const resizeDragRef = useRef<ResizeDragState | null>(null)

  const resolvedVariant: NotionTableVariant =
    tableVariant ?? (renderRowAction ? 'merge-review' : 'guest-list')
  const resolvedAutoSort = autoSort ?? resolvedVariant !== 'merge-review'

  const [query, setQuery] = useState('')
  const deferredQuery = useDeferredValue(query)
  const [categoryFilter, setCategoryFilter] = useState<string>(ALL)
  const [tierFilter, setTierFilter] = useState<string>(ALL)
  const [sessionScopeFilter, setSessionScopeFilter] = useState<GuestSessionFilter>(ALL)
  const [waFilter, setWaFilter] = useState<WaStatusFilter>('all')
  const [internalSelectedIds, setInternalSelectedIds] = useState<Set<string>>(() => new Set())
  const [exportMenuPos, setExportMenuPos] = useState<{
    left: number
    top?: number
    bottom?: number
    flipUp: boolean
  } | null>(null)
  const exportOpen = exportMenuPos !== null
  const [importingFile, setImportingFile] = useState(false)
  const [mobileLayout, setMobileLayout] = useState<'cards' | 'table'>('cards')
  const [scrolledX, setScrolledX] = useState(false)
  const [containerWidth, setContainerWidth] = useState(0)
  const [resizingCol, setResizingCol] = useState<NotionColumnId | null>(null)
  const [colWidths, setColWidths] = useState<NotionColumnWidths>(() =>
    loadPersistedNotionColumnWidths(resolvedVariant),
  )
  const [pinnedTopRowId, setPinnedTopRowId] = useState<string | null>(null)
  const [pinnedBottomRowId, setPinnedBottomRowId] = useState<string | null>(null)
  const [frozenSortNameById, setFrozenSortNameById] = useState<Record<string, string>>({})
  const [settledRowId, setSettledRowId] = useState<string | null>(null)
  const settleTimerRef = useRef<number | null>(null)
  const [pendingFocus, setPendingFocus] = useState<{
    rowId?: string
    col: EditableCol
    focusLast?: boolean
    scrollToTop?: boolean
  } | null>(null)

  // Muat ulang lebar kolom bila varian tabel berganti.
  useEffect(() => {
    setColWidths(loadPersistedNotionColumnWidths(resolvedVariant))
  }, [resolvedVariant])

  const resolvedDefaultTier = defaultTier || tiers[0] || ''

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

  const activeSelectedIds = selectedRowIds ?? internalSelectedIds

  const updateSelectedIds = useCallback(
    (next: Set<string>) => {
      if (onSelectedRowIdsChange) onSelectedRowIdsChange(next)
      else setInternalSelectedIds(next)
    },
    [onSelectedRowIdsChange],
  )

  const clearSelection = useCallback(() => {
    updateSelectedIds(new Set())
  }, [updateSelectedIds])

  const hasFailedWaRows = useMemo(
    () =>
      showWaColumn &&
      rows.some(
        (r) =>
          !isWaInviteSent({ waInviteStatus: r.waInviteStatus, waSentAt: r.waSentAt }) &&
          r.waInviteStatus === 'failed',
      ),
    [showWaColumn, rows],
  )

  const waFilterOptions = useMemo<SelectOption<WaStatusFilter>[]>(
    () => [
      { value: 'all', label: 'Semua WA' },
      { value: 'unsent', label: 'Belum Dikirim', tone: 'muted' },
      { value: 'sent', label: 'Terkirim WA', tone: 'primary' },
      ...(hasFailedWaRows ? [{ value: 'failed' as const, label: 'Gagal', tone: 'danger' as const }] : []),
    ],
    [hasFailedWaRows],
  )

  const visibleRows = useMemo(
    () =>
      filterAndOrderNotionGuestRows(rows, {
        query: deferredQuery,
        categoryFilter,
        tierFilter,
        sessionScopeFilter,
        waStatusFilter: showWaColumn ? waFilter : 'all',
        allToken: ALL,
        emptyCategoryToken: '__empty__',
        autoSort: resolvedAutoSort,
        pinnedTopRowId,
        pinnedBottomRowId,
        frozenSortNameById,
      }),
    [
      rows,
      deferredQuery,
      categoryFilter,
      tierFilter,
      sessionScopeFilter,
      showWaColumn,
      waFilter,
      resolvedAutoSort,
      pinnedTopRowId,
      pinnedBottomRowId,
      frozenSortNameById,
    ],
  )

  const visibleSelectableIds = useMemo(
    () => (enableBulkSelection ? getSelectableNotionRowIds(visibleRows) : []),
    [enableBulkSelection, visibleRows],
  )

  const selectAllState = useMemo(
    () => computeNotionSelectAllState(visibleSelectableIds, activeSelectedIds),
    [visibleSelectableIds, activeSelectedIds],
  )

  useEffect(() => {
    if (selectAllCheckboxRef.current) {
      selectAllCheckboxRef.current.indeterminate = selectAllState.someSelected
    }
  }, [selectAllState.someSelected])

  const pinnedTopRow = useMemo(
    () => (pinnedTopRowId ? rows.find((r) => r.id === pinnedTopRowId) ?? null : null),
    [rows, pinnedTopRowId],
  )
  const pinnedBottomRow = useMemo(
    () => (pinnedBottomRowId ? rows.find((r) => r.id === pinnedBottomRowId) ?? null : null),
    [rows, pinnedBottomRowId],
  )

  // Bersihkan ID paku yang sudah tidak ada di daftar (mis. selesai disimpan atau dibatalkan).
  useEffect(() => {
    if (pinnedTopRowId && !rows.some((r) => r.id === pinnedTopRowId)) {
      setPinnedTopRowId(null)
    }
    if (pinnedBottomRowId && !rows.some((r) => r.id === pinnedBottomRowId)) {
      setPinnedBottomRowId(null)
    }
  }, [rows, pinnedTopRowId, pinnedBottomRowId])

  useEffect(() => {
    return () => {
      if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current)
    }
  }, [])

  const triggerSettledFlash = useCallback((rowId: string) => {
    if (settleTimerRef.current !== null) window.clearTimeout(settleTimerRef.current)
    setSettledRowId(rowId)
    settleTimerRef.current = window.setTimeout(() => {
      settleTimerRef.current = null
      setSettledRowId((cur) => (cur === rowId ? null : cur))
    }, 1150)
  }, [])

  const commitPinnedTopRow = useCallback(() => {
    if (!pinnedTopRow || pinnedTopRow.name.trim().length === 0) return false
    const committedId = pinnedTopRow.id
    setPinnedTopRowId(null)
    triggerSettledFlash(committedId)
    return true
  }, [pinnedTopRow, triggerSettledFlash])

  const cancelEmptyPinnedTopRow = useCallback(() => {
    if (!pinnedTopRow || pinnedTopRow.name.trim().length > 0) return false
    const cancelledId = pinnedTopRow.id
    setPinnedTopRowId(null)
    onDeleteRow?.(cancelledId)
    return true
  }, [pinnedTopRow, onDeleteRow])

  const commitPinnedBottomRow = useCallback(() => {
    if (!pinnedBottomRow || pinnedBottomRow.name.trim().length === 0) return false
    const committedId = pinnedBottomRow.id
    setPinnedBottomRowId(null)
    triggerSettledFlash(committedId)
    return true
  }, [pinnedBottomRow, triggerSettledFlash])

  // Klik di luar baris draf aktif: bila Nama sudah diisi, lepaskan paku & urutkan otomatis.
  useEffect(() => {
    if (!pinnedTopRowId && !pinnedBottomRowId) return
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null
      if (!target) return
      // Jangan commit saat memilih opsi di popover SelectDropdown atau menekan tombol + Tambah Baris.
      if (target.closest('[role="listbox"]') || target.closest('[data-top-add-row-btn="true"]')) {
        return
      }
      if (pinnedTopRowId) {
        const insidePinnedTop = target.closest(`[data-pinned-top-row="${CSS.escape(pinnedTopRowId)}"]`)
        if (!insidePinnedTop && pinnedTopRow && pinnedTopRow.name.trim().length > 0) {
          commitPinnedTopRow()
        }
      }
      if (pinnedBottomRowId) {
        const insidePinnedBottom = target.closest(
          `[data-pinned-bottom-row="${CSS.escape(pinnedBottomRowId)}"]`,
        )
        if (!insidePinnedBottom && pinnedBottomRow && pinnedBottomRow.name.trim().length > 0) {
          commitPinnedBottomRow()
        }
      }
    }
    window.addEventListener('pointerdown', onPointerDown)
    return () => window.removeEventListener('pointerdown', onPointerDown)
  }, [
    pinnedTopRowId,
    pinnedBottomRowId,
    pinnedTopRow,
    pinnedBottomRow,
    commitPinnedTopRow,
    commitPinnedBottomRow,
  ])

  const isFiltered =
    Boolean(deferredQuery.trim()) ||
    categoryFilter !== ALL ||
    (!hideTierColumn && tierFilter !== ALL) ||
    sessionScopeFilter !== ALL ||
    (showWaColumn && waFilter !== 'all')
  const showStatusCol = Boolean(
    renderRowAction || onDeleteRow || onRevertRow || rows.some((r) => r.badgeLabel),
  )

  const totalColCount =
    (hideTierColumn ? 6 : 7) +
    (enableBulkSelection ? 1 : 0) +
    (showWaColumn ? 1 : 0) +
    (showStatusCol ? 1 : 0)

  // Pantau lebar wadah gulir agar kolom Nama (serta No HP & WA) menyerap sisa ruang kanvas lebar
  // sambil menjaga kolom checkbox tetap ramping 38px dan gulir horizontal tetap aktif di layar sempit.
  useEffect(() => {
    const el = scrollWrapRef.current
    if (!el) return
    const measure = () => {
      const next = Math.floor(el.clientWidth)
      setContainerWidth((prev) => (prev === next ? prev : next))
    }
    measure()
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure)
      return () => window.removeEventListener('resize', measure)
    }
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    return () => ro.disconnect()
  }, [])

  const effectiveLayout = useMemo(
    () =>
      computeEffectiveNotionColumnWidths(colWidths, containerWidth, {
        includeStatus: showStatusCol,
        includeWa: showWaColumn,
        includeCheckbox: enableBulkSelection,
        hideTier: hideTierColumn,
      }),
    [colWidths, containerWidth, showStatusCol, showWaColumn, enableBulkSelection, hideTierColumn],
  )

  const effectiveWidths = effectiveLayout.widths
  const totalTableWidth = effectiveLayout.tableWidth

  const isResizedFromDefault = useMemo(
    () =>
      hasCustomNotionColumnWidths(
        colWidths,
        resolvedVariant,
        showStatusCol,
        showWaColumn,
        hideTierColumn,
      ),
    [colWidths, resolvedVariant, showStatusCol, showWaColumn, hideTierColumn],
  )

  // Sinkronkan status bayangan kanan kolom Nama lengket saat gulir horizontal / ubah ukuran layar.
  const syncHorizontalScroll = useCallback(() => {
    const el = scrollWrapRef.current
    if (!el) return
    const nextScrolled = el.scrollLeft > 1
    setScrolledX((prev) => (prev === nextScrolled ? prev : nextScrolled))
  }, [])

  useEffect(() => {
    syncHorizontalScroll()
  }, [syncHorizontalScroll, totalTableWidth, visibleRows.length])

  // Posisikan ulang & tutup popover ekspor agar selalu berada di dalam viewport (aman di HP 390px & desktop).
  const openExportMenu = () => {
    const rect = exportBtnRef.current?.getBoundingClientRect()
    if (!rect) return
    const estWidth = 236
    const estHeight = 120
    const margin = 8
    const spaceBelow = window.innerHeight - rect.bottom - margin
    const flipUp = spaceBelow < estHeight + 8 && rect.top > estHeight + 16
    const left = Math.max(
      margin,
      Math.min(rect.right - estWidth, window.innerWidth - estWidth - margin),
    )
    setExportMenuPos({
      left,
      flipUp,
      ...(flipUp ? { bottom: window.innerHeight - rect.top + 6 } : { top: rect.bottom + 6 }),
    })
  }

  const toggleExportMenu = () => {
    if (exportOpen) {
      setExportMenuPos(null)
      return
    }
    openExportMenu()
  }

  useLayoutEffect(() => {
    if (!exportOpen || !exportMenuPos || !exportPanelRef.current || !exportBtnRef.current) return
    const panelRect = exportPanelRef.current.getBoundingClientRect()
    const triggerRect = exportBtnRef.current.getBoundingClientRect()
    const margin = 8

    let nextLeft = Math.max(
      margin,
      Math.min(triggerRect.right - panelRect.width, window.innerWidth - panelRect.width - margin),
    )
    if (nextLeft < margin) nextLeft = margin

    let nextTop = exportMenuPos.top
    let nextBottom = exportMenuPos.bottom
    let nextFlipUp = exportMenuPos.flipUp
    if (
      !exportMenuPos.flipUp &&
      panelRect.bottom > window.innerHeight - margin &&
      triggerRect.top > panelRect.height + 14
    ) {
      nextTop = undefined
      nextBottom = window.innerHeight - triggerRect.top + 6
      nextFlipUp = true
    }

    if (
      Math.abs(nextLeft - exportMenuPos.left) > 0.5 ||
      nextTop !== exportMenuPos.top ||
      nextBottom !== exportMenuPos.bottom ||
      nextFlipUp !== exportMenuPos.flipUp
    ) {
      setExportMenuPos((prev) =>
        prev
          ? { ...prev, left: nextLeft, top: nextTop, bottom: nextBottom, flipUp: nextFlipUp }
          : prev,
      )
    }
  }, [exportOpen, exportMenuPos])

  useEffect(() => {
    if (!exportOpen) return
    const close = () => setExportMenuPos(null)
    const onDown = (e: PointerEvent) => {
      const target = e.target as Node
      if (exportMenuRef.current?.contains(target) || exportPanelRef.current?.contains(target)) {
        return
      }
      setExportMenuPos(null)
    }
    const onKey = (e: globalThis.KeyboardEvent) => {
      if (e.key === 'Escape') {
        setExportMenuPos(null)
        exportBtnRef.current?.focus()
      }
    }
    window.addEventListener('pointerdown', onDown)
    window.addEventListener('keydown', onKey)
    window.addEventListener('scroll', close, true)
    window.addEventListener('resize', close)
    return () => {
      window.removeEventListener('pointerdown', onDown)
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('scroll', close, true)
      window.removeEventListener('resize', close)
    }
  }, [exportOpen])

  // Fokus otomatis ke sel tujuan setelah baris baru ditambahkan (instan tanpa animasi).
  useEffect(() => {
    if (!pendingFocus) return
    const container = tableContainerRef.current
    if (!container) {
      setPendingFocus(null)
      return
    }
    if (pendingFocus.scrollToTop) {
      if (scrollWrapRef.current) {
        scrollWrapRef.current.scrollTop = 0
        scrollWrapRef.current.scrollLeft = 0
      }
      const reduceMotion =
        typeof window !== 'undefined' &&
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      tableElRef.current?.scrollIntoView({
        block: 'nearest',
        behavior: reduceMotion ? 'auto' : 'smooth',
      })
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

  const focusCellByRowId = (rowId: string, col: EditableCol) => {
    const container = tableContainerRef.current
    if (!container) return
    const selector = `[data-cell-row="${CSS.escape(rowId)}"][data-cell-col="${col}"]`
    const candidates = Array.from(container.querySelectorAll<HTMLElement>(selector))
    const el = candidates.find((node) => node.offsetParent !== null) ?? candidates[0]
    el?.focus()
  }

  const focusCellAt = (rowIndex: number, col: EditableCol) => {
    const targetRow = visibleRows[rowIndex]
    if (!targetRow) return
    focusCellByRowId(targetRow.id, col)
  }

  const handleCellKeyDown = (
    e: KeyboardEvent<HTMLInputElement | HTMLSelectElement | HTMLButtonElement>,
    rowIndex: number,
    col: EditableCol,
  ) => {
    const currentRow = visibleRows[rowIndex]
    const isPinnedTop = Boolean(currentRow && currentRow.id === pinnedTopRowId)
    const isPinnedBottom = Boolean(currentRow && currentRow.id === pinnedBottomRowId)

    if (e.key === 'Escape' && isPinnedTop && currentRow && currentRow.name.trim().length === 0) {
      e.preventDefault()
      cancelEmptyPinnedTopRow()
      return
    }
    if (e.key === 'ArrowUp') {
      if (rowIndex > 0) {
        e.preventDefault()
        focusCellAt(rowIndex - 1, col)
      }
      return
    }
    if (e.key === 'ArrowDown') {
      if (rowIndex < visibleRows.length - 1) {
        e.preventDefault()
        if (isPinnedTop && currentRow && currentRow.name.trim().length > 0) {
          commitPinnedTopRow()
        }
        focusCellAt(rowIndex + 1, col)
      }
      return
    }
    if (e.key !== 'Enter') return
    e.preventDefault()

    // Pada baris draf aktif yang dipaku: Enter maju ke kolom berikutnya; pada kolom terakhir (No HP), commit & urutkan.
    if ((isPinnedTop || isPinnedBottom) && currentRow) {
      const colOrder = hideTierColumn
        ? EDITABLE_COL_ORDER.filter((c) => c !== 'tier')
        : EDITABLE_COL_ORDER
      const colIdx = colOrder.indexOf(col)
      if (colIdx >= 0 && colIdx < colOrder.length - 1) {
        focusCellByRowId(currentRow.id, colOrder[colIdx + 1])
        return
      }
      if (currentRow.name.trim().length === 0) {
        focusCellByRowId(currentRow.id, 'name')
        return
      }
      if (isPinnedTop) {
        commitPinnedTopRow()
      } else {
        commitPinnedBottomRow()
      }
      ;(e.currentTarget as HTMLElement).blur()
      return
    }

    if (rowIndex < visibleRows.length - 1) {
      focusCellAt(rowIndex + 1, col)
      return
    }
    if (!readOnly && allowAddRow && onAddBlankRow) {
      const createdId = onAddBlankRow()
      if (typeof createdId === 'string') {
        setPinnedBottomRowId(createdId)
      }
      setPendingFocus({
        rowId: typeof createdId === 'string' ? createdId : undefined,
        col: 'name',
        focusLast: typeof createdId !== 'string',
      })
    }
  }

  // Seret tepi kanan header kolom (mouse & sentuhan) — langsung ubah lebar <col> tanpa re-render per frame.
  const handleResizePointerDown = (
    e: ReactPointerEvent<HTMLDivElement>,
    colId: NotionColumnId,
  ) => {
    if (e.pointerType === 'mouse' && e.button !== 0) return
    e.preventDefault()
    e.stopPropagation()

    const startWidth = effectiveWidths[colId]
    const otherColsTotal = totalTableWidth - startWidth
    resizeDragRef.current = {
      colId,
      pointerId: e.pointerId,
      startX: e.clientX,
      startWidth,
      currentWidth: startWidth,
      otherColsTotal,
    }
    setResizingCol(colId)
    try {
      e.currentTarget.setPointerCapture(e.pointerId)
    } catch {
      // Abaikan bila pointer capture tidak tersedia pada perangkat uji.
    }
  }

  const handleResizePointerMove = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = resizeDragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    const nextWidth = clampNotionColumnWidth(
      drag.colId,
      drag.startWidth + (e.clientX - drag.startX),
      resolvedVariant,
    )
    if (nextWidth === drag.currentWidth) return
    drag.currentWidth = nextWidth

    const colEl = colElRefs.current[drag.colId]
    if (colEl) colEl.style.width = `${nextWidth}px`
    if (tableElRef.current) {
      tableElRef.current.style.width = `${drag.otherColsTotal + nextWidth}px`
    }
  }

  const finishResizeDrag = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = resizeDragRef.current
    if (!drag || drag.pointerId !== e.pointerId) return
    resizeDragRef.current = null
    setResizingCol(null)
    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      // Abaikan
    }

    setColWidths((prev) => {
      if (prev[drag.colId] === drag.currentWidth) return prev
      const next = { ...prev, [drag.colId]: drag.currentWidth }
      return savePersistedNotionColumnWidths(resolvedVariant, next)
    })
  }

  // Klik ganda pada pemisah kolom: hitung lebar alami terlebar di kolom tersebut dan pas otomatis.
  const handleAutoFitColumn = (colId: NotionColumnId) => {
    const headerFont = '600 12px "Plus Jakarta Sans Variable", system-ui, sans-serif'
    const bodyFont = '400 13.5px "Plus Jakarta Sans Variable", system-ui, sans-serif'
    const boldBodyFont = '600 13.5px "Plus Jakarta Sans Variable", system-ui, sans-serif'
    const tagFont = '600 12px "Plus Jakarta Sans Variable", system-ui, sans-serif'

    let maxContentPx = 0
    if (colId === 'name') {
      maxContentPx = measureTextPx('Nama *', headerFont)
      for (const row of visibleRows) {
        maxContentPx = Math.max(maxContentPx, measureTextPx(row.name || 'Nama lengkap tamu…', boldBodyFont))
        if (row.subHint) {
          maxContentPx = Math.max(maxContentPx, measureTextPx(row.subHint, headerFont))
        }
      }
    } else if (colId === 'title') {
      maxContentPx = measureTextPx('Gelar', headerFont)
      for (const row of visibleRows) {
        maxContentPx = Math.max(maxContentPx, measureTextPx(row.title || 'Bapak / Ibu', bodyFont))
      }
    } else if (colId === 'pax') {
      maxContentPx = Math.max(measureTextPx('Jumlah Orang', headerFont), 88)
    } else if (colId === 'category') {
      maxContentPx = measureTextPx('Kategori', headerFont)
      for (const row of visibleRows) {
        const label = row.category || 'Tanpa Kategori'
        maxContentPx = Math.max(maxContentPx, measureTextPx(label, tagFont) + 36)
      }
    } else if (colId === 'tier') {
      maxContentPx = measureTextPx('Tipe', headerFont)
      for (const row of visibleRows) {
        const label = row.tier || 'Pilih Tipe'
        maxContentPx = Math.max(maxContentPx, measureTextPx(label, tagFont) + 36)
      }
    } else if (colId === 'sessionScope') {
      maxContentPx = measureTextPx('Sesi', headerFont)
      for (const row of visibleRows) {
        const label = formatGuestSessionLabel(row.sessionScope)
        maxContentPx = Math.max(maxContentPx, measureTextPx(label, tagFont) + 36)
      }
    } else if (colId === 'phoneWa') {
      maxContentPx = measureTextPx('No HP', headerFont)
      for (const row of visibleRows) {
        maxContentPx = Math.max(maxContentPx, measureTextPx(row.phoneWa || '081234567890', bodyFont))
      }
    } else if (colId === 'wa') {
      maxContentPx = measureTextPx('WA', headerFont)
      for (const row of visibleRows) {
        const wa = resolveWaStatusDisplay({
          waInviteStatus: row.waInviteStatus,
          waSentAt: row.waSentAt,
        })
        maxContentPx = Math.max(maxContentPx, measureTextPx(wa.label, tagFont) + 20)
        if (wa.timestampLabel) {
          maxContentPx = Math.max(maxContentPx, measureTextPx(wa.timestampLabel, headerFont))
        }
      }
    } else if (colId === 'status') {
      maxContentPx = measureTextPx(statusColumnLabel, headerFont)
      const tableEl = tableElRef.current
      if (tableEl) {
        const cells = tableEl.querySelectorAll<HTMLElement>('[data-grid-status-content="true"]')
        cells.forEach((node) => {
          maxContentPx = Math.max(maxContentPx, node.scrollWidth)
        })
      }
    }

    const fitted = computeAutoFitColumnWidth(colId, maxContentPx, resolvedVariant, 30)
    setColWidths((prev) => {
      const next = { ...prev, [colId]: fitted }
      return savePersistedNotionColumnWidths(resolvedVariant, next)
    })
  }

  const handleResetColumnWidths = () => {
    const defaults = clearPersistedNotionColumnWidths(resolvedVariant)
    setColWidths(defaults)
    toast('Lebar kolom dikembalikan ke ukuran bawaan')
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

  // Izinkan tempel langsung dari Excel/Google Sheets meskipun daftar tamu masih kosong (belum ada input baris).
  const handleContainerPaste = (e: ClipboardEvent<HTMLDivElement>) => {
    if (e.defaultPrevented || readOnly || !onAppendRows) return
    const target = e.target as HTMLElement | null
    if (
      target &&
      (target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target.isContentEditable)
    ) {
      return
    }
    const text = e.clipboardData?.getData('text/plain') ?? ''
    if (!text.trim()) return
    const insideEmptyPasteZone = Boolean(target?.closest('[data-empty-paste-zone="true"]'))
    if (!text.includes('\t') && !text.includes('\n') && !insideEmptyPasteZone) return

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
          sessionScope: normalizeGuestSessionScope(r.sessionScope),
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
          sessionScope: normalizeGuestSessionScope(r.sessionScope),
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
      .filter((r) => !r.deleteMarked && r.name.trim().length > 0)
      .map((r) => ({
        name: r.name,
        title: r.title,
        pax: r.pax,
        category: r.category,
        tier: r.tier,
        sessionScope: normalizeGuestSessionScope(r.sessionScope),
        phoneWa: r.phoneWa,
      }))
  }, [isFiltered, rows, visibleRows])

  const handleExport = (format: 'xlsx' | 'csv') => {
    setExportMenuPos(null)
    if (format === 'xlsx') {
      downloadGuestXlsx(exportRows, eventName)
      toast(
        exportRows.length > 0
          ? `${exportRows.length} tamu diekspor ke Excel (.xlsx)`
          : 'Daftar tamu kosong diekspor ke Excel (.xlsx)',
      )
    } else {
      downloadGuestCsv(exportRows, eventName)
      toast(
        exportRows.length > 0
          ? `${exportRows.length} tamu diekspor ke CSV (.csv)`
          : 'Daftar tamu kosong diekspor ke CSV (.csv)',
      )
    }
  }

  const handleResetFilters = () => {
    setQuery('')
    setCategoryFilter(ALL)
    setTierFilter(ALL)
    setSessionScopeFilter(ALL)
    setWaFilter('all')
  }

  const handleDownloadTemplate = async () => {
    await downloadGuestTemplate()
    toast('Template Excel NERO diunduh')
  }

  const handleAddTopRowClick = () => {
    if (readOnly || !onAddBlankRow) return
    // Bila sudah ada baris draf kosong di atas, langsung fokuskan kembali tanpa menumpuk baris kosong.
    if (pinnedTopRow && pinnedTopRow.name.trim().length === 0) {
      setPendingFocus({
        rowId: pinnedTopRow.id,
        col: 'name',
        scrollToTop: true,
      })
      return
    }
    // Bila baris draf atas sebelumnya sudah terisi Nama, selesaikan dulu agar turun rapi ke posisi alfabetis.
    if (pinnedTopRow && pinnedTopRow.name.trim().length > 0) {
      commitPinnedTopRow()
    }
    const createdId = onAddBlankRow()
    if (typeof createdId === 'string') {
      setPinnedTopRowId(createdId)
    }
    setPendingFocus({
      rowId: typeof createdId === 'string' ? createdId : undefined,
      col: 'name',
      focusLast: typeof createdId !== 'string',
      scrollToTop: true,
    })
  }

  const handleAddBottomRowClick = () => {
    if (readOnly || !onAddBlankRow) return
    if (pinnedBottomRow && pinnedBottomRow.name.trim().length > 0) {
      commitPinnedBottomRow()
    }
    const createdId = onAddBlankRow()
    if (typeof createdId === 'string') {
      setPinnedBottomRowId(createdId)
    }
    setPendingFocus({
      rowId: typeof createdId === 'string' ? createdId : undefined,
      col: 'name',
      focusLast: typeof createdId !== 'string',
    })
  }

  const handleDeleteRowClick = (rowId: string) => {
    if (rowId === pinnedTopRowId) setPinnedTopRowId(null)
    if (rowId === pinnedBottomRowId) setPinnedBottomRowId(null)
    onDeleteRow?.(rowId)
  }

  const handleNameFocus = (row: NotionGuestRow) => {
    if (!resolvedAutoSort || row.id === pinnedTopRowId || row.id === pinnedBottomRowId) return
    setFrozenSortNameById((prev) =>
      Object.prototype.hasOwnProperty.call(prev, row.id) ? prev : { ...prev, [row.id]: row.name },
    )
  }

  const handleNameBlur = (rowId: string) => {
    setFrozenSortNameById((prev) => {
      if (!Object.prototype.hasOwnProperty.call(prev, rowId)) return prev
      const copy = { ...prev }
      delete copy[rowId]
      return copy
    })
  }

  const renderResizeHandle = (colId: NotionColumnId, colLabel: string) => (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={`Ubah lebar kolom ${colLabel}`}
      title="Seret untuk ubah lebar · Klik ganda untuk pas otomatis"
      data-resizing={resizingCol === colId ? 'true' : 'false'}
      onPointerDown={(e) => handleResizePointerDown(e, colId)}
      onPointerMove={handleResizePointerMove}
      onPointerUp={finishResizeDrag}
      onPointerCancel={finishResizeDrag}
      onDoubleClick={(e) => {
        e.preventDefault()
        e.stopPropagation()
        handleAutoFitColumn(colId)
      }}
      className="notion-col-resizer"
    />
  )

  const renderEmptyStateActions = () => {
    if (isFiltered) {
      return (
        <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={handleResetFilters}
            className="btn-soft !min-h-[38px] !px-3.5 text-xs font-bold"
          >
            <RotateCcw size={14} aria-hidden />
            <span>Reset Filter</span>
          </button>
        </div>
      )
    }
    const showAdd = !readOnly && allowAddRow && Boolean(onAddBlankRow)
    const showImport = allowImport && !readOnly && Boolean(onAppendRows)
    const showTemplate = allowTemplateDownload
    if (!showAdd && !showImport && !showTemplate) return null
    return (
      <div className="mt-4 flex flex-wrap items-center justify-center gap-2">
        {showAdd && (
          <button
            type="button"
            data-top-add-row-btn="true"
            onClick={handleAddTopRowClick}
            className="btn-primary !min-h-[38px] !px-3.5 text-xs font-bold"
          >
            <Plus size={14} aria-hidden />
            <span>Tambah Baris</span>
          </button>
        )}
        {showImport && (
          <button
            type="button"
            disabled={importingFile}
            onClick={() => fileInputRef.current?.click()}
            className="btn-soft !min-h-[38px] !px-3 text-xs font-bold"
          >
            <FileUp size={14} aria-hidden />
            <span>{importingFile ? 'Membaca…' : 'Impor Excel/CSV'}</span>
          </button>
        )}
        {showTemplate && (
          <button
            type="button"
            onClick={() => void handleDownloadTemplate()}
            className="btn-soft !min-h-[38px] !px-3 text-xs font-bold"
          >
            <Download size={14} aria-hidden />
            <span>Template Excel</span>
          </button>
        )}
      </div>
    )
  }

  return (
    <div ref={tableContainerRef} onPaste={handleContainerPaste} className="space-y-3">
      {/* Bilah Alat 2-Tingkat: Baris 1 (Pencarian + Aksi Utama sejajar 42px), Baris 2 (Filter & Reset Lebar stabil) */}
      <div className="relative z-10 space-y-2">
        <div className="notion-toolbar-top">
          <div className="notion-toolbar-row">
            <SearchBar
              compact
              value={query}
              onChange={setQuery}
              placeholder="Cari nama tamu..."
              className="notion-toolbar-search"
            />

            <div className="notion-toolbar-actions">
              {/* Pemilih mode Kartu / Tabel khusus layar HP & potret sempit */}
              <div
                role="group"
                aria-label="Mode tampilan daftar tamu"
                className="inline-flex h-[42px] items-center rounded-xl border border-line bg-subtle p-0.5 md:hidden"
              >
                <button
                  type="button"
                  aria-pressed={mobileLayout === 'cards'}
                  onClick={() => setMobileLayout('cards')}
                  className={`inline-flex h-full items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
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
                  className={`inline-flex h-full items-center gap-1.5 rounded-lg px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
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

              {!readOnly && allowAddRow && onAddBlankRow && (
                <button
                  type="button"
                  data-top-add-row-btn="true"
                  onClick={handleAddTopRowClick}
                  className="btn-primary !min-h-[42px] whitespace-nowrap !px-3.5 text-xs font-bold"
                >
                  <Plus size={14} aria-hidden />
                  <span>Tambah Baris</span>
                </button>
              )}

              {allowTemplateDownload && (
                <button
                  type="button"
                  onClick={() => void handleDownloadTemplate()}
                  className="btn-soft !min-h-[42px] whitespace-nowrap !px-3 text-xs font-bold"
                >
                  <Download size={14} aria-hidden />
                  <span>
                    Template<span className="hidden sm:inline"> Excel</span>
                  </span>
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
                    className="btn-soft !min-h-[42px] whitespace-nowrap !px-3 text-xs font-bold"
                  >
                    <FileUp size={14} aria-hidden />
                    <span>
                      {importingFile ? (
                        'Membaca…'
                      ) : (
                        <>
                          Impor<span className="hidden sm:inline"> Excel/CSV</span>
                        </>
                      )}
                    </span>
                  </button>
                </>
              )}

              {allowExport && (
                <div ref={exportMenuRef} className="relative">
                  <button
                    ref={exportBtnRef}
                    type="button"
                    aria-haspopup="menu"
                    aria-expanded={exportOpen}
                    onClick={toggleExportMenu}
                    className="btn-tint !min-h-[42px] whitespace-nowrap !px-3 text-xs font-bold"
                  >
                    <FileSpreadsheet size={14} aria-hidden />
                    <span>Ekspor</span>
                    <ChevronDown
                      size={14}
                      aria-hidden
                      className={`transition-transform duration-150 ${exportOpen ? 'rotate-180' : ''}`}
                    />
                  </button>

                  {exportOpen &&
                    exportMenuPos &&
                    createPortal(
                      <div
                        ref={exportPanelRef}
                        role="menu"
                        aria-label="Format ekspor daftar tamu"
                        style={{
                          position: 'fixed',
                          left: exportMenuPos.left,
                          top: exportMenuPos.top,
                          bottom: exportMenuPos.bottom,
                          zIndex: 120,
                        }}
                        className={`animate-pop w-max min-w-[14.5rem] max-w-[calc(100vw-1rem)] space-y-0.5 rounded-2xl border border-line bg-surface p-1.5 shadow-island ${
                          exportMenuPos.flipUp ? 'origin-bottom-right' : 'origin-top-right'
                        }`}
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
                            <span className="block whitespace-nowrap text-xs font-bold text-ink">
                              Excel (.xlsx)
                            </span>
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
                            <span className="block whitespace-nowrap text-xs font-bold text-ink">
                              CSV (.csv)
                            </span>
                            <span className="block whitespace-nowrap text-[11px] font-normal text-mute">
                              Teks terpisah koma
                            </span>
                          </span>
                        </button>
                      </div>,
                      document.body,
                    )}
                </div>
              )}
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-2">
            <SelectDropdown
              variant="tag"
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

            {!hideTierColumn && (
              <SelectDropdown
                variant="tag"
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
            )}

            {showWaColumn && (
              <SelectDropdown<WaStatusFilter>
                variant="tag"
                ariaLabel="Filter status WA"
                value={waFilter}
                options={waFilterOptions}
                tone={
                  waFilter === 'sent'
                    ? 'primary'
                    : waFilter === 'failed'
                      ? 'danger'
                      : waFilter === 'unsent'
                        ? 'muted'
                        : 'default'
                }
                onChange={setWaFilter}
              />
            )}

            <SelectDropdown<GuestSessionFilter>
              variant="tag"
              ariaLabel="Filter sesi undangan"
              value={sessionScopeFilter}
              options={SESSION_FILTER_OPTIONS}
              tone={
                sessionScopeFilter === 'akad'
                  ? 'primary'
                  : sessionScopeFilter === 'resepsi'
                    ? 'warn'
                    : sessionScopeFilter === 'all'
                      ? 'primary'
                      : 'default'
              }
              onChange={setSessionScopeFilter}
            />
          </div>

          {isResizedFromDefault && (
            <button
              type="button"
              onClick={handleResetColumnWidths}
              title="Kembalikan seluruh lebar kolom ke ukuran bawaan"
              className="inline-flex min-h-[30px] shrink-0 items-center gap-1.5 rounded-[3px] border border-line bg-surface px-2.5 text-xs font-semibold text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.97]"
            >
              <Columns3 size={13} aria-hidden />
              <span>Reset Lebar</span>
            </button>
          )}
        </div>
      </div>

      {/* Bilah aksi massal kontekstual (hanya muncul saat ada >= 1 tamu terpilih di Daftar Tamu Admin) */}
      {enableBulkSelection && activeSelectedIds.size > 0 && renderBulkBar
        ? renderBulkBar({
            selectedIds: Array.from(activeSelectedIds),
            clearSelection,
          })
        : null}

      {/* Mode Kartu Inline khusus Mobile / Potret (< md, tanpa gulir horizontal & tanpa auto-zoom iOS) */}
      {mobileLayout === 'cards' && (
        <div className="space-y-2.5 md:hidden">
          {visibleRows.length === 0 ? (
            <div
              tabIndex={!readOnly && !isFiltered && onAppendRows ? 0 : undefined}
              data-empty-paste-zone={!readOnly && !isFiltered && onAppendRows ? 'true' : undefined}
              className="focus-inset border border-line bg-surface px-5 py-9 text-center"
            >
              <p className="text-sm font-semibold text-ink">
                {isFiltered ? 'Tidak ada tamu yang cocok dengan filter.' : emptyTitle}
              </p>
              <p className="mx-auto mt-1 max-w-sm text-xs leading-relaxed text-mute">
                {isFiltered ? 'Ubah kata kunci pencarian atau pilih "Semua" pada filter.' : emptyHint}
              </p>
              {renderEmptyStateActions()}
            </div>
          ) : (
            visibleRows.map((row, rowIndex) => {
              const isPriorityTier = isVipTierName(row.tier)
              const isRowLocked = readOnly || Boolean(row.rowReadOnly)
              const isMarkedDelete = Boolean(row.deleteMarked)
              const isPinnedTop = row.id === pinnedTopRowId
              const isPinnedBottom = row.id === pinnedBottomRowId
              const isPinnedDraft = isPinnedTop || isPinnedBottom
              const isSettled = row.id === settledRowId
              const canCommitDraft = !readOnly && isPinnedDraft && row.name.trim().length > 0
              const canSelectRow = enableBulkSelection && row.selectable !== false && !isMarkedDelete
              const isRowSelected = canSelectRow && activeSelectedIds.has(row.id)
              const waDisplay = showWaColumn
                ? resolveWaStatusDisplay({
                    waInviteStatus: row.waInviteStatus,
                    waSentAt: row.waSentAt,
                  })
                : null
              const customAction = renderRowAction?.(row)
              return (
                <article
                  key={row.id}
                  data-pinned-top-row={isPinnedTop ? row.id : undefined}
                  data-pinned-bottom-row={isPinnedBottom ? row.id : undefined}
                  className={`card space-y-2.5 p-3.5 ${
                    isMarkedDelete
                      ? 'border-absent-text/30 bg-absent-bg/25 opacity-80'
                      : isRowSelected
                        ? 'border-primary-solid/55 bg-primary-bg/20'
                        : isPinnedTop
                          ? 'border-primary-solid/55 bg-primary-bg/15'
                          : isSettled
                            ? 'notion-row-settled'
                            : row.dimmed
                              ? 'opacity-65'
                              : ''
                  }`}
                >
                  {/* Baris Nama + Tag + Aksi Baris */}
                  <div className="flex items-start gap-2">
                    {canSelectRow && (
                      <label
                        className="mt-2 flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-md hover:bg-subtle"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <input
                          type="checkbox"
                          checked={isRowSelected}
                          aria-label={`Pilih ${row.name || `baris ${rowIndex + 1}`}`}
                          onChange={() => updateSelectedIds(toggleSelectNotionRow(row.id, activeSelectedIds))}
                          className="h-4 w-4 cursor-pointer rounded-[3px] border-line accent-[var(--accent-primary-solid)]"
                        />
                      </label>
                    )}
                    <div className="min-w-0 flex-1">
                      <input
                        type="text"
                        data-cell-row={row.id}
                        data-cell-col="name"
                        aria-label={`Nama baris ${rowIndex + 1}`}
                        value={row.name}
                        readOnly={isRowLocked}
                        placeholder="Nama lengkap tamu…"
                        onFocus={() => handleNameFocus(row)}
                        onBlur={() => handleNameBlur(row.id)}
                        onChange={(e) => onUpdateRow?.(row.id, { name: e.target.value })}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'name')}
                        onPaste={handleCellPaste}
                        className={`focus-inset min-h-[42px] w-full rounded-lg border border-line/80 bg-canvas px-3 text-base font-semibold text-ink placeholder:font-normal placeholder:text-mute/65 read-only:cursor-default ${
                          isMarkedDelete ? 'line-through text-mute' : ''
                        }`}
                      />
                      {row.subHint && (
                        <p
                          className={`mt-1 px-0.5 text-[11px] font-semibold leading-snug ${
                            isMarkedDelete ? 'text-absent-text' : 'text-warn-text'
                          }`}
                        >
                          {row.subHint}
                        </p>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1 pt-0.5">
                      {row.badgeLabel && (
                        <span
                          className={`inline-flex items-center rounded-[3px] px-2 py-0.5 text-[11px] font-semibold ${badgeTagClasses(
                            row.badgeTone,
                          )}`}
                        >
                          {row.badgeLabel}
                        </span>
                      )}
                      {canCommitDraft && (
                        <button
                          type="button"
                          title="Selesai isi baris ini (urutkan otomatis)"
                          aria-label={`Selesai isi baris ${row.name}`}
                          onClick={() =>
                            isPinnedTop ? commitPinnedTopRow() : commitPinnedBottomRow()
                          }
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-primary-solid/45 bg-primary-bg text-primary-text transition-[background-color,transform] duration-150 hover:brightness-95 active:scale-[0.96]"
                        >
                          <Check size={15} aria-hidden />
                        </button>
                      )}
                      {!readOnly && row.canRevert && onRevertRow && (
                        <button
                          type="button"
                          title={row.revertTitle ?? 'Batalkan perubahan baris ini'}
                          aria-label={`${row.revertTitle ?? 'Batalkan perubahan'} ${row.name || `baris ${rowIndex + 1}`}`}
                          onClick={() => onRevertRow(row.id)}
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-canvas text-mute active:scale-[0.96]"
                        >
                          <RotateCcw size={15} aria-hidden />
                        </button>
                      )}
                      {!readOnly && row.canDelete && onDeleteRow && (
                        <button
                          type="button"
                          title={row.deleteTitle ?? 'Hapus baris'}
                          aria-label={`${row.deleteTitle ?? 'Hapus baris'} ${row.name || `baris ${rowIndex + 1}`}`}
                          onClick={() => handleDeleteRowClick(row.id)}
                          className="flex h-9 w-9 items-center justify-center rounded-lg border border-line bg-canvas text-mute hover:text-absent-text active:scale-[0.96]"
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
                        readOnly={isRowLocked}
                        placeholder="Bapak / Ibu"
                        onChange={(e) => onUpdateRow?.(row.id, { title: e.target.value })}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'title')}
                        className="focus-inset min-h-[42px] w-full rounded-lg border border-line/80 bg-canvas px-3 text-base text-ink placeholder:text-mute/55 read-only:cursor-default"
                      />
                    </div>

                    <div>
                      <span className="mb-1 block text-center text-[11px] font-semibold text-mute">
                        Jumlah
                      </span>
                      <div className="flex items-center border border-line bg-canvas">
                        {!isRowLocked && (
                          <button
                            type="button"
                            aria-label={`Kurangi jumlah orang ${row.name || `baris ${rowIndex + 1}`}`}
                            disabled={row.pax <= 1}
                            onClick={() =>
                              onUpdateRow?.(row.id, { pax: Math.max(1, row.pax - 1) })
                            }
                            className="flex h-[40px] w-9 shrink-0 items-center justify-center text-ink active:scale-[0.95] disabled:opacity-35"
                          >
                            <Minus size={14} aria-hidden />
                          </button>
                        )}
                        <input
                          type="text"
                          inputMode="numeric"
                          data-cell-row={row.id}
                          data-cell-col="pax"
                          aria-label={`Jumlah orang ${row.name || `baris ${rowIndex + 1}`}`}
                          value={row.pax}
                          readOnly={isRowLocked}
                          onChange={(e) => {
                            const digits = e.target.value.replace(/\D/g, '')
                            const parsed = parseInt(digits, 10)
                            onUpdateRow?.(row.id, {
                              pax: Number.isFinite(parsed) && parsed >= 1 ? Math.min(999, parsed) : 1,
                            })
                          }}
                          onFocus={(e) => !isRowLocked && e.target.select()}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'pax')}
                          className="focus-inset h-[40px] w-11 border-x border-line/60 bg-transparent text-center text-base font-bold tabular-nums text-ink"
                        />
                        {!isRowLocked && (
                          <button
                            type="button"
                            aria-label={`Tambah jumlah orang ${row.name || `baris ${rowIndex + 1}`}`}
                            disabled={row.pax >= 999}
                            onClick={() =>
                              onUpdateRow?.(row.id, { pax: Math.min(999, row.pax + 1) })
                            }
                            className="flex h-[40px] w-9 shrink-0 items-center justify-center text-ink active:scale-[0.95] disabled:opacity-35"
                          >
                            <Plus size={14} aria-hidden />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Kategori, Tipe & Sesi */}
                  <div className="grid grid-cols-2 gap-2">
                    <div className="min-w-0">
                      <label className="mb-1 block text-[11px] font-semibold text-mute">Kategori</label>
                      <SelectDropdown
                        variant="tag"
                        insetFocus
                        dataCellRow={row.id}
                        dataCellCol="category"
                        ariaLabel={`Kategori ${row.name || `baris ${rowIndex + 1}`}`}
                        value={row.category}
                        disabled={isRowLocked}
                        options={rowCategoryOptions}
                        tone={row.category ? 'default' : 'muted'}
                        className="w-full"
                        onChange={(next) => onUpdateRow?.(row.id, { category: next })}
                      />
                    </div>

                    {!hideTierColumn && (
                      <div className="min-w-0">
                        <label className="mb-1 block text-[11px] font-semibold text-mute">Tipe</label>
                        <SelectDropdown
                          variant="tag"
                          insetFocus
                          dataCellRow={row.id}
                          dataCellCol="tier"
                          ariaLabel={`Tipe ${row.name || `baris ${rowIndex + 1}`}`}
                          placeholder="Pilih Tipe"
                          value={row.tier}
                          disabled={isRowLocked}
                          options={rowTierOptions}
                          tone={isPriorityTier ? 'vip' : row.tier ? 'default' : 'muted'}
                          className="w-full"
                          onChange={(next) => onUpdateRow?.(row.id, { tier: next })}
                        />
                      </div>
                    )}

                    <div className={`min-w-0 ${hideTierColumn ? '' : 'col-span-2'}`}>
                      <label className="mb-1 block text-[11px] font-semibold text-mute">Sesi</label>
                      <SelectDropdown<GuestSessionScope>
                        variant="tag"
                        insetFocus
                        dataCellRow={row.id}
                        dataCellCol="sessionScope"
                        ariaLabel={`Sesi ${row.name || `baris ${rowIndex + 1}`}`}
                        value={normalizeGuestSessionScope(row.sessionScope)}
                        disabled={isRowLocked}
                        options={ROW_SESSION_OPTIONS}
                        tone={sessionScopeTone(normalizeGuestSessionScope(row.sessionScope))}
                        className="w-full"
                        onChange={(next) => onUpdateRow?.(row.id, { sessionScope: next })}
                      />
                    </div>
                  </div>

                  {/* No HP + Status WA (read-only) + Keputusan opsional */}
                  <div className="space-y-2">
                    <div>
                      <div className="mb-1 flex items-center justify-between gap-2">
                        <label className="block text-[11px] font-semibold text-mute">
                          No HP / WhatsApp <span className="font-normal">(opsional)</span>
                        </label>
                        {waDisplay && (
                          <span
                            title={waDisplay.shortTitle}
                            className={`inline-flex items-center gap-1 rounded-[3px] px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${
                              waDisplay.tone === 'sent' || waDisplay.tone === 'read'
                                ? 'bg-primary-bg text-primary-text'
                                : waDisplay.tone === 'failed'
                                  ? 'bg-absent-bg text-absent-text'
                                  : 'bg-subtle text-mute'
                            }`}
                          >
                            {waDisplay.kind === 'read' || waDisplay.kind === 'delivered' ? (
                              <CheckCheck size={11} aria-hidden />
                            ) : waDisplay.isSent ? (
                              <Check size={11} aria-hidden />
                            ) : waDisplay.kind === 'failed' ? (
                              <AlertCircle size={11} aria-hidden />
                            ) : waDisplay.kind === 'queued' ? (
                              <Clock3 size={11} aria-hidden />
                            ) : null}
                            <span>
                              {waDisplay.kind === 'unsent' ? 'WA: Belum' : waDisplay.label}
                              {waDisplay.timestampLabel ? ` · ${waDisplay.timestampLabel}` : ''}
                            </span>
                          </span>
                        )}
                      </div>
                      <input
                        type="tel"
                        inputMode="tel"
                        data-cell-row={row.id}
                        data-cell-col="phoneWa"
                        aria-label={`No HP ${row.name || `baris ${rowIndex + 1}`}`}
                        value={row.phoneWa}
                        readOnly={isRowLocked}
                        placeholder="081234567890"
                        onChange={(e) => onUpdateRow?.(row.id, { phoneWa: e.target.value })}
                        onBlur={(e) => {
                          if (isRowLocked) return
                          const normalized = normalizePhoneOnBlur(e.target.value)
                          if (normalized !== row.phoneWa) {
                            onUpdateRow?.(row.id, { phoneWa: normalized })
                          }
                        }}
                        onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'phoneWa')}
                        className="focus-inset min-h-[42px] w-full rounded-lg border border-line/80 bg-canvas px-3 text-base tabular-nums text-ink placeholder:text-mute/55 read-only:cursor-default"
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
              onClick={handleAddBottomRowClick}
              className="flex min-h-[46px] w-full items-center justify-center gap-2 rounded-none border border-dashed border-primary-solid/50 bg-primary-bg/25 px-4 text-sm font-bold text-primary-text transition-[transform,background-color] duration-150 active:scale-[0.98]"
            >
              <Plus size={16} aria-hidden />
              <span>Tambah Baris Tamu</span>
            </button>
          )}
        </div>
      )}

      {/* Grid Database Bergaya Notion — sudut tajam 0px, header lengket terisolasi, kolom dapat diubah lebar, Nama lengket kiri */}
      <div
        className={`relative z-0 isolate rounded-none border border-line bg-surface ${
          mobileLayout === 'cards' ? 'hidden md:block' : 'block'
        }`}
      >
        <div
          ref={scrollWrapRef}
          data-scrolled-x={scrolledX ? 'true' : 'false'}
          onScroll={syncHorizontalScroll}
          className={`notion-table-scroll isolate max-h-[min(calc(100dvh-220px),42rem)] overflow-auto [overscroll-behavior:contain] ${
            resizingCol ? 'select-none cursor-col-resize' : ''
          }`}
        >
          <table
            ref={tableElRef}
            style={{ width: `${totalTableWidth}px`, minWidth: '100%' }}
            className="notion-grid-table table-fixed text-left text-sm"
          >
            <colgroup>
              {enableBulkSelection && (
                <col style={{ width: `${NOTION_CHECKBOX_COL_WIDTH}px` }} />
              )}
              <col
                ref={(el) => {
                  colElRefs.current.name = el
                }}
                style={{ width: `${effectiveWidths.name}px` }}
              />
              <col
                ref={(el) => {
                  colElRefs.current.title = el
                }}
                style={{ width: `${effectiveWidths.title}px` }}
              />
              <col
                ref={(el) => {
                  colElRefs.current.pax = el
                }}
                style={{ width: `${effectiveWidths.pax}px` }}
              />
              <col
                ref={(el) => {
                  colElRefs.current.category = el
                }}
                style={{ width: `${effectiveWidths.category}px` }}
              />
              {!hideTierColumn && (
                <col
                  ref={(el) => {
                    colElRefs.current.tier = el
                  }}
                  style={{ width: `${effectiveWidths.tier}px` }}
                />
              )}
              <col
                ref={(el) => {
                  colElRefs.current.sessionScope = el
                }}
                style={{ width: `${effectiveWidths.sessionScope}px` }}
              />
              <col
                ref={(el) => {
                  colElRefs.current.phoneWa = el
                }}
                style={{ width: `${effectiveWidths.phoneWa}px` }}
              />
              {showWaColumn && (
                <col
                  ref={(el) => {
                    colElRefs.current.wa = el
                  }}
                  style={{ width: `${effectiveWidths.wa}px` }}
                />
              )}
              {showStatusCol && (
                <col
                  ref={(el) => {
                    colElRefs.current.status = el
                  }}
                  style={{ width: `${effectiveWidths.status}px` }}
                />
              )}
            </colgroup>

            <thead>
              <tr className="bg-subtle text-[12px] font-semibold tracking-[-0.005em] text-mute">
                {enableBulkSelection && (
                  <th
                    scope="col"
                    className="sticky left-0 top-0 z-30 border-b border-r border-line bg-subtle p-0 text-center"
                  >
                    <label
                      className="flex h-[34px] w-full cursor-pointer items-center justify-center"
                      title={
                        selectAllState.allSelected
                          ? 'Batalkan pilih semua tamu yang tampil'
                          : 'Pilih semua tamu yang tampil'
                      }
                    >
                      <input
                        ref={selectAllCheckboxRef}
                        type="checkbox"
                        checked={selectAllState.allSelected}
                        disabled={selectAllState.totalVisibleSelectable === 0}
                        aria-label="Pilih semua tamu terfilter"
                        onChange={() =>
                          updateSelectedIds(
                            toggleSelectAllNotionRows(visibleSelectableIds, activeSelectedIds),
                          )
                        }
                        className="h-4 w-4 cursor-pointer rounded-[3px] border-line accent-[var(--accent-primary-solid)] disabled:cursor-not-allowed disabled:opacity-40"
                      />
                    </label>
                  </th>
                )}
                <th
                  scope="col"
                  className={`notion-sticky-col sticky ${
                    enableBulkSelection ? 'left-[38px]' : 'left-0'
                  } top-0 z-30 border-b border-r border-line bg-subtle px-3 py-2 text-ink`}
                >
                  <span className="block truncate">
                    Nama <span className="text-absent-text" aria-hidden>*</span>
                  </span>
                  {renderResizeHandle('name', 'Nama')}
                </th>
                <th
                  scope="col"
                  className="sticky top-0 z-20 border-b border-r border-line bg-subtle px-3 py-2"
                >
                  <span className="block truncate">Gelar</span>
                  {renderResizeHandle('title', 'Gelar')}
                </th>
                <th
                  scope="col"
                  className="sticky top-0 z-20 border-b border-r border-line bg-subtle px-2 py-2 text-center"
                >
                  <span className="block truncate">Jumlah Orang</span>
                  {renderResizeHandle('pax', 'Jumlah Orang')}
                </th>
                <th
                  scope="col"
                  className="sticky top-0 z-20 border-b border-r border-line bg-subtle px-2.5 py-2"
                >
                  <span className="block truncate">Kategori</span>
                  {renderResizeHandle('category', 'Kategori')}
                </th>
                {!hideTierColumn && (
                  <th
                    scope="col"
                    className="sticky top-0 z-20 border-b border-r border-line bg-subtle px-2.5 py-2"
                  >
                    <span className="block truncate">Tipe</span>
                    {renderResizeHandle('tier', 'Tipe')}
                  </th>
                )}
                <th
                  scope="col"
                  className="sticky top-0 z-20 border-b border-r border-line bg-subtle px-2.5 py-2"
                >
                  <span className="block truncate">Sesi</span>
                  {renderResizeHandle('sessionScope', 'Sesi')}
                </th>
                <th
                  scope="col"
                  className={`sticky top-0 z-20 border-b bg-subtle px-2.5 py-2 ${
                    showWaColumn || showStatusCol ? 'border-r border-line' : ''
                  }`}
                >
                  <span className="block truncate">No HP</span>
                  {renderResizeHandle('phoneWa', 'No HP')}
                </th>
                {showWaColumn && (
                  <th
                    scope="col"
                    className={`sticky top-0 z-20 border-b bg-subtle px-2.5 py-2 ${
                      showStatusCol ? 'border-r border-line' : ''
                    }`}
                  >
                    <span className="block truncate">WA</span>
                    {renderResizeHandle('wa', 'WA')}
                  </th>
                )}
                {showStatusCol && (
                  <th
                    scope="col"
                    className="sticky top-0 z-20 border-b border-line bg-subtle px-2.5 py-2"
                  >
                    <span className="block truncate">{statusColumnLabel}</span>
                    {renderResizeHandle('status', statusColumnLabel)}
                  </th>
                )}
              </tr>
            </thead>

            <tbody>
              {visibleRows.length === 0 ? (
                <tr>
                  <td
                    colSpan={totalColCount}
                    tabIndex={!readOnly && !isFiltered && onAppendRows ? 0 : undefined}
                    data-empty-paste-zone={!readOnly && !isFiltered && onAppendRows ? 'true' : undefined}
                    className="notion-cell-focus border-b border-line px-6 py-10 text-center"
                  >
                    <p className="text-sm font-semibold text-ink">
                      {isFiltered ? 'Tidak ada tamu yang cocok dengan filter.' : emptyTitle}
                    </p>
                    <p className="mx-auto mt-1 max-w-md text-xs text-mute">
                      {isFiltered ? 'Ubah kata kunci pencarian atau pilih "Semua" pada filter.' : emptyHint}
                    </p>
                    {renderEmptyStateActions()}
                  </td>
                </tr>
              ) : (
                visibleRows.map((row, rowIndex) => {
                  const isLastRow = rowIndex === visibleRows.length - 1
                  const hasFooter = !readOnly && allowAddRow && Boolean(onAddBlankRow)
                  const bottomBorder = !isLastRow || hasFooter ? 'border-b border-line' : ''
                  const isPriorityTier = isVipTierName(row.tier)
                  const isRowLocked = readOnly || Boolean(row.rowReadOnly)
                  const isMarkedDelete = Boolean(row.deleteMarked)
                  const isPinnedTop = row.id === pinnedTopRowId
                  const isPinnedBottom = row.id === pinnedBottomRowId
                  const isPinnedDraft = isPinnedTop || isPinnedBottom
                  const isSettled = row.id === settledRowId
                  const canCommitDraft = !readOnly && isPinnedDraft && row.name.trim().length > 0
                  const canSelectRow =
                    enableBulkSelection && row.selectable !== false && !isMarkedDelete
                  const isRowSelected = canSelectRow && activeSelectedIds.has(row.id)
                  const waDisplay = showWaColumn
                    ? resolveWaStatusDisplay({
                        waInviteStatus: row.waInviteStatus,
                        waSentAt: row.waSentAt,
                      })
                    : null

                  const rowBgClass = isMarkedDelete
                    ? 'bg-[color-mix(in_srgb,var(--accent-absent-bg)_55%,var(--bg-surface))] opacity-80'
                    : isRowSelected
                      ? 'bg-[color-mix(in_srgb,var(--accent-primary-bg)_26%,var(--bg-surface))]'
                      : isPinnedTop
                        ? 'bg-[color-mix(in_srgb,var(--accent-primary-bg)_32%,var(--bg-surface))]'
                        : row.dimmed
                          ? 'bg-[color-mix(in_srgb,var(--bg-subtle)_50%,var(--bg-surface))] opacity-70'
                          : 'bg-surface'
                  const stickyBaseBg = isMarkedDelete
                    ? 'bg-[color-mix(in_srgb,var(--accent-absent-bg)_55%,var(--bg-surface))]'
                    : isRowSelected
                      ? 'bg-[color-mix(in_srgb,var(--accent-primary-bg)_26%,var(--bg-surface))]'
                      : isPinnedTop
                        ? 'bg-[color-mix(in_srgb,var(--accent-primary-bg)_32%,var(--bg-surface))]'
                        : row.dimmed
                          ? 'bg-[color-mix(in_srgb,var(--bg-subtle)_50%,var(--bg-surface))]'
                          : 'bg-surface group-hover:bg-[color-mix(in_srgb,var(--bg-subtle)_48%,var(--bg-surface))]'
                  const pinnedLeftRail = isPinnedTop
                    ? 'shadow-[inset_3px_0_0_var(--accent-primary-solid)]'
                    : ''

                  return (
                    <tr
                      key={row.id}
                      data-pinned-top-row={isPinnedTop ? row.id : undefined}
                      data-pinned-bottom-row={isPinnedBottom ? row.id : undefined}
                      className={`group transition-colors duration-100 hover:bg-[color-mix(in_srgb,var(--bg-subtle)_48%,var(--bg-surface))] ${rowBgClass} ${
                        isSettled ? 'notion-row-settled' : ''
                      }`}
                    >
                      {/* 0. Checkbox seleksi massal (khusus Daftar Tamu Admin) */}
                      {enableBulkSelection && (
                        <td
                          onClick={(e) => e.stopPropagation()}
                          className={`sticky left-0 z-10 border-r border-line p-0 text-center align-middle transition-colors duration-100 ${bottomBorder} ${stickyBaseBg} ${pinnedLeftRail} ${
                            isSettled ? 'notion-row-settled' : ''
                          }`}
                        >
                          {canSelectRow ? (
                            <label
                              className="flex min-h-[40px] w-full cursor-pointer items-center justify-center"
                              onClick={(e) => e.stopPropagation()}
                            >
                              <input
                                type="checkbox"
                                checked={isRowSelected}
                                aria-label={`Pilih ${row.name || `baris ${rowIndex + 1}`}`}
                                onChange={() =>
                                  updateSelectedIds(
                                    toggleSelectNotionRow(row.id, activeSelectedIds),
                                  )
                                }
                                className="h-4 w-4 cursor-pointer rounded-[3px] border-line accent-[var(--accent-primary-solid)]"
                              />
                            </label>
                          ) : (
                            <span className="inline-block h-4 w-4" aria-hidden />
                          )}
                        </td>
                      )}

                      {/* 1. Nama (kolom lengket kiri dengan latar solid anti-tembus & bayangan kanan saat gulir) */}
                      <td
                        className={`notion-sticky-col sticky ${
                          enableBulkSelection ? 'left-[38px]' : 'left-0'
                        } z-10 border-r border-line p-0 align-top transition-colors duration-100 ${bottomBorder} ${stickyBaseBg} ${
                          !enableBulkSelection ? pinnedLeftRail : ''
                        } ${isSettled ? 'notion-row-settled' : ''}`}
                      >
                        <div className="flex min-h-[40px] flex-col justify-center">
                          <input
                            type="text"
                            data-cell-row={row.id}
                            data-cell-col="name"
                            aria-label={`Nama baris ${rowIndex + 1}`}
                            value={row.name}
                            readOnly={isRowLocked}
                            placeholder="Nama lengkap tamu…"
                            onFocus={() => handleNameFocus(row)}
                            onBlur={() => handleNameBlur(row.id)}
                            onChange={(e) => onUpdateRow?.(row.id, { name: e.target.value })}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'name')}
                            onPaste={handleCellPaste}
                            className={`notion-cell-focus block min-h-[40px] w-full rounded-none border-0 bg-transparent px-3 py-2 text-[13.5px] font-semibold leading-snug placeholder:font-normal placeholder:text-mute/60 read-only:cursor-default ${
                              isMarkedDelete ? 'line-through text-mute' : 'text-ink'
                            }`}
                          />
                          {row.subHint && (
                            <span
                              className={`block px-3 pb-1.5 text-[11px] font-medium leading-tight ${
                                isMarkedDelete ? 'text-absent-text' : 'text-warn-text'
                              }`}
                            >
                              {row.subHint}
                            </span>
                          )}
                        </div>
                      </td>

                      {/* 2. Gelar */}
                      <td className={`border-r border-line p-0 align-middle ${bottomBorder}`}>
                        <input
                          type="text"
                          data-cell-row={row.id}
                          data-cell-col="title"
                          aria-label={`Gelar ${row.name || `baris ${rowIndex + 1}`}`}
                          value={row.title}
                          readOnly={isRowLocked}
                          placeholder="Bapak / Ibu"
                          onChange={(e) => onUpdateRow?.(row.id, { title: e.target.value })}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'title')}
                          onPaste={handleCellPaste}
                          className="notion-cell-focus block min-h-[40px] w-full rounded-none border-0 bg-transparent px-2.5 py-2 text-[13.5px] leading-snug text-ink placeholder:text-mute/50 read-only:cursor-default"
                        />
                      </td>

                      {/* 3. Jumlah Orang (stepper datar tanpa kotak membulat tebal) */}
                      <td className={`border-r border-line p-0 align-middle ${bottomBorder}`}>
                        <div className="flex min-h-[40px] items-stretch justify-between">
                          {!isRowLocked && (
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-label={`Kurangi jumlah orang ${row.name || `baris ${rowIndex + 1}`}`}
                              disabled={row.pax <= 1}
                              onClick={() =>
                                onUpdateRow?.(row.id, { pax: Math.max(1, row.pax - 1) })
                              }
                              className="flex w-7 shrink-0 items-center justify-center rounded-none text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-95 disabled:pointer-events-none disabled:opacity-25"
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
                            readOnly={isRowLocked}
                            onChange={(e) => {
                              const digits = e.target.value.replace(/\D/g, '')
                              const parsed = parseInt(digits, 10)
                              onUpdateRow?.(row.id, {
                                pax:
                                  Number.isFinite(parsed) && parsed >= 1
                                    ? Math.min(999, parsed)
                                    : 1,
                              })
                            }}
                            onFocus={(e) => !isRowLocked && e.target.select()}
                            onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'pax')}
                            className="notion-cell-focus min-h-[40px] min-w-0 flex-1 rounded-none border-0 bg-transparent px-1 text-center text-[13.5px] font-semibold tabular-nums text-ink read-only:cursor-default"
                          />
                          {!isRowLocked && (
                            <button
                              type="button"
                              tabIndex={-1}
                              aria-label={`Tambah jumlah orang ${row.name || `baris ${rowIndex + 1}`}`}
                              disabled={row.pax >= 999}
                              onClick={() =>
                                onUpdateRow?.(row.id, { pax: Math.min(999, row.pax + 1) })
                              }
                              className="flex w-7 shrink-0 items-center justify-center rounded-none text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-95 disabled:pointer-events-none disabled:opacity-25"
                            >
                              <Plus size={13} aria-hidden />
                            </button>
                          )}
                        </div>
                      </td>

                      {/* 4. Kategori (tag datar bergaya Notion rounded-[3px]) */}
                      <td className={`border-r border-line px-1.5 py-1.5 align-middle ${bottomBorder}`}>
                        <SelectDropdown
                          variant="tag"
                          compact
                          insetFocus
                          dataCellRow={row.id}
                          dataCellCol="category"
                          ariaLabel={`Kategori ${row.name || `baris ${rowIndex + 1}`}`}
                          value={row.category}
                          disabled={isRowLocked}
                          options={rowCategoryOptions}
                          tone={row.category ? 'default' : 'muted'}
                          onChange={(next) => onUpdateRow?.(row.id, { category: next })}
                          onTriggerKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'category')}
                        />
                      </td>

                      {/* 5. Tipe (tag datar bergaya Notion rounded-[3px]) */}
                      {!hideTierColumn && (
                        <td className={`border-r border-line px-1.5 py-1.5 align-middle ${bottomBorder}`}>
                          <SelectDropdown
                            variant="tag"
                            compact
                            insetFocus
                            dataCellRow={row.id}
                            dataCellCol="tier"
                            ariaLabel={`Tipe ${row.name || `baris ${rowIndex + 1}`}`}
                            placeholder="Pilih Tipe"
                            value={row.tier}
                            disabled={isRowLocked}
                            options={rowTierOptions}
                            tone={isPriorityTier ? 'vip' : row.tier ? 'default' : 'muted'}
                            onChange={(next) => onUpdateRow?.(row.id, { tier: next })}
                            onTriggerKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'tier')}
                          />
                        </td>
                      )}

                      {/* 5b. Sesi (Split Invitation — selalu tampil termasuk paket Undangan Digital saja) */}
                      <td className={`border-r border-line px-1.5 py-1.5 align-middle ${bottomBorder}`}>
                        {(() => {
                          const rowScope = normalizeGuestSessionScope(row.sessionScope)
                          return (
                            <SelectDropdown<GuestSessionScope>
                              variant="tag"
                              compact
                              insetFocus
                              dataCellRow={row.id}
                              dataCellCol="sessionScope"
                              ariaLabel={`Sesi ${row.name || `baris ${rowIndex + 1}`}`}
                              value={rowScope}
                              disabled={isRowLocked}
                              options={ROW_SESSION_OPTIONS}
                              tone={sessionScopeTone(rowScope)}
                              onChange={(next) => onUpdateRow?.(row.id, { sessionScope: next })}
                              onTriggerKeyDown={(e) =>
                                handleCellKeyDown(e, rowIndex, 'sessionScope')
                              }
                            />
                          )
                        })()}
                      </td>

                      {/* 6. No HP */}
                      <td
                        className={`p-0 align-middle ${showWaColumn || showStatusCol ? 'border-r border-line' : ''} ${bottomBorder}`}
                      >
                        <input
                          type="tel"
                          inputMode="tel"
                          data-cell-row={row.id}
                          data-cell-col="phoneWa"
                          aria-label={`No HP ${row.name || `baris ${rowIndex + 1}`}`}
                          value={row.phoneWa}
                          readOnly={isRowLocked}
                          placeholder="0812…"
                          onChange={(e) => onUpdateRow?.(row.id, { phoneWa: e.target.value })}
                          onBlur={(e) => {
                            if (isRowLocked) return
                            const normalized = normalizePhoneOnBlur(e.target.value)
                            if (normalized !== row.phoneWa) {
                              onUpdateRow?.(row.id, { phoneWa: normalized })
                            }
                          }}
                          onKeyDown={(e) => handleCellKeyDown(e, rowIndex, 'phoneWa')}
                          onPaste={handleCellPaste}
                          className="notion-cell-focus block min-h-[40px] w-full rounded-none border-0 bg-transparent px-2.5 py-2 text-[13.5px] tabular-nums leading-snug text-ink placeholder:text-mute/50 read-only:cursor-default"
                        />
                      </td>

                      {/* 6b. Status WA (read-only, non-editable — tidak memerangkap Tab/Enter) */}
                      {showWaColumn && waDisplay && (
                        <td
                          title={waDisplay.shortTitle}
                          className={`select-none px-2.5 py-1.5 align-middle ${
                            showStatusCol ? 'border-r border-line' : ''
                          } ${bottomBorder}`}
                        >
                          {waDisplay.kind === 'unsent' ? (
                            <span className="text-xs font-medium text-mute/60" aria-label="Belum dikirim WA">
                              —
                            </span>
                          ) : (
                            <div className="min-w-0 leading-tight">
                              <span
                                className={`inline-flex max-w-full items-center gap-1 text-[11.5px] font-semibold ${
                                  waDisplay.tone === 'read'
                                    ? 'text-primary-solid'
                                    : waDisplay.tone === 'sent'
                                      ? 'text-primary-text'
                                      : waDisplay.tone === 'failed'
                                        ? 'text-absent-text'
                                        : 'text-mute'
                                }`}
                              >
                                {waDisplay.kind === 'read' || waDisplay.kind === 'delivered' ? (
                                  <CheckCheck size={12} className="shrink-0" aria-hidden />
                                ) : waDisplay.isSent ? (
                                  <Check size={12} className="shrink-0" aria-hidden />
                                ) : waDisplay.kind === 'failed' ? (
                                  <AlertCircle size={12} className="shrink-0" aria-hidden />
                                ) : (
                                  <Clock3 size={12} className="shrink-0" aria-hidden />
                                )}
                                <span className="truncate">{waDisplay.label}</span>
                              </span>
                              {waDisplay.timestampLabel && (
                                <span className="mt-0.5 block truncate text-[10.5px] font-normal tabular-nums text-mute">
                                  {waDisplay.timestampLabel}
                                </span>
                              )}
                            </div>
                          )}
                        </td>
                      )}

                      {/* 7. Status / Deteksi & Keputusan */}
                      {showStatusCol && (
                        <td className={`px-2 py-1.5 align-middle ${bottomBorder}`}>
                          <div
                            data-grid-status-content="true"
                            className={`flex items-center justify-between gap-1.5 ${
                              renderRowAction || isPinnedDraft ? 'flex-nowrap' : 'flex-wrap'
                            }`}
                          >
                            {row.badgeLabel && (
                              <span
                                className={`inline-flex shrink-0 items-center whitespace-nowrap rounded-[3px] px-2 py-0.5 text-[11px] font-semibold leading-tight ${badgeTagClasses(
                                  row.badgeTone,
                                )}`}
                              >
                                {row.badgeLabel}
                              </span>
                            )}

                            <div className="ml-auto flex shrink-0 items-center gap-0.5">
                              {canCommitDraft && (
                                <button
                                  type="button"
                                  title="Selesai isi baris ini (urutkan otomatis)"
                                  aria-label={`Selesai isi baris ${row.name}`}
                                  onClick={() =>
                                    isPinnedTop ? commitPinnedTopRow() : commitPinnedBottomRow()
                                  }
                                  className="flex h-7 w-7 items-center justify-center rounded-[3px] bg-primary-bg text-primary-text transition-[background-color,transform] duration-150 hover:brightness-95 active:scale-95"
                                >
                                  <Check size={13} aria-hidden />
                                </button>
                              )}
                              {renderRowAction?.(row)}
                              {!readOnly && row.canRevert && onRevertRow && (
                                <button
                                  type="button"
                                  title={row.revertTitle ?? 'Batalkan perubahan baris ini'}
                                  aria-label={`${row.revertTitle ?? 'Batalkan perubahan'} ${row.name || `baris ${rowIndex + 1}`}`}
                                  onClick={() => onRevertRow(row.id)}
                                  className="flex h-7 w-7 items-center justify-center rounded-[3px] text-mute transition-colors hover:bg-subtle hover:text-ink"
                                >
                                  <RotateCcw size={13} aria-hidden />
                                </button>
                              )}
                              {!readOnly && row.canDelete && onDeleteRow && (
                                <button
                                  type="button"
                                  title={row.deleteTitle ?? 'Hapus baris'}
                                  aria-label={`${row.deleteTitle ?? 'Hapus baris'} ${row.name || `baris ${rowIndex + 1}`}`}
                                  onClick={() => handleDeleteRowClick(row.id)}
                                  className="flex h-7 w-7 items-center justify-center rounded-[3px] text-mute transition-colors hover:bg-absent-bg hover:text-absent-text"
                                >
                                  <Trash2 size={13} aria-hidden />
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
                <tr className="bg-canvas/55">
                  <td colSpan={totalColCount} className="p-0">
                    <button
                      type="button"
                      onClick={handleAddBottomRowClick}
                      className="notion-cell-focus flex min-h-[40px] w-full items-center gap-2 rounded-none px-3 text-left text-xs font-semibold text-primary-text transition-colors hover:bg-primary-bg/40"
                    >
                      <Plus size={14} aria-hidden />
                      <span>Tambah Baris</span>
                      <span className="ml-1 hidden font-normal text-mute sm:inline">
                        · Tekan Enter di baris terakhir, pakai panah ↑/↓, atau tempel dari Excel / Google Sheets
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
