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
  const light = opts?.light ?? '#FAF7F4'
  const dark = opts?.dark ?? '#1F3A33'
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

export function downloadQrPassCard(input: {
  inviteToken: string
  guestTitle: string | null
  guestName: string
  pax: number
  tableName?: string | null
  coupleNames?: string
}): void {
  const w = 1080
  const h = 1680
  const canvas = document.createElement('canvas')
  canvas.width = w
  canvas.height = h
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  const bg = '#FAF7F4'
  const ink = '#1F3A33'
  const sage = '#4E8A6E'
  ctx.fillStyle = bg
  ctx.fillRect(0, 0, w, h)

  ctx.fillStyle = sage
  ctx.fillRect(0, 0, w, 12)

  ctx.textAlign = 'center'
  ctx.fillStyle = ink
  ctx.font = '600 42px "Fraunces", Georgia, serif'
  const couple = input.coupleNames?.trim() || 'Kartu Tamu'
  ctx.fillText(couple, w / 2, 120)

  ctx.font = '500 36px "Plus Jakarta Sans", system-ui, sans-serif'
  const name = fullName({ title: input.guestTitle, name: input.guestName })
  ctx.fillText(name, w / 2, 200)

  ctx.font = '400 28px "Plus Jakarta Sans", system-ui, sans-serif'
  ctx.fillStyle = '#5C6B66'
  ctx.fillText(`${input.pax} orang`, w / 2, 260)
  if (input.tableName) {
    ctx.fillText(`Meja ${input.tableName}`, w / 2, 310)
  }

  const qrCanvas = document.createElement('canvas')
  drawQrToCanvas(qrCanvas, qrPassPayload(input.inviteToken), { modulePx: 10, padModules: 3 })
  const qrSize = Math.min(720, qrCanvas.width)
  const qrY = input.tableName ? 360 : 320
  ctx.drawImage(qrCanvas, (w - qrSize) / 2, qrY, qrSize, qrSize)

  ctx.fillStyle = '#5C6B66'
  ctx.font = '400 24px "Plus Jakarta Sans", system-ui, sans-serif'
  ctx.fillText('Tunjukkan QR ini di pintu masuk', w / 2, qrY + qrSize + 56)

  const url = canvas.toDataURL('image/png')
  const a = document.createElement('a')
  a.href = url
  a.download = `kartu-qr-${input.inviteToken}.png`
  a.click()
}