/**
 * Helper undangan WhatsApp: normalisasi nomor HP Indonesia, template pesan per acara,
 * penggantian placeholder, dan pembentukan tautan `https://wa.me/...` yang aman.
 */
import type { GuestSessionScope, WaInviteStatus } from '../data/types'
import { formatGuestSessionWaLabel, normalizeGuestSessionScope } from './guestSession'
import { buildGuestInvitationUrl, buildGuestQrUrl } from './invitationUrl'

export const DEFAULT_WA_INVITE_TEMPLATE = [
  'Assalamualaikum [nama tamu],',
  '',
  'Dengan hormat, kami mengundang Bapak/Ibu/Saudara/i untuk menghadiri acara [nama acara].',
  'Berikut tautan undangan digital Anda:',
  '[link undangan]',
  '',
  'Untuk mempercepat registrasi saat Hari-H, silakan simpan atau unduh kode QR kehadiran Anda di tautan berikut:',
  '[link qr]',
  '',
  'Terima kasih atas perhatian dan kehadirannya.',
].join('\n')

export interface WaPlaceholderMeta {
  token: string
  label: string
}

export const WA_INVITE_PLACEHOLDERS: readonly WaPlaceholderMeta[] = [
  { token: '[nama tamu]', label: 'Nama Tamu' },
  { token: '[nama acara]', label: 'Nama Acara' },
  { token: '[sesi]', label: 'Sesi' },
  { token: '[link undangan]', label: 'Link Undangan' },
  { token: '[link qr]', label: 'Link QR' },
  { token: '[meja]', label: 'Meja' },
]

export interface WaInviteGuestInput {
  title?: string | null
  name: string
  inviteToken?: string | null
  tableName?: string | null
  sessionScope?: GuestSessionScope | null
}

export interface WaInviteEventInput {
  name: string
  slug?: string | null
  portalSlug?: string | null
}

export const SAMPLE_WA_PREVIEW_GUEST: WaInviteGuestInput = {
  title: 'Bapak',
  name: 'Andi Pratama',
  inviteToken: 'qrcontoh8',
  tableName: 'Meja VIP 1',
}

/** Format nama tamu lengkap beserta gelar bila tersedia. */
export function formatWaGuestName(guest: Pick<WaInviteGuestInput, 'title' | 'name'>): string {
  const title = (guest.title ?? '').trim()
  const name = (guest.name ?? '').trim()
  const combined = [title, name].filter(Boolean).join(' ')
  return combined || 'Tamu Undangan'
}

/**
 * Normalisasi nomor HP/WA Indonesia ke format digit `62...` untuk `https://wa.me/`.
 * Menerima format seperti `0812-3456-7890`, `+62 812 3456 7890`, `+62 0812...`,
 * `62812...`, maupun `81234567890`. Mengembalikan `null` jika kosong atau tidak valid.
 */
export function normalizeIndonesianPhone(raw: string | null | undefined): string | null {
  if (!raw) return null
  let digits = raw.replace(/\D/g, '')
  if (digits.length < 9 || digits.length > 16) return null

  if (digits.startsWith('0062')) {
    digits = digits.slice(2)
  }
  if (digits.startsWith('620')) {
    digits = `62${digits.slice(3)}`
  } else if (digits.startsWith('0')) {
    digits = `62${digits.slice(1)}`
  } else if (digits.startsWith('8')) {
    digits = `62${digits}`
  }

  if (digits.length < 10 || digits.length > 15) return null
  return digits
}

function cleanOrigin(origin?: string): string {
  if (typeof origin === 'string') return origin.trim().replace(/\/+$/, '')
  if (typeof location !== 'undefined' && location.origin) return location.origin.replace(/\/+$/, '')
  return ''
}

export function buildPublicInvitationUrl(
  inviteToken: string | null | undefined,
  origin?: string,
  options?: {
    eventSlug?: string | null
    guestName?: string | null
    publicRootDomain?: string | null
  },
): string {
  const token = (inviteToken ?? '').trim()
  if (!token) return `${cleanOrigin(origin)}/i/`
  return buildGuestInvitationUrl({
    token,
    eventSlug: options?.eventSlug ?? null,
    guestName: options?.guestName ?? null,
    origin,
    publicRootDomain: options?.publicRootDomain,
  })
}

export function buildPublicQrUrl(
  inviteToken: string | null | undefined,
  origin?: string,
  options?: {
    eventSlug?: string | null
    publicRootDomain?: string | null
  },
): string {
  const token = (inviteToken ?? '').trim()
  if (!token) return `${cleanOrigin(origin)}/i/?qr=1`
  return buildGuestQrUrl({
    token,
    eventSlug: options?.eventSlug ?? null,
    origin,
    publicRootDomain: options?.publicRootDomain,
  })
}

/**
 * Susun teks pesan undangan WhatsApp dari template acara.
 * Placeholder tidak peka huruf besar/kecil dan toleran spasi/garis bawah:
 * `[nama tamu]`, `[nama acara]`, `[sesi]`, `[link undangan]` / `[link]`, `[link qr]`, `[meja]`.
 *
 * Untuk tamu sesi tunggal (`akad` atau `resepsi`), frasa hardcoded `"Akad & Resepsi"` /
 * `"Akad dan Resepsi"` pada template kustom juga diselaraskan otomatis ke sesi tamu.
 */
export function renderWaInviteMessage(
  template: string | null | undefined,
  guest: WaInviteGuestInput,
  event: WaInviteEventInput,
  origin?: string,
  publicRootDomain?: string | null,
): string {
  const source = template && template.trim().length > 0 ? template : DEFAULT_WA_INVITE_TEMPLATE
  const guestName = formatWaGuestName(guest)
  const eventName = (event.name ?? '').trim() || 'Acara'
  const eventSlug = (event.slug ?? event.portalSlug ?? '').trim() || null
  const inviteUrl = buildPublicInvitationUrl(guest.inviteToken, origin, {
    eventSlug,
    guestName: guest.name || guestName,
    publicRootDomain,
  })
  const qrUrl = buildPublicQrUrl(guest.inviteToken, origin, {
    eventSlug,
    publicRootDomain,
  })
  const tableName = (guest.tableName ?? '').trim() || '-'
  const resolvedScope = normalizeGuestSessionScope(guest.sessionScope)
  const sessionLabel = formatGuestSessionWaLabel(resolvedScope)

  let rendered = source
    .replace(/\[\s*nama[\s_]+tamu\s*\]/gi, () => guestName)
    .replace(/\[\s*nama[\s_]+acara\s*\]/gi, () => eventName)
    .replace(/\[\s*sesi\s*\]/gi, () => sessionLabel)
    .replace(/\[\s*link[\s_]+qr\s*\]/gi, () => qrUrl)
    .replace(/\[\s*link(?:[\s_]+undangan)?\s*\]/gi, () => inviteUrl)
    .replace(/\[\s*meja\s*\]/gi, () => tableName)

  if (resolvedScope === 'akad' || resolvedScope === 'resepsi') {
    rendered = rendered.replace(/\bakad(?:\s+nikah)?\s*(?:&|dan)\s*resepsi\b/gi, () => sessionLabel)
  }

  return rendered
}

/**
 * Bangun tautan `https://wa.me/...` secara sinkron.
 * Bila nomor HP kosong atau tidak valid, arahkan ke `https://wa.me/?text=...`
 * agar pemilih kontak WhatsApp langsung terbuka dengan pesan siap kirim.
 */
export function buildWhatsAppInviteUrl(
  phoneRaw: string | null | undefined,
  message: string,
): { url: string; phone: string | null } {
  const phone = normalizeIndonesianPhone(phoneRaw)
  const encoded = encodeURIComponent(message)
  return {
    phone,
    url: phone ? `https://wa.me/${phone}?text=${encoded}` : `https://wa.me/?text=${encoded}`,
  }
}

export type WaStatusFilter = 'all' | 'unsent' | 'sent' | 'failed'

export type WaDeliveryLogStatus = 'queued' | 'sent' | 'delivered' | 'read' | 'failed'

export type WaDisplayKind =
  | 'unsent'
  | 'queued'
  | 'sent_manual'
  | 'sent_blast'
  | 'delivered'
  | 'read'
  | 'failed'

export type WaDisplayTone = 'muted' | 'sent' | 'read' | 'queued' | 'failed'

export interface WaStatusDisplay {
  kind: WaDisplayKind
  label: string
  shortTitle: string
  timestampLabel: string | null
  tone: WaDisplayTone
  isSent: boolean
}

export interface WaStatusDisplayInput {
  waInviteStatus?: WaInviteStatus | null
  waSentAt?: string | null
  /** Status pengiriman resmi opsional dari log blast WA (jika tersedia). */
  blastLogStatus?: WaDeliveryLogStatus | null
  blastLogAt?: string | null
}

/**
 * Format ringkas waktu kirim WA untuk sel spreadsheet (`tabular-nums`), mis. `12 Jul · 09:41`.
 * Aman terhadap nilai kosong atau tanggal rusak (mengembalikan `null`).
 */
export function formatWaSentTimestamp(iso: string | null | undefined): string | null {
  if (!iso) return null
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return null
  const datePart = d.toLocaleDateString('id-ID', { day: 'numeric', month: 'short' })
  const hh = String(d.getHours()).padStart(2, '0')
  const mm = String(d.getMinutes()).padStart(2, '0')
  return `${datePart} · ${hh}:${mm}`
}

/**
 * Menentukan tampilan status WhatsApp berbasis data nyata tamu/log WA:
 * - Belum ada riwayat -> dash halus (`—`)
 * - Manual terkirim / legacy `waSentAt` -> `Terkirim` (+ stempel waktu ringkas)
 * - Log WA Blast (bila tersedia) -> `Antre`, `Terkirim`, `Diterima`, `Dibaca`, atau `Gagal`
 */
export function resolveWaStatusDisplay(input: WaStatusDisplayInput): WaStatusDisplay {
  const effectiveAt = input.blastLogAt ?? input.waSentAt ?? null
  const timestampLabel = formatWaSentTimestamp(effectiveAt)
  const suffix = timestampLabel ? ` · ${timestampLabel}` : ''

  if (input.blastLogStatus) {
    switch (input.blastLogStatus) {
      case 'read':
        return {
          kind: 'read',
          label: 'Dibaca',
          shortTitle: `Undangan WA dibaca${suffix}`,
          timestampLabel,
          tone: 'read',
          isSent: true,
        }
      case 'delivered':
        return {
          kind: 'delivered',
          label: 'Diterima',
          shortTitle: `Undangan WA diterima${suffix}`,
          timestampLabel,
          tone: 'sent',
          isSent: true,
        }
      case 'sent':
        return {
          kind: 'sent_blast',
          label: 'Terkirim',
          shortTitle: `Undangan WA terkirim${suffix}`,
          timestampLabel,
          tone: 'sent',
          isSent: true,
        }
      case 'queued':
        return {
          kind: 'queued',
          label: 'Antre',
          shortTitle: `Dalam antrean kirim WA${suffix}`,
          timestampLabel,
          tone: 'queued',
          isSent: false,
        }
      case 'failed':
        return {
          kind: 'failed',
          label: 'Gagal',
          shortTitle: `Pengiriman WA gagal${suffix}`,
          timestampLabel,
          tone: 'failed',
          isSent: false,
        }
    }
  }

  if (input.waInviteStatus === 'sent_blast') {
    return {
      kind: 'sent_blast',
      label: 'Terkirim',
      shortTitle: `Terkirim via WA Blast${suffix}`,
      timestampLabel,
      tone: 'sent',
      isSent: true,
    }
  }

  if (input.waInviteStatus === 'sent_manual' || Boolean(input.waSentAt)) {
    return {
      kind: 'sent_manual',
      label: 'Terkirim',
      shortTitle: `Terkirim WA manual${suffix}`,
      timestampLabel,
      tone: 'sent',
      isSent: true,
    }
  }

  if (input.waInviteStatus === 'queued') {
    return {
      kind: 'queued',
      label: 'Antre',
      shortTitle: 'Dalam antrean kirim WA',
      timestampLabel: null,
      tone: 'queued',
      isSent: false,
    }
  }

  if (input.waInviteStatus === 'failed') {
    return {
      kind: 'failed',
      label: 'Gagal',
      shortTitle: 'Pengiriman WA gagal',
      timestampLabel: null,
      tone: 'failed',
      isSent: false,
    }
  }

  return {
    kind: 'unsent',
    label: '—',
    shortTitle: 'Belum dikirim WA',
    timestampLabel: null,
    tone: 'muted',
    isSent: false,
  }
}

export function isWaInviteSent(
  guest: { waInviteStatus?: WaInviteStatus | null; waSentAt?: string | null },
): boolean {
  return (
    guest.waInviteStatus === 'sent_manual' ||
    guest.waInviteStatus === 'sent_blast' ||
    Boolean(guest.waSentAt)
  )
}

/**
 * Predikat filter Status WA untuk layar Tamu & Daftar Tamu Admin:
 * - 'all'    -> semua tamu
 * - 'sent'   -> tamu sudah ditandai Terkirim WA (manual / blast / waSentAt)
 * - 'unsent' -> tamu belum pernah dikirim WA
 * - 'failed' -> tamu gagal kirim WA blast (bila ada status 'failed' di data)
 */
export function matchesWaStatusFilter(
  guest: { waInviteStatus?: WaInviteStatus | null; waSentAt?: string | null },
  filter: WaStatusFilter,
): boolean {
  if (filter === 'all') return true
  if (filter === 'sent') return isWaInviteSent(guest)
  if (filter === 'failed') return !isWaInviteSent(guest) && guest.waInviteStatus === 'failed'
  return !isWaInviteSent(guest)
}
