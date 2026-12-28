/**
 * Lembar/Modal Tambah Foto untuk Album Acara (`/a/:slug`).
 *
 * - Mobile (`< 768px`): bottom sheet slide-up dengan kurva iOS (`--ease-drawer`).
 * - Desktop (`>= 768px`): modal ringkas di tengah layar dengan dukungan drag-and-drop.
 * - Urutan aksi jelas: Kamera HP (utama, tajam di ruangan redup) -> Pilih dari Galeri
 *   (multi-foto), seluruh foto disimpan dalam warna asli natural tanpa filter tambahan.
 */
import { useEffect, useState, type DragEvent } from 'react'
import { Camera, Images, X } from 'lucide-react'

export interface AlbumPostSheetProps {
  open: boolean
  usedCount: number
  maxPhotos: number
  remaining: number
  onPickNativeCamera: () => void
  onPickGallery: () => void
  onDropFiles: (files: FileList) => void
  onClose: () => void
}

export default function AlbumPostSheet({
  open,
  usedCount,
  maxPhotos,
  remaining,
  onPickNativeCamera,
  onPickGallery,
  onDropFiles,
  onClose,
}: AlbumPostSheetProps) {
  const [dropActive, setDropActive] = useState(false)

  useEffect(() => {
    if (!open) {
      setDropActive(false)
      return
    }
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault()
        onClose()
      }
    }
    window.addEventListener('keydown', onKeyDown)
    return () => window.removeEventListener('keydown', onKeyDown)
  }, [onClose, open])

  if (!open) return null

  const isQuotaFull = remaining <= 0
  const progressRatio = maxPhotos > 0 ? Math.min(1, usedCount / maxPhotos) : 0

  const handleDragOver = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    if (!isQuotaFull) setDropActive(true)
  }

  const handleDragLeave = (e: DragEvent<HTMLDivElement>) => {
    if (e.currentTarget.contains(e.relatedTarget as Node | null)) return
    setDropActive(false)
  }

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDropActive(false)
    if (isQuotaFull) return
    const files = e.dataTransfer?.files
    if (files && files.length > 0) {
      onDropFiles(files)
      onClose()
    }
  }

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center md:items-center md:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="album-post-sheet-title"
    >
      {/* Latar gelap lembut (tanpa backdrop-blur) */}
      <button
        type="button"
        aria-label="Tutup lembar tambah foto"
        onClick={onClose}
        className="album-sheet-backdrop absolute inset-0 bg-[var(--scrim-backdrop)]"
      />

      {/* Panel sheet mobile / modal desktop */}
      <div
        onDragOver={handleDragOver}
        onDragLeave={handleDragLeave}
        onDrop={handleDrop}
        className={`album-sheet-panel album-modal-panel relative z-10 w-full max-w-md overflow-hidden rounded-t-[24px] border-t border-line bg-surface shadow-soft md:rounded-[24px] md:border ${
          dropActive ? 'ring-2 ring-primary-solid' : ''
        }`}
        style={{ paddingBottom: 'max(1.25rem, env(safe-area-inset-bottom))' }}
      >
        {/* Pegangan visual mobile */}
        <div className="flex justify-center pt-2.5 md:hidden" aria-hidden>
          <span className="h-1 w-9 rounded-full bg-line" />
        </div>

        {/* Kepala editorial + indikator sisa kuota */}
        <div className="flex items-start justify-between gap-3 px-5 pb-3 pt-3.5 md:pt-5">
          <div className="min-w-0 flex-1">
            <h2
              id="album-post-sheet-title"
              className="font-display text-xl font-normal leading-snug text-ink"
            >
              Bagikan Foto
            </h2>
            <p className="mt-0.5 text-xs font-medium tabular-nums text-mute">
              {isQuotaFull
                ? `Kuota penuh (${usedCount}/${maxPhotos} foto)`
                : `Sisa ${remaining} dari ${maxPhotos} foto di Foto Saya`}
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup"
            className="album-press flex h-9 w-9 shrink-0 items-center justify-center rounded-full border border-line/90 bg-canvas text-mute transition-[transform,background-color,color] duration-150 hover:bg-subtle hover:text-ink"
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        {/* Batang kuota ramping 3px */}
        <div className="px-5">
          <div className="h-[3px] overflow-hidden rounded-full bg-subtle">
            <div
              className={`album-progress-fill h-full w-full rounded-full ${
                isQuotaFull ? 'bg-warn-text' : 'bg-primary-solid'
              }`}
              style={{ transform: `scaleX(${Math.max(0.02, progressRatio)})` }}
            />
          </div>
          {isQuotaFull && (
            <p className="mt-2.5 rounded-xl bg-warn-bg px-3.5 py-2 text-xs font-medium text-warn-text">
              Kuota fotomu sudah penuh. Hapus salah satu foto di Foto Saya bila ingin mengganti.
            </p>
          )}
        </div>

        {/* Aksi utama bertumpuk — Kamera HP (hijau NERO konsisten) & Pilih dari Galeri */}
        <div className="mt-4 space-y-2.5 px-5 pb-1">
          <button
            type="button"
            disabled={isQuotaFull}
            onClick={() => {
              onClose()
              onPickNativeCamera()
            }}
            className="album-press flex w-full items-center gap-3.5 rounded-2xl bg-[var(--album-forest)] px-4 py-3.5 text-left text-[var(--album-forest-ink)] transition-[transform,opacity] duration-150 hover:opacity-95 disabled:opacity-40"
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/15">
              <Camera size={19} aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold leading-snug">Kamera HP</span>
              <span className="block text-xs text-white/85">
                Hasil paling tajam di cahaya ruangan maupun malam
              </span>
            </span>
          </button>

          <button
            type="button"
            disabled={isQuotaFull}
            onClick={() => {
              onClose()
              onPickGallery()
            }}
            className={`album-press flex w-full items-center gap-3.5 rounded-2xl border px-4 py-3.5 text-left transition-[transform,background-color,border-color,opacity] duration-150 disabled:opacity-40 ${
              dropActive
                ? 'border-primary-solid bg-primary-bg/50 text-ink'
                : 'border-line bg-canvas/70 text-ink hover:bg-subtle'
            }`}
          >
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-bg/85 text-primary-text">
              <Images size={18} aria-hidden />
            </span>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-semibold leading-snug">
                {dropActive ? 'Lepaskan foto di sini' : 'Pilih dari Galeri'}
              </span>
              <span className="block text-xs text-mute">
                Unggah beberapa foto sekaligus dari perangkatmu
              </span>
            </span>
          </button>
        </div>
      </div>
    </div>
  )
}
