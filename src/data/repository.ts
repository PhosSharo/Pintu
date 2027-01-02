/**
 * Nama ekspor tunggal `../data/repository` untuk layar.
 *
 * UI tidak pernah menyentuh Supabase, TanStack Query, atau tipe mentah database:
 * semuanya lewat hook baca di `hooks.ts`, tindakan di `actions.ts`, dan tipe di
 * `types.ts`. Peran tetap ditegakkan database; helper di sini hanya untuk UI.
 */
export type * from './types'

export {
  useEvent,
  useEventId,
  useEventSnapshot,
  useCategories,
  useTiers,
  useDefaultTierId,
  useRooms,
  useTables,
  useChairs,
  useGuests,
  useArrivals,
  useFloorBlocks,
  useRundownItems,
  useStaff,
  useStaffCounts,
  useAuditLogs,
  useMediaRetentionPolicy,
  sortRundownItems,
} from './hooks'

export {
  checkIn,
  undoCheckIn,
  adjustArrivalPax,
  setGuestAttendance,
  seatGuestAtTable,
  seatGuestAtLooseChairs,
  seatGuestOnChair,
  moveGuestSeat,
  unseatGuest,
  setSeatedTracking,
  markChairSeated,
  markAllArrivedGuestsSeated,
  releaseChairSeat,
  createWalkIn,
  saveGuestRecord,
} from './actions'

export {
  addChairToTable,
  addFloorBlock,
  addFloorRoom,
  applyCanvasGeometryPatch,
  assignGuest,
  assignGuestToChair,
  assignGuestToChairSlot,
  assignGuestToLooseChairs,
  attachChairsToTable,
  autoArrangeTables,
  autoLayoutTableChairs,
  bulkAddSeatingElements,
  captureCanvasSnapshot,
  captureCanvasSnapshotSync,
  createBulkChairRowsOnFloor,
  createBulkTablesOnFloor,
  deleteChair,
  deleteFloorBlock,
  deleteFloorRoom,
  deleteTable,
  detachChairsFromTable,
  moveOrSwapGuestChair,
  moveSingleGuestSeat,
  planTableChairsLayout,
  releaseAllGuestChairs,
  renameFloorRoom,
  restoreCanvasSnapshot,
  saveTable,
  setElementsLocked,
  setFloorplanSnapshot,
  updateChairSeatCount,
  updateFloorBlock,
  updateTableShape,
} from './floorplan'

export type {
  AddChairToTableInput,
  CreateBulkChairRowsInput,
  CreateBulkChairRowsResult,
  CreateBulkTablesInput,
  CreateBulkTablesResult,
  TableChairSpec,
  TableChairsLayoutPlan,
} from './floorplan'

export {
  addCategory,
  addTier,
  addRoom,
  addBlock,
  addStaffMember,
  applyGeometry,
  createEvent,
  createTable,
  createTablesBatch,
  createChairs,
  deleteBlock,
  deleteCategory,
  deleteTier,
  deleteChairs as deleteGuestBatch,
  deleteAllGuests,
  deleteGuest,
  deleteRoom,
  deleteRundownItem,
  reassignCategoryGuests,
  reassignTierGuests,
  removeStaffMember,
  renameRoom,
  reorderCategories,
  reorderTiers,
  reorderRundownItems,
  resetRundownStatuses,
  resetStaffPin,
  saveGuest,
  saveRundownItem,
  setRundownStatus,
  updateBlock,
  updateCategory,
  updateTier,
  updateChair,
  updateChairsBulk,
  updateEvent,
  updateStaffMember,
  updateTable,
  writeAudit,
  markWaSent,
  unmarkWaSent,
  bulkUpdateGuestsSessionScope,
  updateGuestGift,
} from './mutations'

export { fetchPublicInvitation, submitPublicRsvp } from './public-invitation'
export type {
  PublicInvitationData,
  PublicInvitationGuest,
  PublicInvitationResult,
  PublicRsvpDecision,
  SubmitPublicRsvpInput,
  SubmitPublicRsvpResult,
} from './public-invitation'

export type { ActionResult, SeatEntry, GeometryPatch, GuestCheckInResult } from './mutations'
export type { EventSnapshot } from './queries'
export type { SeatOutcome, CheckInOutcome, EventContext, SeatingSnapshot } from './actions'
export type {
  BulkFloorAddSpec,
  BulkFloorAddResult,
  CanvasSnapshot,
  CanvasGeometryPatch,
  SaveTableInput,
  AddBlockInput,
} from './floorplan'
export type { ParsedCsv, ImportRow } from '../lib/csvImport'
export type { SlotChoice } from './seating'

/** Pilihan warna kategori terkurasi; merah tidak tersedia kecuali untuk tidak hadir. */
export const CATEGORY_PALETTE = [
  { value: '#2F6F55', label: 'Hijau Hutan' },
  { value: '#1F5E8C', label: 'Biru Samudra' },
  { value: '#6B4E9B', label: 'Ungu Tua' },
  { value: '#0F766E', label: 'Teal' },
  { value: '#7C3AED', label: 'Violet' },
  { value: '#A16207', label: 'Emas' },
  { value: '#334155', label: 'Abu Arang' },
  { value: '#4C6B2F', label: 'Zaitun' },
] as const

export const CATEGORY_COLORS = CATEGORY_PALETTE.map((c) => c.value)

export const EVENT_TYPE_PRESETS = {
  pernikahan: {
    label: 'Pernikahan',
    hint: 'Kategori awal Pihak Wanita & Pihak Pria, plus fasilitas Pelaminan.',
  },
  acara_umum: { label: 'Acara Umum', hint: 'Kategori awal Tamu Undangan tanpa fasilitas khusus.' },
} as const
