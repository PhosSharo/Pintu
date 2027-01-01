/** Aksi sekunder baris Tamu yang dikelompokkan di menu ⋯ (uji murni, tanpa DOM). */

export type TamuRowMoreActionId = 'print_qr' | 'download_qr' | 'edit' | 'delete'

export const TAMU_ROW_MORE_LABELS: Record<TamuRowMoreActionId, string> = {
  print_qr: 'Cetak QR',
  download_qr: 'Unduh QR',
  edit: 'Edit Tamu',
  delete: 'Hapus Tamu',
}

export function getTamuRowMoreActions(input: {
  canEditGuests: boolean
  hasInviteToken: boolean
}): TamuRowMoreActionId[] {
  if (!input.canEditGuests) return []
  const out: TamuRowMoreActionId[] = []
  if (input.hasInviteToken) {
    out.push('print_qr', 'download_qr')
  }
  out.push('edit', 'delete')
  return out
}