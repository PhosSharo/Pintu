/** Tipe data inti. Semua rekaman punya id (UUID), tenantId, eventId, createdAt, updatedAt (ISO). */

export interface Timestamped {
  id: string
  tenantId: string
  eventId: string
  createdAt: string
  updatedAt: string
}

export interface Geometry {
  x: number
  y: number
  width: number
  height: number
  rotation: number // derajat (0..360, sudut bebas)
}

export type GuestTier = 'VIP' | 'Reguler' | 'Umum'
export type AttendanceStatus = 'hadir' | 'belum_hadir' | 'tidak_hadir'

export interface Wedding extends Timestamped {
  name: string
  date: string // YYYY-MM-DD atau '' (opsional)
  customCategories: string[]
  seatedTrackingEnabled?: boolean
  adminPinHash?: string
  /** Daftar label yang otomatis dikonversi menjadi Fasilitas saat migrasi v4. */
  convertedFacilityLabels?: string[]
}

/** Lantai atau Ruangan pada Denah (seperti Pages di Figma: Lantai 1, Lantai 2, Ballroom, Outdoor, dll.). */
export interface FloorRoom extends Timestamped {
  name: string
  order: number
}

export interface Guest extends Timestamped {
  title?: string
  name: string
  peopleInvited: number
  tier: GuestTier
  category?: string
  chairIds: string[]
  /** Diturunkan dari kursi pertama (atau meja langsung bila meja belum memiliki kursi) agar kompatibel. */
  tableId: string | null
  isVip: boolean
  attendanceStatus?: AttendanceStatus
  areaId?: string | null
  note: string
  isWalkIn: boolean
}

export type TableShape = 'round' | 'rect' | 'long'
export type AutoLayoutPreset = 'around' | 'two_sides' | 'one_side'

export interface SeatTable extends Timestamped, Geometry {
  name: string
  capacity: number
  shape: TableShape
  roomId?: string
  locked?: boolean
}

export type ChairKind = 'single' | 'sofa'
export type SeatedState = 'untracked' | 'duduk' | 'sedang_pergi'

export interface Chair extends Timestamped, Geometry {
  label: string
  kind: ChairKind
  seatCount: number // 1 untuk kursi tunggal, >= 2 untuk sofa
  tableId: string | null
  roomId?: string
  locked?: boolean
  guestId: string | null
  seatedState: SeatedState
  seatedUpdatedAt?: string
}

export type FloorElementType = 'fasilitas' | 'area'
export type FloorBlockKind = 'stage' | 'entrance' | 'catering' | 'label' | 'custom'

export interface FloorBlock extends Timestamped, Geometry {
  label: string
  /** 'fasilitas' = Pelaminan, Prasmanan, Pintu Masuk, Panggung, dll. 'area' = HANYA label zona tempat duduk (mis. Keluarga). */
  elementType: FloorElementType
  kind: FloorBlockKind
  roomId?: string
  locked?: boolean
}

/** Satu tamu bisa punya banyak Arrival (keluarga datang bertahap). */
export interface Arrival extends Timestamped {
  guestId: string
  peopleArrived: number
  arrivedAt: string
}

export type StaffRole = 'registrasi' | 'usher'

export interface StaffMember extends Timestamped {
  name: string
  role: StaffRole
  pinHash: string
  active: boolean
}

export type ChangeRequestStatus = 'menunggu' | 'disetujui' | 'ditolak'

export type RundownStatus = 'belum' | 'berlangsung' | 'selesai'
export type RundownRoleTarget = 'semua' | 'registrasi' | 'usher'

export interface RundownItem extends Timestamped {
  startTime: string // HH:mm, mis. '18:00'
  endTime: string // HH:mm atau ''
  title: string
  pic: string // Penanggung jawab, mis. 'MC & Usher', 'Tim Registrasi'
  location: string // Lokasi kegiatan, mis. 'Pelaminan', 'Meja Registrasi'
  roleTarget: RundownRoleTarget
  notes: string
  status: RundownStatus
  isImportant: boolean
  order: number
}

export interface RundownInput {
  startTime: string
  endTime?: string
  title: string
  pic?: string
  location?: string
  roleTarget?: RundownRoleTarget
  notes?: string
  status?: RundownStatus
  isImportant?: boolean
  order?: number
}

export interface GuestChangeRequest extends Timestamped {
  guestId: string
  guestName: string
  requestedAttendance?: AttendanceStatus
  requestedArrivedCount?: number
  requestedPeopleInvited?: number
  requestedTier?: GuestTier
  note: string
  status: ChangeRequestStatus
  requesterId: string
  requesterName: string
  requesterRole: StaffRole | 'admin'
  requestedAt: string
  approverId?: string
  approverName?: string
  approverRole?: StaffRole | 'admin'
  resolvedAt?: string
}

export interface AuditLogEntry extends Timestamped {
  actorId: string
  actorName: string
  actorRole: StaffRole | 'admin'
  action: string
  targetType:
    | 'guest'
    | 'chair'
    | 'table'
    | 'area'
    | 'fasilitas'
    | 'room'
    | 'rundown'
    | 'request'
    | 'arrival'
    | 'wedding'
    | 'staff'
    | 'system'
  targetId?: string
  summary: string
}

export interface GuestInput {
  title?: string
  name: string
  peopleInvited: number
  tier?: GuestTier
  category?: string
  chairIds?: string[]
  tableId: string | null
  areaId?: string | null
  isVip?: boolean
  note: string
}

export interface BackupFile {
  app: 'pintu'
  version: 1 | 2 | 3 | 4 | 5 | 6
  exportedAt: string
  wedding: Wedding | null
  rooms?: FloorRoom[]
  guests: Guest[]
  tables: SeatTable[]
  chairs?: Chair[]
  arrivals: Arrival[]
  floorBlocks?: FloorBlock[]
  rundownItems?: RundownItem[]
  staff?: StaffMember[]
  changeRequests?: GuestChangeRequest[]
  auditLogs?: AuditLogEntry[]
}
