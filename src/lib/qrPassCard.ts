import { correction, generate } from 'lean-qr'
import { qrPassPayload } from './inviteToken'
import { fullName } from './guests'
import { formatTableBadgeLabel } from './format'

export function drawQrToCanvas(
  canvas: HTMLCanvasElement,
  payload: string,
  opts?: { modulePx?: number; padModules?: number; dark?: string; light?: string },
): void {
  const code = generate(payload, { minCorrectionLevel: correction.L })
  const size = code.size
  const modulePx = opts?.modulePx ?? 6
  const pad = opts?.padModules ?? 2
  const total = size + pad * 2
  canvas.width = total * modulePx
  canvas.height = total * modulePx
  const ctx = canvas.getContext('2d')
  if (!ctx) return
  const light = opts?.light ?? '#FFFFFF'
  const dark = opts?.dark ?? '#1F1D1B'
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

function triggerDownload(href: string, filename: string, revokeAfterMs?: number): void {
  const a = document.createElement('a')
  a.href = href
  a.download = filename
  a.rel = 'noopener'
  document.body.appendChild(a)
  a.click()
  a.remove()
  if (revokeAfterMs) {
    window.setTimeout(() => URL.revokeObjectURL(href), revokeAfterMs)
  }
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

export function downloadQrPassCard(input: {
  inviteToken: string
  guestTitle: string | null
  guestName: string
  pax: number
  tableName?: string | null
  coupleNames?: string
  eventDate?: string
  venueName?: string
}): void {
  const w = 1080
  const h = 1660
  const padX = 72
  const cardW = w - padX * 2
  const cardH = h - 144
  const cardX = padX
  const cardY = 72
  const maxTextW = cardW - 120

  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const bg = '#FAF7F4'
  const surface = '#FFFFFF'
  const subtle = '#F4EDE8'
  const line = '#EAE2DA'
  const ink = '#1F1D1B'
  const mute = '#5B544F'
  const sage = '#4E8A6E'
  const sageBg = '#DCECE3'
  const sageText = '#23533E'

  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)

  // Kartu boarding-pass utama
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 40)
  ctx.fillStyle = surface
  ctx.fill()
  ctx.strokeStyle = line
  ctx.lineWidth = 3
  ctx.stroke()

  // Pita sage di tepi atas kartu (clipped ke sudut membulat kartu)
  ctx.save()
  drawRoundedRect(ctx, cardX, cardY, cardW, cardH, 40)
  ctx.clip()
  ctx.fillStyle = sage
  ctx.fillRect(cardX, cardY, cardW, 20)
  ctx.restore()

  ctx.textAlign = 'center'

  // Header acara
  ctx.fillStyle = sageText
  ctx.font = '700 24px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  ctx.fillText('KARTU AKSES TAMU', w / 2, cardY + 88, maxTextW)

  ctx.fillStyle = ink
  ctx.font = '600 54px "Fraunces Variable", "Fraunces", Georgia, serif'
  const couple = input.coupleNames?.trim() || 'Kartu Akses Tamu'
  ctx.fillText(couple, w / 2, cardY + 166, maxTextW)

  const eventMetaParts = [input.eventDate?.trim(), input.venueName?.trim()].filter(Boolean)
  const hasEventMeta = eventMetaParts.length > 0
  if (hasEventMeta) {
    ctx.fillStyle = mute
    ctx.font = '500 28px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
    ctx.fillText(eventMetaParts.join('  ·  '), w / 2, cardY + 224, maxTextW)
  }

  // Garis perforasi tiket + takik kiri/kanan
  const dividerY = hasEventMeta ? cardY + 286 : cardY + 242
  ctx.save()
  ctx.strokeStyle = line
  ctx.lineWidth = 3
  ctx.setLineDash([12, 12])
  ctx.beginPath()
  ctx.moveTo(cardX + 36, dividerY)
  ctx.lineTo(cardX + cardW - 36, dividerY)
  ctx.stroke()
  ctx.restore()

  for (const notchX of [cardX, cardX + cardW]) {
    ctx.beginPath()
    ctx.arc(notchX, dividerY, 24, 0, Math.PI * 2)
    ctx.fillStyle = bg
    ctx.fill()
    ctx.strokeStyle = line
    ctx.lineWidth = 3
    ctx.stroke()
  }

  // Identitas tamu
  const guestTop = dividerY + 72
  ctx.fillStyle = mute
  ctx.font = '600 24px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  ctx.fillText('KEPADA YTH.', w / 2, guestTop, maxTextW)

  ctx.fillStyle = ink
  ctx.font = '700 44px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  const guestFullName = fullName({ title: input.guestTitle, name: input.guestName })
  ctx.fillText(guestFullName, w / 2, guestTop + 62, maxTextW)

  // Pil pax & meja
  const pillY = guestTop + 98
  const pills: { text: string; bgColor: string; textColor: string }[] = [
    { text: `${Math.max(1, input.pax)} orang`, bgColor: subtle, textColor: ink },
  ]
  const tableLabel = formatTableBadgeLabel(input.tableName)
  if (tableLabel) {
    pills.push({ text: tableLabel, bgColor: sageBg, textColor: sageText })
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
    ctx.fillStyle = p.textColor
    ctx.fillText(p.text, cursorX + pw / 2, pillY + 38, pw - 24)
    cursorX += pw + pillGap
  })

  // Kotak QR kontras tinggi
  const qrCanvas = document.createElement('canvas')
  drawQrToCanvas(qrCanvas, qrPassPayload(input.inviteToken), {
    modulePx: 14,
    padModules: 3,
    dark: ink,
    light: surface,
  })
  const qrSize = 620
  const boxPad = 36
  const boxSize = qrSize + boxPad * 2
  const boxX = (w - boxSize) / 2
  const boxY = pillY + pillH + 54

  drawRoundedRect(ctx, boxX, boxY, boxSize, boxSize, 28)
  ctx.fillStyle = surface
  ctx.fill()
  ctx.strokeStyle = line
  ctx.lineWidth = 3
  ctx.stroke()

  ctx.imageSmoothingEnabled = false
  ctx.drawImage(qrCanvas, boxX + boxPad, boxY + boxPad, qrSize, qrSize)
  ctx.imageSmoothingEnabled = true

  ctx.fillStyle = ink
  ctx.font = '700 32px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(`Kode: ${input.inviteToken}`, w / 2, boxY + boxSize + 64, maxTextW)

  ctx.fillStyle = mute
  ctx.font = '500 26px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  ctx.fillText('Tunjukkan Kartu QR ini di meja registrasi', w / 2, boxY + boxSize + 112, maxTextW)

  const slug = slugifyName(input.guestName)
  const filename = slug ? `kartu-qr-${slug}-${input.inviteToken}.png` : `kartu-qr-${input.inviteToken}.png`
  if (typeof canvas.toBlob === 'function') {
    canvas.toBlob((blob) => {
      if (blob) {
        const url = URL.createObjectURL(blob)
        triggerDownload(url, filename, 2000)
      } else {
        triggerDownload(canvas.toDataURL('image/png'), filename)
      }
    }, 'image/png')
    return
  }
  triggerDownload(canvas.toDataURL('image/png'), filename)
}