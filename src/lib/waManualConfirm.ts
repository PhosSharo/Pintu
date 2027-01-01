/**
 * Mesin status murni untuk alur konfirmasi pengiriman WhatsApp manual (`wa.me`):
 * - Mengeklik tombol WhatsApp manual TIDAK langsung menandai tamu sebagai `Terkirim WA`
 *   (mencegah status palsu saat salah klik atau batal kirim di aplikasi WhatsApp).
 * - Hanya tamu yang belum berstatus terkirim WA yang memicu bilah konfirmasi non-blokir.
 * - Jika operator mengeklik tamu lain saat satu konfirmasi tertunda, target langsung
 *   diperbarui ke tamu terbaru (tanpa menumpuk bilah/toast).
 * - Log otomatis Official Meta WA Blast (`sent_blast`) tetap otomatis dan tidak ditimpa.
 */
import type { WaInviteStatus } from '../data/types'
import { isWaInviteSent } from './waInvite'

export interface PendingWaConfirm {
  guestId: string
  guestName: string
  openedAt: number
}

export interface WaManualGuestLike {
  id: string
  name: string
  waInviteStatus?: WaInviteStatus | null
  waSentAt?: string | null
}

/** True jika status terkirim WA berasal dari penandaan manual (bukan log resmi WA Blast). */
export function isManualWaSent(guest: {
  waInviteStatus?: WaInviteStatus | null
  waSentAt?: string | null
}): boolean {
  if (guest.waInviteStatus === 'sent_blast') return false
  return guest.waInviteStatus === 'sent_manual' || Boolean(guest.waSentAt)
}

/**
 * Transisi state saat operator mengeklik tautan `wa.me/...`:
 * - Belum terkirim -> set `pendingWaConfirm` ke tamu ini (mengganti pending sebelumnya).
 * - Sudah terkirim -> biarkan chat lanjutan terbuka tanpa memunculkan prompt konfirmasi ulang.
 */
export function handleManualWaClickTransition(
  prev: PendingWaConfirm | null,
  guest: WaManualGuestLike,
  now: number = Date.now(),
): PendingWaConfirm | null {
  if (isWaInviteSent(guest)) {
    return prev?.guestId === guest.id ? null : prev
  }
  return {
    guestId: guest.id,
    guestName: guest.name,
    openedAt: now,
  }
}

/** Transisi saat operator menekan `Ya, Terkirim` (dari bilah mengambang atau pil di kartu). */
export function confirmPendingWa(
  pending: PendingWaConfirm | null,
  targetGuestId?: string,
): { nextPending: PendingWaConfirm | null; guestIdToMark: string | null } {
  if (targetGuestId) {
    return {
      nextPending: pending?.guestId === targetGuestId ? null : pending,
      guestIdToMark: targetGuestId,
    }
  }
  if (!pending) return { nextPending: null, guestIdToMark: null }
  return { nextPending: null, guestIdToMark: pending.guestId }
}

/** Transisi saat operator menekan `Belum`, `×`, atau `Escape` (tetap belum terkirim). */
export function dismissPendingWa(
  pending: PendingWaConfirm | null,
  targetGuestId?: string,
): PendingWaConfirm | null {
  if (!pending) return null
  if (targetGuestId && pending.guestId !== targetGuestId) return pending
  return null
}

/** Membersihkan `pendingWaConfirm` bila tamu sudah terhapus atau statusnya sudah terkirim. */
export function reconcilePendingWa(
  pending: PendingWaConfirm | null,
  guests: readonly Pick<WaManualGuestLike, 'id' | 'waInviteStatus' | 'waSentAt'>[],
): PendingWaConfirm | null {
  if (!pending) return null
  const match = guests.find((g) => g.id === pending.guestId)
  if (!match || isWaInviteSent(match)) return null
  return pending
}

/**
 * Helper murni untuk memodelkan pembaruan status WA manual (`mark` / `unmark`)
 * agar konsisten antara state lokal, filter `Status WA`, dan kolom `WA` Daftar Tamu Admin.
 */
export function applyManualWaStatusPatch<
  T extends { waInviteStatus: WaInviteStatus; waSentAt: string | null },
>(guest: T, nextSent: boolean, nowIso: string = new Date().toISOString()): T {
  if (nextSent) {
    return {
      ...guest,
      waInviteStatus: 'sent_manual',
      waSentAt: nowIso,
    }
  }
  return {
    ...guest,
    waInviteStatus: 'unsent',
    waSentAt: null,
  }
}
