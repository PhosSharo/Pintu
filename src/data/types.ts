/** Tipe data inti. Semua rekaman punya id (UUID) + createdAt/updatedAt (ISO). */

export interface Timestamped {
  id: string
  createdAt: string
  updatedAt: string
}

export interface Wedding extends Timestamped {
  name: string
  date: string // YYYY-MM-DD
  customCategories: string[]
}

export interface Guest extends Timestamped {
  title?: string
  name: string
  peopleInvited: number
  category?: string
  tableId: string | null
  isVip: boolean
  note: string
  isWalkIn: boolean
}

export type TableShape = 'round' | 'rect'

export interface SeatTable extends Timestamped {
  name: string
  capacity: number
  x?: number
  y?: number
  shape?: TableShape
}

export type FloorBlockKind = 'stage' | 'entrance' | 'catering' | 'label' | 'custom'

export interface FloorBlock extends Timestamped {
  label: string
  kind: FloorBlockKind
  x: number
  y: number
  width: number
  height: number
}

/** Satu tamu bisa punya banyak Arrival (keluarga datang bertahap). */
export interface Arrival {
  id: string
  guestId: string
  peopleArrived: number
  arrivedAt: string
  createdAt: string
  updatedAt: string
}

export interface GuestInput {
  title?: string
  name: string
  peopleInvited: number
  category?: string
  tableId: string | null
  isVip: boolean
  note: string
}

export interface BackupFile {
  app: 'pintu'
  version: 1 | 2
  exportedAt: string
  wedding: Wedding | null
  guests: Guest[]
  tables: SeatTable[]
  arrivals: Arrival[]
  floorBlocks?: FloorBlock[]
}
