import Papa from 'papaparse'
import type { GuestInput } from '../data/repository'
import { parseOptionalGuestSessionImport } from './guestSession'

/** Ambil angka dari teks berantakan: "2 org" -> 2, "3 pax" -> 3, kosong -> default. */
export function parseCount(raw: unknown, fallback = 2): number {
  const m = String(raw ?? '').match(/\d+/)
  const n = m ? parseInt(m[0], 10) : NaN
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 999) : fallback
}

/**
 * Daftar kolom resmi pada template Excel/CSV daftar tamu NERO.
 * `Sesi` dan `No HP` bersifat opsional; kolom `Catatan` telah dihapus dari template.
 */
export const GUEST_TEMPLATE_HEADERS = [
  'Nama',
  'Gelar',
  'Jumlah Orang',
  'Kategori',
  'Tipe',
  'Sesi',
  'No HP',
] as const

export const GUEST_TEMPLATE_SAMPLES: ReadonlyArray<
  readonly [string, string, number, string, string, string, string]
> = [
  ['Bambang Wijaya', 'Bapak', 2, 'Pihak Pria', 'VIP', 'Semua', '081234567890'],
  ['Siti Rahmawati', 'Ibu', 4, 'Pihak Wanita', 'Reguler', 'Akad', '081987654321'],
  ['Andi Pratama', 'Sdr.', 1, 'Pihak Pria', 'Umum', 'Resepsi', ''],
]

type Field = 'name' | 'title' | 'people' | 'category' | 'tier' | 'session' | 'table' | 'phone'

const ALIASES: Record<Field, string[]> = {
  name: ['nama', 'nama tamu', 'name', 'guest', 'tamu', 'nama lengkap'],
  title: ['gelar', 'sapaan', 'title', 'panggilan', 'honorific'],
  people: ['jumlah', 'jumlah orang', 'pax', 'orang', 'jml', 'people', 'qty', 'jumlah undangan'],
  category: ['kategori', 'grup', 'group', 'category', 'kelompok'],
  tier: ['tipe', 'tipe tamu', 'tier', 'jenis', 'jenis tamu', 'kelas'],
  session: ['sesi', 'sesi acara', 'sesi undangan', 'session', 'session scope', 'jadwal'],
  table: ['meja', 'table', 'no meja', 'nomor meja'],
  phone: [
    'no hp',
    'nomor hp',
    'hp',
    'no wa',
    'nomor wa',
    'wa',
    'whatsapp',
    'no whatsapp',
    'nomor whatsapp',
    'telepon',
    'no telepon',
    'nomor telepon',
    'telp',
    'no telp',
    'phone',
    'mobile',
  ],
}

const norm = (s: string) =>
  s
    .replace(/^﻿/, '')
    .trim()
    .toLowerCase()
    .replace(/\s*\((?:opsional|optional|wajib|required)\)\s*$/i, '')
    .replace(/[_\-.]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()

export interface ImportRow extends Omit<GuestInput, 'categoryId' | 'tierId'> {
  /** Nama kategori dari berkas; dicocokkan dengan kategori acara saat impor. */
  category?: string
  /** Nama tipe (VIP/Reguler/Umum) dari berkas; kosong berarti tipe bawaan acara. */
  tier?: string
  /** Nama meja opsional; diabaikan saat impor (penataan meja dilakukan di Denah). */
  tableName?: string
  /** Diisi bila kolom kategori cocok dengan kategori yang sudah ada. */
  categoryId?: string | null
}

export interface ParsedCsv {
  rows: ImportRow[]
  delimiter: string
  headers: string[]
  mapping: Partial<Record<Field, string>>
  skipped: number
}

/** Label kolom yang dikenali pengimpor (dipakai panduan & pesan galat). */
export const FIELD_LABEL: Record<Field, string> = {
  name: 'Nama',
  title: 'Gelar',
  people: 'Jumlah Orang',
  category: 'Kategori',
  tier: 'Tipe',
  session: 'Sesi',
  table: 'Meja',
  phone: 'No HP',
}

export function parseGuestCsv(text: string): ParsedCsv {
  const src = text.replace(/^﻿/, '')
  const res = Papa.parse<Record<string, string>>(src, {
    header: true,
    skipEmptyLines: 'greedy',
    delimitersToGuess: [',', ';', '\t', '|'],
    transformHeader: norm,
  })
  return buildParsed(
    res.meta.fields ?? [],
    res.data.map((r) => Object.fromEntries(Object.entries(r).map(([k, v]) => [k, v == null ? '' : String(v)]))),
    res.meta.delimiter,
  )
}

/**
 * Rombak isi lembar Excel (lembar pertama template) menjadi struktur yang sama
 * dengan hasil CSV.
 *
 * Nilai sel dipaksa menjadi teks (tanggal jadi ISO) lalu diteruskan ke pemetaan
 * alias yang sama, sehingga validasi dan pratinjau tidak perlu tahu asal berkas.
 * Kolom lama seperti `Catatan` diabaikan dengan aman agar berkas lama tidak gagal.
 */
export function parseGuestSheet(rows: ReadonlyArray<ReadonlyArray<unknown>>): ParsedCsv {
  const headerRow = rows.findIndex((r) => r.some((c) => String(c ?? '').trim() !== ''))
  if (headerRow < 0) return buildParsed([], [], ',')
  const headers = rows[headerRow].map((c) => String(c ?? ''))
  const records = rows.slice(headerRow + 1).map((r) =>
    Object.fromEntries(headers.map((h, i) => [h, cellToText(r[i])])),
  )
  return buildParsed(headers, records, ',')
}

function cellToText(v: unknown): string {
  if (v == null) return ''
  if (v instanceof Date) return Number.isNaN(v.getTime()) ? '' : v.toISOString().slice(0, 10)
  return String(v)
}

/** Pemetaan alias + normalisasi baris, dipakai bersama oleh CSV dan Excel. */
function buildParsed(
  rawHeaders: string[],
  records: Array<Record<string, string>>,
  delimiter: string,
): ParsedCsv {
  const headers = rawHeaders.map((h) => norm(String(h ?? '')))
  const mapping: ParsedCsv['mapping'] = {}
  for (const f of Object.keys(ALIASES) as Field[]) {
    const h = headers.find((x) => ALIASES[f].includes(x))
    if (h) mapping[f] = h
  }
  // Petakan header asli -> header ternormalisasi agar pembacaan tidak peka huruf.
  const aliased = records.map((r) =>
    Object.fromEntries(Object.entries(r).map(([k, v]) => [norm(String(k ?? '')), v == null ? '' : String(v)])),
  )
  const get = (r: Record<string, string>, f: Field) => (mapping[f] ? String(r[mapping[f]!] ?? '').trim() : '')
  const rows: ImportRow[] = []
  let skipped = 0
  for (const r of aliased) {
    const name = get(r, 'name')
    if (!name) {
      skipped++
      continue
    }
    const parsedSession = parseOptionalGuestSessionImport(get(r, 'session'))
    rows.push({
      name,
      title: get(r, 'title') || undefined,
      peopleInvited: parseCount(get(r, 'people')),
      category: get(r, 'category') || undefined,
      tier: get(r, 'tier') || undefined,
      ...(parsedSession !== undefined ? { sessionScope: parsedSession } : {}),
      // Kolom `Catatan` tidak lagi diimpor; berkas lama yang memuat `Catatan` diabaikan dengan aman.
      note: '',
      phoneWa: get(r, 'phone') || null,
      tableName: get(r, 'table') || undefined,
      tableId: null,
    })
  }
  return { rows, delimiter, headers, mapping, skipped }
}
