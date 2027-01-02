/**
 * Membuat template Excel daftar tamu (public/template-tamu.xlsx).
 *
 * Nama kolom di Sheet "Daftar Tamu" sengaja sama persis dengan alias yang
 * dikenali pengimpor berkas (lihat src/lib/csvImport.ts), sehingga hasil unduhan
 * klien bisa langsung diunggah kembali tanpa pemetaan tambahan.
 *
 * Jalankan: npm run template:guests
 */
import { fileURLToPath } from 'node:url'
import path from 'node:path'
import ExcelJS from 'exceljs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const OUT = path.join(ROOT, 'public', 'template-tamu.xlsx')

const DATA_ROWS = 500 // baris yang diberi validasi & gaya
const FONT = 'Segoe UI'
const HEADERS = ['Nama', 'Gelar', 'Jumlah Orang', 'Kategori', 'Tipe', 'Sesi', 'No HP']
// Kolom C dilebarkan agar panah auto-filter tidak menutupi teks header.
const WIDTHS = [30, 11, 18, 22, 14, 13, 20]
const TIERS = ['VIP', 'Reguler', 'Umum']
const SESSIONS = ['Semua', 'Akad', 'Resepsi']
const CATEGORIES = ['Pihak Pria', 'Pihak Wanita']

const COLOR = {
  headerFill: 'FFE6F0EC', // sage lembut
  headerText: 'FF1F3A33', // slate-hijau gelap
  ink: 'FF23302B',
  border: 'FFD8E2DD',
  sampleFill: 'FFFAF7F2', // krem hangat, hanya untuk baris contoh
  bandFill: 'FFF6F9F7', // pita tipis pada tabel panduan
  muted: 'FF5F6E67',
  wajibFill: 'FFF7E7E1', // rose lembut
  wajibText: 'FF8C4A38',
  opsionalFill: 'FFEFF3F1', // netral lembut
  opsionalText: 'FF55655D',
}

const edge = (style = 'thin', color = COLOR.border) => ({ style, color: { argb: color } })
const BORDER = { top: edge(), left: edge(), bottom: edge(), right: edge() }

/** Perkiraan tinggi baris agar teks terbungkus tidak terpotong. */
const wrappedHeight = (text, charsPerLine, min = 24) => {
  const lines = Math.max(1, Math.ceil(String(text).length / charsPerLine))
  return Math.max(min, 12 + lines * 16)
}

/**
 * Margin halaman wajib lengkap: `left`/`right` saja membuat `<pageMargins>`
 * melanggar skema OOXML sehingga Excel melaporkan "Repaired Part" saat dibuka.
 */
const PAGE_MARGINS = {
  left: 0.4,
  right: 0.4,
  top: 0.6,
  bottom: 0.6,
  header: 0.3,
  footer: 0.3,
}

const SAMPLES = [
  ['Bambang Wijaya', 'Bapak', 2, 'Pihak Pria', 'VIP', 'Semua', '081234567890'],
  ['Siti Rahmawati', 'Ibu', 4, 'Pihak Wanita', 'Reguler', 'Akad', '081987654321'],
  ['Andi Pratama', 'Sdr.', 1, 'Pihak Pria', 'Umum', 'Resepsi', ''],
]

const wb = new ExcelJS.Workbook()
wb.creator = 'NERO'
wb.created = new Date()

// ── Sheet 1: Daftar Tamu ─────────────────────────────────────────────────────
const ws = wb.addWorksheet('Daftar Tamu', {
  views: [{ state: 'frozen', ySplit: 1, activeCell: 'A2' }],
  pageSetup: { orientation: 'landscape', fitToWidth: 1, fitToHeight: 0, margins: PAGE_MARGINS },
  properties: { tabColor: { argb: COLOR.headerFill } },
})

ws.columns = WIDTHS.map((width) => ({ width }))
ws.getRow(1).values = HEADERS
ws.getRow(1).height = 30

HEADERS.forEach((_, i) => {
  const cell = ws.getCell(1, i + 1)
  cell.font = { name: FONT, bold: true, size: 11, color: { argb: COLOR.headerText } }
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR.headerFill } }
  cell.alignment = {
    vertical: 'middle',
    horizontal: i === 0 ? 'left' : 'center',
    indent: i === 0 ? 1 : 0,
    wrapText: true,
  }
  cell.border = { ...BORDER, bottom: edge('medium', 'FFC3D6CD') }
})

for (let r = 2; r <= DATA_ROWS; r++) {
  const row = ws.getRow(r)
  const sample = SAMPLES[r - 2]
  if (sample) row.values = sample
  row.height = 22

  for (let c = 1; c <= HEADERS.length; c++) {
    const cell = ws.getCell(r, c)
    cell.border = BORDER
    cell.font = { name: FONT, size: 11, color: { argb: sample ? COLOR.ink : COLOR.muted } }
    cell.alignment = {
      vertical: 'middle',
      horizontal: c === 1 ? 'left' : 'center',
      indent: c === 1 ? 1 : 0,
    }
    // Format teks pada kolom No HP agar angka 0 di awal (mis. 081234567890) tidak hilang di Excel.
    if (c === 7) {
      cell.numFmt = '@'
    }
    cell.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: sample ? COLOR.sampleFill : 'FFFFFFFF' },
    }
  }
}

ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: HEADERS.length } }

/*
 * Kategori dan Tipe dapat diganti namanya oleh klien di Pengaturan, jadi daftar
 * di bawah hanya *saran*, bukan aturan. errorStyle 'warning' membuat Excel
 * menampilkan konfirmasi namun tetap mengizinkan nama kustom.
 */
const listValidation = (col, values, title, prompt) => {
  for (let r = 2; r <= DATA_ROWS; r++) {
    ws.getCell(r, col).dataValidation = {
      type: 'list',
      allowBlank: true,
      formulae: [`"${values.join(',')}"`],
      showInputMessage: true,
      promptTitle: title,
      prompt,
      showErrorMessage: true,
      errorStyle: 'warning',
      errorTitle: 'Di luar daftar bawaan',
      error:
        `Nilai ini tidak ada di daftar bawaan (${values.join(', ')}). ` +
        'Lanjutkan bila nama tersebut memang sudah diatur di menu Pengaturan.',
    }
  }
}

listValidation(4, CATEGORIES, 'Kategori/Pihak', 'Pilih pihak tamu, misal Pihak Pria atau Pihak Wanita.')
listValidation(5, TIERS, 'Tipe Tamu', 'Pilih tingkat tamu, misal VIP, Reguler, atau Umum.')
listValidation(6, SESSIONS, 'Sesi Undangan', 'Pilih sesi yang ditampilkan pada undangan: Semua, Akad, atau Resepsi.')

for (let r = 2; r <= DATA_ROWS; r++) {
  ws.getCell(r, 3).dataValidation = {
    type: 'whole',
    operator: 'greaterThanOrEqual',
    allowBlank: true,
    formulae: [1],
    showInputMessage: true,
    promptTitle: 'Jumlah Orang',
    prompt: 'Isi dengan angka jumlah tamu yang diundang, minimal 1 (misal 2).',
    showErrorMessage: true,
    errorStyle: 'stop',
    errorTitle: 'Jumlah tidak valid',
    error: 'Jumlah orang harus berupa angka bulat minimal 1.',
  }
}

// ── Sheet 2: Panduan ─────────────────────────────────────────────────────────
const gu = wb.addWorksheet('Panduan', {
  views: [{ showGridLines: false }],
  pageSetup: { orientation: 'portrait', fitToWidth: 1, fitToHeight: 0, margins: PAGE_MARGINS },
  properties: { tabColor: { argb: COLOR.opsionalFill } },
})
const GUIDE_COLS = [3, 16, 12, 30, 62, 3] // A..F
gu.columns = GUIDE_COLS.map((width) => ({ width }))
const GUIDE_CHARS = 58 // perkiraan karakter per baris pada kolom Keterangan

gu.mergeCells('B1:E1')
const title = gu.getCell('B1')
title.value = 'Panduan Mengisi Template Daftar Tamu'
title.font = { name: FONT, bold: true, size: 16, color: { argb: COLOR.headerText } }
title.alignment = { vertical: 'middle', indent: 1 }
title.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR.headerFill } }
gu.getRow(1).height = 40

gu.mergeCells('B2:E2')
const subtitle = gu.getCell('B2')
subtitle.value =
  'Isi data pada lembar "Daftar Tamu". Hapus atau ganti 3 baris contoh sebelum mengunggah berkas kembali.'
subtitle.font = { name: FONT, size: 11, color: { argb: COLOR.muted }, italic: true }
subtitle.alignment = { vertical: 'middle', indent: 1, wrapText: true }
gu.getRow(2).height = 30

const GUIDE_HEADERS = ['Kolom', 'Status', 'Nilai yang Diterima', 'Keterangan']
GUIDE_HEADERS.forEach((h, i) => {
  const cell = gu.getCell(3, i + 2)
  cell.value = h
  cell.font = { name: FONT, bold: true, size: 11, color: { argb: COLOR.headerText } }
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR.headerFill } }
  cell.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true }
  cell.border = BORDER
})
gu.getRow(3).height = 28

const GUIDE = [
  ['Nama', 'Wajib', 'Teks bebas', 'Nama lengkap tamu. Baris tanpa nama akan dilewati saat impor.'],
  ['Gelar', 'Opsional', 'Bapak, Ibu, Sdr., Sdri., dll.', 'Sapaan yang tampil sebelum nama tamu.'],
  ['Jumlah Orang', 'Opsional', 'Angka bulat ≥ 1 (bawaan: 2)', 'Jumlah orang yang diundang dalam satu entri undangan.'],
  [
    'Kategori',
    'Opsional',
    'Bawaan: Pihak Pria, Pihak Wanita',
    'Pihak asal tamu. Nama kustom yang sudah dibuat di menu Pengaturan juga diterima.',
  ],
  [
    'Tipe',
    'Opsional',
    'Bawaan: VIP, Reguler, Umum',
    'Tingkat kepentingan tamu, menentukan warna dan prioritas pada daftar. Nama kustom dari menu Pengaturan juga diterima; nama yang tidak dikenal akan memakai tipe bawaan acara.',
  ],
  [
    'Sesi',
    'Opsional',
    'Semua, Akad, Resepsi (bawaan: Semua)',
    'Mengatur sesi acara yang tampil pada tautan undangan digital tamu (Split Invitation). Kosongkan untuk menampilkan semua sesi.',
  ],
  [
    'No HP',
    'Opsional',
    'Contoh: 081234567890',
    'Nomor HP atau WhatsApp tamu untuk pengiriman undangan/Kartu QR. Boleh dikosongkan.',
  ],
]

GUIDE.forEach((g, idx) => {
  const r = idx + 4
  const [nama, status, nilai, ket] = g
  const cells = [nama, status, nilai, ket]
  cells.forEach((v, i) => {
    const cell = gu.getCell(r, i + 2)
    cell.value = v
    cell.border = BORDER
    cell.alignment = { vertical: 'middle', horizontal: i === 1 ? 'center' : 'left', indent: i === 1 ? 0 : 1, wrapText: true }
    if (i === 1) {
      const wajib = status === 'Wajib'
      cell.font = { name: FONT, bold: true, size: 10.5, color: { argb: wajib ? COLOR.wajibText : COLOR.opsionalText } }
      cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: wajib ? COLOR.wajibFill : COLOR.opsionalFill } }
      return
    }
    cell.font = {
      name: FONT,
      size: 11,
      bold: i === 0,
      color: { argb: i === 0 ? COLOR.headerText : COLOR.ink },
    }
    if (idx % 2 === 1) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: COLOR.bandFill } }
  })
  gu.getRow(r).height = Math.max(
    30,
    wrappedHeight(nilai, 28),
    wrappedHeight(ket, GUIDE_CHARS),
  )
})

const tips = [
  'Kolom "Wajib" harus terisi. Kolom "Opsional" boleh dikosongkan dan akan memakai nilai bawaan.',
  'Nama kolom jangan diubah agar berkas tetap terbaca oleh sistem.',
  'Kategori dan Tipe mengikuti daftar di menu Pengaturan acara Anda — nama kustom diperbolehkan.',
  'Pembagian meja tidak diisi lewat berkas ini. Atur meja di Denah, lalu tempatkan tamu di sana agar tidak ada meja ganda.',
  'Satu baris = satu entri undangan. Untuk keluarga, isi satu baris dengan jumlah orang yang sesuai.',
]

gu.getRow(GUIDE.length + 5).height = 12 // jarak sebelum catatan
tips.forEach((t, i) => {
  const r = GUIDE.length + 6 + i
  gu.mergeCells(r, 2, r, 5)
  const cell = gu.getCell(r, 2)
  cell.value = `•  ${t}`
  cell.font = { name: FONT, size: 11, color: { argb: COLOR.muted } }
  cell.alignment = { vertical: 'middle', indent: 1, wrapText: true }
  gu.getRow(r).height = Math.max(24, wrappedHeight(t, 110))
})

await wb.xlsx.writeFile(OUT)
console.log(`Template tamu dibuat: ${path.relative(ROOT, OUT)}`)
