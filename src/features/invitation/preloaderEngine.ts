/**
 * Mesin progres & jaring pengaman (safety net) untuk Editorial Invitation Preloader.
 *
 * - Melacak `document.fonts.ready` + pra-muat gambar sampul/hero kritis di atas lipatan.
 * - Menjamin kehalusan tampilan minimum (`500ms`, atau `180ms` pada `prefers-reduced-motion`)
 *   agar muatan ter-cache tidak berkedip kasar.
 * - Menjamin batas waktu keras (`2800ms`) sehingga jaringan seluler lambat tidak pernah
 *   menjebak tamu di layar loading.
 */

export const PRELOADER_MIN_DURATION_MS = 500
export const PRELOADER_REDUCED_MIN_DURATION_MS = 180
export const PRELOADER_MAX_TIMEOUT_MS = 2800
export const PRELOADER_COMPLETE_BEAT_MS = 130

export interface PreloaderProgressComputation {
  percent: number
  readyToFinish: boolean
}

function easeOutCubic(t: number): number {
  const clamped = Math.max(0, Math.min(1, t))
  return 1 - Math.pow(1 - clamped, 3)
}

/**
 * Menghitung persentase tampilan halus (0..100) dari status aset nyata + waktu berlalu.
 * Bersifat murni & monoton ketika dikombinasikan dengan `Math.max(prev, next)`.
 */
export function computePreloaderDisplayProgress(params: {
  elapsedMs: number
  minDurationMs: number
  maxTimeoutMs: number
  assetRatio: number
  assetsReady: boolean
}): PreloaderProgressComputation {
  const elapsed = Math.max(0, params.elapsedMs)
  const minMs = Math.max(0, params.minDurationMs)
  const maxMs = Math.max(minMs, params.maxTimeoutMs)
  const ratio = Math.max(0, Math.min(1, params.assetRatio))
  const timedOut = elapsed >= maxMs

  if (timedOut) {
    return { percent: 100, readyToFinish: true }
  }

  if (params.assetsReady && elapsed >= minMs) {
    return { percent: 100, readyToFinish: true }
  }

  if (params.assetsReady) {
    const progressRatio = minMs > 0 ? easeOutCubic(elapsed / minMs) : 1
    const pct = Math.min(99, Math.max(12, Math.round(progressRatio * 99)))
    return { percent: pct, readyToFinish: false }
  }

  // Belum semua aset siap: gabungkan rasio aset nyata (65%) + pergerakan lembut (35%),
  // dibatasi maksimum 92% hingga aset benar-benar siap atau batas waktu 2,8 dtk tercapai.
  const smoothCrawl = 1 - Math.exp(-elapsed / 900)
  const blended = ratio * 0.65 + smoothCrawl * 0.35
  const pct = Math.min(92, Math.max(0, Math.round(blended * 92)))
  return { percent: pct, readyToFinish: false }
}

export interface PreloaderControllerOptions {
  imageUrls: readonly (string | null | undefined)[]
  externalReady?: boolean
  minDurationMs?: number
  maxTimeoutMs?: number
  completeBeatMs?: number
  waitForFonts?: () => Promise<void>
  preloadImage?: (url: string) => Promise<void>
  now?: () => number
  scheduleFrame?: (cb: () => void) => number
  cancelFrame?: (id: number) => void
  setTimeoutFn?: (cb: () => void, ms: number) => number
  clearTimeoutFn?: (id: number) => void
  onProgress: (percent: number) => void
  onFinish: () => void
}

export interface PreloaderController {
  start: () => void
  setExternalReady: (ready: boolean) => void
  destroy: () => void
}

function defaultWaitForFonts(): Promise<void> {
  if (typeof document === 'undefined') return Promise.resolve()
  const fonts = (document as Document & { fonts?: { ready?: Promise<unknown> } }).fonts
  if (!fonts?.ready || typeof fonts.ready.then !== 'function') {
    return Promise.resolve()
  }
  return fonts.ready.then(() => undefined).catch(() => undefined)
}

function defaultPreloadImage(url: string): Promise<void> {
  if (typeof Image === 'undefined') return Promise.resolve()
  return new Promise<void>((resolve) => {
    try {
      const img = new Image()
      img.decoding = 'async'
      img.src = url
      if (typeof img.decode === 'function') {
        img
          .decode()
          .then(() => resolve())
          .catch(() => resolve())
      } else if (img.complete) {
        resolve()
      } else {
        img.onload = () => resolve()
        img.onerror = () => resolve()
      }
    } catch {
      resolve()
    }
  })
}

function isLoadableUrl(raw: string | null | undefined): raw is string {
  if (!raw) return false
  const trimmed = raw.trim()
  return Boolean(trimmed) && (/^https?:\/\//i.test(trimmed) || trimmed.startsWith('/'))
}

/**
 * Pengendali siklus hidup Preloader berbasis `requestAnimationFrame` + timer batas keras.
 * Semua timer dan rAF dapat disuntikkan untuk pengujian unit deterministik.
 */
export function createPreloaderController(
  options: PreloaderControllerOptions,
): PreloaderController {
  const minDurationMs = options.minDurationMs ?? PRELOADER_MIN_DURATION_MS
  const maxTimeoutMs = Math.max(minDurationMs, options.maxTimeoutMs ?? PRELOADER_MAX_TIMEOUT_MS)
  const completeBeatMs = options.completeBeatMs ?? PRELOADER_COMPLETE_BEAT_MS
  const waitForFonts = options.waitForFonts ?? defaultWaitForFonts
  const preloadImage = options.preloadImage ?? defaultPreloadImage
  const now = options.now ?? (() => (typeof performance !== 'undefined' ? performance.now() : Date.now()))
  const scheduleFrame =
    options.scheduleFrame ??
    ((cb: () => void) =>
      typeof window !== 'undefined' && typeof window.requestAnimationFrame === 'function'
        ? window.requestAnimationFrame(() => cb())
        : (setTimeout(cb, 16) as unknown as number))
  const cancelFrame =
    options.cancelFrame ??
    ((id: number) => {
      if (typeof window !== 'undefined' && typeof window.cancelAnimationFrame === 'function') {
        window.cancelAnimationFrame(id)
      } else {
        clearTimeout(id)
      }
    })
  const setTimeoutFn =
    options.setTimeoutFn ?? ((cb: () => void, ms: number) => setTimeout(cb, ms) as unknown as number)
  const clearTimeoutFn =
    options.clearTimeoutFn ?? ((id: number) => clearTimeout(id as unknown as ReturnType<typeof setTimeout>))

  const uniqueUrls = Array.from(
    new Set(options.imageUrls.filter(isLoadableUrl).map((u) => u.trim())),
  )

  // Total tugas nyata = 1 (document.fonts.ready) + jumlah gambar unik
  const totalTasks = 1 + uniqueUrls.length
  let completedTasks = 0
  let internalAssetsDone = false
  let externalReady = options.externalReady ?? true
  let started = false
  let destroyed = false
  let finished = false
  let startTime = 0
  let lastPercent = 0
  let rafId: number | null = null
  let hardTimerId: number | null = null
  let beatTimerId: number | null = null

  const emitProgress = (next: number) => {
    const monotonic = Math.max(lastPercent, Math.min(100, Math.round(next)))
    if (monotonic !== lastPercent) {
      lastPercent = monotonic
      options.onProgress(monotonic)
    }
  }

  const triggerFinish = (immediate = false) => {
    if (destroyed || finished) return
    finished = true
    if (rafId !== null) {
      cancelFrame(rafId)
      rafId = null
    }
    if (hardTimerId !== null) {
      clearTimeoutFn(hardTimerId)
      hardTimerId = null
    }
    emitProgress(100)
    if (immediate || completeBeatMs <= 0) {
      options.onFinish()
      return
    }
    beatTimerId = setTimeoutFn(() => {
      beatTimerId = null
      if (!destroyed) options.onFinish()
    }, completeBeatMs)
  }

  const tick = () => {
    rafId = null
    if (destroyed || finished) return
    const elapsedMs = Math.max(0, now() - startTime)
    const assetRatio = totalTasks > 0 ? completedTasks / totalTasks : 1
    const allReady = internalAssetsDone && externalReady

    const computed = computePreloaderDisplayProgress({
      elapsedMs,
      minDurationMs,
      maxTimeoutMs,
      assetRatio,
      assetsReady: allReady,
    })

    emitProgress(computed.percent)

    if (computed.readyToFinish) {
      triggerFinish(false)
      return
    }

    rafId = scheduleFrame(tick)
  }

  const markOneTaskDone = () => {
    if (destroyed || finished) return
    completedTasks = Math.min(totalTasks, completedTasks + 1)
    if (completedTasks >= totalTasks) {
      internalAssetsDone = true
    }
  }

  return {
    start() {
      if (started || destroyed) return
      started = true
      startTime = now()
      options.onProgress(0)

      const runTask = (fn: () => Promise<void>) => {
        try {
          void Promise.resolve(fn()).then(markOneTaskDone, markOneTaskDone)
        } catch {
          markOneTaskDone()
        }
      }

      // 1. Lacak kesiapan font dokumen
      runTask(waitForFonts)

      // 2. Lacak pra-muat gambar sampul / hero kritis
      for (const url of uniqueUrls) {
        runTask(() => preloadImage(url))
      }

      // 3. Jaring pengaman batas waktu keras (2.8s)
      hardTimerId = setTimeoutFn(() => {
        hardTimerId = null
        triggerFinish(false)
      }, maxTimeoutMs)

      // 4. Jalankan loop animasi persentase halus via requestAnimationFrame
      rafId = scheduleFrame(tick)
    },

    setExternalReady(ready: boolean) {
      externalReady = ready
    },

    destroy() {
      destroyed = true
      if (rafId !== null) {
        cancelFrame(rafId)
        rafId = null
      }
      if (hardTimerId !== null) {
        clearTimeoutFn(hardTimerId)
        hardTimerId = null
      }
      if (beatTimerId !== null) {
        clearTimeoutFn(beatTimerId)
        beatTimerId = null
      }
    },
  }
}
