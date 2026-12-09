import Papa from 'papaparse'
import type { GuestInput } from '../data/repository'

/** Ambil angka dari teks berantakan: "2 org" -> 2, "3 pax" -> 3, kosong -> default. */
export function parseCount(raw: unknown, fallback = 2): number {
  const m = String(raw ?? '').match(/\d+/)
  const n = m ? parseInt(m[0], 10) : NaN
  return Number.isFinite(n) && n >= 1 ? Math.min(n, 999) : fallback
}

type Field = 'name' | 'title' | 'people' | 'category' | 'tier' | 'note' | 'table'

const ALIASES: Record<Field, string[]> = {
  name: ['nama', 'nama tamu', 'name', 'guest', 'tamu', 'nama lengkap'],
  title: ['gelar', 'sapaan', 'title', 'panggilan', 'honorific'],
  people: ['jumlah', 'jumlah orang', 'pax', 'orang', 'jml', 'people', 'qty', 'jumlah undangan'],
  category: ['kategori', 'grup', 'group', 'category', 'kelompok'],
  tier: ['tipe', 'tipe tamu', 'tier', 'jenis', 'jenis tamu', 'kelas'],
  note: ['catatan', 'note', 'notes', 'keterangan', 'ket'],
  table: ['meja', 'table', 'no meja', 'nomor meja'],
}

const norm = (s: string) => s.replace(/^﻿/, '').trim().toLowerCase().replace(/[_\-.]+/g, ' ').replace(/\s+/g, ' ')

export interface ImportRow extends Omit<GuestInput, 'categoryId' | 'tierId'> {
  /** Nama kategori dari berkas; dicocokkan dengan kategori acara saat impor. */
  category?: string
  /** Nama tipe (VIP/Reguler/Umum) dari berkas; kosong berarti tipe bawaan acara. */
  tier?: string
  /** Nama meja opsional; dibuat otomatis bila belum ada. */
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

export const FIELD_LABEL: Record<Field, string> = {
  name: 'Nama',
  title: 'Gelar',
  people: 'Jumlah',
  category: 'Kategori',
  tier: 'Tipe',
  note: 'Catatan',
  table: 'Meja',
}

export function parseGuestCsv(text: string): ParsedCsv {
  const src = text.replace(/^﻿/, '')
  const res = Papa.parse<Record<string, string>>(src, {
    header: true,
    skipEmptyLines: 'greedy',
    delimitersToGuess: [',', ';', '\t', '|'],
    transformHeader: norm,
  })
  const headers = res.meta.fields ?? []
  const mapping: ParsedCsv['mapping'] = {}
  for (const f of Object.keys(ALIASES) as Field[]) {
    const h = headers.find((x) => ALIASES[f].includes(x))
    if (h) mapping[f] = h
  }
  const get = (r: Record<string, string>, f: Field) => (mapping[f] ? String(r[mapping[f]!] ?? '').trim() : '')
  const rows: ImportRow[] = []
  let skipped = 0
  for (const r of res.data) {
    const name = get(r, 'name')
    if (!name) {
      skipped++
      continue
    }
    rows.push({
      name,
      title: get(r, 'title') || undefined,
      peopleInvited: parseCount(get(r, 'people')),
      category: get(r, 'category') || undefined,
      tier: get(r, 'tier') || undefined,
      note: get(r, 'note'),
      tableName: get(r, 'table') || undefined,
      tableId: null,
    })
  }
  return { rows, delimiter: res.meta.delimiter, headers, mapping, skipped }
}
