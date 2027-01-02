/**
 * Emblem merek resmi NERO (`public/icon.svg`) yang terpusat untuk seluruh aplikasi.
 *
 * Merender `/icon.svg` dengan dimensi eksplisit (mencegah CLS), klip sudut bersih
 * (`rounded-xl`/`rounded-2xl`/`rounded-full`), dan `object-cover` agar seragam
 * di mode Terang maupun Gelap.
 */
export interface BrandMarkProps {
  /** Ukuran sisi persegi dalam piksel (bawaan 40). */
  size?: number
  /** Bentuk potongan ikon: `'rounded'` (bawaan) atau `'circle'`. */
  shape?: 'rounded' | 'circle'
  /** Setel `true` bila ikon murni dekoratif di samping teks "NERO" agar pembaca layar tidak mengulang. */
  decorative?: boolean
  className?: string
}

function radiusClassFor(size: number, shape: 'rounded' | 'circle'): string {
  if (shape === 'circle') return 'rounded-full'
  if (size >= 44) return 'rounded-2xl'
  if (size >= 28) return 'rounded-xl'
  return 'rounded-md'
}

export function BrandMark({
  size = 40,
  shape = 'rounded',
  decorative = false,
  className = '',
}: BrandMarkProps) {
  const radius = radiusClassFor(size, shape)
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
