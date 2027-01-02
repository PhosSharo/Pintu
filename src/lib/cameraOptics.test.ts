import { describe, expect, it } from 'vitest'
import {
  BALLROOM_EXPOSURE_EV,
  SCAN_ROI_RATIO,
  buildContinuousFocusConstraints,
  computeCenterRoiRect,
  computeClampedExposure,
  resolveActiveCameraLabel,
  supportsExposureCompensation,
} from './cameraOptics'

describe('exposureCompensation (mode Anti-Silau ballroom)', () => {
  it('mendeteksi dukungan exposureCompensation hanya bila sensor bisa menurunkan EV', () => {
    expect(supportsExposureCompensation(null)).toBe(false)
    expect(supportsExposureCompensation({})).toBe(false)
    expect(supportsExposureCompensation({ exposureCompensation: { min: 0, max: 2 } })).toBe(false)
    expect(supportsExposureCompensation({ exposureCompensation: { min: -2, max: 2, step: 0.25 } })).toBe(
      true,
    )
  })

  it('menjepit target -1.0 EV ke rentang sensor dan menyelaraskannya ke step kamera', () => {
    expect(BALLROOM_EXPOSURE_EV).toBe(-1.0)
    expect(computeClampedExposure({ min: -2, max: 2, step: 0.5 }, -1.0)).toBe(-1)
    expect(computeClampedExposure({ min: -0.6, max: 0.6, step: 0.2 }, -1.0)).toBe(-0.6)
    expect(computeClampedExposure({ min: -3, max: 3, step: 0.3 }, -1.0)).toBe(-0.9)
    expect(computeClampedExposure({ min: -2, max: 2 }, 0)).toBe(0)
  })
})

describe('buildContinuousFocusConstraints', () => {
  it('menggabungkan continuous focus + center pointsOfInterest hanya bila didukung', () => {
    expect(buildContinuousFocusConstraints(null)).toEqual({ combined: null, focusOnly: null })

    expect(
      buildContinuousFocusConstraints({
        focusMode: ['manual', 'continuous'],
        pointsOfInterest: true,
      }),
    ).toEqual({
      combined: {
        focusMode: 'continuous',
        pointsOfInterest: [{ x: 0.5, y: 0.5 }],
      },
      focusOnly: { focusMode: 'continuous' },
    })

    expect(buildContinuousFocusConstraints({ focusMode: ['continuous'] })).toEqual({
      combined: { focusMode: 'continuous' },
      focusOnly: { focusMode: 'continuous' },
    })
  })
})

describe('computeCenterRoiRect', () => {
  it('memotong 65% area tengah secara simetris dan membatasi sisi panjang demi kecepatan dekode', () => {
    expect(SCAN_ROI_RATIO).toBe(0.65)
    expect(computeCenterRoiRect(0, 720)).toBeNull()

    const roi1280 = computeCenterRoiRect(1280, 720)
    expect(roi1280).toEqual({
      sx: 224,
      sy: 126,
      sw: 832,
      sh: 468,
      dw: 720,
      dh: 405,
    })

    const roi640 = computeCenterRoiRect(640, 480)
    expect(roi640).toEqual({
      sx: 112,
      sy: 84,
      sw: 416,
      sh: 312,
      dw: 416,
      dh: 312,
    })
  })
})

describe('resolveActiveCameraLabel', () => {
  it('memprioritaskan settings.facingMode lalu label perangkat dan jatuh bersih ke Kamera', () => {
    expect(resolveActiveCameraLabel({ settings: { facingMode: 'user' } })).toBe('Kamera depan')
    expect(resolveActiveCameraLabel({ settings: { facingMode: 'environment' } })).toBe(
      'Kamera belakang',
    )

    // Webcam laptop tanpa facingMode tidak boleh melabeli dirinya "Kamera belakang"
    expect(
      resolveActiveCameraLabel({
        settings: { deviceId: 'cam-1' },
        devices: [{ deviceId: 'cam-1', kind: 'videoinput', label: 'Integrated Webcam HD' }],
      }),
    ).toBe('Kamera depan')

    expect(
      resolveActiveCameraLabel({
        settings: { deviceId: 'cam-2' },
        devices: [{ deviceId: 'cam-2', kind: 'videoinput', label: 'Back Ultra Wide Camera' }],
      }),
    ).toBe('Kamera belakang')

    expect(
      resolveActiveCameraLabel({
        settings: { deviceId: 'cam-3' },
        devices: [{ deviceId: 'cam-3', kind: 'videoinput', label: 'Capture Card 01' }],
      }),
    ).toBe('Kamera')

    expect(resolveActiveCameraLabel({})).toBe('Kamera')
  })
})
