/**
 * Antrean unggah latar belakang yang tahan sinyal ballroom untuk Album Acara.
 *
 * - Menegakkan kuota tamu sejak awal (termasuk saat memilih banyak file sekaligus
 *   atau memotret beruntun dengan cepat).
 * - Memproses dan mengunggah gambar secara berurutan (konkurensi 1) melalui
 *   `processAlbumPhoto` -> `uploadAndRegisterAlbumPhoto` agar memori Safari ponsel
 *   tidak pernah melonjak.
 * - Menyimpan hasil kompresi siap-unggah pada item gagal agar "Coba lagi" langsung
 *   mengirim ulang tanpa memproses ulang Canvas dan tanpa kehilangan foto.
 * - Otomatis mencabut seluruh URL `blob:` saat berhasil, dihapus, atau unmount.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { uploadAndRegisterAlbumPhoto } from './albumApi'
import { remainingQuota } from './helpers'
import { processAlbumPhoto } from './imagePipeline'
import type {
  AlbumErrorCode,
  AlbumFilterId,
  AlbumPhoto,
  ProcessedAlbumPhoto,
} from './types'

export type AlbumUploadItemStatus = 'queued' | 'processing' | 'uploading' | 'error'

export interface AlbumUploadQueueItem {
  localId: string
  previewUrl: string
  filterUsed: AlbumFilterId
  status: AlbumUploadItemStatus
  progress: number
  errorMessage: string | null
  errorCode: AlbumErrorCode | null
  createdAt: number
}

export interface EnqueueFilesResult {
  accepted: number
  skippedForQuota: number
  skippedInvalid: number
  latestPreviewUrl: string | null
}

export type CaptureVideoFrameResult =
  | { ok: true; localId: string; previewUrl: string }
  | { ok: false; reason: 'quota_full' | 'not_ready' | 'failed'; message: string }

interface InternalUploadJob {
  localId: string
  filterUsed: AlbumFilterId
  file?: File
  processed?: ProcessedAlbumPhoto
}

export interface UseAlbumUploadQueueOptions {
  slug: string | null
  eventId: string | null
  deviceToken: string
  maxPhotosPerGuest: number
  persistedPhotoCount: number
  onUploaded: (photo: AlbumPhoto, nextPhotoCount: number) => void
}

const IMAGE_EXT_RE = /\.(jpe?g|png|webp|heic|heif|avif|gif)$/i

/** Memeriksa apakah berkas layak diproses sebagai foto (termasuk fallback ekstensi di ponsel). */
export function isAcceptableAlbumImageFile(file: Pick<File, 'type' | 'name'>): boolean {
  const mime = (file.type || '').trim().toLowerCase()
  if (mime.startsWith('image/')) return true
  if (!mime && IMAGE_EXT_RE.test(file.name || '')) return true
  return false
}

/**
 * Menyaring berkas gambar yang valid dan memotong jumlahnya sesuai sisa kuota tamu.
 */
export function selectFilesWithinQuota<T extends Pick<File, 'type' | 'name'>>(
  files: readonly T[],
  availableSlots: number,
): { accepted: T[]; skippedForQuota: number; skippedInvalid: number } {
  const safeSlots = Math.max(0, Math.floor(Number.isFinite(availableSlots) ? availableSlots : 0))
  const validFiles: T[] = []
  let skippedInvalid = 0

  for (const file of files) {
    if (isAcceptableAlbumImageFile(file)) {
      validFiles.push(file)
    } else {
      skippedInvalid += 1
    }
  }

  const accepted = validFiles.slice(0, safeSlots)
  const skippedForQuota = Math.max(0, validFiles.length - accepted.length)
  return { accepted, skippedForQuota, skippedInvalid }
}

function createLocalQueueId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `q_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`
}

function countReservedSlots(items: readonly AlbumUploadQueueItem[]): number {
  let count = 0
  for (const item of items) {
    if (item.status === 'error' && item.errorCode === 'QUOTA_FULL') continue
    count += 1
  }
  return count
}

export function useAlbumUploadQueue({
  slug,
  eventId,
  deviceToken,
  maxPhotosPerGuest,
  persistedPhotoCount,
  onUploaded,
}: UseAlbumUploadQueueOptions) {
  const [items, setItems] = useState<AlbumUploadQueueItem[]>([])
  const [pendingCaptures, setPendingCaptures] = useState(0)

  const itemsRef = useRef<AlbumUploadQueueItem[]>([])
  const jobsRef = useRef<Map<string, InternalUploadJob>>(new Map())
  const ownedUrlsRef = useRef<Set<string>>(new Set())
  const pumpingRef = useRef(false)
  const mountedRef = useRef(true)
  const pendingCapturesRef = useRef(0)

  const configRef = useRef({
    slug,
    eventId,
    deviceToken,
    maxPhotosPerGuest,
    persistedPhotoCount,
    onUploaded,
  })
  configRef.current.slug = slug
  configRef.current.eventId = eventId
  configRef.current.deviceToken = deviceToken
  configRef.current.maxPhotosPerGuest = maxPhotosPerGuest
  configRef.current.onUploaded = onUploaded

  const persistedCountRef = useRef(persistedPhotoCount)
  useEffect(() => {
    persistedCountRef.current = persistedPhotoCount
  }, [persistedPhotoCount])

  const sessionKey = `${slug ?? ''}:${eventId ?? ''}`
  const sessionKeyRef = useRef(sessionKey)
  sessionKeyRef.current = sessionKey

  const createTrackedUrl = useCallback((blob: Blob): string => {
    const url = URL.createObjectURL(blob)
    ownedUrlsRef.current.add(url)
    return url
  }, [])

  const revokeTrackedUrl = useCallback((url: string | null | undefined) => {
    if (!url) return
    if (ownedUrlsRef.current.has(url)) {
      URL.revokeObjectURL(url)
      ownedUrlsRef.current.delete(url)
    }
  }, [])

  const commitItems = useCallback((next: AlbumUploadQueueItem[]) => {
    itemsRef.current = next
    if (mountedRef.current) {
      setItems(next)
    }
  }, [])

  const updateItem = useCallback(
    (localId: string, updater: (prev: AlbumUploadQueueItem) => AlbumUploadQueueItem) => {
      const curr = itemsRef.current
      let changed = false
      const next = curr.map((item) => {
        if (item.localId !== localId) return item
        changed = true
        return updater(item)
      })
      if (changed) commitItems(next)
    },
    [commitItems],
  )

  const computeAvailableSlots = useCallback((): number => {
    const reserved = countReservedSlots(itemsRef.current) + pendingCapturesRef.current
    return remainingQuota(
      configRef.current.maxPhotosPerGuest,
      persistedCountRef.current + reserved,
    )
  }, [])

  const pumpQueue = useCallback(async () => {
    if (pumpingRef.current) return
    pumpingRef.current = true

    try {
      while (mountedRef.current) {
        const currentSlug = configRef.current.slug
        const currentEventId = configRef.current.eventId
        const currentDevice = configRef.current.deviceToken
        const startedSessionKey = sessionKeyRef.current
        if (!currentSlug || !currentEventId || !currentDevice) break

        // Ambil item antrean terlama (FIFO) sementara urutan tampilan tetap terbaru di atas.
        let nextItem: AlbumUploadQueueItem | undefined
        for (let i = itemsRef.current.length - 1; i >= 0; i--) {
          if (itemsRef.current[i].status === 'queued') {
            nextItem = itemsRef.current[i]
            break
          }
        }
        if (!nextItem) break

        const localId = nextItem.localId
        const job = jobsRef.current.get(localId)
        if (!job) {
          revokeTrackedUrl(nextItem.previewUrl)
          commitItems(itemsRef.current.filter((item) => item.localId !== localId))
          continue
        }

        try {
          let processed = job.processed
          if (!processed) {
            if (!job.file) {
              throw new Error('Berkas foto tidak tersedia lagi untuk diproses.')
            }
            updateItem(localId, (prev) => ({
              ...prev,
              status: 'processing',
              progress: 30,
              errorMessage: null,
              errorCode: null,
            }))

            processed = await processAlbumPhoto(job.file, job.filterUsed)
            if (!mountedRef.current || sessionKeyRef.current !== startedSessionKey) break
            if (!jobsRef.current.has(localId)) continue

            // Simpan hasil kompresi siap unggah dan bebaskan File mentah + URL besar.
            job.processed = processed
            job.file = undefined

            const compactPreviewUrl = createTrackedUrl(processed.thumbBlob)
            const oldPreviewUrl = itemsRef.current.find((i) => i.localId === localId)?.previewUrl
            updateItem(localId, (prev) => ({
              ...prev,
              previewUrl: compactPreviewUrl,
              progress: 55,
            }))
            revokeTrackedUrl(oldPreviewUrl)
          }

          if (!mountedRef.current || sessionKeyRef.current !== startedSessionKey) break
          if (!jobsRef.current.has(localId)) continue

          updateItem(localId, (prev) => ({
            ...prev,
            status: 'uploading',
            progress: 75,
            errorMessage: null,
            errorCode: null,
          }))

          const result = await uploadAndRegisterAlbumPhoto({
            slug: currentSlug,
            eventId: currentEventId,
            deviceToken: currentDevice,
            filterUsed: job.filterUsed,
            processed,
          })

          if (!mountedRef.current || sessionKeyRef.current !== startedSessionKey) break

          if (result.ok) {
            const finishedItem = itemsRef.current.find((i) => i.localId === localId)
            jobsRef.current.delete(localId)
            persistedCountRef.current = Math.max(persistedCountRef.current, result.data.photoCount)
            commitItems(itemsRef.current.filter((item) => item.localId !== localId))
            revokeTrackedUrl(finishedItem?.previewUrl)
            configRef.current.onUploaded(result.data.photo, result.data.photoCount)
          } else {
            updateItem(localId, (prev) => ({
              ...prev,
              status: 'error',
              progress: 0,
              errorMessage: result.message,
              errorCode: result.code,
            }))
          }
        } catch (err) {
          if (!mountedRef.current || sessionKeyRef.current !== startedSessionKey) break
          const message =
            err instanceof Error && err.message.trim()
              ? err.message
              : 'Gagal mengunggah foto. Silakan coba lagi.'
          updateItem(localId, (prev) => ({
            ...prev,
            status: 'error',
            progress: 0,
            errorMessage: message,
            errorCode: 'UNKNOWN',
          }))
        }
      }
    } finally {
      pumpingRef.current = false
    }
  }, [commitItems, createTrackedUrl, revokeTrackedUrl, updateItem])

  // Bersihkan seluruh antrean saat slug berubah atau komponen unmount.
  const prevSessionKeyRef = useRef(sessionKey)
  useEffect(() => {
    if (prevSessionKeyRef.current === sessionKey) return
    prevSessionKeyRef.current = sessionKey
    for (const url of ownedUrlsRef.current) {
      URL.revokeObjectURL(url)
    }
    ownedUrlsRef.current.clear()
    jobsRef.current.clear()
    pendingCapturesRef.current = 0
    setPendingCaptures(0)
    commitItems([])
  }, [sessionKey, commitItems])

  useEffect(() => {
    mountedRef.current = true
    const ownedUrls = ownedUrlsRef.current
    const jobs = jobsRef.current
    return () => {
      mountedRef.current = false
      for (const url of ownedUrls) {
        URL.revokeObjectURL(url)
      }
      ownedUrls.clear()
      jobs.clear()
    }
  }, [])

  const enqueueFiles = useCallback(
    (fileList: FileList | readonly File[], filterUsed: AlbumFilterId): EnqueueFilesResult => {
      const files = Array.from(fileList)
      if (files.length === 0) {
        return { accepted: 0, skippedForQuota: 0, skippedInvalid: 0, latestPreviewUrl: null }
      }

      const available = computeAvailableSlots()
      const { accepted, skippedForQuota, skippedInvalid } = selectFilesWithinQuota(files, available)

      if (accepted.length === 0) {
        return { accepted: 0, skippedForQuota, skippedInvalid, latestPreviewUrl: null }
      }

      const now = Date.now()
      const newItems: AlbumUploadQueueItem[] = []
      for (let i = 0; i < accepted.length; i++) {
        const file = accepted[i]
        const localId = createLocalQueueId()
        const previewUrl = createTrackedUrl(file)
        jobsRef.current.set(localId, {
          localId,
          filterUsed,
          file,
        })
        newItems.push({
          localId,
          previewUrl,
          filterUsed,
          status: 'queued',
          progress: 12,
          errorMessage: null,
          errorCode: null,
          createdAt: now + i,
        })
      }

      // Letakkan yang paling baru dipilih di awal daftar agar langsung terlihat di Rollmu.
      const orderedNew = [...newItems].reverse()
      commitItems([...orderedNew, ...itemsRef.current])
      void pumpQueue()

      return {
        accepted: accepted.length,
        skippedForQuota,
        skippedInvalid,
        latestPreviewUrl: orderedNew[0]?.previewUrl ?? null,
      }
    },
    [commitItems, computeAvailableSlots, createTrackedUrl, pumpQueue],
  )

  const captureVideoFrame = useCallback(
    async (
      video: HTMLVideoElement,
      filterUsed: AlbumFilterId,
    ): Promise<CaptureVideoFrameResult> => {
      if (!configRef.current.slug || !configRef.current.eventId) {
        return {
          ok: false,
          reason: 'not_ready',
          message: 'Album belum siap menerima foto.',
        }
      }
      if (computeAvailableSlots() <= 0) {
        return {
          ok: false,
          reason: 'quota_full',
          message: 'Roll kamu sudah penuh.',
        }
      }
      if (video.videoWidth <= 0 || video.videoHeight <= 0) {
        return {
          ok: false,
          reason: 'not_ready',
          message: 'Kamera masih menyesuaikan fokus. Coba sesaat lagi.',
        }
      }

      const startedSessionKey = sessionKeyRef.current
      pendingCapturesRef.current += 1
      if (mountedRef.current) setPendingCaptures(pendingCapturesRef.current)

      try {
        const processed = await processAlbumPhoto(video, filterUsed)
        if (!mountedRef.current || sessionKeyRef.current !== startedSessionKey) {
          return { ok: false, reason: 'failed', message: 'Sesi pengambilan foto dibatalkan.' }
        }

        const localId = createLocalQueueId()
        const previewUrl = createTrackedUrl(processed.thumbBlob)
        jobsRef.current.set(localId, {
          localId,
          filterUsed,
          processed,
        })

        const nextItem: AlbumUploadQueueItem = {
          localId,
          previewUrl,
          filterUsed,
          status: 'queued',
          progress: 45,
          errorMessage: null,
          errorCode: null,
          createdAt: Date.now(),
        }

        commitItems([nextItem, ...itemsRef.current])
        void pumpQueue()

        return { ok: true, localId, previewUrl }
      } catch (err) {
        return {
          ok: false,
          reason: 'failed',
          message:
            err instanceof Error && err.message.trim()
              ? err.message
              : 'Gagal menangkap gambar dari kamera.',
        }
      } finally {
        pendingCapturesRef.current = Math.max(0, pendingCapturesRef.current - 1)
        if (mountedRef.current) setPendingCaptures(pendingCapturesRef.current)
      }
    },
    [commitItems, computeAvailableSlots, createTrackedUrl, pumpQueue],
  )

  const retryItem = useCallback(
    (localId: string) => {
      const target = itemsRef.current.find((item) => item.localId === localId)
      if (!target || target.status !== 'error') return
      if (target.errorCode === 'QUOTA_FULL') return

      updateItem(localId, (prev) => ({
        ...prev,
        status: 'queued',
        progress: jobsRef.current.get(localId)?.processed ? 45 : 15,
        errorMessage: null,
        errorCode: null,
      }))
      void pumpQueue()
    },
    [pumpQueue, updateItem],
  )

  const retryAllFailed = useCallback(() => {
    let anyRetried = false
    const next = itemsRef.current.map((item) => {
      if (item.status !== 'error' || item.errorCode === 'QUOTA_FULL') return item
      anyRetried = true
      return {
        ...item,
        status: 'queued' as const,
        progress: jobsRef.current.get(item.localId)?.processed ? 45 : 15,
        errorMessage: null,
        errorCode: null,
      }
    })
    if (anyRetried) {
      commitItems(next)
      void pumpQueue()
    }
  }, [commitItems, pumpQueue])

  const dismissItem = useCallback(
    (localId: string) => {
      const target = itemsRef.current.find((item) => item.localId === localId)
      if (!target) return
      jobsRef.current.delete(localId)
      commitItems(itemsRef.current.filter((item) => item.localId !== localId))
      revokeTrackedUrl(target.previewUrl)
    },
    [commitItems, revokeTrackedUrl],
  )

  // Saat sinyal kembali pulih di gedung resepsi, otomatis kirim ulang item gagal jaringan.
  useEffect(() => {
    const handleOnline = () => {
      const hasNetworkErrors = itemsRef.current.some(
        (item) => item.status === 'error' && item.errorCode === 'NETWORK_ERROR',
      )
      if (!hasNetworkErrors) return
      const next = itemsRef.current.map((item) => {
        if (item.status !== 'error' || item.errorCode !== 'NETWORK_ERROR') return item
        return {
          ...item,
          status: 'queued' as const,
          progress: jobsRef.current.get(item.localId)?.processed ? 45 : 15,
          errorMessage: null,
          errorCode: null,
        }
      })
      commitItems(next)
      void pumpQueue()
    }

    window.addEventListener('online', handleOnline)
    return () => window.removeEventListener('online', handleOnline)
  }, [commitItems, pumpQueue])

  const reservedSlotCount = useMemo(
    () => countReservedSlots(items) + pendingCaptures,
    [items, pendingCaptures],
  )

  const activeUploadCount = useMemo(
    () =>
      items.filter(
        (item) =>
          item.status === 'queued' ||
          item.status === 'processing' ||
          item.status === 'uploading',
      ).length + pendingCaptures,
    [items, pendingCaptures],
  )

  const failedCount = useMemo(
    () => items.filter((item) => item.status === 'error').length,
    [items],
  )

  const remainingSlots = useMemo(
    () => remainingQuota(maxPhotosPerGuest, persistedPhotoCount + reservedSlotCount),
    [maxPhotosPerGuest, persistedPhotoCount, reservedSlotCount],
  )

  return {
    items,
    activeUploadCount,
    failedCount,
    reservedSlotCount,
    remainingSlots,
    enqueueFiles,
    captureVideoFrame,
    retryItem,
    retryAllFailed,
    dismissItem,
  }
}
