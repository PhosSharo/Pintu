import type { Arrival, AttendanceStatus, Chair, Guest, SeatTable } from '../data/repository'
import { getChairSlots } from '../data/geometry'
import { fullName } from './guestName'
import { matchesWaStatusFilter, type WaStatusFilter } from './waInvite'

export interface TableLoadGuest {
  guest: Guest
  /** Jumlah dudukan fisik tamu ini di meja tersebut. */
  seatsHere: number
}

export { fullName }

const fold = (s: string) =>
  s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')

/** Gelar gender dipanjangkan menjadi sapaan yang enak dibaca. */
const TITLE_MALE = new Set(['bpk', 'bapak', 'sdr', 'saudara'])
const TITLE_FEMALE = new Set(['ibu', 'sdri', 'saudari'])

/** Kunci pembanding gelar: huruf kecil, tanpa titik, spasi dirapatkan. */
const titleKey = (title: string | null | undefined) =>
  (title ?? '')
    .toLowerCase()
    .split('.')
    .join(' ')
    .trim()
    .split(' ')
    .filter(Boolean)
    .join(' ')

/**
 * Sapaan di pintu berdasarkan gelar tamu.
 *
 * Gelar gender dalam bentuk panjang agar enak dibaca: "Bpk." → "Bapak",
 * "Sdri." → "Ibu". Semua gelar lain dipakai apa adanya — "Hj." tetap "Hj.",
 * "H." tetap "H.", begitu juga "Dr.", "Prof.", gelar adat, dan gelar ganda
 * seperti "Bpk./Ibu". Mengembalikan `null` bila tamu tidak punya gelar.
 */
export function greetTitle(title: string | null | undefined): string | null {
  const raw = (title ?? '').trim()
  if (!raw) return null
  const key = titleKey(raw)
  if (TITLE_MALE.has(key)) return 'Bapak'
  if (TITLE_FEMALE.has(key)) return 'Ibu'
  return raw.split(/\s+/).join(' ')
}

/**
 * Nama yang dibaca pada sapaan, tanpa gelar yang sudah disebut di depan.
 * "Bpk. Bpk. Rudi" → "Rudi" dan "Hj. Hj. Siti" → "Siti", sedangkan nama yang
 * memang tidak mengulang gelar dibiarkan utuh.
 */
export function greetingName(g: Pick<Guest, 'title' | 'name'>): string {
  const name = g.name.trim()
  if (!name) return name
  const own = titleKey(g.title)
  let rest = name
  for (;;) {
    const first = rest.split(' ')[0]
    if (!first) break
    const key = titleKey(first)
    // Hanya gelar tamu ini sendiri (atau gelar ganda "Bpk./Ibu" yang menempel di
    // nama) yang dibuang — kata seperti "Ibu" pada nama diri tidak ikut terpotong.
    const isOwnTitle = (own !== '' && key === own) || key.includes('/')
    if (!isOwnTitle) break
    rest = rest.slice(first.length)
    while (rest.startsWith(' ') || rest.startsWith('.')) rest = rest.slice(1)
  }
  return rest.trim() || name
}

/**
 * Kalimat sapaan lengkap setelah "Selamat datang, ".
 * Rombongan lebih dari satu orang disapa sebagai keluarga:
 * "Keluarga Hj. Ahmad" — satu tamu cukup "Bapak Hendra".
 */
export function greetingAddress(g: Pick<Guest, 'title' | 'name'>, people: number): string {
  const title = greetTitle(g.title)
  const name = greetingName(g)
  const party = people > 1 ? 'Keluarga ' : ''
  return title ? `${party}${title} ${name}` : `${party}${name}`
}

export interface GuestNameQueryTarget {
  name: string
  title?: string | null
  salutation?: string | null
}

/** Kunci pencarian huruf-kecil ter-prakomputasi untuk pencocokan cepat di tablet (1.500+ tamu). */
export interface GuestSearchKey {
  raw: string
  loose: string
}

export interface PreparedGuestSearchQuery {
  rawTokens: string[]
  looseTokens: string[]
}

/** Batas maksimum baris tamu yang dirender sekaligus di Meja Regis agar DOM tetap ringan di tablet Android. */
export const MEJA_REGIS_MAX_VISIBLE_ROWS = 50

const ID_NAME_COLLATOR = new Intl.Collator('id')

export function buildGuestSearchKey(guest: GuestNameQueryTarget): GuestSearchKey {
  const salutation = (guest.title ?? guest.salutation ?? '').trim()
  const name = (guest.name ?? '').trim()
  const combined = salutation && name ? `${salutation} ${name}` : salutation || name
  const raw = fold(combined).replace(/\s+/g, ' ').trim()
  const loose = raw.includes('.') ? raw.replace(/\./g, ' ').replace(/\s+/g, ' ').trim() : raw
  return { raw, loose }
}

export function buildGuestSearchIndex<T extends GuestNameQueryTarget & { id: string }>(
  guests: readonly T[],
): Map<string, GuestSearchKey> {
  const index = new Map<string, GuestSearchKey>()
  for (const g of guests) {
    index.set(g.id, buildGuestSearchKey(g))
  }
  return index
}

export function prepareGuestSearchQuery(query: string): PreparedGuestSearchQuery | null {
  const trimmed = query.trim()
  if (!trimmed) return null
  const folded = fold(trimmed)
  const rawTokens = folded.split(/\s+/).filter(Boolean)
  if (rawTokens.length === 0) return null
  const looseTokens = folded.includes('.')
    ? folded.replace(/\./g, ' ').split(/\s+/).filter(Boolean)
    : rawTokens
  return { rawTokens, looseTokens }
}

export function matchesPreparedGuestQuery(
  key: GuestSearchKey,
  prepared: PreparedGuestSearchQuery | null,
): boolean {
  if (!prepared) return true
  if (prepared.rawTokens.every((t) => key.raw.includes(t))) return true
  if (prepared.looseTokens.length === 0) return false
  return prepared.looseTokens.every((t) => key.loose.includes(t))
}

/**
 * Pencarian tamu khusus nama: hanya mencocokkan `name` dan gabungan
 * `salutation`/`title` + `name` (dinormalisasi bebas kapital, bebas diakritik, dan di-trim).
 * Tidak pernah mencocokkan meja, kursi, kategori, tipe, nomor HP, atau catatan.
 */
export function matchesGuestNameQuery(
  guest: GuestNameQueryTarget,
  query: string,
): boolean {
  const prepared = prepareGuestSearchQuery(query)
  if (!prepared) return true
  return matchesPreparedGuestQuery(buildGuestSearchKey(guest), prepared)
}

/** Pencocokan teks sederhana khusus label non-tamu (nama meja / nomor kursi pada Denah & Meja). */
export function matchesLabelQuery(label: string | null | undefined, query: string): boolean {
  const trimmed = query.trim()
  if (!trimmed) return true
  const tokens = fold(trimmed).split(/\s+/).filter(Boolean)
  if (!tokens.length) return true
  const hay = fold((label ?? '').trim()).replace(/\s+/g, ' ')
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

export type TamuAttendanceFilter = 'all' | 'arrived' | 'pending' | 'absent'
export type TamuSeatFilter =
  | 'all'
  | 'assigned'
  | 'unassigned'
  | 'seated_duduk'
  | 'seated_pergi'
  | 'seated_belum'

export interface TamuGuestFilters {
  query: string
  categoryId: string
  tierId: string
  areaId: string | null
  attendance: TamuAttendanceFilter
  seat: TamuSeatFilter
  waStatus: WaStatusFilter
  allToken?: string
}

export interface TamuFilterContext {
  tableName?: string
  guestChairs?: readonly Chair[]
  arrivedCount: number
}

/**
 * Predikat filter gabungan untuk layar Tamu (pencarian, Tipe, Kategori,
 * Kehadiran, Kursi, Area, dan Status WA).
 */
export function matchesTamuFilters(
  g: Guest,
  ctx: TamuFilterContext,
  filters: TamuGuestFilters,
): boolean {
  const allToken = filters.allToken ?? 'all'
  if (filters.categoryId !== allToken && g.categoryId !== filters.categoryId) return false

  const myChairs = ctx.guestChairs ?? []
  if (!matchesGuestNameQuery(g, filters.query)) return false

  if (filters.tierId !== allToken && g.tierId !== filters.tierId) return false
  if (filters.areaId && g.areaId !== filters.areaId) return false

  const isAbsent = g.attendanceStatus === 'tidak_hadir'
  const arrived = isAbsent ? 0 : ctx.arrivedCount
  if (filters.attendance === 'arrived' && (isAbsent || arrived === 0)) return false
  if (filters.attendance === 'pending' && (isAbsent || arrived > 0)) return false
  if (filters.attendance === 'absent' && !isAbsent) return false

  if (filters.seat !== 'all') {
    const mySlots = myChairs.flatMap((c) => getChairSlots(c).filter((s) => s.guestId === g.id))
    const hasSeat = myChairs.length > 0 || Boolean(g.tableId)
    if (filters.seat === 'assigned' && !hasSeat) return false
    if (filters.seat === 'unassigned' && hasSeat) return false
    if (filters.seat === 'seated_duduk' && !mySlots.some((s) => s.seatedState === 'duduk')) {
      return false
    }
    if (filters.seat === 'seated_pergi' && !mySlots.some((s) => s.seatedState === 'sedang_pergi')) {
      return false
    }
    if (filters.seat === 'seated_belum') {
      if (isAbsent || arrived === 0) return false
      if (mySlots.some((s) => s.seatedState === 'duduk')) return false
    }
  }

  if (!matchesWaStatusFilter(g, filters.waStatus)) return false

  return true
}

export type SeatAlertTone = 'assigned' | 'warning' | 'neutral'

/**
 * Kejujuran warna operasional pada indikator kursi/meja di layar Pintu:
 * - Sudah ada kursi/meja          -> 'assigned' (tenang & kontras tinggi)
 * - Hadir + Kosong                -> 'warning'  (sorotan merah/terakota: tamu sudah di pintu tanpa kursi!)
 * - Belum Hadir / Tidak Hadir + Kosong -> 'neutral' (batu netral tenang agar tidak tampak seperti galat)
 */
export function resolveSeatAlertTone(params: {
  hasSeat: boolean
  attendanceStatus: AttendanceStatus
  arrivedCount?: number
}): SeatAlertTone {
  if (params.hasSeat) return 'assigned'
  const isArrived =
    params.attendanceStatus !== 'tidak_hadir' &&
    ((params.arrivedCount ?? 0) > 0 || params.attendanceStatus === 'hadir')
  return isArrived ? 'warning' : 'neutral'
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
  guests: TableLoadGuest[]
  people: number
  remaining: number // negatif bila kelebihan (kapasitas)
  /** Kursi fisik yang benar-benar kosong — sumber kebenaran Denah. */
  freeChairs: number
}

/** Muatan meja dari dudukan kursi fisik (sinkron dengan Denah), dihitung dalam satu lintasan O(C + G + T). */
export function computeTableLoads(tables: SeatTable[], guests: Guest[], chairs: Chair[] = []): TableLoad[] {
  const guestById = new Map(guests.map((g) => [g.id, g]))
  const seatCountByTable = new Map<string, Map<string, number>>()
  const freeChairsByTable = new Map<string, number>()

  if (chairs.length > 0) {
    for (const ch of chairs) {
      const tid = ch.tableId
      if (!tid) continue
      const slots = getChairSlots(ch)
      let freeHere = 0
      let tableMap = seatCountByTable.get(tid)
      for (const slot of slots) {
        if (!slot.guestId) {
          freeHere++
          continue
        }
        if (!tableMap) {
          tableMap = new Map<string, number>()
          seatCountByTable.set(tid, tableMap)
        }
        tableMap.set(slot.guestId, (tableMap.get(slot.guestId) ?? 0) + 1)
      }
      if (freeHere > 0) {
        freeChairsByTable.set(tid, (freeChairsByTable.get(tid) ?? 0) + freeHere)
      }
    }
  } else {
    for (const g of guests) {
      if (!g.tableId) continue
      let tableMap = seatCountByTable.get(g.tableId)
      if (!tableMap) {
        tableMap = new Map<string, number>()
        seatCountByTable.set(g.tableId, tableMap)
      }
      tableMap.set(g.id, g.peopleInvited)
    }
  }

  return tables.map((table) => {
    const seatCountByGuest = seatCountByTable.get(table.id)
    const rows: TableLoadGuest[] = []
    let people = 0
    if (seatCountByGuest) {
      for (const [guestId, seatsHere] of seatCountByGuest) {
        const guest = guestById.get(guestId)
        if (!guest) continue
        rows.push({ guest, seatsHere })
        people += seatsHere
      }
      rows.sort((a, b) => ID_NAME_COLLATOR.compare(a.guest.name, b.guest.name))
    }
    const freeChairs = freeChairsByTable.get(table.id) ?? 0
    return { table, guests: rows, people, remaining: table.capacity - people, freeChairs }
  })
}

export const formatTime = (iso: string) => new Date(iso).toLocaleTimeString('id-ID', { hour: '2-digit', minute: '2-digit' })

export const formatDate = (date: string) => {
  if (!date) return ''
  const d = new Date(date + 'T00:00:00')
  return isNaN(d.getTime()) ? date : d.toLocaleDateString('id-ID', { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })
}
