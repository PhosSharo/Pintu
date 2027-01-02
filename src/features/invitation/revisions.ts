/**
 * Utilitas murni & orkestrasi Riwayat Versi Undangan (`invitation_revisions`) untuk NERO Studio.
 *
 * - Mendukung simpanan otomatis (maksimal 15 versi terbaru per acara, dijaga oleh trigger DB).
 * - Menyematkan metadata `_studioTemplateId` secara non-destruktif agar pemulihan juga
 *   mengembalikan tema yang dipakai pada versi tersebut, sekaligus aman untuk snapshot lama.
 * - Menyediakan alur pemulihan 2-langkah yang aman:
 *   1. Simpan konfigurasi live saat ini dengan label `'Sebelum pemulihan'`.
 *   2. Pulihkan & terbitkan snapshot terpilih ke acara live.
 */
import type { InvitationConfig } from '../../data/types'
import { isValidTemplateId, type InvitationTemplateId } from './schema'

export const MAX_INVITATION_REVISIONS = 15
export const DEFAULT_REVISION_LABEL = 'Simpanan manual'
export const PRE_RESTORE_REVISION_LABEL = 'Sebelum pemulihan'

const SNAPSHOT_TEMPLATE_META_KEY = '_studioTemplateId'

export interface InvitationRevision {
  id: string
  eventId: string
  configSnapshot: InvitationConfig
  templateId: InvitationTemplateId | null
  label: string
  createdBy: string | null
  createdAt: string
}

const SHORT_MONTHS_ID = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'Mei',
  'Jun',
  'Jul',
  'Agu',
  'Sep',
  'Okt',
  'Nov',
  'Des',
] as const

/**
 * Memformat stempel waktu revisi bergaya Indonesia ringkas (mis. `19 Sep, 12.28`).
 * Deterministik lintas lingkungan browser/Node tanpa bergantung pada perbedaan ICU lokal.
 */
export function formatRevisionTimestamp(iso: string | null | undefined): string {
  if (!iso) return ''
  const date = new Date(iso)
  if (Number.isNaN(date.getTime())) return ''
  const day = date.getDate()
  const month = SHORT_MONTHS_ID[date.getMonth()] ?? ''
  const hours = String(date.getHours()).padStart(2, '0')
  const minutes = String(date.getMinutes()).padStart(2, '0')
  return `${day} ${month}, ${hours}.${minutes}`
}

/**
 * Serialisasi kanonis dengan pengurutan kunci objek agar perbandingan perubahan konfigurasi
 * tidak pernah terpengaruh urutan properti JSONB dari Postgres.
 */
export function canonicalizeJson(value: unknown): string {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value)
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`
  }
  const obj = value as Record<string, unknown>
  const keys = Object.keys(obj)
    .filter((k) => obj[k] !== undefined && k !== SNAPSHOT_TEMPLATE_META_KEY)
    .sort()
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(obj[k])}`).join(',')}}`
}

/**
 * Mengembalikan `true` hanya apabila template atau isi konfigurasi undangan benar-benar berubah,
 * mencegah penyimpanan snapshot duplikat pada `invitation_revisions`.
 */
export function hasInvitationConfigChanged(
  prev: { templateId: InvitationTemplateId; config: InvitationConfig },
  next: { templateId: InvitationTemplateId; config: InvitationConfig },
): boolean {
  if (prev.templateId !== next.templateId) return true
  return canonicalizeJson(prev.config) !== canonicalizeJson(next.config)
}

/** Menyusun payload JSONB snapshot untuk disimpan di `invitation_revisions.config_snapshot`. */
export function buildRevisionSnapshotPayload(
  templateId: InvitationTemplateId,
  config: InvitationConfig,
): InvitationConfig {
  return {
    ...stripRevisionSnapshotMeta(config),
    [SNAPSHOT_TEMPLATE_META_KEY]: templateId,
  }
}

/** Membaca ID template yang tersimpan di snapshot (atau jatuh aman ke `fallback`). */
export function extractTemplateFromSnapshot(
  snapshot: InvitationConfig | Record<string, unknown> | null | undefined,
  fallback: InvitationTemplateId,
): InvitationTemplateId {
  if (!snapshot || typeof snapshot !== 'object') return fallback
  const raw = (snapshot as Record<string, unknown>)[SNAPSHOT_TEMPLATE_META_KEY]
  return isValidTemplateId(raw) ? raw : fallback
}

/** Menghapus kunci metadata internal sebelum menulis ulang ke `events.invitation_config`. */
export function stripRevisionSnapshotMeta(
  snapshot: InvitationConfig | Record<string, unknown> | null | undefined,
): InvitationConfig {
  if (!snapshot || typeof snapshot !== 'object' || Array.isArray(snapshot)) {
    return {}
  }
  const clone: Record<string, unknown> = { ...snapshot }
  delete clone[SNAPSHOT_TEMPLATE_META_KEY]
  return clone as InvitationConfig
}

/** Memetakan satu baris mentah `public.invitation_revisions` ke `InvitationRevision`. */
export function mapInvitationRevisionRow(raw: Record<string, unknown>): InvitationRevision {
  const rawSnapshot =
    raw.config_snapshot &&
    typeof raw.config_snapshot === 'object' &&
    !Array.isArray(raw.config_snapshot)
      ? (raw.config_snapshot as InvitationConfig)
      : {}
  const rawTpl = (rawSnapshot as Record<string, unknown>)[SNAPSHOT_TEMPLATE_META_KEY]

  return {
    id: typeof raw.id === 'string' ? raw.id : '',
    eventId: typeof raw.event_id === 'string' ? raw.event_id : '',
    configSnapshot: rawSnapshot,
    templateId: isValidTemplateId(rawTpl) ? rawTpl : null,
    label:
      typeof raw.label === 'string' && raw.label.trim()
        ? raw.label.trim()
        : DEFAULT_REVISION_LABEL,
    createdBy:
      typeof raw.created_by === 'string' && raw.created_by.trim() ? raw.created_by.trim() : null,
    createdAt: typeof raw.created_at === 'string' ? raw.created_at : new Date().toISOString(),
  }
}

/** Memangkas daftar revisi di memori agar tetap maksimal 15 versi terbaru (selaras dengan trigger DB). */
export function prependRevisionCapped(
  existing: readonly InvitationRevision[],
  inserted: InvitationRevision,
  maxCount: number = MAX_INVITATION_REVISIONS,
): InvitationRevision[] {
  const deduped = existing.filter((item) => item.id !== inserted.id)
  return [inserted, ...deduped].slice(0, Math.max(1, maxCount))
}

export interface RestoreRevisionDeps {
  eventId: string
  currentLiveTemplateId: InvitationTemplateId
  currentLiveConfig: InvitationConfig
  targetRevision: InvitationRevision
  allowedTemplates?: readonly InvitationTemplateId[]
  createdBy?: string | null
  createSnapshot: (params: {
    eventId: string
    templateId: InvitationTemplateId
    config: InvitationConfig
    label: string
    createdBy?: string | null
  }) => Promise<{ ok: true; data: InvitationRevision } | { ok: false; message: string }>
  saveLive: (params: {
    eventId: string
    invitationTemplate: InvitationTemplateId
    invitationConfig: InvitationConfig
  }) => Promise<
    | {
        ok: true
        data: {
          invitationTemplate: InvitationTemplateId
          invitationConfig: InvitationConfig
          updatedAt: string
        }
      }
    | { ok: false; message: string }
  >
}

export type RestoreRevisionResult =
  | {
      ok: true
      restoredTemplateId: InvitationTemplateId
      restoredConfig: InvitationConfig
      preRestoreRevision: InvitationRevision | null
    }
  | { ok: false; message: string }

/**
 * Orkestrasi pemulihan revisi 1-klik:
 * 1. Simpan snapshot konfigurasi live saat ini dengan label `'Sebelum pemulihan'`.
 * 2. Pulihkan & simpan snapshot revisi terpilih ke server live.
 */
export async function executeRestoreInvitationRevision(
  deps: RestoreRevisionDeps,
): Promise<RestoreRevisionResult> {
  const candidateTemplate = extractTemplateFromSnapshot(
    deps.targetRevision.configSnapshot,
    deps.targetRevision.templateId ?? deps.currentLiveTemplateId,
  )
  const restoredTemplateId =
    deps.allowedTemplates &&
    deps.allowedTemplates.length > 0 &&
    !deps.allowedTemplates.includes(candidateTemplate)
      ? deps.currentLiveTemplateId
      : candidateTemplate

  const cleanTargetConfig = stripRevisionSnapshotMeta(deps.targetRevision.configSnapshot)

  // Langkah 1: Simpan konfigurasi live saat ini sebagai titik aman `'Sebelum pemulihan'`
  const backupRes = await deps.createSnapshot({
    eventId: deps.eventId,
    templateId: deps.currentLiveTemplateId,
    config: deps.currentLiveConfig,
    label: PRE_RESTORE_REVISION_LABEL,
    createdBy: deps.createdBy,
  })
  const preRestoreRevision = backupRes.ok ? backupRes.data : null

  // Langkah 2: Simpan & terbitkan snapshot yang dipulihkan
  const saveRes = await deps.saveLive({
    eventId: deps.eventId,
    invitationTemplate: restoredTemplateId,
    invitationConfig: cleanTargetConfig,
  })

  if (!saveRes.ok) {
    return { ok: false, message: saveRes.message }
  }

  return {
    ok: true,
    restoredTemplateId: saveRes.data.invitationTemplate,
    restoredConfig: saveRes.data.invitationConfig,
    preRestoreRevision,
  }
}
