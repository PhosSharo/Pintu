/**
 * Tata letak cetak Kartu Meja QR (Table-Tent) untuk Album Acara.
 *
 * Mendukung tiga format cetak siap kantor & percetakan:
 * - `a5-single`: 1 kartu per halaman A5 (148 × 210 mm), pas untuk dudukan akrilik A5.
 * - `a4-a6-2up`: 2 kartu A6 (105 × 148 mm) berdampingan di kertas A4 mendatar
 *   dengan garis potong putus-putus, siap dicetak di printer kantor biasa.
 * - `a6-single`: 1 kartu per halaman A6 (105 × 148 mm) untuk karton A6 langsung.
 *
 * Mengikuti pola cetak repo (`src/lib/qrPrint.ts`): merender dokumen HTML bersih
 * dengan QR vektor SVG (`lean-qr`) di dalam iframe tersembunyi tanpa memblokir
 * popup atau mengubah tata letak DOM utama.
 */
import { useEffect, useRef, useState } from 'react'
import { Check, Printer, Scissors } from 'lucide-react'
import { Modal } from '../../components/ui'
import { drawQrToCanvas } from '../../lib/qrPassCard'

export type AlbumTableTentLayout = 'a5-single' | 'a4-a6-2up' | 'a6-single'

export interface AlbumTableTentLayoutMeta {
  id: AlbumTableTentLayout
  label: string
  shortLabel: string
  paperLabel: string
  hint: string
  recommended?: boolean
}

export const ALBUM_TABLE_TENT_LAYOUTS: readonly AlbumTableTentLayoutMeta[] = [
  {
    id: 'a5-single',
    label: '1 per halaman (A5)',
    shortLabel: '1× A5',
    paperLabel: 'Kertas A5 · 148 × 210 mm',
    hint: 'Ukuran pas untuk bingkai atau dudukan akrilik A5 di meja resepsi.',
  },
  {
    id: 'a4-a6-2up',
    label: '2 per halaman (A6 potong di A4)',
    shortLabel: '2× A6 di A4',
    paperLabel: 'Kertas A4 mendatar · 2 × (105 × 148 mm)',
    hint: 'Hemat kertas di printer kantor. Cukup potong di garis tengah menjadi 2 kartu A6.',
    recommended: true,
  },
  {
    id: 'a6-single',
    label: '1 per halaman (A6)',
    shortLabel: '1× A6',
    paperLabel: 'Kertas A6 · 105 × 148 mm',
    hint: 'Untuk mencetak langsung pada kertas karton ukuran A6.',
  },
] as const

export const ALBUM_GUEST_GUIDE_TEXT = '1. Scan QR · 2. Tulis nama · 3. Jepret atau unggah momen'

export interface AlbumTableTentPrintInput {
  eventTitle: string
  eventDateLabel?: string | null
  albumUrl: string
  displayUrl: string
  layout: AlbumTableTentLayout
}

function escapeHtml(raw: string): string {
  return raw
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;')
}

/**
 * Menghasilkan QR vektor SVG kontras tinggi untuk cetak tajam pada printer
 * laser maupun inkjet. Memakai koreksi galat M (~15%) agar tetap mudah dipindai
 * di pencahayaan ballroom yang redup.
 */
export async function buildAlbumQrSvg(payload: string, padModules = 3): Promise<string> {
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
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${total} ${total}" shape-rendering="crispEdges" role="img" aria-label="Kode QR Album Acara"><rect width="${total}" height="${total}" fill="#FFFFFF"/><path d="${paths.join('')}" fill="#1F1D1B"/></svg>`
}

/**
 * Mengambil deklarasi `@font-face` Fraunces & Plus Jakarta Sans dari halaman aktif
 * dengan URL absolut agar tipografi stationery tetap konsisten saat dicetak dari iframe.
 */
function collectEmbeddedFontFaceCss(): string {
  if (typeof document === 'undefined') return ''
  const rules: string[] = []
  try {
    for (const sheet of Array.from(document.styleSheets)) {
      let cssRules: CSSRuleList | undefined
      try {
        cssRules = sheet.cssRules
      } catch {
        continue
      }
      if (!cssRules) continue
      const baseHref = sheet.href || document.baseURI
      for (const rule of Array.from(cssRules)) {
        if (rule.type !== CSSRule.FONT_FACE_RULE) continue
        const text = rule.cssText
        if (!/fraunces|plus jakarta sans/i.test(text)) continue
        const resolved = text.replace(/url\((['"]?)([^'")]+)\1\)/gi, (_m, q, rawUrl: string) => {
          if (/^(data:|https?:|blob:)/i.test(rawUrl)) return `url(${q}${rawUrl}${q})`
          try {
            const abs = new URL(rawUrl, baseHref).href
            return `url("${abs}")`
          } catch {
            return `url(${q}${rawUrl}${q})`
          }
        })
        rules.push(resolved)
      }
    }
  } catch {
    return ''
  }
  return rules.join('\n')
}

function renderStationeryCardHtml(params: {
  eventTitle: string
  eventDateLabel?: string | null
  displayUrl: string
  qrSvg: string
}): string {
  const safeTitle = escapeHtml(params.eventTitle.trim() || 'Album Acara')
  const safeDate = params.eventDateLabel?.trim() ? escapeHtml(params.eventDateLabel.trim()) : ''
  const safeUrl = escapeHtml(params.displayUrl.trim())
  const safeGuide = escapeHtml(ALBUM_GUEST_GUIDE_TEXT)

  return `
    <article class="tent-card">
      <div class="tent-inner">
        <header class="tent-head">
          <div class="tent-mark" aria-hidden="true">
            <span class="tent-rule"></span>
            <span class="tent-kicker">Album Acara</span>
            <span class="tent-rule"></span>
          </div>
          <h1 class="tent-title">${safeTitle}</h1>
          ${safeDate ? `<p class="tent-date">${safeDate}</p>` : ''}
          <p class="tent-sub">Abadikan &amp; bagikan momen hangat hari ini bersama kami</p>
        </header>

        <div class="tent-qr-block">
          <div class="tent-qr-frame">
            ${params.qrSvg}
          </div>
          <p class="tent-url">${safeUrl}</p>
        </div>

        <footer class="tent-foot">
          <p class="tent-guide">${safeGuide}</p>
        </footer>
      </div>
    </article>
  `
}

function layoutStyles(layout: AlbumTableTentLayout): string {
  switch (layout) {
    case 'a5-single':
      return `
        @page { size: A5 portrait; margin: 10mm; }
        html, body { width: 128mm; height: 190mm; }
        .sheet {
          width: 128mm;
          height: 190mm;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .tent-card {
          width: 128mm;
          height: 188mm;
          padding: 4.5mm;
          border-radius: 4mm;
        }
        .tent-inner {
          padding: 10mm 9mm 8.5mm;
          border-radius: 2.5mm;
        }
        .tent-kicker { font-size: 9pt; }
        .tent-title { font-size: 23pt; margin-top: 3mm; }
        .tent-date { font-size: 9.5pt; margin-top: 2mm; }
        .tent-sub { font-size: 9.5pt; margin-top: 3.5mm; }
        .tent-qr-frame { width: 68mm; height: 68mm; padding: 3.5mm; border-radius: 3mm; }
        .tent-url { font-size: 9.5pt; margin-top: 4mm; }
        .tent-foot { padding-top: 4.5mm; }
        .tent-guide { font-size: 9pt; }
      `
    case 'a6-single':
      return `
        @page { size: A6 portrait; margin: 6mm; }
        html, body { width: 93mm; height: 136mm; }
        .sheet {
          width: 93mm;
          height: 136mm;
          display: flex;
          align-items: center;
          justify-content: center;
        }
        .tent-card {
          width: 93mm;
          height: 135mm;
          padding: 3.2mm;
          border-radius: 3.5mm;
        }
        .tent-inner {
          padding: 6.5mm 5.5mm 5.5mm;
          border-radius: 2mm;
        }
        .tent-kicker { font-size: 7.5pt; }
        .tent-title { font-size: 16.5pt; margin-top: 2mm; }
        .tent-date { font-size: 8pt; margin-top: 1.5mm; }
        .tent-sub { font-size: 8pt; margin-top: 2.2mm; }
        .tent-qr-frame { width: 49mm; height: 49mm; padding: 2.5mm; border-radius: 2.5mm; }
        .tent-url { font-size: 8pt; margin-top: 3mm; }
        .tent-foot { padding-top: 3.2mm; }
        .tent-guide { font-size: 7.5pt; }
      `
    case 'a4-a6-2up':
      return `
        @page { size: A4 landscape; margin: 10mm; }
        html, body { width: 277mm; height: 190mm; }
        .sheet {
          width: 277mm;
          height: 190mm;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          gap: 5mm;
        }
        .sheet-row {
          display: flex;
          align-items: stretch;
          justify-content: center;
          gap: 0;
        }
        .trim-slot {
          width: 105mm;
          height: 148mm;
          padding: 5.5mm;
          border: 0.28mm dashed #B8ADA1;
          display: flex;
          align-items: center;
          justify-content: center;
          position: relative;
        }
        .cut-divider {
          width: 14mm;
          display: flex;
          flex-direction: column;
          align-items: center;
          justify-content: center;
          position: relative;
        }
        .cut-divider::before {
          content: '';
          position: absolute;
          top: -4mm;
          bottom: -4mm;
          left: 50%;
          border-left: 0.35mm dashed #8E8378;
        }
        .cut-badge {
          position: relative;
          background: #FFFFFF;
          color: #6B625A;
          font-size: 6.8pt;
          font-weight: 600;
          padding: 2mm 1mm;
          writing-mode: vertical-rl;
          letter-spacing: 0.06em;
        }
        .cut-note {
          font-size: 7.5pt;
          color: #6B625A;
          text-align: center;
        }
        .tent-card {
          width: 100%;
          height: 100%;
          padding: 3mm;
          border-radius: 3mm;
        }
        .tent-inner {
          padding: 6.5mm 5.5mm 5.5mm;
          border-radius: 2mm;
        }
        .tent-kicker { font-size: 7.5pt; }
        .tent-title { font-size: 16.5pt; margin-top: 2mm; }
        .tent-date { font-size: 8pt; margin-top: 1.4mm; }
        .tent-sub { font-size: 8pt; margin-top: 2mm; }
        .tent-qr-frame { width: 49mm; height: 49mm; padding: 2.5mm; border-radius: 2.5mm; }
        .tent-url { font-size: 8pt; margin-top: 2.8mm; }
        .tent-foot { padding-top: 3mm; }
        .tent-guide { font-size: 7.4pt; }
      `
  }
}

/**
 * Menyusun dokumen HTML siap cetak untuk Kartu Meja QR Album Acara.
 * Diekspor terpisah agar dapat diuji langsung di Vitest tanpa browser print dialog.
 */
export function buildAlbumTableTentHtml(
  input: AlbumTableTentPrintInput & { qrSvg: string; fontCss?: string },
): string {
  const safeDocTitle = escapeHtml(`Kartu Meja QR — ${input.eventTitle.trim() || 'Album Acara'}`)
  const cardMarkup = renderStationeryCardHtml({
    eventTitle: input.eventTitle,
    eventDateLabel: input.eventDateLabel,
    displayUrl: input.displayUrl,
    qrSvg: input.qrSvg,
  })

  const bodyContent =
    input.layout === 'a4-a6-2up'
      ? `
        <main class="sheet">
          <div class="sheet-row">
            <div class="trim-slot">${cardMarkup}</div>
            <div class="cut-divider" aria-hidden="true"><span class="cut-badge">Potong di sini</span></div>
            <div class="trim-slot">${cardMarkup}</div>
          </div>
          <p class="cut-note">Format 2 × A6 (105 × 148 mm) pada kertas A4 mendatar — potong mengikuti garis putus-putus</p>
        </main>
      `
      : `<main class="sheet">${cardMarkup}</main>`

  return `<!doctype html>
<html lang="id">
<head>
<meta charset="utf-8" />
<title>${safeDocTitle}</title>
<style>
  ${input.fontCss ?? ''}
  * {
    box-sizing: border-box;
    margin: 0;
    padding: 0;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  html, body {
    background: #FFFFFF;
    color: #1F1D1B;
    font-family: "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, -apple-system, "Segoe UI", sans-serif;
  }
  body {
    margin: 0 auto;
  }
  .tent-card {
    background: #FCF9F5;
    border: 0.45mm solid #CBBFB2;
    page-break-inside: avoid;
    break-inside: avoid;
    display: flex;
  }
  .tent-inner {
    flex: 1;
    border: 0.25mm solid #E3D9CE;
    background: #FFFFFF;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: space-between;
    text-align: center;
  }
  .tent-head {
    width: 100%;
  }
  .tent-mark {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 3mm;
  }
  .tent-rule {
    width: 8mm;
    height: 0.3mm;
    background: #CBBFB2;
  }
  .tent-kicker {
    font-weight: 600;
    color: #23533E;
    letter-spacing: 0.04em;
  }
  .tent-title {
    font-family: "Fraunces Variable", "Fraunces", Georgia, "Times New Roman", serif;
    font-weight: 600;
    line-height: 1.18;
    letter-spacing: -0.015em;
    color: #1F1D1B;
    overflow-wrap: anywhere;
  }
  .tent-date {
    color: #5B544F;
    font-weight: 500;
    line-height: 1.3;
  }
  .tent-sub {
    color: #5B544F;
    line-height: 1.35;
  }
  .tent-qr-block {
    display: flex;
    flex-direction: column;
    align-items: center;
    width: 100%;
  }
  .tent-qr-frame {
    background: #FFFFFF;
    border: 0.4mm solid #D7CCC0;
    display: flex;
    align-items: center;
    justify-content: center;
  }
  .tent-qr-frame svg {
    display: block;
    width: 100%;
    height: 100%;
  }
  .tent-url {
    font-weight: 600;
    color: #1F1D1B;
    letter-spacing: 0.01em;
    overflow-wrap: anywhere;
    max-width: 100%;
  }
  .tent-foot {
    width: 100%;
    border-top: 0.25mm solid #E6DDD3;
  }
  .tent-guide {
    color: #5B544F;
    font-weight: 600;
    line-height: 1.4;
  }
  @media print {
    html, body { background: #FFFFFF !important; }
  }
  ${layoutStyles(input.layout)}
</style>
</head>
<body>
  ${bodyContent}
</body>
</html>`
}

/**
 * Mencetak Kartu Meja QR lewat iframe tersembunyi (tanpa membuka tab baru atau
 * mengganggu tata letak layar utama).
 */
export async function printAlbumTableTent(input: AlbumTableTentPrintInput): Promise<void> {
  const qrSvg = await buildAlbumQrSvg(input.albumUrl)
  const fontCss = collectEmbeddedFontFaceCss()
  const html = buildAlbumTableTentHtml({ ...input, qrSvg, fontCss })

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

  const triggerPrint = () => {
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

  const fontsReady = doc.fonts?.ready
  if (fontsReady) {
    await Promise.race([
      fontsReady.catch(() => undefined),
      new Promise<void>((resolve) => window.setTimeout(resolve, 500)),
    ])
  }
  triggerPrint()
}

/* -------------------------------------------------------------------------- */
/*  Modal Pratinjau & Cetak Kartu Meja QR                                     */
/* -------------------------------------------------------------------------- */

function MiniStationeryCard({
  eventTitle,
  eventDateLabel,
  albumUrl,
  displayUrl,
  compact = false,
}: {
  eventTitle: string
  eventDateLabel?: string | null
  albumUrl: string
  displayUrl: string
  compact?: boolean
}) {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || !albumUrl) return
    drawQrToCanvas(canvas, albumUrl, {
      modulePx: compact ? 5 : 7,
      padModules: 2,
      dark: '#1F1D1B',
      light: '#FFFFFF',
    })
  }, [albumUrl, compact])

  return (
    <div
      className={`flex h-full w-full rounded-xl border border-[#CFC3B6] bg-[#FCF9F5] text-[#1F1D1B] ${
        compact ? 'p-1.5' : 'p-2.5'
      }`}
    >
      <div
        className={`flex flex-1 flex-col items-center justify-between rounded-lg border border-[#E6DDD3] bg-white text-center ${
          compact ? 'px-2.5 py-3' : 'px-5 py-5'
        }`}
      >
        <div className="w-full">
          <div className="flex items-center justify-center gap-1.5">
            <span className="h-px w-4 bg-[#CFC3B6]" aria-hidden />
            <span className={`font-semibold text-[#23533E] ${compact ? 'text-[9px]' : 'text-[11px]'}`}>
              Album Acara
            </span>
            <span className="h-px w-4 bg-[#CFC3B6]" aria-hidden />
          </div>
          <p
            className={`mt-1 font-display font-semibold leading-snug text-[#1F1D1B] [overflow-wrap:anywhere] ${
              compact ? 'line-clamp-2 text-[13px]' : 'text-lg'
            }`}
          >
            {eventTitle}
          </p>
          {eventDateLabel && (
            <p className={`mt-0.5 text-[#5B544F] ${compact ? 'text-[9px]' : 'text-[11px]'}`}>{eventDateLabel}</p>
          )}
          <p className={`mt-1 text-[#5B544F] ${compact ? 'text-[8.5px] leading-tight' : 'text-xs'}`}>
            Abadikan &amp; bagikan momen hangat hari ini
          </p>
        </div>

        <div className={`flex flex-col items-center ${compact ? 'my-2' : 'my-3'}`}>
          <div
            className={`rounded-lg border border-[#DBD1C6] bg-white ${
              compact ? 'p-1.5' : 'p-2.5'
            }`}
          >
            <canvas
              ref={canvasRef}
              aria-label="Pratinjau Kode QR Kartu Meja"
              className={`block [image-rendering:pixelated] ${
                compact ? 'h-[78px] w-[78px]' : 'h-[126px] w-[126px]'
              }`}
            />
          </div>
          <p
            className={`mt-1.5 max-w-full font-semibold text-[#1F1D1B] [overflow-wrap:anywhere] ${
              compact ? 'text-[8.5px]' : 'text-[11px]'
            }`}
          >
            {displayUrl}
          </p>
        </div>

        <div className={`w-full border-t border-[#E6DDD3] ${compact ? 'pt-1.5' : 'pt-2.5'}`}>
          <p className={`font-semibold text-[#5B544F] ${compact ? 'text-[8px] leading-snug' : 'text-[10.5px]'}`}>
            {ALBUM_GUEST_GUIDE_TEXT}
          </p>
        </div>
      </div>
    </div>
  )
}

export interface AlbumTableTentPrintProps {
  open: boolean
  onClose: () => void
  eventTitle: string
  eventDateLabel?: string | null
  albumUrl: string
  displayUrl: string
  hasUnsavedSlug?: boolean
}

export default function AlbumTableTentPrint({
  open,
  onClose,
  eventTitle,
  eventDateLabel,
  albumUrl,
  displayUrl,
  hasUnsavedSlug = false,
}: AlbumTableTentPrintProps) {
  const [layout, setLayout] = useState<AlbumTableTentLayout>('a4-a6-2up')
  const [printing, setPrinting] = useState(false)

  if (!open) return null

  const activeMeta =
    ALBUM_TABLE_TENT_LAYOUTS.find((item) => item.id === layout) ?? ALBUM_TABLE_TENT_LAYOUTS[0]

  const handlePrint = async () => {
    if (printing || !albumUrl) return
    setPrinting(true)
    try {
      await printAlbumTableTent({
        eventTitle,
        eventDateLabel,
        albumUrl,
        displayUrl,
        layout,
      })
    } finally {
      setPrinting(false)
    }
  }

  return (
    <Modal title="Cetak Kartu Meja QR" onClose={onClose} wide>
      <div className="space-y-4">
        {hasUnsavedSlug && (
          <div className="rounded-xl border border-warn-text/30 bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            Tautan album belum disimpan. Simpan pengaturan terlebih dahulu agar QR yang dicetak langsung aktif saat
            dipindai tamu.
          </div>
        )}

        <div>
          <span className="label">Pilih Tata Letak Kertas</span>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3" role="radiogroup" aria-label="Tata letak cetak kartu meja">
            {ALBUM_TABLE_TENT_LAYOUTS.map((opt) => {
              const selected = layout === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  role="radio"
                  aria-checked={selected}
                  onClick={() => setLayout(opt.id)}
                  className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition-[transform,border-color,background-color] duration-150 active:scale-[0.97] ${
                    selected
                      ? 'border-primary-solid bg-primary-bg/55 text-ink'
                      : 'border-line bg-surface text-ink hover:bg-subtle/60'
                  }`}
                >
                  <div className="flex w-full items-center justify-between gap-2">
                    <span className="text-sm font-bold text-ink">{opt.shortLabel}</span>
                    {selected ? (
                      <span className="flex h-5 w-5 items-center justify-center rounded-full bg-primary-solid text-white">
                        <Check size={12} aria-hidden />
                      </span>
                    ) : opt.recommended ? (
                      <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] font-bold text-mute">
                        Printer kantor
                      </span>
                    ) : null}
                  </div>
                  <p className="text-xs font-semibold text-mute">{opt.label}</p>
                </button>
              )
            })}
          </div>
          <p className="mt-2 text-xs text-mute">
            <strong className="text-ink">{activeMeta.paperLabel}</strong> — {activeMeta.hint}
          </p>
        </div>

        {/* Pratinjau lembar cetak sesuai proporsi kertas */}
        <div className="rounded-2xl border border-line bg-subtle/55 p-4 sm:p-5">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-xs text-mute">
            <span className="font-semibold text-ink">Pratinjau Lembar Cetak</span>
            <span className="tabular-nums">{activeMeta.paperLabel}</span>
          </div>

          <div className="flex justify-center">
            {layout === 'a4-a6-2up' ? (
              <div className="w-full max-w-[30rem] rounded-xl border border-line bg-surface p-3 sm:p-4">
                <div className="grid grid-cols-[1fr_auto_1fr] items-stretch gap-2">
                  <div className="aspect-[105/148] rounded-lg border border-dashed border-[#BEB2A6] p-1">
                    <MiniStationeryCard
                      eventTitle={eventTitle}
                      eventDateLabel={eventDateLabel}
                      albumUrl={albumUrl}
                      displayUrl={displayUrl}
                      compact
                    />
                  </div>
                  <div
                    className="flex flex-col items-center justify-center gap-1 px-0.5 text-mute"
                    aria-hidden
                  >
                    <span className="w-px flex-1 border-l border-dashed border-[#A99D91]" />
                    <Scissors size={13} className="shrink-0" />
                    <span className="w-px flex-1 border-l border-dashed border-[#A99D91]" />
                  </div>
                  <div className="aspect-[105/148] rounded-lg border border-dashed border-[#BEB2A6] p-1">
                    <MiniStationeryCard
                      eventTitle={eventTitle}
                      eventDateLabel={eventDateLabel}
                      albumUrl={albumUrl}
                      displayUrl={displayUrl}
                      compact
                    />
                  </div>
                </div>
                <p className="mt-2.5 text-center text-[11px] text-mute">
                  2 kartu A6 berdampingan di kertas A4 mendatar · garis potong otomatis disertakan
                </p>
              </div>
            ) : (
              <div
                className={`w-full rounded-xl border border-line bg-surface p-3 ${
                  layout === 'a5-single' ? 'max-w-[19rem]' : 'max-w-[15.5rem]'
                }`}
              >
                <div className={layout === 'a5-single' ? 'aspect-[148/210]' : 'aspect-[105/148]'}>
                  <MiniStationeryCard
                    eventTitle={eventTitle}
                    eventDateLabel={eventDateLabel}
                    albumUrl={albumUrl}
                    displayUrl={displayUrl}
                    compact={layout === 'a6-single'}
                  />
                </div>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
          <p className="text-xs text-mute">
            Tip: aktifkan opsi <strong className="text-ink">Background graphics</strong> di dialog cetak agar bingkai
            hangat tercetak penuh.
          </p>
          <div className="flex items-center gap-2">
            <button type="button" className="btn-soft" onClick={onClose}>
              Tutup
            </button>
            <button
              type="button"
              className="btn-primary"
              disabled={printing || !albumUrl}
              onClick={() => void handlePrint()}
            >
              <Printer size={18} aria-hidden />
              {printing ? 'Menyiapkan cetak…' : 'Cetak Sekarang'}
            </button>
          </div>
        </div>
      </div>
    </Modal>
  )
}
