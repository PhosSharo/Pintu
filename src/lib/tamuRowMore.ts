/** Aksi sekunder baris/kartu Tamu yang dikelompokkan di menu ⋯ (uji murni, tanpa DOM). */
import type { WaInviteStatus } from '../data/types'
import { isWaInviteSent } from './waInvite'
import { isManualWaSent } from './waManualConfirm'

export type TamuRowMoreActionId =
  | 'print_qr'
  | 'download_qr'
  | 'wa_mark_sent'
  | 'wa_unmark_sent'
  | 'edit'
  | 'delete'

export const TAMU_ROW_MORE_LABELS: Record<TamuRowMoreActionId, string> = {
  print_qr: 'Cetak QR',
  download_qr: 'Unduh QR',
  wa_mark_sent: 'Tandai Terkirim WA',
  wa_unmark_sent: 'Batalkan Status WA',
  edit: 'Edit Tamu',
  delete: 'Hapus Tamu',
}

export function getTamuRowMoreActions(input: {
  canEditGuests: boolean
  hasInviteToken: boolean
  waInviteStatus?: WaInviteStatus | null
  waSentAt?: string | null
}): TamuRowMoreActionId[] {
  if (!input.canEditGuests) return []
  const out: TamuRowMoreActionId[] = []
  if (input.hasInviteToken) {
    out.push('print_qr', 'download_qr')
  }
  const sent = isWaInviteSent({
    waInviteStatus: input.waInviteStatus,
    waSentAt: input.waSentAt,
  })
  if (!sent) {
    out.push('wa_mark_sent')
  } else if (
    isManualWaSent({
      waInviteStatus: input.waInviteStatus,
      waSentAt: input.waSentAt,
    })
  ) {
    out.push('wa_unmark_sent')
  }
  out.push('edit', 'delete')
  return out
}
