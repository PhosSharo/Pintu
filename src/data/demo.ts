/** Data contoh: 25 tamu resepsi pernikahan Indonesia, 5 meja tertata, blok denah ruangan, dan susunan acara (rundown). */
import type { FloorBlockKind, FloorElementType, GuestTier, RundownInput, TableShape } from './types'

export const DEMO_WEDDING_NAME = 'Pernikahan Shefa & Adel'

export const DEMO_TABLES: { name: string; capacity: number; x: number; y: number; shape: TableShape }[] = [
  { name: 'VIP A', capacity: 8, x: 180, y: 200, shape: 'round' },
  { name: 'Meja 1', capacity: 10, x: 448, y: 200, shape: 'round' },
  { name: 'Keluarga 1', capacity: 12, x: 696, y: 208, shape: 'long' },
  { name: 'Keluarga 2', capacity: 12, x: 168, y: 440, shape: 'rect' },
  { name: 'Meja 2', capacity: 10, x: 448, y: 432, shape: 'round' },
]

export const DEMO_FLOOR_BLOCKS: {
  label: string
  elementType: FloorElementType
  kind: FloorBlockKind
  x: number
  y: number
  width: number
  height: number
}[] = [
  { label: 'Pelaminan', elementType: 'fasilitas', kind: 'stage', x: 288, y: 32, width: 416, height: 96 },
  { label: 'Prasmanan', elementType: 'fasilitas', kind: 'catering', x: 1016, y: 176, width: 192, height: 384 },
  { label: 'Pintu Masuk', elementType: 'fasilitas', kind: 'entrance', x: 368, y: 656, width: 256, height: 64 },
  { label: 'Keluarga', elementType: 'area', kind: 'label', x: 696, y: 128, width: 260, height: 48 },
]

interface DemoGuest {
  title: string
  name: string
  people: number
  tier: GuestTier
  category: string
  table: string | null
  areaLabel?: string
  note?: string
}

export const DEMO_GUESTS: DemoGuest[] = [
  { title: 'Bpk./Ibu', name: 'Hendra Wijaya', people: 2, tier: 'VIP', category: 'Keluarga Pria', table: 'VIP A', note: 'Paman mempelai pria, duduk dekat pelaminan' },
  { title: 'H.', name: 'Bambang Sutrisno', people: 2, tier: 'VIP', category: 'Keluarga Pria', table: 'VIP A', note: 'Sesepuh keluarga, mohon didampingi' },
  { title: 'Dr.', name: 'Ratna Kusumawati', people: 2, tier: 'VIP', category: 'Rekan Kerja', table: 'VIP A', note: 'Atasan mempelai wanita' },
  { title: 'Bpk./Ibu', name: 'Agus Santoso', people: 2, tier: 'VIP', category: 'Keluarga Wanita', table: 'VIP A' },
  { title: 'Ibu', name: 'Siti Rahayu', people: 4, tier: 'Reguler', category: 'Keluarga Wanita', table: 'Keluarga 1', areaLabel: 'Keluarga', note: 'Membawa orang tua lansia, butuh kursi dekat pintu' },
  { title: 'Bpk./Ibu', name: 'Slamet Riyadi', people: 3, tier: 'Reguler', category: 'Keluarga Wanita', table: 'Keluarga 1', areaLabel: 'Keluarga' },
  { title: 'Bpk./Ibu', name: 'Wahyu Nugroho', people: 5, tier: 'Reguler', category: 'Keluarga Pria', table: 'Keluarga 2', note: 'Datang bersama tiga anak' },
  { title: 'Ibu', name: 'Dewi Lestari', people: 2, tier: 'Reguler', category: 'Keluarga Pria', table: 'Keluarga 2' },
  { title: 'Bpk.', name: 'Eko Prasetyo', people: 3, tier: 'Reguler', category: 'Keluarga Pria', table: 'Keluarga 2' },
  { title: 'Sdr.', name: 'Rizky Pratama', people: 1, tier: 'Reguler', category: 'Teman', table: 'Meja 1' },
  { title: 'Sdr.', name: 'Putri Anggraini', people: 2, tier: 'Reguler', category: 'Teman', table: 'Meja 1' },
  { title: 'Sdr.', name: 'Dimas Aditya', people: 2, tier: 'Reguler', category: 'Teman', table: 'Meja 1', note: 'Teman kuliah, alergi kacang' },
  { title: 'Sdr.', name: 'Nabila Azzahra', people: 1, tier: 'Reguler', category: 'Teman', table: 'Meja 1' },
  { title: 'Bpk.', name: 'Yusuf Hidayat', people: 2, tier: 'Reguler', category: 'Rekan Kerja', table: 'Meja 2' },
  { title: 'Ibu', name: 'Maya Sari', people: 2, tier: 'Reguler', category: 'Rekan Kerja', table: 'Meja 2' },
  { title: 'Bpk./Ibu', name: 'Joko Susilo', people: 2, tier: 'Umum', category: 'Tetangga', table: 'Meja 2' },
  { title: 'Hj.', name: 'Aminah', people: 2, tier: 'Umum', category: 'Tetangga', table: 'Meja 2', note: 'Tetangga sebelah rumah orang tua' },
  { title: 'Bpk.', name: 'Andi Saputra', people: 4, tier: 'Reguler', category: 'Rekan Kerja', table: 'Meja 2', note: 'Membawa keluarga kecil' },
  { title: 'Bpk./Ibu', name: 'Budi Hartono', people: 2, tier: 'Reguler', category: 'Rekan Kerja', table: null },
  { title: 'Sdr.', name: 'Fajar Ramadhan', people: 1, tier: 'Umum', category: 'Teman', table: null },
  { title: 'Ibu', name: 'Lina Marlina', people: 3, tier: 'Reguler', category: 'Keluarga Wanita', table: null },
  { title: 'Bpk.', name: 'Taufik Hidayat', people: 2, tier: 'Umum', category: 'Tetangga', table: null },
  { title: 'Ibu', name: 'Rina Wulandari', people: 2, tier: 'Reguler', category: 'Teman', table: null, note: 'Vegetarian' },
  { title: 'Bpk./Ibu', name: 'Darmawan', people: 2, tier: 'VIP', category: 'Keluarga Pria', table: null, note: 'Kepala desa, mohon disambut' },
  { title: 'Drs. H.', name: 'Mulyono', people: 2, tier: 'Reguler', category: 'Keluarga Wanita', table: null },
]

export const DEMO_RUNDOWN_ITEMS: Required<Omit<RundownInput, 'status' | 'order'>>[] = [
  {
    startTime: '17:15',
    endTime: '17:45',
    title: 'Briefing Akhir & Pengecekan Kesiapan Tim',
    pic: 'Koordinator EO',
    location: 'Area Utama & Foyer',
    roleTarget: 'semua',
    isImportant: false,
    notes: 'Pastikan tablet Meja Registrasi dan Usher terisi penuh, nomor meja terpasang, serta jalur VIP steril.',
  },
  {
    startTime: '17:45',
    endTime: '18:30',
    title: 'Pembukaan Meja Registrasi & Penyambutan Tamu Awal',
    pic: 'Tim Registrasi & Usher Pintu',
    location: 'Pintu Masuk',
    roleTarget: 'registrasi',
    isImportant: true,
    notes: 'Meja Registrasi mulai check-in kehadiran; Usher mengarahkan keluarga inti dan tamu VIP ke kursi depan.',
  },
  {
    startTime: '18:30',
    endTime: '18:50',
    title: 'Kirab Pengantin & Orang Tua Menuju Pelaminan',
    pic: 'MC, Pengantin & Usher Jalur',
    location: 'Jalur Kirab ke Pelaminan',
    roleTarget: 'usher',
    isImportant: true,
    notes: 'Sterilkan lorong tengah 5 menit sebelum musik kirab diputar. Tahan sebentar arus masuk di pintu.',
  },
  {
    startTime: '18:50',
    endTime: '19:10',
    title: 'Sambutan Wakil Keluarga & Doa Bersama',
    pic: 'MC & Wakil Keluarga',
    location: 'Pelaminan',
    roleTarget: 'semua',
    isImportant: false,
    notes: 'Pastikan seluruh tamu VIP dan sesepuh keluarga sudah duduk nyaman sebelum sambutan dimulai.',
  },
  {
    startTime: '19:10',
    endTime: '19:45',
    title: 'Pembukaan Prasmanan & Ramah Tamah Tamu',
    pic: 'Katering & Usher Meja',
    location: 'Prasmanan',
    roleTarget: 'usher',
    isImportant: false,
    notes: 'Persilakan meja VIP A dan Keluarga lebih dulu menuju prasmanan agar antrean tetap tertib.',
  },
  {
    startTime: '19:45',
    endTime: '20:20',
    title: 'Sesi Foto Keluarga Inti & Tamu VIP',
    pic: 'Fotografer & Usher VIP',
    location: 'Pelaminan',
    roleTarget: 'usher',
    isImportant: true,
    notes: 'Panggil rombongan sesuai urutan daftar VIP; pantau kursi kosong atau tamu tidak hadir untuk dialihkan bila perlu.',
  },
  {
    startTime: '20:20',
    endTime: '21:00',
    title: 'Hiburan Musik, Salaman & Foto Tamu Undangan',
    pic: 'MC, Band & Tim Registrasi',
    location: 'Pelaminan & Area Utama',
    roleTarget: 'semua',
    isImportant: false,
    notes: 'Meja Registrasi tetap melayani tamu gelombang malam dan walk-in hingga pukul 20.50.',
  },
  {
    startTime: '21:00',
    endTime: '21:30',
    title: 'Penutupan Acara & Rekapitulasi Kehadiran Akhir',
    pic: 'Koordinator EO & Registrasi',
    location: 'Meja Registrasi',
    roleTarget: 'registrasi',
    isImportant: false,
    notes: 'Unduh CSV rekap kehadiran dan berkas cadangan JSON sebelum menutup meja registrasi.',
  },
]
