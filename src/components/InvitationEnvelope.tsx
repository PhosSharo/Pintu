import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import '@fontsource-variable/fraunces/wght-italic.css'
import './invitationEnvelope.css'

type EnvelopePhase = 'closed' | 'opening' | 'open'

const FLAP_CROSS_90_MS = 155
const ENVELOPE_UNMOUNT_MS = 860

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

export interface InvitationEnvelopeProps {
  token: string
  coupleTitle: string
  monogram: string
  guestName: string
  children: ReactNode
}

export default function InvitationEnvelope({
  token,
  coupleTitle,
  monogram,
  guestName,
  children,
}: InvitationEnvelopeProps) {
  const [phase, setPhase] = useState<EnvelopePhase>(() =>
    shouldSkipInvitationEnvelope(token) ? 'open' : 'closed',
  )
  const [flapBehind, setFlapBehind] = useState(false)
  const flapTimerRef = useRef<number | null>(null)
  const doneTimerRef = useRef<number | null>(null)

  const clearTimers = useCallback(() => {
    if (flapTimerRef.current !== null) {
      window.clearTimeout(flapTimerRef.current)
      flapTimerRef.current = null
    }
    if (doneTimerRef.current !== null) {
      window.clearTimeout(doneTimerRef.current)
      doneTimerRef.current = null
    }
  }, [])

  useEffect(() => clearTimers, [clearTimers])

  useEffect(() => {
    if (phase === 'open' || typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(prefers-reduced-motion: reduce)')
    if (mq.matches) {
      clearTimers()
      setPhase('open')
      return
    }
    const onChange = (event: MediaQueryListEvent) => {
      if (event.matches) {
        clearTimers()
        setPhase('open')
      }
    }
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [phase, clearTimers])

  const handleOpen = useCallback(() => {
    if (phase !== 'closed') return
    markInvitationEnvelopeOpened(token)

    if (typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      setPhase('open')
      return
    }

    setPhase('opening')
    clearTimers()
    flapTimerRef.current = window.setTimeout(() => {
      setFlapBehind(true)
    }, FLAP_CROSS_90_MS)
    doneTimerRef.current = window.setTimeout(() => {
      setPhase('open')
    }, ENVELOPE_UNMOUNT_MS)
  }, [phase, token, clearTimers])

  const isScrollable = phase === 'open'

  return (
    <div
      className={`invite-page h-dvh bg-canvas [overscroll-behavior-y:contain] ${
        isScrollable ? 'overflow-y-auto' : 'overflow-hidden'
      }`}
    >
      {/* Kartu QR terpasang sejak awal agar kanvas QR siap tampil tanpa jeda maupun CLS */}
      <div
        className="invite-pass min-h-full"
        data-phase={phase}
        aria-hidden={phase !== 'open' ? true : undefined}
        inert={phase !== 'open'}
      >
        {children}
      </div>

      {/* Amplop 3-lapis: di-unmount penuh begitu terbuka agar scroll & klik tanpa beban */}
      {phase !== 'open' && (
        <div className="env-overlay" data-phase={phase}>
          <button
            type="button"
            onClick={handleOpen}
            aria-label={`Buka undangan ${coupleTitle} untuk ${guestName}`}
            className="env-trigger aspect-[9/16] max-h-[82dvh] w-full max-w-[360px] md:aspect-[16/10] md:max-h-none md:w-[540px] md:max-w-[540px]"
          >
            <div className="env-body">
              {/* Lapisan 0: Dinding dalam amplop */}
              <div className="env-back" aria-hidden />

              {/* Kartu intipan putih tipis yang meluncur keluar dari saku saat tutup terbuka */}
              <div className="env-peek-clip" aria-hidden>
                <div className="env-peek-card overflow-hidden">
                  <div className="h-1 bg-primary-solid" />
                  <div className="px-4 pt-4 text-center">
                    <p className="text-[9px] font-bold uppercase tracking-[0.22em] text-primary-text">
                      Kartu Akses Tamu
                    </p>
                    <p className="mt-1 truncate font-display text-sm font-semibold text-[#1F2A24]">
                      {coupleTitle}
                    </p>
                  </div>
                </div>
              </div>

              {/* Lapisan 1: Badan & Saku Depan Katun + Cap Alamat */}
              <div className="env-pocket" aria-hidden>
                {/* Geometri lipatan V ultra-ringan (tanpa filter SVG) */}
                <svg
                  viewBox="0 0 100 100"
                  preserveAspectRatio="none"
                  className="h-full w-full"
                >
                  <path d="M0,0 L50,26 L100,0 L100,100 L0,100 Z" fill="#F4F0E8" />
                  <path d="M0,0 L28,52 L0,100 Z" fill="#EFEAE0" />
                  <path d="M100,0 L72,52 L100,100 Z" fill="#EFEAE0" />
                  <path
                    d="M0,100 L37,79 Q50,74 63,79 L100,100 Z"
                    fill="#F4F0E8"
                  />
                  <path
                    d="M0,0 L50,26 L100,0"
                    fill="none"
                    stroke="#D8CFC0"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                  <path
                    d="M0,100 L37,79 Q50,74 63,79 L100,100"
                    fill="none"
                    stroke="#DFD7C9"
                    strokeWidth="1"
                    vectorEffect="non-scaling-stroke"
                  />
                </svg>

                {/* Garis bingkai deboss tipis ala kertas surat undangan */}
                <div className="pointer-events-none absolute inset-3 rounded-[14px] border border-[#DDD5C7]/60" />

                {/* Cap alamat tamu bagian bawah saku depan */}
                <div className="absolute inset-x-7 bottom-[11%] flex flex-col items-center md:inset-x-10 md:bottom-[7%]">
                  {/* Aksen botani simetris minimalis senada dengan rangkaian daun segel */}
                  <svg
                    viewBox="0 0 120 18"
                    className="mb-3 h-3.5 w-24 text-[#4E7A61] opacity-35 md:mb-2 md:h-3 md:w-20"
                    fill="none"
                  >
                    <path
                      d="M52,9 C40,9 26,9 12,11 M68,9 C80,9 94,9 108,11"
                      stroke="currentColor"
                      strokeWidth="1.1"
                      strokeLinecap="round"
                    />
                    <path
                      d="M42,9 C38,4 32,4 29,8 M30,10 C25,14 20,14 17,11 M78,9 C82,4 88,4 91,8 M90,10 C95,14 100,14 103,11"
                      stroke="currentColor"
                      strokeWidth="1.1"
                      strokeLinecap="round"
                    />
                    <circle cx="60" cy="9" r="1.8" fill="currentColor" />
                  </svg>

                  <p className="text-[10px] font-semibold uppercase tracking-[0.22em] text-[#5B544F]">
                    Kepada Yth.
                  </p>
                  <p className="mt-1.5 line-clamp-2 font-display text-[1.45rem] font-medium leading-snug text-[#1F2A24] [overflow-wrap:anywhere] md:mt-1 md:text-[1.35rem]">
                    {guestName}
                  </p>
                </div>
              </div>

              {/* Lapisan 2: Tutup Segitiga Atas 3D (rotateX -176deg) */}
              <div
                className="env-flap-scene"
                data-behind={flapBehind ? 'true' : undefined}
                aria-hidden
              >
                <div className="env-flap">
                  {/* Sisi luar tutup amplop */}
                  <div className="env-flap-face">
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="h-full w-full overflow-visible"
                    >
                      <path
                        d="M0,0 L100,0 L53,95 Q50,100 47,95 Z"
                        fill="#EFEAE0"
                        stroke="#D8CFC0"
                        strokeWidth="1"
                        vectorEffect="non-scaling-stroke"
                      />
                      <path
                        d="M4,2 L48.5,89 Q50,92 51.5,89 L96,2"
                        fill="none"
                        stroke="#E3DCCF"
                        strokeWidth="0.85"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                  </div>
                  {/* Sisi dalam tutup amplop (terlihat setelah melewati 90 derajat) */}
                  <div className="env-flap-face env-flap-face--back">
                    <svg
                      viewBox="0 0 100 100"
                      preserveAspectRatio="none"
                      className="h-full w-full overflow-visible"
                    >
                      <path
                        d="M0,0 L100,0 L53,95 Q50,100 47,95 Z"
                        fill="#E7E1D5"
                        stroke="#D8CFC0"
                        strokeWidth="1"
                        vectorEffect="non-scaling-stroke"
                      />
                    </svg>
                  </div>
                </div>
              </div>

              {/* Lapisan 3: Segel Lilin 3D (/wax.webp) & Monogram Pasangan */}
              <div className="env-seal-anchor" aria-hidden>
                <span className="env-seal-shadow" />
                <div className="env-seal-disc h-24 w-24 md:h-28 md:w-28">
                  <span className="absolute h-[72%] w-[72%] rounded-full bg-[#5C7861]" />
                  <img
                    src="/wax.webp"
                    alt=""
                    width={112}
                    height={112}
                    decoding="async"
                    fetchPriority="high"
                    draggable={false}
                    className="relative h-full w-full select-none object-contain"
                  />
                  <span className="env-monogram font-display text-[19px] font-medium italic tracking-[0.04em] md:text-[22px]">
                    {monogram}
                  </span>
                </div>
              </div>

              {/* Bisikan halus di bawah segel */}
              <p className="env-whisper px-4 text-[11px] font-medium tracking-[0.06em] text-[#5B544F]">
                Ketuk segel untuk membuka
              </p>
            </div>
          </button>
        </div>
      )}
    </div>
  )
}
