/**
 * Mesin deteksi duplikat murni untuk antrean Pengajuan Merge Tamu dari Portal Pengantin.
 *
 * Memeriksa kecocokan baris masuk terhadap:
 * 1. Daftar tamu live acara (`existingGuests`):
 *    - Perubahan langsung (`targetGuestId` sudah menunjuk ke tamu live)
 *    - Nomor HP ternormalisasi sama persis (`628...`)
 *    - Nama ternormalisasi sama (abaikan gelar, tanda baca, spasi ganda, & huruf besar/kecil)
 * 2. Baris lain di dalam batch pengajuan yang sama (duplikat internal batch).
 */
import { normalizeIndonesianPhone } from './waInvite'
import { normalizeGuestSessionScope, type GuestSessionScope } from './guestSession'

export type GuestMergeRowAction = 'add' | 'update' | 'delete'

export interface GuestMergeDraftRow {
  clientRowId: string
  targetGuestId?: string | null
  action: GuestMergeRowAction
  name: string
  title: string
  pax: number
  category: string
  tier: string
  phoneWa: string
  sessionScope?: GuestSessionScope
}

export interface ExistingGuestMatchRef {
  id: string
  name: string
  title?: string | null
  peopleInvited: number
  category?: string | null
  tier?: string | null
  phoneWa?: string | null
  attendanceStatus?: 'hadir' | 'belum_hadir' | 'tidak_hadir'
  hasSeating?: boolean
}

export type DuplicateConflictKind =
  | 'new'
  | 'update_target'
  | 'delete_target'
  | 'delete_missing'
  | 'duplicate_phone'
  | 'duplicate_name'

export type MergeResolutionDecision = 'insert' | 'update' | 'delete' | 'skip'

export interface AnalyzedMergeRow {
  row: GuestMergeDraftRow
  conflictKind: DuplicateConflictKind
  /** Benar bila baris bentrok dengan tamu live atau baris sebelumnya dalam batch. */
  isDuplicate: boolean
  /** Sumber duplikasi: terhadap tamu live yang sudah ada, atau terhadap baris lain di batch. */
  duplicateSource: 'existing' | 'batch' | null
  matchedGuest: ExistingGuestMatchRef | null
  matchedBatchRowId: string | null
  /** Rekomendasi resolusi awal (dapat diubah Admin per baris sebelum merge). */
  defaultDecision: MergeResolutionDecision
}

export interface MergeResolutionItem {
  clientRowId: string
  decision: MergeResolutionDecision
  targetGuestId: string | null
  name: string
  title: string
  pax: number
  category: string
  tier: string
  phoneWa: string
  sessionScope?: GuestSessionScope
}

export interface MergeResolutionSummary {
  total: number
  insertCount: number
  updateCount: number
  deleteCount: number
  skipCount: number
  duplicateCount: number
}

const HONORIFIC_TOKENS = new Set([
  'bpk',
  'bapak',
  'ibu',
  'dr',
  'drg',
  'h',
  'hj',
  'sdr',
  'sdri',
  'saudara',
  'saudari',
  'drs',
  'dra',
  'ir',
  'prof',
  'kel',
  'keluarga',
  'tn',
  'ny',
  'nn',
  'mr',
  'mrs',
  'ms',
  'kh',
  'ust',
  'ustadz',
  'ustadzah',
])

/**
 * Menormalkan nama tamu untuk perbandingan duplikat:
 * - Hapus diakritik & ubah ke huruf kecil
 * - Buang tanda baca (titik, koma, garis miring, dsb.)
 * - Buang gelar umum (Bapak/Bpk/Ibu/Dr/H/Hj/Sdr/Sdri/Keluarga/dll.)
 * - Rapatkan spasi
 */
export function normalizeGuestNameForDuplicate(rawName: string): string {
  const folded = rawName
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')

  const tokens = folded
    .split(/\s+/)
    .filter((token) => token.length > 0 && !HONORIFIC_TOKENS.has(token))

  return tokens.join(' ')
}

/**
 * Menormalkan nomor HP tamu ke format kanonik `62...` untuk pencocokan duplikat exact.
 * Mengembalikan `null` jika kosong atau bukan nomor telepon yang valid.
 */
export function normalizeGuestPhoneForDuplicate(rawPhone: string | null | undefined): string | null {
  return normalizeIndonesianPhone(rawPhone)
}

/**
 * Menganalisis seluruh baris pengajuan merge terhadap daftar tamu live & duplikat internal batch.
 */
export function analyzeMergeBatchDuplicates(
  incomingRows: readonly GuestMergeDraftRow[],
  existingGuests: readonly ExistingGuestMatchRef[],
): AnalyzedMergeRow[] {
  const existingById = new Map<string, ExistingGuestMatchRef>()
  const existingByPhone = new Map<string, ExistingGuestMatchRef>()
  const existingByName = new Map<string, ExistingGuestMatchRef>()

  for (const guest of existingGuests) {
    existingById.set(guest.id, guest)
    const phone = normalizeGuestPhoneForDuplicate(guest.phoneWa)
    if (phone && !existingByPhone.has(phone)) {
      existingByPhone.set(phone, guest)
    }
    const nameKey = normalizeGuestNameForDuplicate(guest.name)
    if (nameKey && !existingByName.has(nameKey)) {
      existingByName.set(nameKey, guest)
    }
  }

  const seenBatchByPhone = new Map<string, string>()
  const seenBatchByName = new Map<string, string>()

  return incomingRows.map((row) => {
    const targetId = row.targetGuestId?.trim() || null
    const targetGuest = targetId ? (existingById.get(targetId) ?? null) : null
    const phone = normalizeGuestPhoneForDuplicate(row.phoneWa)
    const nameKey = normalizeGuestNameForDuplicate(row.name)

    // 0. Permintaan penghapusan tamu live (`action === 'delete'`):
    //    selalu ditinjau eksplisit oleh Admin WO sebelum dihapus permanen.
    if (row.action === 'delete') {
      if (targetGuest) {
        return {
          row,
          conflictKind: 'delete_target',
          isDuplicate: false,
          duplicateSource: null,
          matchedGuest: targetGuest,
          matchedBatchRowId: null,
          defaultDecision: 'delete',
        }
      }
      return {
        row,
        conflictKind: 'delete_missing',
        isDuplicate: false,
        duplicateSource: null,
        matchedGuest: null,
        matchedBatchRowId: null,
        defaultDecision: 'skip',
      }
    }

    // 1. Jika baris secara eksplisit mengubah tamu live (`action === 'update'` & target ada),
    //    periksa terlebih dahulu apakah nomor HP / nama barunya bentrok dengan TAMU LAIN.
    if (targetGuest) {
      const phoneConflict = phone ? existingByPhone.get(phone) : undefined
      if (phoneConflict && phoneConflict.id !== targetGuest.id) {
        return {
          row,
          conflictKind: 'duplicate_phone',
          isDuplicate: true,
          duplicateSource: 'existing',
          matchedGuest: phoneConflict,
          matchedBatchRowId: null,
          defaultDecision: 'update',
        }
      }

      if (phone) seenBatchByPhone.set(phone, row.clientRowId)
      if (nameKey) seenBatchByName.set(nameKey, row.clientRowId)

      return {
        row,
        conflictKind: 'update_target',
        isDuplicate: false,
        duplicateSource: null,
        matchedGuest: targetGuest,
        matchedBatchRowId: null,
        defaultDecision: 'update',
      }
    }

    // 2. Cek duplikat nomor HP terhadap tamu live.
    if (phone && existingByPhone.has(phone)) {
      const matched = existingByPhone.get(phone)!
      if (!seenBatchByPhone.has(phone)) seenBatchByPhone.set(phone, row.clientRowId)
      if (nameKey && !seenBatchByName.has(nameKey)) seenBatchByName.set(nameKey, row.clientRowId)
      return {
        row,
        conflictKind: 'duplicate_phone',
        isDuplicate: true,
        duplicateSource: 'existing',
        matchedGuest: matched,
        matchedBatchRowId: null,
        defaultDecision: 'update',
      }
    }

    // 3. Cek duplikat nama ternormalisasi terhadap tamu live.
    if (nameKey && existingByName.has(nameKey)) {
      const matched = existingByName.get(nameKey)!
      if (phone && !seenBatchByPhone.has(phone)) seenBatchByPhone.set(phone, row.clientRowId)
      if (!seenBatchByName.has(nameKey)) seenBatchByName.set(nameKey, row.clientRowId)
      return {
        row,
        conflictKind: 'duplicate_name',
        isDuplicate: true,
        duplicateSource: 'existing',
        matchedGuest: matched,
        matchedBatchRowId: null,
        defaultDecision: 'update',
      }
    }

    // 4. Cek duplikat nomor HP terhadap baris lebih awal di dalam batch yang sama.
    if (phone && seenBatchByPhone.has(phone)) {
      return {
        row,
        conflictKind: 'duplicate_phone',
        isDuplicate: true,
        duplicateSource: 'batch',
        matchedGuest: null,
        matchedBatchRowId: seenBatchByPhone.get(phone) ?? null,
        defaultDecision: 'skip',
      }
    }

    // 5. Cek duplikat nama ternormalisasi terhadap baris lebih awal di dalam batch yang sama.
    if (nameKey && seenBatchByName.has(nameKey)) {
      return {
        row,
        conflictKind: 'duplicate_name',
        isDuplicate: true,
        duplicateSource: 'batch',
        matchedGuest: null,
        matchedBatchRowId: seenBatchByName.get(nameKey) ?? null,
        defaultDecision: 'skip',
      }
    }

    if (phone) seenBatchByPhone.set(phone, row.clientRowId)
    if (nameKey) seenBatchByName.set(nameKey, row.clientRowId)

    return {
      row,
      conflictKind: 'new',
      isDuplicate: false,
      duplicateSource: null,
      matchedGuest: null,
      matchedBatchRowId: null,
      defaultDecision: 'insert',
    }
  })
}

/** Membangun peta resolusi awal dari hasil analisis duplikat. */
export function buildInitialResolutions(
  analyzed: readonly AnalyzedMergeRow[],
): Record<string, MergeResolutionDecision> {
  const out: Record<string, MergeResolutionDecision> = {}
  for (const item of analyzed) {
    out[item.row.clientRowId] = item.defaultDecision
  }
  return out
}

/** Aksi massal: lewati seluruh baris yang ditandai duplikat tanpa mengubah baris bersih. */
export function applySkipAllDuplicates(
  analyzed: readonly AnalyzedMergeRow[],
  current: Readonly<Record<string, MergeResolutionDecision>>,
): Record<string, MergeResolutionDecision> {
  const next: Record<string, MergeResolutionDecision> = { ...current }
  for (const item of analyzed) {
    if (item.isDuplicate) {
      next[item.row.clientRowId] = 'skip'
    }
  }
  return next
}

/** Menghitung ringkasan hasil merge sesuai keputusan Admin per baris. */
export function summarizeMergeResolutions(
  analyzed: readonly AnalyzedMergeRow[],
  decisions: Readonly<Record<string, MergeResolutionDecision>>,
): MergeResolutionSummary {
  let insertCount = 0
  let updateCount = 0
  let deleteCount = 0
  let skipCount = 0
  let duplicateCount = 0

  for (const item of analyzed) {
    if (item.isDuplicate) duplicateCount += 1
    const decision = decisions[item.row.clientRowId] ?? item.defaultDecision
    if (decision === 'skip') {
      skipCount += 1
    } else if (decision === 'delete') {
      if (item.matchedGuest || item.row.targetGuestId) {
        deleteCount += 1
      } else {
        skipCount += 1
      }
    } else if (decision === 'update' && (item.matchedGuest || item.row.targetGuestId)) {
      updateCount += 1
    } else if (decision === 'update') {
      // Tidak ada tamu target untuk diperbarui (mis. duplikat internal batch) -> jatuhkan ke lewati.
      skipCount += 1
    } else {
      insertCount += 1
    }
  }

  return {
    total: analyzed.length,
    insertCount,
    updateCount,
    deleteCount,
    skipCount,
    duplicateCount,
  }
}

/** Mengonversi hasil tinjauan Admin menjadi payload JSONB siap kirim ke `apply_guest_merge_request`. */
export function buildMergeResolutionPayload(
  analyzed: readonly AnalyzedMergeRow[],
  decisions: Readonly<Record<string, MergeResolutionDecision>>,
): MergeResolutionItem[] {
  return analyzed.map((item) => {
    const rawDecision = decisions[item.row.clientRowId] ?? item.defaultDecision
    const resolvedTarget = item.matchedGuest?.id ?? item.row.targetGuestId ?? null
    const decision: MergeResolutionDecision =
      (rawDecision === 'update' || rawDecision === 'delete') && !resolvedTarget
        ? 'skip'
        : rawDecision

    return {
      clientRowId: item.row.clientRowId,
      decision,
      targetGuestId: decision === 'update' || decision === 'delete' ? resolvedTarget : null,
      name: item.row.name.trim(),
      title: item.row.title.trim(),
      pax: Math.max(1, Math.min(999, Math.round(item.row.pax) || 1)),
      category: item.row.category.trim(),
      tier: item.row.tier.trim(),
      phoneWa: item.row.phoneWa.trim(),
      ...(item.row.sessionScope !== undefined
        ? { sessionScope: normalizeGuestSessionScope(item.row.sessionScope) }
        : {}),
    }
  })
}
