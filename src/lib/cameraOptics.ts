/**
 * Helper optik kamera untuk Mode Scan NERO di ballroom redup (murni & teruji).
 *
 * Menangani:
 * 1. Pengaturan eksposur ballroom (`-1.0 EV`, dijepit ke `[min, max]` & diselaraskan ke `step`)
 *    agar layar OLED ponsel tamu tidak blooming menjadi kotak putih polos.
 * 2. Penguncian fokus kontinu (`focusMode: 'continuous'`) + bias titik tengah (`pointsOfInterest`)
 *    hanya bila dilaporkan didukung oleh `track.getCapabilities()`.
 * 3. Pemotongan ROI tengah (~65%) untuk mempercepat dekode QR & mengurangi latar pengganggu.
 * 4. Resolusi label kamera akurat (`Kamera depan` / `Kamera belakang` / `Kamera`) dari
 *    `track.getSettings().facingMode` atau label perangkat aktif.
 */

export const BALLROOM_EXPOSURE_EV = -1.0
export const SCAN_ROI_RATIO = 0.65
export const SCAN_ROI_MAX_EDGE_PX = 720

export interface ExposureRange {
  min: number
  max: number
  step?: number
}

export type ExtendedCameraCapabilities = MediaTrackCapabilities & {
  torch?: boolean
  exposureCompensation?: ExposureRange
  exposureMode?: string[]
  focusMode?: string[]
  pointsOfInterest?: boolean | { min?: number; max?: number }
}

export type ExtendedCameraConstraintSet = MediaTrackConstraintSet & {
  torch?: boolean
  exposureCompensation?: number
  exposureMode?: string
  focusMode?: string
  pointsOfInterest?: { x: number; y: number }[]
}

export interface CenterRoiRect {
  sx: number
  sy: number
  sw: number
  sh: number
  dw: number
  dh: number
}

export type CameraBadgeLabel = 'Kamera depan' | 'Kamera belakang' | 'Kamera'

/** Mengembalikan `true` bila kamera mendukung penurunan eksposur (Anti-Silau). */
export function supportsExposureCompensation(
  caps: ExtendedCameraCapabilities | null | undefined,
): caps is ExtendedCameraCapabilities & { exposureCompensation: ExposureRange } {
  const range = caps?.exposureCompensation
  if (!range) return false
  return (
    typeof range.min === 'number' &&
    typeof range.max === 'number' &&
    Number.isFinite(range.min) &&
    Number.isFinite(range.max) &&
    range.max > range.min &&
    range.min < 0
  )
}

/** Menjepit target EV (bawaan `-1.0 EV`) ke rentang sensor & menyelaraskan ke `step` kamera. */
export function computeClampedExposure(
  range: ExposureRange,
  targetEv: number = BALLROOM_EXPOSURE_EV,
): number {
  const clamped = Math.min(range.max, Math.max(range.min, targetEv))
  const step = range.step
  if (typeof step === 'number' && Number.isFinite(step) && step > 0) {
    const steps = Math.round((clamped - range.min) / step)
    const snapped = Math.min(range.max, Math.max(range.min, range.min + steps * step))
    return Math.round(snapped * 1000) / 1000
  }
  return Math.round(clamped * 1000) / 1000
}

/**
 * Menyusun constraint fokus kontinu + titik fokus pusat (`0.5, 0.5`) bila didukung kamera.
 * Mengembalikan pasangan `combined` dan `focusOnly` agar driver kamera yang menolak
 * `pointsOfInterest` tetap bisa mengaktifkan `focusMode: 'continuous'`.
 */
export function buildContinuousFocusConstraints(
  caps: ExtendedCameraCapabilities | null | undefined,
): {
  combined: ExtendedCameraConstraintSet | null
  focusOnly: ExtendedCameraConstraintSet | null
} {
  const supportsContinuousFocus =
    Array.isArray(caps?.focusMode) && caps.focusMode.includes('continuous')
  const supportsPoi = Boolean(caps?.pointsOfInterest)

  const focusOnly: ExtendedCameraConstraintSet | null = supportsContinuousFocus
    ? { focusMode: 'continuous' }
    : null

  if (!supportsContinuousFocus && !supportsPoi) {
    return { combined: null, focusOnly: null }
  }

  const combined: ExtendedCameraConstraintSet = {
    ...(supportsContinuousFocus ? { focusMode: 'continuous' } : {}),
    ...(supportsPoi ? { pointsOfInterest: [{ x: 0.5, y: 0.5 }] } : {}),
  }

  return { combined, focusOnly }
}

/**
 * Menghitung persegi potong tengah (~65%) selaras bingkai sudut viewfinder agar
 * dekode QR lebih cepat dan fokus hanya pada area kartu/ponsel di tengah.
 */
export function computeCenterRoiRect(
  videoWidth: number,
  videoHeight: number,
  ratio: number = SCAN_ROI_RATIO,
  maxEdgePx: number = SCAN_ROI_MAX_EDGE_PX,
): CenterRoiRect | null {
  if (
    !Number.isFinite(videoWidth) ||
    !Number.isFinite(videoHeight) ||
    videoWidth < 16 ||
    videoHeight < 16
  ) {
    return null
  }
  const safeRatio = Math.min(1, Math.max(0.35, ratio))
  const sw = Math.max(16, Math.round(videoWidth * safeRatio))
  const sh = Math.max(16, Math.round(videoHeight * safeRatio))
  const sx = Math.max(0, Math.floor((videoWidth - sw) / 2))
  const sy = Math.max(0, Math.floor((videoHeight - sh) / 2))

  const longest = Math.max(sw, sh)
  const scale = longest > maxEdgePx ? maxEdgePx / longest : 1
  const dw = Math.max(16, Math.round(sw * scale))
  const dh = Math.max(16, Math.round(sh * scale))

  return { sx, sy, sw, sh, dw, dh }
}

const BACK_CAMERA_LABEL_RE = /\b(back|rear|environment|belakang|world)\b/i
const FRONT_CAMERA_LABEL_RE =
  /\b(front|user|facetime|depan|selfie|integrated|webcam|hd camera|macbook|truedepth|built-in)\b/i

/**
 * Menurunkan label kamera jujur (`Kamera depan`, `Kamera belakang`, atau `Kamera`)
 * dari `track.getSettings().facingMode` nyata dan label perangkat aktif — tidak
 * pernah mengasumsikan `Kamera belakang` pada webcam desktop/laptop.
 */
export function resolveActiveCameraLabel(params: {
  settings?: Pick<MediaTrackSettings, 'facingMode' | 'deviceId'> | null
  trackLabel?: string | null
  devices?: readonly Pick<MediaDeviceInfo, 'deviceId' | 'label' | 'kind'>[]
}): CameraBadgeLabel {
  const facingMode = params.settings?.facingMode?.trim().toLowerCase()
  if (facingMode === 'user') return 'Kamera depan'
  if (facingMode === 'environment') return 'Kamera belakang'

  const activeDeviceId = params.settings?.deviceId
  const deviceLabel =
    activeDeviceId && params.devices
      ? params.devices.find((d) => d.kind === 'videoinput' && d.deviceId === activeDeviceId)?.label
      : undefined
  const label = (deviceLabel || params.trackLabel || '').trim()

  if (label) {
    if (BACK_CAMERA_LABEL_RE.test(label)) return 'Kamera belakang'
    if (FRONT_CAMERA_LABEL_RE.test(label)) return 'Kamera depan'
  }

  return 'Kamera'
}
