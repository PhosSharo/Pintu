import { correction, generate } from 'lean-qr'
import { buildCompactGuestQrPayload } from './qrPipeline'
import { fullName } from './guests'
import { formatTableBadgeLabel } from './format'
import { saveBlobOrShare } from './mobileDownload'

export const DUMMY_QRIS_PAYLOAD = 'https://nero.id/404-qris-contoh'

/**
 * Konstanta optik anti-silau untuk Kartu QR tamu di ballroom redup:
 * - `#EAEAEA` vs `#000000` tetap >14:1 kontras namun menekan blooming OLED ponsel.
 * - Minimal 4 modul quiet zone agar detektor QR mengunci finder secara instan.
 */
export const QR_PASS_BG_HEX = '#EAEAEA'
export const QR_PASS_FG_HEX = '#000000'
export const QR_PASS_QUIET_ZONE_MODULES = 4
export const QR_PASS_DARK_BEZEL_HEX = '#141715'

export type QrPassTemplateId = 'ivory-editorial' | 'keraton-noir-25d' | 'palembang-papercut'

export interface QrPassTheme {
  templateId: QrPassTemplateId
  outerBg: string
  cardBgTop: string
  cardBgBottom: string
  cardBorder: string
  innerBorder: string
  accent: string
  eyebrowLabel: string
  eyebrowColor: string
  titleColor: string
  metaColor: string
  dividerColor: string
  paxPillBg: string
  paxPillText: string
  paxPillBorder: string
  tablePillBg: string
  tablePillText: string
  qrBoxBg: string
  qrBoxBorder: string
  qrFrameBg: string
  qrModuleDark: string
  codeColor: string
  footerColor: string
  pattern: 'editorial' | 'keraton' | 'palembang'
}

const HEX_COLOR_RE = /^#[0-9a-f]{6}$/i

function normalizeQrTemplateId(raw?: string | null): QrPassTemplateId {
  const clean = (raw ?? '').trim().toLowerCase()
  if (clean === 'palembang-papercut') return 'palembang-papercut'
  if (clean === 'keraton-noir-25d') return 'keraton-noir-25d'
  return 'ivory-editorial'
}

function safeHex(raw: string | null | undefined, fallback: string): string {
  const clean = (raw ?? '').trim()
  return HEX_COLOR_RE.test(clean) ? clean : fallback
}

/**
 * Menyelesaikan palet visual Kartu QR Hari-H agar selaras dinamis dengan tema
 * Undangan Digital aktif (`Ivory Editorial`, `Keraton Royal`, `Palembang Papercut`).
 * Kotak QR selalu berkontras putih bersih agar pemindai Pintu tetap sub-detik.
 */
export function resolveQrPassTheme(
  rawTemplateId?: string | null,
  rawAccentColor?: string | null,
): QrPassTheme {
  const templateId = normalizeQrTemplateId(rawTemplateId)

  if (templateId === 'keraton-noir-25d') {
    const gold = safeHex(rawAccentColor, '#D8B779')
    return {
      templateId,
      outerBg: '#090B0A',
      cardBgTop: '#181C1A',
      cardBgBottom: '#0E1110',
      cardBorder: gold,
      innerBorder: 'rgba(216, 183, 121, 0.36)',
      accent: gold,
      eyebrowLabel: 'ROYAL VIP ACCESS · KARTU AKSES TAMU',
      eyebrowColor: gold,
      titleColor: '#F5EFE4',
      metaColor: '#C5B89F',
      dividerColor: 'rgba(216, 183, 121, 0.34)',
      paxPillBg: '#202422',
      paxPillText: '#F5EFE4',
      paxPillBorder: 'rgba(216, 183, 121, 0.35)',
      tablePillBg: gold,
      tablePillText: '#111312',
      qrBoxBg: QR_PASS_BG_HEX,
      qrBoxBorder: gold,
      qrFrameBg: '#0B0D0C',
      qrModuleDark: QR_PASS_FG_HEX,
      codeColor: '#F5EFE4',
      footerColor: '#B8AA92',
      pattern: 'keraton',
    }
  }

  if (templateId === 'palembang-papercut') {
    const gold = '#DFC079'
    const borderGold = '#C9A25B'
    return {
      templateId,
      outerBg: '#4A1619',
      cardBgTop: '#5B1D21',
      cardBgBottom: '#431316',
      cardBorder: borderGold,
      innerBorder: 'rgba(223, 192, 121, 0.45)',
      accent: gold,
      eyebrowLabel: 'KARTU AKSES TAMU',
      eyebrowColor: gold,
      titleColor: '#FAF4E8',
      metaColor: '#E5CFAF',
      dividerColor: 'rgba(223, 192, 121, 0.42)',
      paxPillBg: '#3D1114',
      paxPillText: '#FAF4E8',
      paxPillBorder: 'rgba(201, 162, 91, 0.55)',
      tablePillBg: gold,
      tablePillText: '#3A1114',
      qrBoxBg: QR_PASS_BG_HEX,
      qrBoxBorder: borderGold,
      qrFrameBg: '#360F12',
      qrModuleDark: QR_PASS_FG_HEX,
      codeColor: '#FAF4E8',
      footerColor: '#E5CFAF',
      pattern: 'palembang',
    }
  }

  const accent = safeHex(rawAccentColor, '#9E8356')
  return {
    templateId: 'ivory-editorial',
    outerBg: '#F8F5F0',
    cardBgTop: '#FFFFFF',
    cardBgBottom: '#FCF9F5',
    cardBorder: '#161513',
    innerBorder: '#DDD5C8',
    accent,
    eyebrowLabel: 'KARTU AKSES TAMU',
    eyebrowColor: accent,
    titleColor: '#161513',
    metaColor: '#6A635A',
    dividerColor: '#DDD5C8',
    paxPillBg: '#F1ECE3',
    paxPillText: '#161513',
    paxPillBorder: '#DDD5C8',
    tablePillBg: accent,
    tablePillText: '#FAF7F4',
    qrBoxBg: QR_PASS_BG_HEX,
    qrBoxBorder: '#2C2A27',
    qrFrameBg: QR_PASS_DARK_BEZEL_HEX,
    qrModuleDark: QR_PASS_FG_HEX,
    codeColor: '#161513',
    footerColor: '#6A635A',
    pattern: 'editorial',
  }
}

export function drawQrToCanvas(
  canvas: HTMLCanvasElement,
  payload: string,
  opts?: {
    modulePx?: number
    padModules?: number
    dark?: string
    light?: string
    correctionLevel?: typeof correction.L | typeof correction.M | typeof correction.Q | typeof correction.H
  },
): void {
  const code = generate(payload, { minCorrectionLevel: opts?.correctionLevel ?? correction.M })
  const size = code.size
  const modulePx = opts?.modulePx ?? 6
  const pad = Math.max(QR_PASS_QUIET_ZONE_MODULES, opts?.padModules ?? QR_PASS_QUIET_ZONE_MODULES)
  const total = size + pad * 2
  canvas.width = total * modulePx
  canvas.height = total * modulePx
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const light = opts?.light ?? QR_PASS_BG_HEX
  const dark = opts?.dark ?? QR_PASS_FG_HEX
  ctx.fillStyle = light
  ctx.fillRect(0, 0, canvas.width, canvas.height)
  ctx.fillStyle = dark
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (code.get(x, y)) {
        ctx.fillRect((x + pad) * modulePx, (y + pad) * modulePx, modulePx, modulePx)
      }
    }
  }
}

/**
 * Menggambar kode QR bergaya editorial (sudut mata melengkung, modul squircle/titik halus,
 * & lambang berlian tengah) dalam warna palet template — untuk contoh QRIS default.
 */
export function drawStylizedQrToCanvas(
  canvas: HTMLCanvasElement,
  payload: string,
  opts: {
    sizePx?: number
    moduleColor: string
    eyeColor: string
    bgColor: string
  },
): void {
  const code = generate(payload, { minCorrectionLevel: correction.H })
  const count = code.size
  const pad = 2
  const totalModules = count + pad * 2
  const cssSize = opts.sizePx ?? 188
  const dpr = typeof window !== 'undefined' ? Math.min(2, window.devicePixelRatio || 1) : 2
  const pxSize = Math.round(cssSize * dpr)
  canvas.width = pxSize
  canvas.height = pxSize
  canvas.style.width = `${cssSize}px`
  canvas.style.height = `${cssSize}px`

  const ctx = canvas.getContext('2d')
  if (!ctx) return
  ctx.clearRect(0, 0, pxSize, pxSize)
  ctx.fillStyle = opts.bgColor
  ctx.fillRect(0, 0, pxSize, pxSize)

  const cell = pxSize / totalModules

  const isInFinder = (x: number, y: number) =>
    (x < 7 && y < 7) || (x >= count - 7 && y < 7) || (x < 7 && y >= count - 7)

  const centerStart = Math.floor(count / 2) - 2
  const centerEnd = centerStart + 4
  const isInCenterBadge = (x: number, y: number) =>
    x >= centerStart && x <= centerEnd && y >= centerStart && y <= centerEnd

  // 1. Modul data bergaya squircle lembut (warna utama template)
  ctx.fillStyle = opts.moduleColor
  const inset = cell * 0.1
  const modSize = cell - inset * 2
  const modRadius = modSize * 0.38
  for (let y = 0; y < count; y++) {
    for (let x = 0; x < count; x++) {
      if (isInFinder(x, y) || isInCenterBadge(x, y)) continue
      if (!code.get(x, y)) continue
      drawRoundedRect(
        ctx,
        (x + pad) * cell + inset,
        (y + pad) * cell + inset,
        modSize,
        modSize,
        modRadius,
      )
      ctx.fill()
    }
  }

  // 2. Tiga mata finder bergaya melengkung presisi (warna aksen template)
  const finderOrigins: [number, number][] = [
    [0, 0],
    [count - 7, 0],
    [0, count - 7],
  ]
  for (const [fx, fy] of finderOrigins) {
    const ox = (fx + pad) * cell
    const oy = (fy + pad) * cell
    const outer = 7 * cell
    drawRoundedRect(ctx, ox, oy, outer, outer, cell * 1.45)
    ctx.fillStyle = opts.eyeColor
    ctx.fill()

    drawRoundedRect(ctx, ox + cell, oy + cell, 5 * cell, 5 * cell, cell * 0.95)
    ctx.fillStyle = opts.bgColor
    ctx.fill()

    drawRoundedRect(ctx, ox + 2 * cell, oy + 2 * cell, 3 * cell, 3 * cell, cell * 0.65)
    ctx.fillStyle = opts.moduleColor
    ctx.fill()
  }

  // 3. Lambang berlian kecil di pusat (aman karena koreksi galat level H)
  const cx = pxSize / 2
  const cy = pxSize / 2
  const badgeR = cell * 2.15
  drawRoundedRect(ctx, cx - badgeR, cy - badgeR, badgeR * 2, badgeR * 2, cell * 0.75)
  ctx.fillStyle = opts.bgColor
  ctx.fill()

  const d = cell * 1.1
  ctx.beginPath()
  ctx.moveTo(cx, cy - d)
  ctx.lineTo(cx + d, cy)
  ctx.lineTo(cx, cy + d)
  ctx.lineTo(cx - d, cy)
  ctx.closePath()
  ctx.fillStyle = opts.eyeColor
  ctx.fill()
}

function deliverCanvasPng(canvas: HTMLCanvasElement, filename: string, title: string): void {
  if (typeof canvas.toBlob === 'function') {
    canvas.toBlob((blob) => {
      if (blob) {
        void saveBlobOrShare(blob, filename, { title })
        return
      }
      const dataUrl = canvas.toDataURL('image/png')
      void fetch(dataUrl)
        .then((res) => res.blob())
        .then((fallbackBlob) => saveBlobOrShare(fallbackBlob, filename, { title }))
        .catch(() => undefined)
    }, 'image/png')
    return
  }
  const dataUrl = canvas.toDataURL('image/png')
  void fetch(dataUrl)
    .then((res) => res.blob())
    .then((fallbackBlob) => saveBlobOrShare(fallbackBlob, filename, { title }))
    .catch(() => undefined)
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  ctx.beginPath()
  ctx.moveTo(x + r, y)
  ctx.arcTo(x + w, y, x + w, y + h, r)
  ctx.arcTo(x + w, y + h, x, y + h, r)
  ctx.arcTo(x, y + h, x, y, r)
  ctx.arcTo(x, y, x + w, y, r)
  ctx.closePath()
}

function slugifyName(name: string): string {
  return name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 32)
}

function drawTemplateBackdropMotif(
  ctx: CanvasRenderingContext2D,
  theme: QrPassTheme,
  w: number,
  h: number,
  cardX: number,
  cardY: number,
  cardW: number,
  cardH: number,
): void {
  // 1. Latar luar atmosferik sesuai tema
  ctx.fillStyle = theme.outerBg
  ctx.fillRect(0, 0, w, h)

  if (theme.pattern === 'palembang') {
    // Kisi ketupat songket halus pada latar marun luar
    ctx.save()
    ctx.strokeStyle = 'rgba(223, 192, 121, 0.11)'
    ctx.lineWidth = 1.5
    const step = 76
    for (let y = -step; y < h + step; y += step) {
      for (let x = -step; x < w + step; x += step) {
        ctx.beginPath()
        ctx.moveTo(x, y - 22)
        ctx.lineTo(x + 22, y)
        ctx.lineTo(x, y + 22)
        ctx.lineTo(x - 22, y)
        ctx.closePath()
        ctx.stroke()
      }
    }
    ctx.restore()
  } else if (theme.pattern === 'keraton') {
    const glow = ctx.createRadialGradient(w / 2, 180, 30, w / 2, 220, 760)
    glow.addColorStop(0, 'rgba(216, 183, 121, 0.14)')
    glow.addColorStop(1, 'rgba(9, 11, 10, 0)')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, w, h)
  } else {
    const glow = ctx.createRadialGradient(w / 2, 160, 40, w / 2, 240, 720)
    glow.addColorStop(0, 'rgba(158, 131, 86, 0.12)')
    glow.addColorStop(1, 'rgba(248, 245, 240, 0)')
    ctx.fillStyle = glow
    ctx.fillRect(0, 0, w, h)
  }

  // 2. Permukaan kartu utama dengan gradien halus
  const cardRadius = theme.pattern === 'editorial' ? 24 : 38
  const cardGrad = ctx.createLinearGradient(cardX, cardY, cardX, cardY + cardH)
  cardGrad.addColorStop(0, theme.cardBgTop)
  cardGrad.addColorStop(1, theme.cardBgBottom)

  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, cardRadius)
  ctx.fillStyle = cardGrad
  ctx.fill()
  ctx.strokeStyle = theme.cardBorder
  ctx.lineWidth = theme.pattern === 'editorial' ? 3 : 3.5
  ctx.stroke()

  // 3. Ornamen bingkai dalam kartu (terklip rapi)
  ctx.save()
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, cardRadius)
  ctx.clip()

  if (theme.pattern === 'palembang') {
    // Pita pucuk rebung emas di tepi atas & bawah kartu
    const drawChevronBand = (baseY: number, flip: boolean) => {
      ctx.fillStyle = theme.accent
      ctx.fillRect(cardX, flip ? baseY - 12 : baseY, cardW, 12)
      const toothW = 36
      const toothH = 18
      ctx.beginPath()
      for (let x = cardX; x < cardX + cardW + toothW; x += toothW) {
        const yBase = flip ? baseY - 12 : baseY + 12
        const yTip = flip ? yBase - toothH : yBase + toothH
        ctx.moveTo(x, yBase)
        ctx.lineTo(x + toothW / 2, yTip)
        ctx.lineTo(x + toothW, yBase)
      }
      ctx.closePath()
      ctx.fillStyle = 'rgba(223, 192, 121, 0.35)'
      ctx.fill()
    }
    drawChevronBand(cardY, false)
    drawChevronBand(cardY + cardH, true)

    // Bingkai dalam emas tipis
    drawRoundedRect(ctx, cardX + 20, cardY + 34, cardW - 40, cardH - 68, 24)
    ctx.strokeStyle = theme.innerBorder
    ctx.lineWidth = 2
    ctx.stroke()
  } else if (theme.pattern === 'keraton') {
    // Pita emas tipis di atas & sudut siku arsitektural Keraton
    ctx.fillStyle = theme.accent
    ctx.fillRect(cardX, cardY, cardW, 12)

    drawRoundedRect(ctx, cardX + 20, cardY + 26, cardW - 40, cardH - 52, 24)
    ctx.strokeStyle = theme.innerBorder
    ctx.lineWidth = 1.75
    ctx.stroke()

    // Siku emas 4 penjuru
    const arm = 36
    const pad = 34
    ctx.strokeStyle = theme.accent
    ctx.lineWidth = 3
    const corners: [number, number, number, number][] = [
      [cardX + pad, cardY + pad + 8, 1, 1],
      [cardX + cardW - pad, cardY + pad + 8, -1, 1],
      [cardX + pad, cardY + cardH - pad, 1, -1],
      [cardX + cardW - pad, cardY + cardH - pad, -1, -1],
    ]
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath()
      ctx.moveTo(cx + dx * arm, cy)
      ctx.lineTo(cx, cy)
      ctx.lineTo(cx, cy + dy * arm)
      ctx.stroke()
    }
  } else {
    // Ivory Editorial: pita sampanye atas + garis tepi dalam majalah
    ctx.fillStyle = theme.accent
    ctx.fillRect(cardX, cardY, cardW, 14)

    drawRoundedRect(ctx, cardX + 18, cardY + 28, cardW - 36, cardH - 56, 14)
    ctx.strokeStyle = theme.innerBorder
    ctx.lineWidth = 1.5
    ctx.stroke()
  }

  ctx.restore()
}

export function downloadQrPassCard(input: {
  inviteToken: string
  eventSlug?: string | null
  guestTitle: string | null
  guestName: string
  pax: number
  tableName?: string | null
  coupleNames?: string
  eventDate?: string
  venueName?: string
  templateId?: string | null
  accentColor?: string | null
}): void {
  const w = 1080
  const h = 1660
  const padX = 72
  const cardW = w - padX * 2
  const cardH = h - 144
  const cardX = padX
  const cardY = 72
  const maxTextW = cardW - 128

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const theme = resolveQrPassTheme(input.templateId, input.accentColor)
  drawTemplateBackdropMotif(ctx, theme, w, h, cardX, cardY, cardW, cardH)

  ctx.textAlign = 'center'

  // Header acara
  ctx.fillStyle = theme.eyebrowColor
  ctx.font = '700 22px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  ctx.fillText(theme.eyebrowLabel, w / 2, cardY + 94, maxTextW)

  ctx.fillStyle = theme.titleColor
  ctx.font = '600 54px "Fraunces Variable", "Fraunces", Georgia, serif'
  const couple = input.coupleNames?.trim() || 'Kartu Akses Tamu'
  ctx.fillText(couple, w / 2, cardY + 170, maxTextW)

  const eventMetaParts = [input.eventDate?.trim(), input.venueName?.trim()].filter(Boolean)
  const hasEventMeta = eventMetaParts.length > 0
  if (hasEventMeta) {
    ctx.fillStyle = theme.metaColor
    ctx.font = '500 28px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
    ctx.fillText(eventMetaParts.join('  ·  '), w / 2, cardY + 228, maxTextW)
  }

  // Garis perforasi tiket + takik kiri/kanan menyatu ke latar luar template
  const dividerY = hasEventMeta ? cardY + 290 : cardY + 246
  ctx.save()
  ctx.strokeStyle = theme.dividerColor
  ctx.lineWidth = 3
  ctx.setLineDash([12, 12])
  ctx.beginPath()
  ctx.moveTo(cardX + 40, dividerY)
  ctx.lineTo(cardX + cardW - 40, dividerY)
  ctx.stroke()
  ctx.restore()

  for (const notchX of [cardX, cardX + cardW]) {
    ctx.beginPath()
    ctx.arc(notchX, dividerY, 24, 0, Math.PI * 2)
    ctx.fillStyle = theme.outerBg
    ctx.fill()
    ctx.strokeStyle = theme.cardBorder
    ctx.lineWidth = 3
    ctx.stroke()
  }

  // Identitas tamu
  const guestTop = dividerY + 72
  ctx.fillStyle = theme.metaColor
  ctx.font = '600 24px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  ctx.fillText('KEPADA YTH.', w / 2, guestTop, maxTextW)

  ctx.fillStyle = theme.titleColor
  ctx.font = '700 44px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  const guestFullName = fullName({ title: input.guestTitle, name: input.guestName })
  ctx.fillText(guestFullName, w / 2, guestTop + 62, maxTextW)

  // Pil pax & meja
  const pillY = guestTop + 98
  const pills: { text: string; bgColor: string; textColor: string; borderColor?: string }[] = [
    {
      text: `${Math.max(1, input.pax)} orang`,
      bgColor: theme.paxPillBg,
      textColor: theme.paxPillText,
      borderColor: theme.paxPillBorder,
    },
  ]
  const tableLabel = formatTableBadgeLabel(input.tableName)
  if (tableLabel) {
    pills.push({
      text: tableLabel,
      bgColor: theme.tablePillBg,
      textColor: theme.tablePillText,
    })
  }

  ctx.font = '700 28px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  const pillPadX = 32
  const pillH = 56
  const pillGap = 18
  const widths = pills.map((p) => Math.min(maxTextW, ctx.measureText(p.text).width + pillPadX * 2))
  const totalW = widths.reduce((sum, item) => sum + item, 0) + pillGap * (pills.length - 1)
  let cursorX = (w - totalW) / 2
  pills.forEach((p, i) => {
    const pw = widths[i]
    drawRoundedRect(ctx, cursorX, pillY, pw, pillH, 28)
    ctx.fillStyle = p.bgColor
    ctx.fill()
    if (p.borderColor) {
      ctx.strokeStyle = p.borderColor
      ctx.lineWidth = 2
      ctx.stroke()
    }
    ctx.fillStyle = p.textColor
    ctx.fillText(p.text, cursorX + pw / 2, pillY + 38, pw - 24)
    cursorX += pw + pillGap
  })

  // Kotak QR anti-silau (#EAEAEA + quiet zone >= 4 modul + bezel gelap agar OLED tidak silau)
  const qrCanvas = document.createElement('canvas')
  drawQrToCanvas(
    qrCanvas,
    buildCompactGuestQrPayload({ token: input.inviteToken, eventSlug: input.eventSlug }),
    {
      modulePx: 16,
      padModules: QR_PASS_QUIET_ZONE_MODULES,
      dark: theme.qrModuleDark,
      light: theme.qrBoxBg,
      correctionLevel: correction.M,
    },
  )
  const qrSize = 600
  const innerPad = 24
  const bezelPad = 28
  const innerBoxSize = qrSize + innerPad * 2
  const boxSize = innerBoxSize + bezelPad * 2
  const boxX = (w - boxSize) / 2
  const boxY = pillY + pillH + 48

  // Bezel gelap di sekeliling kotak QR agar pengukur cahaya kamera tablet tidak dibanjiri putih
  drawRoundedRect(ctx, boxX, boxY, boxSize, boxSize, 32)
  ctx.fillStyle = theme.qrFrameBg
  ctx.fill()
  ctx.strokeStyle = theme.qrBoxBorder
  ctx.lineWidth = 3.5
  ctx.stroke()

  drawRoundedRect(ctx, boxX + bezelPad, boxY + bezelPad, innerBoxSize, innerBoxSize, 20)
  ctx.fillStyle = theme.qrBoxBg
  ctx.fill()

  ctx.imageSmoothingEnabled = false
  ctx.drawImage(
    qrCanvas,
    boxX + bezelPad + innerPad,
    boxY + bezelPad + innerPad,
    qrSize,
    qrSize,
  )
  ctx.imageSmoothingEnabled = true

  ctx.fillStyle = theme.codeColor
  ctx.font = '700 32px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(`Kode: ${input.inviteToken}`, w / 2, boxY + boxSize + 62, maxTextW)

  ctx.fillStyle = theme.footerColor
  ctx.font = '500 26px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  ctx.fillText('Tunjukkan Kartu QR ini di meja registrasi', w / 2, boxY + boxSize + 108, maxTextW)

  const slug = slugifyName(input.guestName)
  const filename = slug
    ? `kartu-qr-${slug}-${input.inviteToken}.png`
    : `kartu-qr-${input.inviteToken}.png`
  deliverCanvasPng(canvas, filename, `Kartu QR ${guestFullName}`)
}
