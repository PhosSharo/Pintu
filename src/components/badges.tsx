/**
 * Tata bahasa lencana (badge) seluruh aplikasi.
 *
 * Masalah yang diperbaiki: kategori, kehadiran, status duduk, jumlah orang,
 * dan nomor meja dulu semuanya tampil sebagai pil berisi dengan bentuk sama —
 * sehingga staf harus membaca teks untuk membedakannya, dan warna kategori
 * tampak bersaing dengan status.
 *
 * Satu sinyal = satu bentuk, selalu:
 *   - Kategori   → titik warna + label, tanpa latar. Kalimat pasif.
 *   - Kehadiran  → pil bertint + ikon. Satu-satunya sinyal "keras".
 *   - Duduk      → segmen bertint + ikon kursi. Bentuk kapsul rendah.
 *   - Metadata   → teks netral (jumlah orang, nomor kursi). Tanpa pil.
 *
 * Merah tetap eksklusif untuk "Tidak Hadir" (dan kursi merah di Denah).
 */
import { CheckCheck, CircleSlash, Clock3, Crown, UserCheck, Users, UserX } from 'lucide-react'
import type { AttendanceStatus, Guest, SeatedState } from '../data/repository'
import { SeatIcon } from '../icons'

/* -------------------------------- Kategori -------------------------------- */

/**
 * Kategori tamu: titik warna + nama. Tanpa latar dan tanpa garis supaya tidak
 * pernah tampak seperti status. VIP tetap mendapat penanda mahkota yang tenang.
 */
export function CategoryBadge({
  name,
  color,
  vip = false,
  className = '',
}: {
  name?: string | null
  color?: string | null
  vip?: boolean
  className?: string
}) {
  if (!name) return null
  return (
    <span className={`inline-flex min-w-0 items-center gap-1.5 text-xs font-medium text-ink ${className}`}>
      <span
        aria-hidden
        className="h-2 w-2 shrink-0 rounded-full ring-1 ring-ink/10"
        style={{ backgroundColor: color || 'var(--accent-primary-solid)' }}
      />
      <span className="max-w-[10rem] truncate">{name}</span>
      {vip && (
        <span className="shrink-0 rounded-full bg-vip-bg px-1.5 py-px text-[10px] font-bold uppercase tracking-wide text-vip-text">
          VIP
        </span>
      )}
    </span>
  )
}

/* --------------------------------- Tipe ----------------------------------- */

/**
 * Tipe tamu (VIP/Reguler/Umum): pil bergaris dengan warna tipe. Berbeda bentuk
 * dari kategori (titik warna + teks pasif) supaya kedua dimensi terbaca sebagai
 * dua hal yang berbeda, bukan pengulangan.
 */
function tierIsNeutral(name?: string | null, priority?: boolean): boolean {
  if (priority) return false
  return !name || name.trim().toLowerCase() === 'umum'
}

function tierIsSoftStandard(name?: string | null, priority?: boolean): boolean {
  if (priority || !name) return false
  const n = name.trim().toLowerCase()
  return n === 'reguler' || n === 'regular'
}

function tierSoftFill(
  color: string | null | undefined,
  priority: boolean,
  neutral: boolean,
  softStandard: boolean,
): React.CSSProperties | undefined {
  if (priority || neutral) return undefined
  if (softStandard && color) {
    return {
      borderColor: `color-mix(in srgb, ${color} 28%, transparent)`,
      backgroundColor: `color-mix(in srgb, ${color} 14%, var(--bg-subtle))`,
      color: `color-mix(in srgb, ${color} 58%, var(--text-secondary))`,
    }
  }
  if (!color) return undefined
  return {
    borderColor: `color-mix(in srgb, ${color} 42%, var(--border-soft))`,
    backgroundColor: `color-mix(in srgb, ${color} 16%, var(--bg-surface))`,
    color: `color-mix(in srgb, ${color} 68%, var(--text-primary))`,
  }
}

export function TierBadge({
  name,
  color,
  priority = false,
  variant = 'pill',
  className = '',
}: {
  name?: string | null
  color?: string | null
  priority?: boolean
  /** 'pill' = kapsul standar; 'tag' = tag persegi panjang lembut ringkas untuk pemindaian cepat di Pintu. */
  variant?: 'pill' | 'tag'
  className?: string
}) {
  if (!name) return null
  const neutral = tierIsNeutral(name, priority)
  const softStandard = tierIsSoftStandard(name, priority)
  const soft = tierSoftFill(color, priority, neutral, softStandard)
  const shapeClasses =
    variant === 'tag'
      ? 'rounded-[5px] px-1.5 py-[2px] text-[11px] font-bold leading-tight'
      : 'rounded-full px-2.5 py-0.5 text-xs font-bold'
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap border tabular-nums ${shapeClasses} ${
        priority
          ? 'border-vip-text/20 bg-vip-bg text-vip-text'
          : neutral
            ? 'border-transparent bg-subtle text-mute'
            : softStandard
              ? 'border-transparent'
              : 'border-line'
      } ${className}`}
      style={soft}
    >
      {priority && <Crown size={10} aria-hidden />}
      <span className="max-w-[7rem] truncate">{name}</span>
    </span>
  )
}

/* -------------------------------- Kehadiran ------------------------------- */

export type AttendanceTone = 'hadir' | 'belum' | 'tidak'

const ATTENDANCE_STYLE: Record<AttendanceTone, string> = {
  hadir: 'bg-primary-bg text-primary-text',
  belum: 'bg-subtle text-mute',
  tidak: 'bg-absent-bg text-absent-text',
}

/** Pil kehadiran: ikon + label, tanpa angka yang bersaing dengan pax. */
export function AttendanceBadge({
  status,
  arrived,
  invited,
  compact = false,
  className = '',
}: {
  status: AttendanceStatus
  /** Orang yang sudah tercatat hadir (0 bila belum). */
  arrived?: number
  invited?: number
  compact?: boolean
  className?: string
}) {
  const tone: AttendanceTone = status === 'tidak_hadir' ? 'tidak' : status === 'hadir' ? 'hadir' : 'belum'
  const Icon = tone === 'tidak' ? UserX : tone === 'hadir' ? UserCheck : Clock3
  const label =
    tone === 'tidak'
      ? 'Tidak Hadir'
      : tone === 'hadir'
        ? compact
          ? 'Hadir'
          : invited !== undefined && arrived !== undefined && arrived !== invited
            ? `Hadir ${arrived}/${invited}`
            : 'Hadir'
        : 'Belum Hadir'
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${ATTENDANCE_STYLE[tone]} ${className}`}
    >
      <Icon size={13} aria-hidden />
      {label}
    </span>
  )
}

/** Pil jumlah tamu / progres hadir — selaras ukuran dengan AttendanceBadge. */
export function PaxCountBadge({
  arrived = 0,
  invited,
  compact = false,
  className = '',
}: {
  arrived?: number
  invited: number
  compact?: boolean
  className?: string
}) {
  const label = arrived > 0 ? `${arrived}/${invited}` : `${invited} orang`
  return (
    <span
      className={`inline-flex shrink-0 items-center whitespace-nowrap tabular-nums text-ink ${
        compact
          ? 'gap-1 rounded-md bg-subtle/90 px-2 py-0.5 text-[11px] font-semibold leading-4'
          : 'gap-1.5 rounded-full bg-subtle px-2.5 py-1 text-xs font-bold'
      } ${className}`}
    >
      <Users size={compact ? 11 : 13} className="shrink-0 text-mute" aria-hidden />
      {label}
    </span>
  )
}

/* --------------------------------- Duduk ---------------------------------- */

export const SEATED_LABEL: Record<SeatedState, string> = {
  untracked: 'Belum Duduk',
  duduk: 'Sudah Duduk',
  sedang_pergi: 'Pergi',
}

export function SeatedBadge({
  state,
  className = '',
}: {
  state: SeatedState
  className?: string
}) {
  const tone =
    state === 'duduk' ? 'bg-primary-text text-white' : state === 'sedang_pergi' ? 'bg-surface text-primary-text ring-1 ring-primary-text/45' : 'bg-surface text-mute ring-1 ring-line'
  const Icon = state === 'duduk' ? CheckCheck : state === 'sedang_pergi' ? CircleSlash : Clock3
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-bold ${tone} ${className}`}
    >
      <Icon size={12} aria-hidden />
      {SEATED_LABEL[state]}
    </span>
  )
}

/* -------------------------------- Metadata -------------------------------- */

/** Jumlah orang / nomor kursi: teks netral, tanpa pil, agar tidak bersaing. */
export function MetaText({ children, className = '' }: { children: React.ReactNode; className?: string }) {
  return (
    <span className={`inline-flex shrink-0 items-center gap-1 whitespace-nowrap text-xs font-semibold tabular-nums text-mute ${className}`}>
      {children}
    </span>
  )
}

/** Nomor kursi / meja sebagai metadata ringan. */
export function SeatMeta({ label, className = '' }: { label: string; className?: string }) {
  return (
    <MetaText className={className}>
      <SeatIcon size={13} />
      <span className="max-w-[12rem] truncate">{label}</span>
    </MetaText>
  )
}

/**
 * Satu baris sinyal tamu yang konsisten di seluruh aplikasi: tipe, kategori,
 * lalu metadata (pax/kursi). Kehadiran & duduk sengaja dipisah agar pemanggil
 * dapat menempatkannya di kolom kanan kartu (mata membaca status di tempat tetap).
 */
export function GuestSignals({ g, className = '' }: { g: Guest; className?: string }) {
  return (
    <span className={`inline-flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1 ${className}`}>
      <TierBadge name={g.tier} color={g.tierColor} priority={g.tierIsPriority} />
      <CategoryBadge name={g.category} color={g.categoryColor} vip={Boolean(g.category && g.isVip && !g.tierIsPriority)} />
      <MetaText>{g.peopleInvited} orang</MetaText>
      {g.isWalkIn && <MetaText className="text-ink">Walk-in</MetaText>}
    </span>
  )
}
