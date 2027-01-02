import { afterEach, describe, expect, it, vi } from 'vitest'
import { playScanFeedback, resetScanAudioForTests, unlockScanAudio } from './scanAudio'

function createFakeAudioContext() {
  const oscCalls: { freq: number; type: OscillatorType; startAt: number; stopAt: number }[] = []
  const resume = vi.fn(async () => undefined)
  const ctx = {
    state: 'suspended' as AudioContextState,
    currentTime: 1.0,
    destination: {},
    resume,
    createOscillator: () => {
      const rec = { freq: 0, type: 'sine' as OscillatorType, startAt: 0, stopAt: 0 }
      oscCalls.push(rec)
      return {
        set type(v: OscillatorType) {
          rec.type = v
        },
        get type() {
          return rec.type
        },
        frequency: {
          setValueAtTime: (val: number) => {
            rec.freq = val
          },
        },
        connect: vi.fn(),
        start: (t: number) => {
          rec.startAt = t
        },
        stop: (t: number) => {
          rec.stopAt = t
        },
      }
    },
    createGain: () => ({
      gain: {
        setValueAtTime: vi.fn(),
        linearRampToValueAtTime: vi.fn(),
        exponentialRampToValueAtTime: vi.fn(),
      },
      connect: vi.fn(),
    }),
  }
  return { ctx, oscCalls, resume }
}

afterEach(() => {
  resetScanAudioForTests()
  vi.unstubAllGlobals()
})

describe('scanAudio (Web Audio API chimes & fallback aman)', () => {
  it('aman menjadi no-op tanpa melempar galat saat AudioContext tidak tersedia', () => {
    vi.stubGlobal('window', {})
    vi.stubGlobal('navigator', {})
    expect(() => unlockScanAudio()).not.toThrow()
    expect(playScanFeedback('success')).toBe(false)
  })

  it('mensintesis lonceng distinct untuk success, duplicate, dan error serta menghormati muted', () => {
    const fake = createFakeAudioContext()
    const vibrate = vi.fn()
    vi.stubGlobal('window', {
      AudioContext: function MockAudioContext() {
        return fake.ctx
      },
    })
    vi.stubGlobal('navigator', { vibrate })

    unlockScanAudio()
    expect(fake.resume).toHaveBeenCalledTimes(1)

    expect(playScanFeedback('success')).toBe(true)
    expect(vibrate).toHaveBeenCalledWith(24)
    expect(fake.oscCalls.some((o) => o.freq === 659.25)).toBe(true)
    expect(fake.oscCalls.some((o) => o.freq === 987.77)).toBe(true)

    const beforeDup = fake.oscCalls.length
    expect(playScanFeedback('duplicate')).toBe(true)
    expect(fake.oscCalls.slice(beforeDup).map((o) => o.freq)).toEqual([440, 440])

    const beforeErr = fake.oscCalls.length
    expect(playScanFeedback('error')).toBe(true)
    expect(fake.oscCalls.slice(beforeErr).map((o) => o.freq)).toEqual([329.63, 261.63])

    // Saat dibisukan, tidak ada oscillator baru yang dijadwalkan
    const beforeMute = fake.oscCalls.length
    expect(playScanFeedback('success', { muted: true })).toBe(false)
    expect(fake.oscCalls.length).toBe(beforeMute)
  })
})
