import type { Arrival, Guest, SeatTable } from '../data/repository'

export const fullName = (g: Pick<Guest, 'title' | 'name'>) => (g.title ? `${g.title} ${g.name}` : g.name)

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

/** Cari per kata, urutan bebas, di gelar + nama + kategori + catatan (+ info tambahan opsional seperti nama meja). */
export function matchesQuery(g: Guest, query: string, extra?: string): boolean {
  const tokens = fold(query).split(/\s+/).filter(Boolean)
  if (!tokens.length) return true
  const hay = fold([g.title, g.name, g.category, g.note, extra].filter(Boolean).join(' '))
  return tokens.every((t) => hay.includes(t))
}

const TITLES = new Set(['bpk', 'bapak', 'ibu', 'dr', 'h', 'hj', 'sdr', 'sdri', 'drs', 'ir', 'prof'])

/** Kunci pembanding nama untuk deteksi duplikat: abaikan gelar, tanda baca, urutan kata. */
export function nameKey(name: string): string {
  return fold(name)
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !TITLES.has(t))
    .sort()
    .join(' ')
}

export function findSimilar(guests: Guest[], name: string, excludeId?: string): Guest[] {
  const key = nameKey(name)
  if (key.length < 3) return []
  const tokens = key.split(' ')
  return guests.filter((g) => {
    if (g.id === excludeId) return false
    const k = nameKey(g.name)
    if (k === key) return true
    const gt = k.split(' ')
    // Cocok bila seluruh kata salah satu nama termuat di nama lain (min 2 kata).
    const [small, big] = tokens.length <= gt.length ? [tokens, gt] : [gt, tokens]
    return small.length >= 2 && small.every((t) => big.includes(t))
  })
}

export interface GuestStats {
  arrivedByGuest: Map<string, number>
  arrivalsByGuest: Map<string, Arrival[]>
  totalInvited: number
  totalArrived: number
  invitedGuests: number
  invitedGuestsArrived: number
  walkInPeople: number
}

export function computeStats(guests: Guest[], arrivals: Arrival[]): GuestStats {
  const arrivedByGuest = new Map<string, number>()
  const arrivalsByGuest = new Map<string, Arrival[]>()
  for (const a of arrivals) {
    arrivedByGuest.set(a.guestId, (arrivedByGuest.get(a.guestId) ?? 0) + a.peopleArrived)
    const l = arrivalsByGuest.get(a.guestId) ?? []
    l.push(a)
    arrivalsByGuest.set(a.guestId, l)
  }
  let totalInvited = 0
  let totalArrived = 0
  let invitedGuests = 0
  let invitedGuestsArrived = 0
  let walkInPeople = 0
  for (const g of guests) {
    const arrived = arrivedByGuest.get(g.id) ?? 0
    totalInvited += g.peopleInvited
    totalArrived += arrived
    if (g.isWalkIn) walkInPeople += arrived
    else {
      invitedGuests++
      if (arrived > 0) invitedGuestsArrived++
    }
  }
  return { arrivedByGuest, arrivalsByGuest, totalInvited, totalArrived, invitedGuests, invitedGuestsArrived, walkInPeople }
}

export interface TableLoad {
  table: SeatTable
  guests: Guest[]
  people: number
  remaining: number // negatif bila kelebihan
}

/** Kursi dihitung per ORANG, bukan per baris tamu. Diindeks dengan Map agar tetap instan pada 300+ tamu & 30+ meja. */
export function computeTableLoads(tables: SeatTable[], guests: Guest[]): TableLoad[] {
  const byTable = new Map<string, Guest[]>()
  for (const g of guests) {
    if (!g.tableId) continue
    const list = byTable.get(g.tableId)
    if (list) list.push(g)
    else byTable.set(g.tableId, [g])
  }
  return tables.map((table) => {
    const mine = byTable.get(table.id) ?? []
    let people = 0
    for (const g of mine) people += g.peopleInvited
    return { table, guests: mine, people, remaining: table.capacity - people }
  })
}

export const formatTime = (iso: string) => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })

export const formatDate = (date: string) => {
  if (!date) return ''
  const d = new Date(date + 'T00:00:00')
  return isNaN(d.getTime()) ? date : d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}
