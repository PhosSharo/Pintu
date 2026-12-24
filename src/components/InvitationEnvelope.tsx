import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import './invitationEnvelope.css'

type EnvelopePhase = 'closed' | 'opening' | 'open'

export const ENVELOPE_AUTO_OPEN_DELAY_MS = 550
export const ENVELOPE_FLAP_CROSS_90_MS = 670
export const ENVELOPE_UNMOUNT_MS = 1840

export function invitationOpenedStorageKey(token: string): string {
  return `pintu_invite_opened_${token.trim()}`
}

export function shouldSkipInvitationEnvelope(token: string): boolean {
  if (typeof window === 'undefined') return false

  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return true
    }
  } catch {
    /* abaikan jika matchMedia tidak tersedia */
  }

  const clean = token.trim()
  if (!clean) return false

  try {
    return window.sessionStorage.getItem(invitationOpenedStorageKey(clean)) === '1'
  } catch {
    return false
  }
}

export function markInvitationEnvelopeOpened(token: string): void {
  if (typeof window === 'undefined') return
  const clean = token.trim()
  if (!clean) return
  try {
    window.sessionStorage.setItem(invitationOpenedStorageKey(clean), '1')
  } catch {
    /* abaikan pada mode privat ketat */
  }
}

/**
 * Menjadwalkan pembukaan amplop otomatis setelah frame pertama terlukis + jeda tenang
 * (`~550ms`), mengembalikan fungsi pembersih untuk membatalkan rAF dan timer.
 */
export function scheduleAutoOpenEnvelope(
  onOpen: () => void,
  delayMs: number = ENVELOPE_AUTO_OPEN_DELAY_MS,
): () => void {
  if (typeof window === 'undefined') return () => {}

  let rafId: number | null = null
  let timerId: number | null = null
  let cancelled = false

  const startTimer = () => {
    if (cancelled) return
    timerId = window.setTimeout(() => {
      timerId = null
      if (!cancelled) onOpen()
    }, delayMs)
  }

  if (typeof window.requestAnimationFrame === 'function') {
    rafId = window.requestAnimationFrame(() => {
      rafId = null
      startTimer()
    })
  } else {
    startTimer()
  }

  return () => {
    cancelled = true
    if (rafId !== null && typeof window.cancelAnimationFrame === 'function') {
      window.cancelAnimationFrame(rafId)
      rafId = null
    }
    if (timerId !== null) {
      window.clearTimeout(timerId)
      timerId = null
    }
  }
}

/* Motif daun/chevron emboss rendah-kontras (tanpa SVG <filter>), satu sisi lalu dicerminkan */
const MOBILE_TOP_CORNER_EMBOSS =
  'M8,12 L16,9 L14,17 M18,24 L26,21 L24,29 M29,36 L37,33 L36,41 M41,47 L49,44 L49,52 M54,57 L63,54 L63,62 M68,65 L77,62 L78,70 M83,72 L91,69 L92,76'

const MOBILE_FLAP_EDGE_LEFT_EMBOSS =
  'M9,225 L17,225 L14,218 M25,233 L33,233 L30,226 M41,241 L49,241 L46,234 M57,249 L65,249 L62,242 M73,257 L81,257 L78,250 M89,265 L97,265 L94,258 M105,273 L113,273 L110,266'

const MOBILE_BOTTOM_CORNER_EMBOSS =
  'M54,148 L60,141 L67,147 M57,134 L63,127 L70,133 M61,120 L67,113 L74,119 M65,106 L72,99 L78,106 M70,92 L77,85 L83,92 M75,78 L83,72 L89,79 M81,64 L89,58 L95,65 M88,50 L96,44 L101,52 M95,36 L103,31 L108,38' +
  ' M12,142 L17,135 L23,141 M14,127 L19,120 L25,126 M17,112 L22,105 L28,111 M20,97 L26,90 L31,97 M24,82 L30,76 L35,82'

const LANDSCAPE_FLAP_LEFT_EMBOSS =
  'M21,15 L28,11 L28,18 M36,22 L44,18 L44,25 M52,28 L60,24 L61,31 M69,34 L77,30 L78,37 M86,39 L94,35 L95,42 M103,43 L111,39 L112,46' +
  ' M13,32 L21,32 L18,25 M33,42 L41,42 L38,35 M53,52 L61,52 L58,45 M73,62 L81,62 L78,55 M93,72 L101,72 L98,65 M113,82 L121,82 L118,75 M133,92 L141,92 L138,85 M153,102 L161,102 L158,95 M173,112 L181,112 L178,105'

const LANDSCAPE_POCKET_LEFT_EMBOSS =
  'M46,329 L53,322 L59,329 M52,315 L59,308 L65,315 M58,301 L66,294 L72,301 M66,287 L73,281 L79,288 M74,273 L82,267 L88,274 M83,260 L91,254 L97,261 M93,247 L101,241 L107,248 M104,234 L112,229 L117,236' +
  ' M18,324 L24,317 L29,323 M21,309 L27,302 L32,308 M25,294 L31,288 L36,294 M30,280 L36,273 L41,280 M35,266 L41,260 L46,266'

function EmbossedStroke({ d, nonScaling }: { d: string; nonScaling?: boolean }) {
  const ve = nonScaling ? 'non-scaling-stroke' : undefined
  return (
    <>
      <path
        d={d}
        fill="none"
        stroke="#FFFFFF"
        strokeOpacity="0.55"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect={ve}
        transform="translate(0 0.8)"
      />
      <path
        d={d}
        fill="none"
        stroke="#4E7A61"
        strokeOpacity="0.16"
        strokeWidth="1.2"
        strokeLinecap="round"
        strokeLinejoin="round"
        vectorEffect={ve}
      />
    </>
  )
}

function EmbossedPair({
  d,
  width,
  nonScaling,
}: {
  d: string
  width: number
  nonScaling?: boolean
}) {
  return (
    <>
      <g>
        <EmbossedStroke d={d} nonScaling={nonScaling} />
      </g>
      <g transform={`translate(${width} 0) scale(-1 1)`}>
        <EmbossedStroke d={d} nonScaling={nonScaling} />
      </g>
    </>
  )
}

export interface InvitationEnvelopeProps {
  token: string
  children: ReactNode
}

export default function InvitationEnvelope({ token, children }: InvitationEnvelopeProps) {
  const [phase, setPhase] = useState<EnvelopePhase>(() =>
    shouldSkipInvitationEnvelope(token) ? 'open' : 'closed',
  )
  const [flapBehind, setFlapBehind] = useState(false)
  const startedRef = useRef(phase !== 'closed')
  const cancelAutoRef = useRef<(() => void) | null>(null)
  const flapTimerRef = useRef<number | null>(null)
  const doneTimerRef = useRef<number | null>(null)

  const clearTimers = useCallback(() => {
    if (cancelAutoRef.current) {
      cancelAutoRef.current()
      cancelAutoRef.current = null
    }
    if (flapTimerRef.current !== null) {
      window.clearTimeout(flapTimerRef.current)
      flapTimerRef.current = null
    }
    if (doneTimerRef.current !== null) {
      window.clearTimeout(doneTimerRef.current)
      doneTimerRef.current = null
    }
  }, [])

  const startOpening = useCallback(() => {
    if (startedRef.current) return
    startedRef.current = true
    clearTimers()
    markInvitationEnvelopeOpened(token)

    if (
      typeof window !== 'undefined' &&
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ) {
      setPhase('open')
      return
    }

    setPhase('opening')
    flapTimerRef.current = window.setTimeout(() => {
      setFlapBehind(true)
    }, ENVELOPE_FLAP_CROSS_90_MS)
    doneTimerRef.current = window.setTimeout(() => {
      setPhase('open')
    }, ENVELOPE_UNMOUNT_MS)
  }, [token, clearTimers])

  useEffect(() => clearTimers, [clearTimers])

  // Pembukaan otomatis setelah frame pertama terlukis + jeda tenang (~550ms)
  useEffect(() => {
    if (phase !== 'closed') return
    if (typeof window === 'undefined') return

    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      startedRef.current = true
      setPhase('open')
      return
    }

    const cancel = scheduleAutoOpenEnvelope(startOpening, ENVELOPE_AUTO_OPEN_DELAY_MS)
    cancelAutoRef.current = cancel
    return () => {
      cancel()
      if (cancelAutoRef.current === cancel) {
        cancelAutoRef.current = null
      }
    }
  }, [phase, startOpening])

  // Hormati perubahan prefers-reduced-motion saat animasi sedang berlangsung
  useEffect(() => {
    if (phase === 'open' || typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        startedRef.current = true
        clearTimers()
        setPhase('open')
      }
    }
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [phase, clearTimers])

  const isScrollable = phase === 'open'

  return (
    <div
      className={`invite-page h-dvh bg-canvas [overscroll-behavior-y:contain] ${
        isScrollable ? 'overflow-y-auto' : 'overflow-hidden'
      }`}
    >
      {/* Kartu tiket QR + Album terpasang sejak awal agar kanvas QR siap tanpa CLS */}
      <div
        className="invite-pass min-h-full"
        data-phase={phase}
        aria-hidden={phase !== 'open' ? true : undefined}
        inert={phase !== 'open'}
      >
        {children}
      </div>

      {/* Amplop 3-lapis tanpa teks: penuh layar di mobile, terbuka otomatis lalu unmount */}
      {phase !== 'open' && (
        <div className="env-overlay" data-phase={phase} aria-hidden>
          <div onPointerDown={startOpening} className="env-stage">
            <div className="env-body">
              {/* Lapisan 0: Dinding dalam amplop */}
              <div className="env-back" />

              {/* Kartu intipan putih tipis tanpa teks yang meluncur keluar saat tutup terbuka */}
              <div className="env-peek-clip">
                <div className="env-peek-card overflow-hidden">
                  <div className="h-1.5 bg-primary-solid" />
                </div>
              </div>

              {/* Lapisan 1: Badan & Saku Depan Katun Mulus (#F5F3EC) + Emboss Sudut Bawah */}
              <div className="env-pocket">
                {/* Mobile penuh layar (< 768px): saku melar mengikuti rasio layar apa pun */}
                <svg
                  viewBox="0 0 360 640"
                  preserveAspectRatio="none"
                  className="h-full w-full md:hidden"
                >
                  <path d="M0,228 L180,308 L360,228 V640 H0 Z" fill="#F5F3EC" />
                  <path
                    d="M0,228 L180,308 L360,228"
                    fill="none"
                    stroke="#DCD9CE"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                  {/* Bayangan lipatan V seragam tepat di bawah tepi tutup (tanpa filter SVG) */}
                  <g className="env-seam-shadow" fill="none" stroke="#1F2A24" strokeLinejoin="round">
                    <path
                      d="M0,229.5 L180,320.5 L360,229.5"
                      strokeOpacity="0.1"
                      strokeWidth="2.5"
                      vectorEffect="non-scaling-stroke"
                    />
                    <path
                      d="M0,232 L180,323 L360,232"
                      strokeOpacity="0.055"
                      strokeWidth="5"
                      vectorEffect="non-scaling-stroke"
                    />
                    <path
                      d="M0,235 L180,326 L360,235"
                      strokeOpacity="0.025"
                      strokeWidth="8"
                      vectorEffect="non-scaling-stroke"
                    />
                  </g>
                </svg>

                {/* Motif emboss sudut bawah mobile (proporsi asli, aman safe-area bawah) */}
                <svg
                  viewBox="0 0 116 156"
                  className="absolute bottom-[max(8px,env(safe-area-inset-bottom))] left-2 h-[156px] w-[116px] md:hidden"
                >
                  <EmbossedStroke d={MOBILE_BOTTOM_CORNER_EMBOSS} />
                </svg>
                <svg
                  viewBox="0 0 116 156"
                  className="absolute bottom-[max(8px,env(safe-area-inset-bottom))] right-2 h-[156px] w-[116px] -scale-x-100 md:hidden"
                >
                  <EmbossedStroke d={MOBILE_BOTTOM_CORNER_EMBOSS} />
                </svg>

                {/* Lanskap Desktop (>= 768px) */}
                <svg
                  viewBox="0 0 540 338"
                  preserveAspectRatio="xMidYMid slice"
                  className="hidden h-full w-full md:block"
                >
                  <path d="M0,32 L270,156 L540,32 V338 H0 Z" fill="#F5F3EC" />
                  <path
                    d="M0,32 L270,156 L540,32"
                    fill="none"
                    stroke="#DCD9CE"
                    strokeWidth="1"
                  />
                  <g className="env-seam-shadow" fill="none" stroke="#1F2A24" strokeLinejoin="round">
                    <path d="M0,33.5 L270,170 L540,33.5" strokeOpacity="0.1" strokeWidth="2.5" />
                    <path d="M0,36 L270,172.5 L540,36" strokeOpacity="0.055" strokeWidth="5" />
                    <path d="M0,39 L270,175.5 L540,39" strokeOpacity="0.025" strokeWidth="8" />
                  </g>
                  <EmbossedPair d={LANDSCAPE_POCKET_LEFT_EMBOSS} width={540} />
                </svg>
              </div>

              {/* Lapisan 2: Tutup V-Flap Atas (mencapai 50% tengah, rotateX -176deg) */}
              <div
                className="env-flap-scene"
                data-behind={flapBehind ? 'true' : undefined}
              >
                <div className="env-flap">
                  {/* Sisi luar tutup amplop */}
                  <div className="env-flap-face">
                    {/* Mobile penuh layar (< 768px) */}
                    <svg
                      viewBox="0 0 360 320"
                      preserveAspectRatio="none"
                      className="h-full w-full md:hidden"
                    >
                      <path
                        d="M0,0 H360 V228 L188,315 Q180,319 172,315 L0,228 Z"
                        fill="#EFECE3"
                      />
                      <path
                        d="M0,228 L172,315 Q180,319 188,315 L360,228"
                        fill="none"
                        stroke="#D5D2C6"
                        strokeWidth="1.2"
                        vectorEffect="non-scaling-stroke"
                      />
                      <path
                        d="M2,226.5 L172,313.5 Q180,317.5 188,313.5 L358,226.5"
                        fill="none"
                        stroke="#FFFFFF"
                        strokeOpacity="0.65"
                        strokeWidth="0.9"
                        vectorEffect="non-scaling-stroke"
                      />
                      <EmbossedPair d={MOBILE_FLAP_EDGE_LEFT_EMBOSS} width={360} nonScaling />
                    </svg>

                    {/* Motif emboss sudut atas mobile (proporsi asli, aman safe-area atas) */}
                    <svg
                      viewBox="0 0 102 84"
                      className="absolute left-2 top-[max(10px,env(safe-area-inset-top))] h-[84px] w-[102px] md:hidden"
                    >
                      <EmbossedStroke d={MOBILE_TOP_CORNER_EMBOSS} />
                    </svg>
                    <svg
                      viewBox="0 0 102 84"
                      className="absolute right-2 top-[max(10px,env(safe-area-inset-top))] h-[84px] w-[102px] -scale-x-100 md:hidden"
                    >
                      <EmbossedStroke d={MOBILE_TOP_CORNER_EMBOSS} />
                    </svg>

                    {/* Lanskap Desktop (>= 768px) */}
                    <svg
                      viewBox="0 0 540 169"
                      preserveAspectRatio="xMidYMid slice"
                      className="hidden h-full w-full md:block"
                    >
                      <path
                        d="M0,0 H540 V32 L279,164 Q270,168.5 261,164 L0,32 Z"
                        fill="#EFECE3"
                      />
                      <path
                        d="M0,32 L261,164 Q270,168.5 279,164 L540,32"
                        fill="none"
                        stroke="#D5D2C6"
                        strokeWidth="1.2"
                      />
                      <path
                        d="M2,30.5 L261,162.5 Q270,167 279,162.5 L538,30.5"
                        fill="none"
                        stroke="#FFFFFF"
                        strokeOpacity="0.65"
                        strokeWidth="0.9"
                      />
                      <EmbossedPair d={LANDSCAPE_FLAP_LEFT_EMBOSS} width={540} />
                    </svg>
                  </div>

                  {/* Sisi dalam tutup amplop (terlihat setelah melewati 90 derajat) */}
                  <div className="env-flap-face env-flap-face--back">
                    <svg
                      viewBox="0 0 360 320"
                      preserveAspectRatio="none"
                      className="h-full w-full md:hidden"
                    >
                      <path
                        d="M0,0 H360 V228 L188,315 Q180,319 172,315 L0,228 Z"
                        fill="#E7E4D9"
                        stroke="#D5D2C6"
                        strokeWidth="1"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                    <svg
                      viewBox="0 0 540 169"
                      preserveAspectRatio="xMidYMid slice"
                      className="hidden h-full w-full md:block"
                    >
                      <path
                        d="M0,0 H540 V32 L279,164 Q270,168.5 261,164 L0,32 Z"
                        fill="#E7E4D9"
                        stroke="#D5D2C6"
                        strokeWidth="1"
                      />
                    </svg>
                  </div>
                </div>
              </div>

              {/* Lapisan 3: Segel Lilin 3D (/wax.webp) murni di pusat amplop */}
              <div className="env-seal-anchor">
                <span className="env-seal-shadow" />
                <div className="env-seal-disc h-32 w-32">
                  <span className="absolute h-[72%] w-[72%] rounded-full bg-[#5C7861]" />
                  <img
                    src="/wax.webp"
                    alt=""
                    width={128}
                    height={128}
                    decoding="async"
                    fetchPriority="high"
                    draggable={false}
                    className="relative h-full w-full select-none object-contain"
                  />
                </div>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  )
}
