/**
 * Kartu "Akses Kru Hari-H" (1-Tap Crew Handoff Kit).
 *
 * Ditampilkan langsung setelah admin membuat acara baru dan selalu tersedia
 * di bagian atas Pengaturan Acara agar koordinator dapat menyerahkan akses
 * ke banyak tablet kru tanpa berbagi akun/kata sandi admin.
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, Download, Link2, QrCode, X } from 'lucide-react'
import { buildCrewAccessUrl, normalizeEventCode } from '../lib/eventPass'
import { useToast } from './ui'

export interface CrewAccessCardProps {
  eventName: string
  eventCode: string | null | undefined
  /** Lencana halus di kanan atas, mis. "Acara siap dipakai" tepat setelah buat acara. */
  badge?: string
  /** Aksi tutup opsional saat ditampilkan sebagai kartu sambutan pasca-pembuatan. */
  onDismiss?: () => void
  /** Aksi sekunder opsional di bagian bawah (mis. "Buka Layar Pintu" atau "Mode PIN Staf"). */
  footer?: React.ReactNode
}

async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
    const area = document.createElement('textarea')
    area.value = text
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    document.execCommand('copy')
    area.remove()
    return true
  } catch {
    return false
  }
}

function downloadCanvasPng(canvas: HTMLCanvasElement, filename: string): void {
  const trigger = (href: string, revoke?: boolean) => {
    const a = document.createElement('a')
    a.href = href
    a.download = filename
    a.rel = 'noopener'
    document.body.appendChild(a)
    a.click()
    a.remove()
    if (revoke) window.setTimeout(() => URL.revokeObjectURL(href), 2000)
  }

  if (typeof canvas.toBlob === 'function') {
    canvas.toBlob((blob) => {
      if (blob) trigger(URL.createObjectURL(blob), true)
      else trigger(canvas.toDataURL('image/png'))
    }, 'image/png')
    return
  }
  trigger(canvas.toDataURL('image/png'))
}

export default function CrewAccessCard({
  eventName,
  eventCode,
  badge,
  onDismiss,
  footer,
}: CrewAccessCardProps) {
  const toast = useToast()
  const qrCanvasRef = useRef<HTMLCanvasElement>(null)
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)
  const [copiedKind, setCopiedKind] = useState<'code' | 'link' | null>(null)

  const normalizedCode = useMemo(() => normalizeEventCode(eventCode ?? ''), [eventCode])
  const origin = typeof window !== 'undefined' ? window.location.origin : ''
  const crewUrl = useMemo(
    () => (normalizedCode ? buildCrewAccessUrl(normalizedCode, origin) : ''),
    [normalizedCode, origin],
  )
  const displayUrl = useMemo(() => {
    if (!crewUrl) return ''
    return crewUrl.replace(/^https?:\/\//i, '')
  }, [crewUrl])

  useEffect(() => () => clearTimeout(timerRef.current), [])

  useEffect(() => {
    const canvas = qrCanvasRef.current
    if (!canvas || !crewUrl) return
    let cancelled = false
    void import('../lib/qrPassCard').then(({ drawQrToCanvas }) => {
      if (cancelled) return
      drawQrToCanvas(canvas, crewUrl, {
        modulePx: 7,
        padModules: 2,
        dark: '#1F1D1B',
        light: '#FFFFFF',
      })
    })
    return () => {
      cancelled = true
    }
  }, [crewUrl])

  if (!normalizedCode) {
    return (
      <section className="card min-w-0 p-4 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-subtle text-mute">
            <QrCode size={20} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-2xl font-semibold text-ink">Akses Kru Hari-H</h2>
            <p className="mt-1 text-sm text-mute">
              Kode Acara belum tersedia untuk acara ini. Jalankan migrasi basis data terbaru lalu muat ulang halaman.
            </p>
          </div>
        </div>
      </section>
    )
  }

  const handleCopy = async (kind: 'code' | 'link') => {
    const target = kind === 'code' ? normalizedCode : crewUrl
    const ok = await copyText(target)
    if (!ok) {
      toast('Gagal menyalin otomatis. Salin langsung teks yang tampil.')
      return
    }
    setCopiedKind(kind)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopiedKind(null), 2000)
    toast(kind === 'code' ? 'Kode Acara disalin' : 'Link Kru disalin')
  }

  const handleDownloadQr = async () => {
    if (!crewUrl) return
    const { drawQrToCanvas } = await import('../lib/qrPassCard')
    const exportCanvas = document.createElement('canvas')
    drawQrToCanvas(exportCanvas, crewUrl, {
      modulePx: 22,
      padModules: 4,
      dark: '#1F1D1B',
      light: '#FFFFFF',
    })
    downloadCanvasPng(exportCanvas, `qr-kru-${normalizedCode.toLowerCase()}.png`)
    toast('QR Akses Tablet (PNG) diunduh')
  }

  return (
    <section
      className="card min-w-0 border-primary-solid/35 bg-surface p-4 sm:p-6"
      aria-label={`Akses Kru Hari-H untuk ${eventName}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <QrCode size={21} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-semibold text-ink">Akses Kru Hari-H</h2>
              {badge && (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-bold text-primary-text">
                  <Check size={12} aria-hidden /> {badge}
                </span>
              )}
            </div>
            <p className="mt-1 text-sm text-mute">
              Bagikan ke tablet kru WO untuk <strong className="text-ink">{eventName}</strong> — pasangkan tablet ke
              acara ini, lalu masuk dengan PIN petugas atau Admin.
            </p>
          </div>
        </div>
        {onDismiss && (
          <button
            type="button"
            onClick={onDismiss}
            aria-label="Tutup kartu akses kru"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-mute transition-colors hover:bg-subtle hover:text-ink"
          >
            <X size={17} aria-hidden />
          </button>
        )}
      </div>

      <div className="mt-5 grid grid-cols-1 items-center gap-4 md:grid-cols-[minmax(0,1fr)_auto]">
        {/* Kiri: Kode Acara + 1-Tap Salin Link Kru */}
        <div className="min-w-0 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-canvas px-4 py-3.5">
            <div className="min-w-0">
              <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-mute">Kode Acara</p>
              <p
                className="mt-0.5 font-mono text-2xl font-bold tracking-[0.18em] text-ink tabular-nums sm:text-3xl"
                translate="no"
              >
                {normalizedCode}
              </p>
            </div>
            <button
              type="button"
              onClick={() => void handleCopy('code')}
              className="btn-soft !min-h-[44px] shrink-0 !px-3.5 text-sm font-bold"
            >
              {copiedKind === 'code' ? (
                <>
                  <Check size={16} className="text-primary-text" aria-hidden /> Tersalin
                </>
              ) : (
                <>
                  <Copy size={16} aria-hidden /> Salin Kode
                </>
              )}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="button"
              onClick={() => void handleCopy('link')}
              className="btn-primary !min-h-[48px] flex-1 sm:flex-none"
            >
              {copiedKind === 'link' ? (
                <>
                  <Check size={18} aria-hidden /> Link Kru Tersalin
                </>
              ) : (
                <>
                  <Link2 size={18} aria-hidden /> Salin Link Kru
                </>
              )}
            </button>
            <button
              type="button"
              onClick={() => void handleDownloadQr()}
              className="btn-soft !min-h-[48px] !px-4 text-sm font-bold"
            >
              <Download size={17} aria-hidden /> Unduh QR
            </button>
          </div>

          <p className="truncate text-xs font-medium text-mute" title={crewUrl}>
            Tautan 1-ketuk: <span className="font-mono text-ink">{displayUrl}</span>
          </p>
        </div>

        {/* Kanan: QR Akses Tablet (latar putih wajib agar zona tenang QR selalu terbaca kamera di mode gelap) */}
        <div className="flex flex-col items-center rounded-2xl border border-line bg-canvas px-4 py-3.5 text-center">
          <div className="rounded-xl border border-line bg-white p-2.5">
            <canvas
              ref={qrCanvasRef}
              aria-label={`QR Akses Tablet untuk ${eventName}`}
              className="block h-[136px] w-[136px] [image-rendering:pixelated]"
            />
          </div>
          <p className="mt-2 text-xs font-semibold text-ink">QR Akses Tablet</p>
          <p className="text-[11px] text-mute">Pindai dengan kamera tablet kru</p>
        </div>
      </div>

      {footer && <div className="mt-4 border-t border-line/80 pt-3.5">{footer}</div>}
    </section>
  )
}
