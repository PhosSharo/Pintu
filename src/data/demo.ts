/** Data contoh: 25 tamu resepsi pernikahan Indonesia, 5 meja tertata, dan blok denah ruangan. */
import type { FloorBlockKind, TableShape } from './types'

export const DEMO_WEDDING_NAME = 'Pernikahan Shefa & Adel'

export const DEMO_TABLES: { name: string; capacity: number; x: number; y: number; shape: TableShape }[] = [
  { name: 'VIP A', capacity: 8, x: 160, y: 176, shape: 'round' },
  { name: 'Meja 1', capacity: 10, x: 416, y: 176, shape: 'round' },
  { name: 'Keluarga 1', capacity: 12, x: 672, y: 192, shape: 'rect' },
  { name: 'Keluarga 2', capacity: 12, x: 144, y: 416, shape: 'rect' },
  { name: 'Meja 2', capacity: 10, x: 416, y: 400, shape: 'round' },
]

export const DEMO_FLOOR_BLOCKS: { label: string; kind: FloorBlockKind; x: number; y: number; width: number; height: number }[] = [
  { label: 'Pelaminan', kind: 'stage', x: 272, y: 32, width: 416, height: 96 },
  { label: 'Prasmanan', kind: 'catering', x: 928, y: 176, width: 144, height: 384 },
  { label: 'Pintu Masuk', kind: 'entrance', x: 352, y: 624, width: 256, height: 64 },
]

interface DemoGuest {
  title: string
  name: string
  people: number
  category: string
  table: string | null
  vip?: boolean
  note?: string
}

export const DEMO_GUESTS: DemoGuest[] = [
  { title: 'Bpk./Ibu', name: 'Hendra Wijaya', people: 2, category: 'Keluarga Pria', table: 'VIP A', vip: true, note: 'Paman mempelai pria, duduk dekat pelaminan' },
  { title: 'H.', name: 'Bambang Sutrisno', people: 2, category: 'Keluarga Pria', table: 'VIP A', vip: true, note: 'Sesepuh keluarga, mohon didampingi' },
  { title: 'Dr.', name: 'Ratna Kusumawati', people: 2, category: 'Rekan Kerja', table: 'VIP A', vip: true, note: 'Atasan mempelai wanita' },
  { title: 'Bpk./Ibu', name: 'Agus Santoso', people: 2, category: 'Keluarga Wanita', table: 'VIP A', vip: true },
  { title: 'Ibu', name: 'Siti Rahayu', people: 4, category: 'Keluarga Wanita', table: 'Keluarga 1', note: 'Membawa orang tua lansia, butuh kursi dekat pintu' },
  { title: 'Bpk./Ibu', name: 'Slamet Riyadi', people: 3, category: 'Keluarga Wanita', table: 'Keluarga 1' },
  { title: 'Bpk./Ibu', name: 'Wahyu Nugroho', people: 5, category: 'Keluarga Pria', table: 'Keluarga 2', note: 'Datang bersama tiga anak' },
  { title: 'Ibu', name: 'Dewi Lestari', people: 2, category: 'Keluarga Pria', table: 'Keluarga 2' },
  { title: 'Bpk.', name: 'Eko Prasetyo', people: 3, category: 'Keluarga Pria', table: 'Keluarga 2' },
  { title: 'Sdr.', name: 'Rizky Pratama', people: 1, category: 'Teman', table: 'Meja 1' },
  { title: 'Sdr.', name: 'Putri Anggraini', people: 2, category: 'Teman', table: 'Meja 1' },
  { title: 'Sdr.', name: 'Dimas Aditya', people: 2, category: 'Teman', table: 'Meja 1', note: 'Teman kuliah, alergi kacang' },
  { title: 'Sdr.', name: 'Nabila Azzahra', people: 1, category: 'Teman', table: 'Meja 1' },
  { title: 'Bpk.', name: 'Yusuf Hidayat', people: 2, category: 'Rekan Kerja', table: 'Meja 2' },
  { title: 'Ibu', name: 'Maya Sari', people: 2, category: 'Rekan Kerja', table: 'Meja 2' },
  { title: 'Bpk./Ibu', name: 'Joko Susilo', people: 2, category: 'Tetangga', table: 'Meja 2' },
  { title: 'Hj.', name: 'Aminah', people: 2, category: 'Tetangga', table: 'Meja 2', note: 'Tetangga sebelah rumah orang tua' },
  { title: 'Bpk.', name: 'Andi Saputra', people: 4, category: 'Rekan Kerja', table: 'Meja 2', note: 'Membawa keluarga kecil' },
  { title: 'Bpk./Ibu', name: 'Budi Hartono', people: 2, category: 'Rekan Kerja', table: null },
  { title: 'Sdr.', name: 'Fajar Ramadhan', people: 1, category: 'Teman', table: null },
  { title: 'Ibu', name: 'Lina Marlina', people: 3, category: 'Keluarga Wanita', table: null },
  { title: 'Bpk.', name: 'Taufik Hidayat', people: 2, category: 'Tetangga', table: null },
  { title: 'Ibu', name: 'Rina Wulandari', people: 2, category: 'Teman', table: null, note: 'Vegetarian' },
  { title: 'Bpk./Ibu', name: 'Darmawan', people: 2, category: 'Keluarga Pria', table: null, vip: true, note: 'Kepala desa, mohon disambut' },
  { title: 'Drs. H.', name: 'Mulyono', people: 2, category: 'Keluarga Wanita', table: null },
]
