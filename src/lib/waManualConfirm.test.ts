import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { TamuHeader } from '../screens/Guests'
import WaReturnConfirmBar from '../components/WaReturnConfirmBar'
import type { WaInviteStatus } from '../data/types'
import { isWaInviteSent, matchesWaStatusFilter, resolveWaStatusDisplay } from './waInvite'
import {
  applyManualWaStatusPatch,
  confirmPendingWa,
  dismissPendingWa,
  handleManualWaClickTransition,
  isManualWaSent,
  reconcilePendingWa,
} from './waManualConfirm'

interface SampleGuest {
  id: string
  name: string
  waInviteStatus: WaInviteStatus
  waSentAt: string | null
}

function makeGuest(overrides: Partial<SampleGuest> & { id: string; name: string }): SampleGuest {
  return {
    waInviteStatus: 'unsent',
    waSentAt: null,
    ...overrides,
  }
}

describe('TamuHeader (tanpa tombol Duduk yatim)', () => {
  it('tidak lagi merender tombol toggle Duduk di header Tamu dan tetap menampilkan aksi impor/tambah', () => {
    const html = renderToStaticMarkup(
      createElement(TamuHeader, {
        filteredCount: 12,
        totalCount: 20,
        peopleCount: 34,
        canEditGuests: true,
        onOpenImport: () => {},
        onOpenNewGuest: () => {},
      }),
    )

    expect(html).toContain('Tamu')
    expect(html).toContain('Impor Excel / CSV')
    expect(html).toContain('Tambah tamu')
    expect(html).not.toContain('Duduk')
    expect(html).not.toContain('Pelacakan status duduk')
    expect(html).not.toContain('role="switch"')
  })
})

describe('Alur Konfirmasi Pengiriman WhatsApp Manual (non-blokir & tanpa auto-mark palsu)', () => {
  it('mengeklik WA manual tidak langsung menandai terkirim, melainkan mengatur pending konfirmasi; Ya menandai terkirim dan Belum membiarkan tetap belum dikirim', () => {
    let guest = makeGuest({ id: 'g-1', name: 'Bpk. Hendra Wijaya' })

    // 1. Klik tombol WhatsApp -> hanya set pending, status tamu tetap unsent
    const pending = handleManualWaClickTransition(null, guest, 1_000)
    expect(pending).toEqual({
      guestId: 'g-1',
      guestName: 'Bpk. Hendra Wijaya',
      openedAt: 1_000,
    })
    expect(isWaInviteSent(guest)).toBe(false)
    expect(matchesWaStatusFilter(guest, 'unsent')).toBe(true)

    // Render bilah konfirmasi non-blokir dengan teks & tombol tepat
    const barHtml = renderToStaticMarkup(
      createElement(WaReturnConfirmBar, {
        pending,
        onConfirm: () => {},
        onDismiss: () => {},
      }),
    )
    expect(barHtml).toContain('Sudah kirim undangan WA ke')
    expect(barHtml).toContain('Bpk. Hendra Wijaya')
    expect(barHtml).toContain('Ya, Terkirim')
    expect(barHtml).toContain('Belum')

    // 2. Tekan "Belum" -> menutup pending tanpa menandai tamu terkirim
    const afterDismiss = dismissPendingWa(pending)
    expect(afterDismiss).toBeNull()
    expect(isWaInviteSent(guest)).toBe(false)

    // 3. Buka lagi lalu tekan "Ya, Terkirim" -> menandai terkirim & membersihkan pending
    const pendingAgain = handleManualWaClickTransition(null, guest, 2_000)
    const confirmed = confirmPendingWa(pendingAgain)
    expect(confirmed).toEqual({ nextPending: null, guestIdToMark: 'g-1' })

    guest = applyManualWaStatusPatch(guest, true, '2026-12-28T10:15:00.000Z')
    expect(isWaInviteSent(guest)).toBe(true)
    expect(isManualWaSent(guest)).toBe(true)
    expect(matchesWaStatusFilter(guest, 'sent')).toBe(true)
    expect(resolveWaStatusDisplay(guest).isSent).toBe(true)
  })

  it('mengganti target pending ke tamu terbaru tanpa menumpuk, dan tidak memunculkan prompt ulang untuk tamu yang sudah terkirim', () => {
    const g1 = makeGuest({ id: 'g-1', name: 'Andi Pratama' })
    const g2 = makeGuest({ id: 'g-2', name: 'Dewi Lestari' })
    const gSent = makeGuest({
      id: 'g-3',
      name: 'Rina Kusuma',
      waInviteStatus: 'sent_manual',
      waSentAt: '2026-12-28T08:00:00.000Z',
    })

    const p1 = handleManualWaClickTransition(null, g1, 1_000)
    expect(p1?.guestId).toBe('g-1')

    // Klik tamu lain mengganti target pending ke tamu terbaru
    const p2 = handleManualWaClickTransition(p1, g2, 2_000)
    expect(p2?.guestId).toBe('g-2')
    expect(p2?.guestName).toBe('Dewi Lestari')

    // Klik tamu yang sudah Terkirim WA tidak memicu konfirmasi ulang
    const afterSentClick = handleManualWaClickTransition(null, gSent, 3_000)
    expect(afterSentClick).toBeNull()

    // Reconcile membersihkan pending begitu tamu sudah berubah jadi terkirim
    const reconciled = reconcilePendingWa(p2, [
      g1,
      { ...g2, waInviteStatus: 'sent_manual', waSentAt: '2026-12-28T10:30:00.000Z' },
    ])
    expect(reconciled).toBeNull()
  })

  it('toggle manual Tandai Terkirim WA & Batalkan Status WA menyelaraskan filter Status WA dan tampilan Daftar Tamu', () => {
    let guest = makeGuest({ id: 'g-10', name: 'Siti Rahmawati' })
    expect(matchesWaStatusFilter(guest, 'unsent')).toBe(true)
    expect(resolveWaStatusDisplay(guest).label).toBe('—')

    // Tandai Terkirim WA secara manual
    guest = applyManualWaStatusPatch(guest, true, '2026-12-28T11:00:00.000Z')
    expect(guest.waInviteStatus).toBe('sent_manual')
    expect(guest.waSentAt).toBe('2026-12-28T11:00:00.000Z')
    expect(matchesWaStatusFilter(guest, 'sent')).toBe(true)
    expect(matchesWaStatusFilter(guest, 'unsent')).toBe(false)
    expect(resolveWaStatusDisplay(guest).label).toBe('Terkirim')

    // Batalkan Status WA secara manual -> kembali ke unsent & hapus timestamp
    guest = applyManualWaStatusPatch(guest, false)
    expect(guest.waInviteStatus).toBe('unsent')
    expect(guest.waSentAt).toBeNull()
    expect(matchesWaStatusFilter(guest, 'unsent')).toBe(true)
    expect(matchesWaStatusFilter(guest, 'sent')).toBe(false)
    expect(resolveWaStatusDisplay(guest).label).toBe('—')

    // Log otomatis Official Meta WA Blast tidak dianggap manual
    const blastGuest = makeGuest({
      id: 'g-11',
      name: 'Budi Santoso',
      waInviteStatus: 'sent_blast',
      waSentAt: '2026-12-28T11:05:00.000Z',
    })
    expect(isWaInviteSent(blastGuest)).toBe(true)
    expect(isManualWaSent(blastGuest)).toBe(false)
  })
})
