import { useEffect, useRef, useState } from 'react'
import { X } from 'lucide-react'
import { Modal } from './ui'

type Props = {
  open: boolean
  onClose: () => void
  onScan: (raw: string) => void
}

export default function CameraQrScanner({ open, onClose, onScan }: Props) {
  const videoRef = useRef<HTMLVideoElement>(null)
  const pausedRef = useRef(false)
  const onScanRef = useRef(onScan)
  const onCloseRef = useRef(onClose)
  onScanRef.current = onScan
  onCloseRef.current = onClose
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) return
    pausedRef.current = false
    setError(null)
    let stream: MediaStream | null = null
    let raf = 0
    let stopped = false

    const cleanup = () => {
      stopped = true
      cancelAnimationFrame(raf)
      stream?.getTracks().forEach((t) => t.stop())
      stream = null
      if (videoRef.current) videoRef.current.srcObject = null
    }

    const loop = async (detector: { detect: (src: ImageBitmapSource) => Promise<{ rawValue: string }[]> }) => {
      if (stopped || pausedRef.current) return
      const video = videoRef.current
      if (video && video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA) {
        try {
          const codes = await detector.detect(video)
          const raw = codes[0]?.rawValue?.trim()
          if (raw) {
            pausedRef.current = true
            onScanRef.current(raw)
            onCloseRef.current()
            cleanup()
            return
          }
        } catch {
          /* lewati frame */
        }
      }
      raf = requestAnimationFrame(() => void loop(detector))
    }

    void (async () => {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: { facingMode: { ideal: 'environment' } },
          audio: false,
        })
        const video = videoRef.current
        if (!video || stopped) {
          cleanup()
          return
        }
        video.srcObject = stream
        await video.play()

        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        let detector: { detect: (src: ImageBitmapSource) => Promise<{ rawValue: string }[]> }
        if (typeof window !== 'undefined' && 'BarcodeDetector' in window) {
          const BarcodeDetectorCtor = (
            window as Window & {
              BarcodeDetector: new (opts: { formats: string[] }) => typeof detector
            }
          ).BarcodeDetector
          detector = new BarcodeDetectorCtor({ formats: ['qr_code'] })
        } else {
          const mod = await import('barcode-detector')
          detector = new mod.BarcodeDetector({ formats: ['qr_code'] })
        }
        void loop(detector)
      } catch {
        setError('Kamera tidak dapat dibuka. Izinkan akses kamera lalu coba lagi.')
      }
    })()

    return cleanup
  }, [open])

  if (!open) return null

  return (
    <Modal onClose={onClose} title="Scan QR Tamu" wide>
      <div className="space-y-3">
        {error ? (
          <p className="rounded-xl border border-warn-text/30 bg-warn-bg px-3 py-2 text-sm text-warn-text">{error}</p>
        ) : (
          <p className="text-sm text-mute">Arahkan kamera ke kode QR pada kartu tamu.</p>
        )}
        <div className="relative overflow-hidden rounded-2xl border border-line bg-black">
          <video ref={videoRef} className="max-h-[min(60vh,480px)] w-full object-cover" playsInline muted />
        </div>
        <button type="button" className="btn-ghost w-full" onClick={onClose}>
          <X size={16} aria-hidden /> Tutup
        </button>
      </div>
    </Modal>
  )
}