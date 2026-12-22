import { correction, generate } from 'lean-qr'
import { qrPassPayload } from './inviteToken'
import { fullName } from './guests'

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

export function downloadQrPassCard(input: {
  inviteToken: string
  guestTitle: string | null
  guestName: string
  pax: number
  tableName?: string | null
  coupleNames?: string
}): void {
  const w = 1080
  const h = 1620
  const maxTextW = w - 160
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const bg = '#FAF7F4'
  const card = '#FFFFFF'
  const line = '#EAE2DA'
  const ink = '#1F1D1B'
  const mute = '#5B544F'
  const sage = '#4E8A6E'

  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)

  ctx.fillStyle = sage
  ctx.fillRect(0, 0, w, 16)

  ctx.textAlign = 'center'
  ctx.fillStyle = mute
  ctx.font = '600 24px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  ctx.fillText('KARTU TAMU', w / 2, 92, maxTextW)

  ctx.fillStyle = ink
  ctx.font = '600 48px "Fraunces Variable", "Fraunces", Georgia, serif'
  const couple = input.coupleNames?.trim() || 'Undangan Resepsi'
  ctx.fillText(couple, w / 2, 162, maxTextW)

  ctx.font = '600 40px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  const name = fullName({ title: input.guestTitle, name: input.guestName })
  ctx.fillText(name, w / 2, 248, maxTextW)

  ctx.font = '500 30px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  ctx.fillStyle = mute
  const metaParts = [`${Math.max(1, input.pax)} orang`]
  if (input.tableName) metaParts.push(`Meja ${input.tableName}`)
  ctx.fillText(metaParts.join('  ·  '), w / 2, 306, maxTextW)

  const qrCanvas = document.createElement('canvas')
  drawQrToCanvas(qrCanvas, qrPassPayload(input.inviteToken), {
    modulePx: 12,
    padModules: 3,
    dark: ink,
    light: card,
  })
  const qrSize = 720
  const boxPad = 48
  const boxSize = qrSize + boxPad * 2
  const boxX = (w - boxSize) / 2
  const boxY = 376

  ctx.fillStyle = card
  ctx.strokeStyle = line
  ctx.lineWidth = 3
  ctx.fillRect(boxX, boxY, boxSize, boxSize)
  ctx.strokeRect(boxX, boxY, boxSize, boxSize)

  ctx.imageSmoothingEnabled = false
  ctx.drawImage(qrCanvas, boxX + boxPad, boxY + boxPad, qrSize, qrSize)
  ctx.imageSmoothingEnabled = true

  ctx.fillStyle = ink
  ctx.font = '600 30px ui-monospace, SFMono-Regular, Menlo, monospace'
  ctx.fillText(`Kode: ${input.inviteToken}`, w / 2, boxY + boxSize + 72, maxTextW)

  ctx.fillStyle = mute
  ctx.font = '500 26px "Plus Jakarta Sans Variable", "Plus Jakarta Sans", system-ui, sans-serif'
  ctx.fillText('Tunjukkan Kartu QR ini di meja registrasi', w / 2, boxY + boxSize + 124, maxTextW)

  const filename = `kartu-qr-${input.inviteToken}.png`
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