/**
 * Umpan balik audio & haptik berbasis Web Audio API untuk Mode Scan Meja Regis.
 *
 * - 100% offline (sintesis nada langsung, nol berkas audio jaringan).
 * - Tiga tanda suara yang tenang namun jelas di lobby ballroom:
 *   1. `success`   — lonceng dua nada naik lembut (E5 → B5), hangat dan bersih.
 *   2. `duplicate` — nada ganda lembut (A4 · A4), ramah untuk status sudah check-in.
 *   3. `error`     — nada turun rendah singkat (E4 → C4), jelas tanpa bunyi alarm keras.
 * - Membuka kunci `AudioContext` saat interaksi petugas pertama agar tidak diblokir
 *   kebijakan autoplay Safari/iPadOS.
 */

export type ScanAudioKind = 'success' | 'duplicate' | 'error'

type WebkitWindow = Window & {
  webkitAudioContext?: typeof AudioContext
}

let sharedCtx: AudioContext | null = null

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null
  const Ctor = window.AudioContext ?? (window as WebkitWindow).webkitAudioContext
  if (!Ctor) return null
  if (!sharedCtx) {
    try {
      sharedCtx = new Ctor()
    } catch {
      return null
    }
  }
  return sharedCtx
}

/** Buka kunci AudioContext pada gestur pengguna (ketuk Mode Scan / tombol kontrol). */
export function unlockScanAudio(): void {
  const ctx = getAudioContext()
  if (!ctx) return
  if (ctx.state === 'suspended') {
    void ctx.resume().catch(() => undefined)
  }
}

function scheduleTone(
  ctx: AudioContext,
  opts: {
    freq: number
    startAt: number
    duration: number
    gain: number
    type: OscillatorType
    harmonicFreq?: number
    harmonicGain?: number
  },
): void {
  const osc = ctx.createOscillator()
  const amp = ctx.createGain()
  osc.type = opts.type
  osc.frequency.setValueAtTime(opts.freq, opts.startAt)

  amp.gain.setValueAtTime(0.0001, opts.startAt)
  amp.gain.linearRampToValueAtTime(opts.gain, opts.startAt + 0.012)
  amp.gain.exponentialRampToValueAtTime(0.0001, opts.startAt + opts.duration)

  osc.connect(amp)
  amp.connect(ctx.destination)
  osc.start(opts.startAt)
  osc.stop(opts.startAt + opts.duration + 0.02)

  if (opts.harmonicFreq && opts.harmonicGain) {
    const over = ctx.createOscillator()
    const overAmp = ctx.createGain()
    over.type = 'sine'
    over.frequency.setValueAtTime(opts.harmonicFreq, opts.startAt)
    overAmp.gain.setValueAtTime(0.0001, opts.startAt)
    overAmp.gain.linearRampToValueAtTime(opts.harmonicGain, opts.startAt + 0.01)
    overAmp.gain.exponentialRampToValueAtTime(0.0001, opts.startAt + opts.duration * 0.8)
    over.connect(overAmp)
    overAmp.connect(ctx.destination)
    over.start(opts.startAt)
    over.stop(opts.startAt + opts.duration + 0.02)
  }
}

const HAPTIC_PATTERN: Record<ScanAudioKind, number | number[]> = {
  success: 24,
  duplicate: [22, 55, 22],
  error: [50, 40, 50],
}

/**
 * Putar suara + getaran haptik selaras frame saat hasil scan muncul.
 * Mengembalikan `true` bila audio berhasil dijadwalkan.
 */
export function playScanFeedback(
  kind: ScanAudioKind,
  opts?: { muted?: boolean; vibrate?: boolean },
): boolean {
  if (opts?.vibrate !== false && typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function') {
    try {
      navigator.vibrate(HAPTIC_PATTERN[kind])
    } catch {
      /* abaikan bila perangkat memblokir vibrasi */
    }
  }

  if (opts?.muted) return false

  const ctx = getAudioContext()
  if (!ctx) return false

  try {
    if (ctx.state === 'suspended') {
      void ctx.resume().catch(() => undefined)
    }
    const now = ctx.currentTime + 0.005

    if (kind === 'success') {
      // Lonceng concierge naik lembut (E5 → B5) dengan overtone hangat
      scheduleTone(ctx, {
        freq: 659.25,
        startAt: now,
        duration: 0.22,
        gain: 0.13,
        type: 'sine',
        harmonicFreq: 1318.5,
        harmonicGain: 0.025,
      })
      scheduleTone(ctx, {
        freq: 987.77,
        startAt: now + 0.075,
        duration: 0.3,
        gain: 0.15,
        type: 'sine',
        harmonicFreq: 1975.5,
        harmonicGain: 0.022,
      })
      return true
    }

    if (kind === 'duplicate') {
      // Nada ganda lembut (A4 · A4) untuk tamu yang sudah check-in
      scheduleTone(ctx, {
        freq: 440,
        startAt: now,
        duration: 0.11,
        gain: 0.11,
        type: 'sine',
      })
      scheduleTone(ctx, {
        freq: 440,
        startAt: now + 0.135,
        duration: 0.13,
        gain: 0.11,
        type: 'sine',
      })
      return true
    }

    // Tidak dikenali: dua nada turun halus (E4 → C4), tegas tanpa mengejutkan tamu
    scheduleTone(ctx, {
      freq: 329.63,
      startAt: now,
      duration: 0.13,
      gain: 0.11,
      type: 'triangle',
    })
    scheduleTone(ctx, {
      freq: 261.63,
      startAt: now + 0.125,
      duration: 0.18,
      gain: 0.1,
      type: 'triangle',
    })
    return true
  } catch {
    return false
  }
}

/** Hanya untuk pengujian unit agar state singleton dapat dibersihkan antar tes. */
export function resetScanAudioForTests(): void {
  sharedCtx = null
}
