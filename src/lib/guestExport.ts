/**
 * Ekspor & tempel papan klip daftar tamu NERO (tanpa dependensi npm tambahan).
 *
 * Menggunakan skema 7 kolom resmi yang identik dengan template & pengimpor:
 * `Nama`, `Gelar`, `Jumlah Orang`, `Kategori`, `Tipe`, `Sesi`, `No HP`
 * sehingga berkas `.xlsx` maupun `.csv` yang diekspor dapat langsung diimpor
 * ulang tanpa pemetaan tambahan.
 */
import Papa from 'papaparse'
import { GUEST_TEMPLATE_HEADERS, GUEST_TEMPLATE_SAMPLES, parseCount } from './csvImport'
import {
  formatGuestSessionLabel,
  looksLikeGuestSessionToken,
  normalizeGuestSessionScope,
  parseOptionalGuestSessionImport,
  type GuestSessionScope,
} from './guestSession'
import { crc32 } from '../features/album/albumZip'

export interface ExportableGuestRow {
  name: string
  title?: string | null
  pax: number
  category?: string | null
  tier?: string | null
  sessionScope?: GuestSessionScope | null
  phoneWa?: string | null
}

/** Bersihkan nama berkas unduhan agar aman di Windows, macOS, iOS, & Android. */
function safeDownloadStem(raw: string, fallback = 'daftar-tamu'): string {
  const cleaned = raw
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60)
    .replace(/-+$/g, '')
  return cleaned || fallback
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;')
}

/** Menghapus karakter kontrol XML 1.0 yang tidak valid agar Excel tidak melaporkan corrupt. */
function sanitizeXmlText(raw: string): string {
  let out = ''
  for (let i = 0; i < raw.length; i++) {
    const code = raw.charCodeAt(i)
    if (
      code === 0x09 ||
      code === 0x0a ||
      code === 0x0d ||
      (code >= 0x20 && code <= 0xd7ff) ||
      (code >= 0xe000 && code <= 0xfffd)
    ) {
      out += raw[i]
    }
  }
  return out
}

function colLetter(colIndexZeroBased: number): string {
  let n = colIndexZeroBased + 1
  let s = ''
  while (n > 0) {
    const rem = (n - 1) % 26
    s = String.fromCharCode(65 + rem) + s
    n = Math.floor((n - 1) / 26)
  }
  return s
}

/**
 * Membangun arsip ZIP mode STORE yang mempertahankan jalur direktori (`xl/worksheets/sheet1.xml`).
 * Dipakai khusus untuk membungkus OOXML `.xlsx` tanpa dependensi eksternal.
 */
function buildRawStoreZip(entries: ReadonlyArray<{ path: string; data: Uint8Array }>): Uint8Array<ArrayBuffer> {
  const LOCAL_SIG = 0x04034b50
  const CENTRAL_SIG = 0x02014b50
  const EOCD_SIG = 0x06054b50
  const VERSION = 20
  const FLAG_UTF8 = 0x0800

  const encoder = new TextEncoder()
  const now = new Date()
  const dosTime =
    ((now.getHours() & 0x1f) << 11) |
    ((now.getMinutes() & 0x3f) << 5) |
    (Math.floor(now.getSeconds() / 2) & 0x1f)
  const dosDate =
    (((Math.max(1980, now.getFullYear()) - 1980) & 0x7f) << 9) |
    (((now.getMonth() + 1) & 0x0f) << 5) |
    (now.getDate() & 0x1f)

  const prepared: {
    nameBytes: Uint8Array
    data: Uint8Array
    crc: number
    offset: number
  }[] = []

  let localSize = 0
  let centralSize = 0
  for (const entry of entries) {
    const nameBytes = encoder.encode(entry.path)
    const crc = crc32(entry.data)
    prepared.push({ nameBytes, data: entry.data, crc, offset: localSize })
    localSize += 30 + nameBytes.byteLength + entry.data.byteLength
    centralSize += 46 + nameBytes.byteLength
  }

  const buffer = new ArrayBuffer(localSize + centralSize + 22)
  const out = new Uint8Array(buffer)
  const view = new DataView(buffer)

  let offset = 0
  for (const item of prepared) {
    const len = item.data.byteLength
    view.setUint32(offset, LOCAL_SIG, true)
    view.setUint16(offset + 4, VERSION, true)
    view.setUint16(offset + 6, FLAG_UTF8, true)
    view.setUint16(offset + 8, 0, true) // STORE
    view.setUint16(offset + 10, dosTime, true)
    view.setUint16(offset + 12, dosDate, true)
    view.setUint32(offset + 14, item.crc, true)
    view.setUint32(offset + 18, len, true)
    view.setUint32(offset + 22, len, true)
    view.setUint16(offset + 26, item.nameBytes.byteLength, true)
    view.setUint16(offset + 28, 0, true)
    offset += 30
    out.set(item.nameBytes, offset)
    offset += item.nameBytes.byteLength
    out.set(item.data, offset)
    offset += len
  }

  const centralStart = offset
  for (const item of prepared) {
    const len = item.data.byteLength
    view.setUint32(offset, CENTRAL_SIG, true)
    view.setUint16(offset + 4, VERSION, true)
    view.setUint16(offset + 6, VERSION, true)
    view.setUint16(offset + 8, FLAG_UTF8, true)
    view.setUint16(offset + 10, 0, true)
    view.setUint16(offset + 12, dosTime, true)
    view.setUint16(offset + 14, dosDate, true)
    view.setUint32(offset + 16, item.crc, true)
    view.setUint32(offset + 20, len, true)
    view.setUint32(offset + 24, len, true)
    view.setUint16(offset + 28, item.nameBytes.byteLength, true)
    view.setUint16(offset + 30, 0, true)
    view.setUint16(offset + 32, 0, true)
    view.setUint16(offset + 34, 0, true)
    view.setUint16(offset + 36, 0, true)
    view.setUint32(offset + 38, 0, true)
    view.setUint32(offset + 42, item.offset, true)
    offset += 46
    out.set(item.nameBytes, offset)
    offset += item.nameBytes.byteLength
  }

  view.setUint32(offset, EOCD_SIG, true)
  view.setUint16(offset + 4, 0, true)
  view.setUint16(offset + 6, 0, true)
  view.setUint16(offset + 8, prepared.length, true)
  view.setUint16(offset + 10, prepared.length, true)
  view.setUint32(offset + 12, centralSize, true)
  view.setUint32(offset + 16, centralStart, true)
  view.setUint16(offset + 20, 0, true)

  return out
}

const CSV_FORMULA_PREFIX_RE = /^[=+\-@\t\r]/

function neutralizeCsvFormula(value: string): string {
  const trimmed = value.trim()
  if (!trimmed) return ''
  return CSV_FORMULA_PREFIX_RE.test(trimmed) ? `'${trimmed}` : trimmed
}

/**
 * Menghasilkan konten CSV (UTF-8 dengan BOM) menggunakan 7 kolom resmi template NERO.
 * Melindungi dari injeksi formula spreadsheet (`=`, `+`, `-`, `@`) saat dibuka di Excel.
 */
export function buildGuestCsvString(rows: readonly ExportableGuestRow[]): string {
  const data = rows.map((row) => [
    neutralizeCsvFormula(row.name),
    neutralizeCsvFormula(row.title ?? ''),
    Math.max(1, Math.round(row.pax) || 1),
    neutralizeCsvFormula(row.category ?? ''),
    neutralizeCsvFormula(row.tier ?? ''),
    neutralizeCsvFormula(formatGuestSessionLabel(row.sessionScope)),
    neutralizeCsvFormula(row.phoneWa ?? ''),
  ])
  const csv = Papa.unparse({
    fields: [...GUEST_TEMPLATE_HEADERS],
    data,
  })
  return `\uFEFF${csv}\r\n`
}

/**
 * Menghasilkan byte berkas Excel `.xlsx` (OOXML valid) yang kompatibel penuh dengan
 * Microsoft Excel, Google Sheets, Apple Numbers, dan pengimpor `read-excel-file`.
 */
export function buildGuestXlsxBytes(rows: readonly ExportableGuestRow[]): Uint8Array<ArrayBuffer> {
  const encoder = new TextEncoder()

  const inlineCell = (ref: string, text: string, styleIdx: number): string => {
    const clean = escapeXml(sanitizeXmlText(text))
    return `<c r="${ref}" t="inlineStr" s="${styleIdx}"><is><t xml:space="preserve">${clean}</t></is></c>`
  }

  const numberCell = (ref: string, val: number, styleIdx: number): string =>
    `<c r="${ref}" s="${styleIdx}"><v>${Math.max(1, Math.round(val) || 1)}</v></c>`

  const xmlRows: string[] = []

  // Baris 1: Header resmi (gaya 1 = header sage tebal)
  const headerCells = GUEST_TEMPLATE_HEADERS.map((h, i) => inlineCell(`${colLetter(i)}1`, h, 1)).join('')
  xmlRows.push(`<row r="1" ht="26" customHeight="1">${headerCells}</row>`)

  // Baris 2..N: Data tamu (kolom 7 / No HP memakai gaya 2 berformat teks `@`)
  rows.forEach((row, idx) => {
    const r = idx + 2
    const cells = [
      inlineCell(`A${r}`, row.name.trim(), 0),
      inlineCell(`B${r}`, (row.title ?? '').trim(), 0),
      numberCell(`C${r}`, row.pax, 0),
      inlineCell(`D${r}`, (row.category ?? '').trim(), 0),
      inlineCell(`E${r}`, (row.tier ?? '').trim(), 0),
      inlineCell(`F${r}`, formatGuestSessionLabel(row.sessionScope), 0),
      inlineCell(`G${r}`, (row.phoneWa ?? '').trim(), 2),
    ].join('')
    xmlRows.push(`<row r="${r}" ht="21" customHeight="1">${cells}</row>`)
  })

  const lastRow = Math.max(1, rows.length + 1)
  const sheetXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    `<dimension ref="A1:G${lastRow}"/>` +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    '<sheetFormatPr defaultRowHeight="21"/>' +
    '<cols>' +
    '<col min="1" max="1" width="30" customWidth="1"/>' +
    '<col min="2" max="2" width="12" customWidth="1"/>' +
    '<col min="3" max="3" width="16" customWidth="1"/>' +
    '<col min="4" max="4" width="22" customWidth="1"/>' +
    '<col min="5" max="5" width="14" customWidth="1"/>' +
    '<col min="6" max="6" width="13" customWidth="1"/>' +
    '<col min="7" max="7" width="20" customWidth="1"/>' +
    '</cols>' +
    `<sheetData>${xmlRows.join('')}</sheetData>` +
    `<autoFilter ref="A1:G${lastRow}"/>` +
    '<pageMargins left="0.4" right="0.4" top="0.6" bottom="0.6" header="0.3" footer="0.3"/>' +
    '</worksheet>'

  const stylesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
    '<fonts count="2">' +
    '<font><sz val="11"/><color rgb="FF1F1D1B"/><name val="Calibri"/></font>' +
    '<font><b/><sz val="11"/><color rgb="FF1F3A33"/><name val="Calibri"/></font>' +
    '</fonts>' +
    '<fills count="3">' +
    '<fill><patternFill patternType="none"/></fill>' +
    '<fill><patternFill patternType="gray125"/></fill>' +
    '<fill><patternFill patternType="solid"><fgColor rgb="FFE6F0EC"/><bgColor indexed="64"/></patternFill></fill>' +
    '</fills>' +
    '<borders count="2">' +
    '<border><left/><right/><top/><bottom/><diagonal/></border>' +
    '<border>' +
    '<left style="thin"><color rgb="FFD8E2DD"/></left>' +
    '<right style="thin"><color rgb="FFD8E2DD"/></right>' +
    '<top style="thin"><color rgb="FFD8E2DD"/></top>' +
    '<bottom style="thin"><color rgb="FFC3D6CD"/></bottom>' +
    '<diagonal/>' +
    '</border>' +
    '</borders>' +
    '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
    '<cellXfs count="3">' +
    '<xf numFmtId="0" fontId="0" fillId="0" borderId="1" xfId="0" applyBorder="1"/>' +
    '<xf numFmtId="0" fontId="1" fillId="2" borderId="1" xfId="0" applyFont="1" applyFill="1" applyBorder="1"/>' +
    '<xf numFmtId="49" fontId="0" fillId="0" borderId="1" xfId="0" applyNumberFormat="1" applyBorder="1"/>' +
    '</cellXfs>' +
    '</styleSheet>'

  const workbookXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" ' +
    'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheets><sheet name="Daftar Tamu" sheetId="1" r:id="rId1"/></sheets>' +
    '</workbook>'

  const workbookRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>' +
    '<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>' +
    '</Relationships>'

  const rootRelsXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
    '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
    '</Relationships>'

  const contentTypesXml =
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
    '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
    '<Default Extension="xml" ContentType="application/xml"/>' +
    '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
    '<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>' +
    '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
    '</Types>'

  return buildRawStoreZip([
    { path: '[Content_Types].xml', data: encoder.encode(contentTypesXml) },
    { path: '_rels/.rels', data: encoder.encode(rootRelsXml) },
    { path: 'xl/workbook.xml', data: encoder.encode(workbookXml) },
    { path: 'xl/_rels/workbook.xml.rels', data: encoder.encode(workbookRelsXml) },
    { path: 'xl/styles.xml', data: encoder.encode(stylesXml) },
    { path: 'xl/worksheets/sheet1.xml', data: encoder.encode(sheetXml) },
  ])
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob)
  const link = document.createElement('a')
  link.href = url
  link.download = filename
  link.rel = 'noopener'
  document.body.appendChild(link)
  link.click()
  link.remove()
  window.setTimeout(() => URL.revokeObjectURL(url), 5000)
}

export function downloadGuestCsv(rows: readonly ExportableGuestRow[], eventName?: string): void {
  const csv = buildGuestCsvString(rows)
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8' })
  const stem = safeDownloadStem(eventName ? `daftar-tamu-${eventName}` : 'daftar-tamu')
  triggerBlobDownload(blob, `${stem}.csv`)
}

export function downloadGuestXlsx(rows: readonly ExportableGuestRow[], eventName?: string): void {
  const bytes = buildGuestXlsxBytes(rows)
  const blob = new Blob([bytes], {
    type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  })
  const stem = safeDownloadStem(eventName ? `daftar-tamu-${eventName}` : 'daftar-tamu')
  triggerBlobDownload(blob, `${stem}.xlsx`)
}

/** Mengunduh template resmi `/template-tamu.xlsx` (fallback membuat .xlsx sampel bila statis gagal). */
export async function downloadGuestTemplate(): Promise<void> {
  try {
    const res = await fetch('/template-tamu.xlsx')
    if (!res.ok) throw new Error(String(res.status))
    const contentType = (res.headers.get('content-type') || '').toLowerCase()
    if (contentType.includes('text/html')) throw new Error('html-fallback')
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.byteLength < 4 || bytes[0] !== 0x50 || bytes[1] !== 0x4b) {
      throw new Error('invalid-xlsx')
    }
    const blob = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    triggerBlobDownload(blob, 'Template-Daftar-Tamu-NERO.xlsx')
  } catch {
    const sampleRows: ExportableGuestRow[] = GUEST_TEMPLATE_SAMPLES.map(
      ([name, title, pax, category, tier, session, phoneWa]) => ({
        name,
        title,
        pax,
        category,
        tier,
        sessionScope: normalizeGuestSessionScope(session),
        phoneWa,
      }),
    )
    const bytes = buildGuestXlsxBytes(sampleRows)
    const blob = new Blob([bytes], {
      type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    })
    triggerBlobDownload(blob, 'Template-Daftar-Tamu-NERO.xlsx')
  }
}

export interface PastedGuestRow {
  name: string
  title: string
  pax: number
  category: string
  tier: string
  sessionScope?: GuestSessionScope
  phoneWa: string
}

const HEADER_TOKENS = new Set([
  'nama',
  'nama tamu',
  'name',
  'gelar',
  'jumlah orang',
  'pax',
  'kategori',
  'tipe',
  'sesi',
  'sesi acara',
  'session',
  'no hp',
])

const SESSION_HEADER_TOKENS = new Set(['sesi', 'sesi acara', 'sesi undangan', 'session', 'session scope'])

/**
 * Mengurai teks tempelan multi-baris (TSV dari Excel / Google Sheets atau baris berjajar)
 * menjadi daftar baris tamu terstruktur — mendukung format 6 kolom lama maupun 7 kolom (dengan `Sesi`).
 */
export function parsePastedGuestRows(rawText: string, defaultTier = ''): PastedGuestRow[] {
  const normalized = rawText.replace(/\r\n/g, '\n').replace(/\r/g, '\n')
  const rawLines = normalized
    .split('\n')
    .map((line) => line.trimEnd())
    .filter((line) => line.trim().length > 0)

  if (rawLines.length === 0) return []

  const parsedLines = rawLines.map((line) => line.split('\t').map((cell) => cell.trim()))

  // Lewati baris pertama jika merupakan header kolom template.
  let startIdx = 0
  let headerHasSessionCol = false
  if (parsedLines.length > 1) {
    const firstCells = parsedLines[0].map((c) => c.toLowerCase())
    const headerHits = firstCells.filter((c) => HEADER_TOKENS.has(c)).length
    if (headerHits >= 2 || firstCells[0] === 'nama' || firstCells[0] === 'nama tamu') {
      startIdx = 1
      headerHasSessionCol = firstCells.some((c) => SESSION_HEADER_TOKENS.has(c))
    }
  }

  const out: PastedGuestRow[] = []
  for (let i = startIdx; i < parsedLines.length; i++) {
    const cols = parsedLines[i]
    const name = (cols[0] ?? '').trim()
    if (!name) continue

    const hasSevenCols = headerHasSessionCol || cols.length >= 7
    let sessionScope: GuestSessionScope | undefined
    let phoneWa = ''

    if (hasSevenCols) {
      sessionScope = parseOptionalGuestSessionImport(cols[5]) ?? 'all'
      phoneWa = (cols[6] ?? '').trim()
    } else if (cols[5] && looksLikeGuestSessionToken(cols[5])) {
      sessionScope = normalizeGuestSessionScope(cols[5])
      phoneWa = ''
    } else {
      phoneWa = (cols[5] ?? '').trim()
    }

    out.push({
      name,
      title: (cols[1] ?? '').trim(),
      pax: cols[2] ? parseCount(cols[2], 1) : 1,
      category: (cols[3] ?? '').trim(),
      tier: (cols[4] ?? '').trim() || defaultTier,
      ...(sessionScope !== undefined ? { sessionScope } : {}),
      phoneWa,
    })
  }
  return out
}
