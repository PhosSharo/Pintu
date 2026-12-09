/** Ikon SVG kustom (tanpa emoji). Ikon umum memakai lucide-react. */
import type { SVGProps } from 'react'

type P = SVGProps<SVGSVGElement> & { size?: number }

const base = (size = 24): SVGProps<SVGSVGElement> => ({
  width: size,
  height: size,
  viewBox: '0 0 24 24',
  fill: 'none',
  stroke: 'currentColor',
  strokeWidth: 1.8,
  strokeLinecap: 'round',
  strokeLinejoin: 'round',
  'aria-hidden': true,
})

/** Penjaga tata letak (Usher Utama) — cincin dengan kunci kecil. */
export function LeadUsherIcon({ size, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <circle cx="12" cy="9" r="4.2" />
      <path d="M4.2 20.4a8 8 0 0 1 15.6 0" />
      <rect x="16.4" y="13.4" width="5.2" height="4.4" rx="1.2" />
      <path d="M17.8 13.4v-1.2a1.2 1.2 0 0 1 2.4 0v1.2" />
    </svg>
  )
}

/** Dua cincin bertaut - logo aplikasi. */
export function RingsIcon({ size, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <circle cx="9" cy="14" r="5.5" />
      <circle cx="15.5" cy="14" r="5.5" />
      <path d="M7 5.2 9 2.5l2 2.7-2 1.6z" />
    </svg>
  )
}

/** Gapura pintu masuk - tab Pintu. */
export function GateIcon({ size, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M5 21V10a7 7 0 0 1 14 0v11" />
      <path d="M9 21v-9a3 3 0 0 1 6 0v9" />
      <path d="M3 21h18" />
    </svg>
  )
}

/** Meja bundar dengan kursi - tab Meja. */
export function RoundTableIcon({ size, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <circle cx="12" cy="12" r="4" />
      <circle cx="12" cy="3.8" r="1.4" />
      <circle cx="12" cy="20.2" r="1.4" />
      <circle cx="3.8" cy="12" r="1.4" />
      <circle cx="20.2" cy="12" r="1.4" />
    </svg>
  )
}

/** Kursi - indikator kapasitas. */
export function SeatIcon({ size, ...p }: P) {
  return (
    <svg {...base(size)} {...p}>
      <path d="M7 11V5a2 2 0 0 1 2-2h6a2 2 0 0 1 2 2v6" />
      <path d="M5 11h14v4H5z" />
      <path d="M7 15v6M17 15v6" />
    </svg>
  )
}
