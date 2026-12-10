/**
 * Berkas uji impor: 30 tamu pernikahan Indonesia.
 * Hanya kolom yang dikenali pengimpor (Nama, Gelar, Jumlah Orang, Kategori, Tipe, Catatan).
 */
import fs from 'node:fs'
import path from 'node:path'
import ExcelJS from 'exceljs'

const OUT = path.resolve('.verify', 'uji-impor-tamu.xlsx')
fs.mkdirSync(path.dirname(OUT), { recursive: true })

const HEADERS = ['Nama', 'Gelar', 'Jumlah Orang', 'Kategori', 'Tipe', 'Catatan']
const WIDTHS = [28, 9, 14, 16, 11, 40]

const GUESTS = [
  ['Bambang Wijaya', 'Bapak', 2, 'Pihak Pria', 'VIP', 'Orang tua mempelai pria'],
  ['Sri Rahmawati', 'Ibu', 2, 'Pihak Wanita', 'VIP', 'Orang tua mempelai wanita'],
  ['Agus Hartono', 'Bapak', 2, 'Pihak Pria', 'VIP', 'Kakek mempelai pria'],
  ['Retno Kusumawati', 'Ibu', 2, 'Pihak Wanita', 'VIP', 'Nenek mempelai wanita'],
  ['Hendra Gunawan', 'Bapak', 4, 'Pihak Pria', 'Reguler', 'Keluarga besar dari Surabaya'],
  ['Maya Sari', 'Ibu', 4, 'Pihak Wanita', 'Reguler', 'Keluarga besar dari Bandung'],
  ['Dimas Saputra', 'Sdr.', 1, 'Pihak Pria', 'Reguler', 'Teman kuliah'],
  ['Ayu Lestari', 'Sdri.', 1, 'Pihak Wanita', 'Reguler', 'Teman kerja'],
  ['Rizky Pratama', 'Sdr.', 2, 'Pihak Pria', 'Umum', 'Teman kantor'],
  ['Nadia Putri', 'Sdri.', 1, 'Pihak Wanita', 'Umum', 'Teman kampus'],
  ['Fajar Nugroho', 'Bapak', 3, 'Pihak Pria', 'Reguler', 'Rekan bisnis ayah'],
  ['Dewi Anggraini', 'Ibu', 3, 'Pihak Wanita', 'Reguler', 'Rekan bisnis ibu'],
  ['Surya Wijaya', 'Bapak', 2, 'Pihak Pria', 'VIP', 'Om mempelai pria'],
  ['Lilis Suryani', 'Ibu', 2, 'Pihak Wanita', 'VIP', 'Tante mempelai wanita'],
  ['Bayu Setiawan', 'Sdr.', 1, 'Pihak Pria', 'Umum', ''],
  ['Fitri Handayani', 'Sdri.', 1, 'Pihak Wanita', 'Umum', ''],
  ['Joko Susilo', 'Bapak', 5, 'Pihak Pria', 'Reguler', 'Keluarga dari Yogyakarta'],
  ['Wulan Puspitasari', 'Ibu', 5, 'Pihak Wanita', 'Reguler', 'Keluarga dari Solo'],
  ['Ahmad Fauzi', 'Bapak', 2, 'Pihak Pria', 'Reguler', 'Rekan kerja ayah'],
  ['Siti Aminah', 'Ibu', 2, 'Pihak Wanita', 'Reguler', 'Rekan kerja ibu'],
  ['Yoga Aditya', 'Sdr.', 2, 'Pihak Pria', 'Umum', 'Teman SMA'],
  ['Intan Permata', 'Sdri.', 2, 'Pihak Wanita', 'Umum', 'Teman SMA'],
  ['Teguh Santoso', 'Bapak', 4, 'Pihak Pria', 'Reguler', 'Keluarga dari Semarang'],
  ['Rina Marlina', 'Ibu', 4, 'Pihak Wanita', 'Reguler', 'Keluarga dari Semarang'],
  ['Reza Mahendra', 'Sdr.', 1, 'Pihak Pria', 'VIP', 'Sahabat mempelai pria'],
  ['Citra Kirana', 'Sdri.', 1, 'Pihak Wanita', 'VIP', 'Sahabat mempelai wanita'],
  ['Yusuf Rahman', 'Bapak', 2, 'Pihak Pria', 'Umum', 'Ketua RT 04'],
  ['Endang Wahyuni', 'Ibu', 2, 'Pihak Wanita', 'Umum', 'Ketua PKK'],
  ['Gilang Ramadhan', 'Sdr.', 3, 'Pihak Pria', 'Umum', 'Teman satu tim futsal'],
  ['Anisa Rahma', 'Sdri.', 1, 'Pihak Wanita', 'Umum', 'Sepupu mempelai wanita'],
]

const wb = new ExcelJS.Workbook()
const ws = wb.addWorksheet('Daftar Tamu', { views: [{ state: 'frozen', ySplit: 1 }] })

ws.columns = WIDTHS.map((width) => ({ width }))
ws.getRow(1).values = HEADERS
ws.getRow(1).height = 26
ws.getRow(1).eachCell((cell) => {
  cell.font = { name: 'Segoe UI', bold: true, size: 11, color: { argb: 'FF1F3A33' } }
  cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFE6F0EC' } }
  cell.alignment = { vertical: 'middle', horizontal: 'center' }
  cell.border = { bottom: { style: 'thin', color: { argb: 'FFC3D6CD' } } }
})

GUESTS.forEach((guest, i) => {
  const row = ws.getRow(i + 2)
  row.values = guest
  row.height = 22
  row.eachCell((cell, col) => {
    cell.font = { name: 'Segoe UI', size: 11, color: { argb: 'FF23302B' } }
    cell.alignment = { vertical: 'middle', horizontal: col === 1 || col === 6 ? 'left' : 'center' }
    cell.border = { bottom: { style: 'hair', color: { argb: 'FFD8E2DD' } } }
  })
})

ws.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: HEADERS.length } }

await wb.xlsx.writeFile(OUT)
console.log(`Berkas uji dibuat: ${OUT} (${GUESTS.length} tamu)`)
