import type { Arrival, AttendanceStatus, Chair, Guest, SeatTable } from '../data/repository'
import { getChairSlots } from '../data/geometry'

export const fullName = (g: Pick<Guest, 'title' | 'name'>) => (g.title ? `${g.title} ${g.name}` : g.name)

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

/**
 * Sapaan di pintu berdasarkan gelar tamu: "Bpk. Hendra" → "Bapak Hendra".
 * Gelar ganda ("Bpk./Ibu") dan gelar tanpa gender (Dr., H., Hj.) memakai sapaan
 * netral "Kak" agar Meja Registrasi tidak salah sapa.
 */
export function greetTitle(title: string | null | undefined): 'Bapak' | 'Ibu' | 'Kak' {
  const normalized = (title ?? '')
    .toLowerCase()
    .split('.')
    .join(' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .join(' ')
  if (!normalized || normalized.includes('/')) return 'Kak'
  if (normalized === 'bpk' || normalized === 'bapak' || normalized === 'sdr' || normalized === 'saudara') {
    return 'Bapak'
  }
  if (normalized === 'ibu' || normalized === 'sdri' || normalized === 'saudari') return 'Ibu'
  return 'Kak'
}

/**
 * Nama yang dibaca pada sapaan. Gelar dibuang bila staf mengetiknya dua kali
 * ("Bpk. Bpk. Rudi" → "Rudi"), karena sapaannya sudah menyebut Bapak/Ibu.
 */
export function greetingName(g: Pick<Guest, 'title' | 'name'>): string {
  const title = (g.title ?? '').trim().toLowerCase()
  const name = g.name.trim()
  if (!title || !name.toLowerCase().startsWith(title)) return name
  let rest = name.slice(title.length)
  while (rest.startsWith(' ') || rest.startsWith('.')) rest = rest.slice(1)
  return rest.trim() || name
}

/** Cari per kata, urutan bebas, di gelar + nama + tipe + kategori + catatan (+ info tambahan opsional seperti nama meja/area). */
export function matchesQuery(
  g: Pick<Guest, 'title' | 'name' | 'category' | 'tier' | 'note'>,
  query: string,
  extra?: string,
): boolean {
  const tokens = fold(query).split(/\s+/).filter(Boolean)
  if (!tokens.length) return true
  const hay = fold([g.title, g.name, g.tier, g.category, g.note, extra].filter(Boolean).join(' '))
  return tokens.every((t) => hay.includes(t))
}

const TITLES = new Set(['bpk', 'bapak', 'ibu', 'dr', 'h', 'hj', 'sdr', 'sdri', 'drs', 'ir', 'prof'])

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
    const [small, big] = tokens.length <= gt.length ? [tokens, gt] : [gt, tokens]
    return small.length >= 2 && small.every((t) => big.includes(t))
  })
}

export function getGuestAttendance(g: Guest, arrivedCount: number): AttendanceStatus {
  if (g.attendanceStatus === 'tidak_hadir') return 'tidak_hadir'
  if (arrivedCount > 0 || g.attendanceStatus === 'hadir') return 'hadir'
  return 'belum_hadir'
}

export interface GuestStats {
  arrivedByGuest: Map<string, number>
  arrivalsByGuest: Map<string, Arrival[]>
  totalInvited: number
  totalArrived: number
  invitedGuests: number
  invitedGuestsArrived: number
  walkInPeople: number
  tidakHadirGuests: number
  tidakHadirPeople: number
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
  let tidakHadirGuests = 0
  let tidakHadirPeople = 0

  for (const g of guests) {
    const isTidakHadir = g.attendanceStatus === 'tidak_hadir'
    const arrived = isTidakHadir ? 0 : (arrivedByGuest.get(g.id) ?? 0)
    totalInvited += g.peopleInvited
    totalArrived += arrived
    if (isTidakHadir) {
      tidakHadirGuests++
      tidakHadirPeople += g.peopleInvited
    }
    if (g.isWalkIn) {
      walkInPeople += arrived
    } else {
      invitedGuests++
      if (arrived > 0 && !isTidakHadir) invitedGuestsArrived++
    }
  }
  return {
    arrivedByGuest,
    arrivalsByGuest,
    totalInvited,
    totalArrived,
    invitedGuests,
    invitedGuestsArrived,
    walkInPeople,
    tidakHadirGuests,
    tidakHadirPeople,
  }
}

export function computeSeatedStats(chairs: Chair[], guests: Guest[], arrivedByGuest: Map<string, number>): {
  seatedCount: number
  awayCount: number
  arrivedPeople: number
} {
  const guestById = new Map(guests.map((g) => [g.id, g]))
  let seatedCount = 0
  let awayCount = 0
  for (const ch of chairs) {
    const slots = getChairSlots(ch)
    for (const slot of slots) {
      if (!slot.guestId) continue
      const g = guestById.get(slot.guestId)
      if (!g || g.attendanceStatus === 'tidak_hadir') continue
      if (slot.seatedState === 'duduk') seatedCount += 1
      else if (slot.seatedState === 'sedang_pergi') awayCount += 1
    }
  }
  let arrivedPeople = 0
  for (const g of guests) {
    if (g.attendanceStatus === 'tidak_hadir') continue
    arrivedPeople += arrivedByGuest.get(g.id) ?? 0
  }
  return { seatedCount, awayCount, arrivedPeople }
}

export interface TableLoad {
  table: SeatTable
  guests: Guest[]
  people: number
  remaining: number // negatif bila kelebihan
}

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
