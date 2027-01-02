/**
 * Cetak cepat Kartu Akses QR per tamu lewat iframe tersembunyi (tanpa popup &
 * tanpa mengubah DOM halaman utama). Menggunakan output vektor SVG dari
 * `lean-qr` agar tajam pada printer thermal maupun inkjet/laser.
 */
import { fullName } from './guests'
import { buildCompactGuestQrPayload } from './qrPipeline'

export type QrPrintPreset = 'thermal-58' | 'thermal-80' | 'sticker-50x70' | 'card-a6'

export interface QrPrintPresetMeta {
  id: QrPrintPreset
  label: string
  shortLabel: string
  hint: string
}

export const QR_PRINT_PRESETS: readonly QrPrintPresetMeta[] = [
  { id: 'thermal-58', label: 'Thermal 58mm', shortLabel: '58mm', hint: 'Struk thermal 58mm' },
  { id: 'thermal-80', label: 'Thermal 80mm', shortLabel: '80mm', hint: 'Struk thermal 80mm' },
  { id: 'sticker-50x70', label: 'Stiker 50×70mm', shortLabel: '50×70mm', hint: 'Label stiker 50×70mm' },
  { id: 'card-a6', label: 'Kartu A6 (105×148mm)', shortLabel: 'A6', hint: 'Kartu cetak 105×148mm' },
]

const STORAGE_KEY = 'pintu_qr_print_preset'
const PRESET_EVENT = 'pintu:qr-print-preset'
const DEFAULT_PRESET: QrPrintPreset = 'thermal-58'

function isPreset(v: unknown): v is QrPrintPreset {
  return v === 'thermal-58' || v === 'thermal-80' || v === 'sticker-50x70' || v === 'card-a6'
}

export function getQrPrintPreset(): QrPrintPreset {
  try {
    const raw = localStorage.getItem(STORAGE_KEY)
    return isPreset(raw) ? raw : DEFAULT_PRESET
  } catch {
    return DEFAULT_PRESET
  }
}

export function setQrPrintPreset(preset: QrPrintPreset): void {
  try {
    localStorage.setItem(STORAGE_KEY, preset)
  } catch {
    /* abaikan jika storage dibatasi */
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PRESET_EVENT, { detail: preset }))
  }
}

export function subscribeQrPrintPreset(cb: (preset: QrPrintPreset) => void): () => void {
  if (typeof window === 'undefined') return () => {}
  const onCustom = () => cb(getQrPrintPreset())
  const onStorage = (e: StorageEvent) => {
    if (e.key === STORAGE_KEY) cb(getQrPrintPreset())
  }
  window.addEventListener(PRESET_EVENT, onCustom)
  window.addEventListener('storage', onStorage)
  return () => {
    window.removeEventListener(PRESET_EVENT, onCustom)
    window.removeEventListener('storage', onStorage)
  }
}

export interface PrintQrCardInput {
  inviteToken: string
  eventSlug?: string | null
  guestTitle: string | null
  guestName: string
  pax: number
  tableName?: string | null
  coupleNames?: string
  eventDate?: string
  venueName?: string
  preset?: QrPrintPreset
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

async function buildQrSvg(payload: string, padModules = 4): Promise<string> {
  const { correction, generate } = await import('lean-qr')
  const code = generate(payload, { minCorrectionLevel: correction.M })
  const size = code.size
  const total = size + padModules * 2
  const paths: string[] = []
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (code.get(x, y)) {
        paths.push(`M${x + padModules},${y + padModules}h1v1h-1z`)
      }
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="Kode QR tamu"><rect width="${total}" height="${total}" fill="#fff"/><path d="${paths.join('')}" fill="#000"/></svg>`
}

function presetStyles(preset: QrPrintPreset): string {
  switch (preset) {
    case 'thermal-58':
      return `
        @page { size: 58mm auto; margin: 2mm; }
        body { width: 54mm; padding: 1mm 0; }
        .card { padding: 0; border: none; }
        .eyebrow { font-size: 6.5pt; letter-spacing: 0.14em; margin-bottom: 1mm; }
        .event { font-size: 9pt; font-weight: 700; margin-bottom: 1.5mm; }
        .sub { font-size: 7pt; margin-bottom: 2mm; }
        .qr { width: 38mm; height: 38mm; margin: 1.5mm auto; }
        .guest { font-size: 11pt; font-weight: 800; margin-top: 2mm; }
        .meta { font-size: 8.5pt; font-weight: 700; margin-top: 1mm; }
        .code { font-size: 7.5pt; margin-top: 1.5mm; }
        .foot { font-size: 6.5pt; margin-top: 2mm; padding-top: 1.5mm; border-top: 0.3mm dashed #000; }
      `
    case 'thermal-80':
      return `
        @page { size: 80mm auto; margin: 3mm; }
        body { width: 74mm; padding: 1.5mm 0; }
        .card { padding: 0; border: none; }
        .eyebrow { font-size: 7.5pt; letter-spacing: 0.16em; margin-bottom: 1.5mm; }
        .event { font-size: 11pt; font-weight: 700; margin-bottom: 1.5mm; }
        .sub { font-size: 8pt; margin-bottom: 2.5mm; }
        .qr { width: 48mm; height: 48mm; margin: 2mm auto; }
        .guest { font-size: 13pt; font-weight: 800; margin-top: 2.5mm; }
        .meta { font-size: 10pt; font-weight: 700; margin-top: 1.2mm; }
        .code { font-size: 8.5pt; margin-top: 1.5mm; }
        .foot { font-size: 7.5pt; margin-top: 2.5mm; padding-top: 2mm; border-top: 0.3mm dashed #000; }
      `
    case 'sticker-50x70':
      return `
        @page { size: 50mm 70mm; margin: 2mm; }
        html, body { width: 46mm; height: 66mm; overflow: hidden; }
        body { display: flex; align-items: center; justify-content: center; }
        .card { width: 46mm; max-height: 66mm; overflow: hidden; padding: 1.5mm; border: 0.3mm solid #000; border-radius: 1.5mm; }
        .eyebrow { display: none; }
        .event { font-size: 7.5pt; font-weight: 700; margin-bottom: 1mm; }
        .sub { display: none; }
        .qr { width: 32mm; height: 32mm; margin: 1mm auto; }
        .guest { font-size: 9.5pt; font-weight: 800; margin-top: 1mm; }
        .meta { font-size: 7.5pt; font-weight: 700; margin-top: 0.8mm; }
        .code { font-size: 7pt; margin-top: 0.8mm; }
        .foot { display: none; }
      `
    case 'card-a6':
      return `
        @page { size: 105mm 148mm; margin: 6mm; }
        html, body { width: 93mm; min-height: 136mm; }
        body { display: flex; align-items: center; justify-content: center; }
        .card { width: 93mm; min-height: 130mm; padding: 7mm 6mm; border: 0.45mm solid #000; border-radius: 3mm; display: flex; flex-direction: column; justify-content: space-between; }
        .eyebrow { font-size: 8pt; letter-spacing: 0.2em; margin-bottom: 2mm; }
        .event { font-size: 15pt; font-weight: 700; margin-bottom: 1.5mm; }
        .sub { font-size: 8.5pt; margin-bottom: 3mm; }
        .qr { width: 54mm; height: 54mm; margin: 3mm auto; padding: 2mm; border: 0.35mm solid #000; border-radius: 2mm; }
        .guest { font-size: 16pt; font-weight: 800; margin-top: 3mm; }
        .meta { font-size: 10.5pt; font-weight: 700; margin-top: 1.5mm; }
        .code { font-size: 9.5pt; margin-top: 2mm; }
        .foot { font-size: 8pt; margin-top: 4mm; padding-top: 3mm; border-top: 0.35mm dashed #000; }
      `
  }
}

export async function printQrCard(input: PrintQrCardInput): Promise<void> {
  const preset = input.preset ?? getQrPrintPreset()
  const qrSvg = await buildQrSvg(
    buildCompactGuestQrPayload({ token: input.inviteToken, eventSlug: input.eventSlug }),
  )

  const eventTitle = escapeHtml(input.coupleNames?.trim() || 'Kartu Akses Tamu')
  const subParts = [input.eventDate?.trim(), input.venueName?.trim()].filter((v): v is string => Boolean(v))
  const subLine = subParts.length > 0 ? escapeHtml(subParts.join(' · ')) : ''
  const guestDisplay = escapeHtml(fullName({ title: input.guestTitle, name: input.guestName }))
  const metaParts = [`${Math.max(1, input.pax)} orang`]
  if (input.tableName?.trim()) metaParts.push(`Meja ${input.tableName.trim()}`)
  const metaLine = escapeHtml(metaParts.join(' · '))
  const tokenText = escapeHtml(input.inviteToken)

  const html = `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>Kartu QR — ${guestDisplay}</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  html, body { background: #fff; color: #000; font-family: system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; }
  body { margin: 0 auto; text-align: center; }
  .card { text-align: center; page-break-inside: avoid; break-inside: avoid; }
  .eyebrow { text-transform: uppercase; font-weight: 700; }
  .event { line-height: 1.2; overflow-wrap: anywhere; }
  .sub { line-height: 1.3; overflow-wrap: anywhere; }
  .qr svg { display: block; width: 100%; height: 100%; }
  .guest { line-height: 1.2; overflow-wrap: anywhere; }
  .meta { line-height: 1.25; }
  .code { font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace; font-weight: 700; letter-spacing: 0.06em; }
  .foot { line-height: 1.25; }
  ${presetStyles(preset)}
</style>
</head>
<body>
  <div class="card">
    <div>
      <p class="eyebrow">Kartu Akses Tamu</p>
      <p class="event">${eventTitle}</p>
      ${subLine ? `<p class="sub">${subLine}</p>` : ''}
    </div>
    <div class="qr">${qrSvg}</div>
    <div>
      <p class="guest">${guestDisplay}</p>
      <p class="meta">${metaLine}</p>
      <p class="code">Kode: ${tokenText}</p>
      <p class="foot">Tunjukkan QR ini di meja registrasi</p>
    </div>
  </div>
</body>
</html>`

  const iframe = document.createElement('iframe')
  iframe.setAttribute('aria-hidden', 'true')
  iframe.tabIndex = -1
  iframe.style.position = 'fixed'
  iframe.style.right = '0'
  iframe.style.bottom = '0'
  iframe.style.width = '0'
  iframe.style.height = '0'
  iframe.style.border = '0'
  iframe.style.visibility = 'hidden'
  document.body.appendChild(iframe)

  let cleaned = false
  const cleanup = () => {
    if (cleaned) return
    cleaned = true
    window.clearTimeout(fallbackTimer)
    iframe.remove()
  }
  const fallbackTimer = window.setTimeout(cleanup, 60_000)

  const doc = iframe.contentDocument
  const win = iframe.contentWindow
  if (!doc || !win) {
    cleanup()
    return
  }

  doc.open()
  doc.write(html)
  doc.close()

  win.addEventListener('afterprint', cleanup, { once: true })
  requestAnimationFrame(() => {
    requestAnimationFrame(() => {
      try {
        win.focus()
        win.print()
      } catch {
        cleanup()
      }
    })
  })
}
