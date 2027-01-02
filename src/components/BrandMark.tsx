/**
 * Emblem merek resmi NERO (`public/icon.svg`) yang terpusat untuk seluruh aplikasi.
 *
 * Merender `/icon.svg` dengan dimensi eksplisit (mencegah CLS) dan bingkai persegi
 * bersudut halus (`rounded-xl` untuk ukuran hero/idle, `rounded-lg` untuk ukuran
 * kecil/header) agar siluet gapura vertikal selalu duduk proporsional tanpa terpotong.
 */
export interface BrandMarkProps {
  /** Ukuran sisi persegi dalam piksel (bawaan 40). */
  size?: number
  /** Setel `true` bila ikon murni dekoratif di samping teks "NERO" agar pembaca layar tidak mengulang. */
  decorative?: boolean
  className?: string
}

function radiusClassFor(size: number): string {
  return size >= 44 ? 'rounded-xl' : 'rounded-lg'
}

export function BrandMark({
  size = 40,
  decorative = false,
  className = '',
}: BrandMarkProps) {
  const radius = radiusClassFor(size)
  return (
    <img
      src="/icon.svg"
      alt={decorative ? '' : 'NERO'}
      aria-hidden={decorative ? true : undefined}
      width={size}
      height={size}
      decoding="async"
      draggable={false}
      style={{ width: size, height: size }}
      className={`inline-block shrink-0 select-none object-cover ring-1 ring-ink/10 ${radius} ${className}`}
    />
  )
}

export default BrandMark
