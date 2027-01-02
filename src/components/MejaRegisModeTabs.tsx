import { QrCode, Users } from 'lucide-react'

export interface MejaRegisModeTabsProps {
  mode: 'manual' | 'scan'
  onSelectManual: () => void
  onSelectScan: () => void
  /** Rentangkan penuh pada kolom daftar tamu; false = ukuran ringkas untuk header Mode Scan. */
  fullWidth?: boolean
}

/**
 * Pengalih mode simetris antara Daftar Tamu (manual) dan Mode Scan (kamera layar penuh).
 * Dipakai identik di layar Meja Regis (`Checkin.tsx`) dan header `ModeScanSheet.tsx`.
 */
export function MejaRegisModeTabs({
  mode,
  onSelectManual,
  onSelectScan,
  fullWidth = false,
}: MejaRegisModeTabsProps) {
  const tabClass = fullWidth
    ? 'min-h-[42px] flex-1 px-3.5 text-sm'
    : 'min-h-[38px] px-3 text-xs sm:px-3.5 sm:text-sm'

  return (
    <div
      role="tablist"
      aria-label="Mode Meja Regis"
      className={`inline-flex shrink-0 items-center gap-1 rounded-xl border border-line bg-subtle p-1 ${
        fullWidth ? 'w-full' : ''
      }`}
    >
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'manual'}
        onClick={onSelectManual}
        className={`flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-semibold transition-[background-color,color,box-shadow,transform] duration-150 active:scale-[0.98] ${tabClass} ${
          mode === 'manual' ? 'bg-surface text-ink shadow-soft' : 'text-mute hover:text-ink'
        }`}
      >
        <Users size={15} className="shrink-0" aria-hidden />
        <span>Daftar Tamu</span>
      </button>
      <button
        type="button"
        role="tab"
        aria-selected={mode === 'scan'}
        onClick={onSelectScan}
        className={`flex select-none items-center justify-center gap-1.5 whitespace-nowrap rounded-lg font-semibold transition-[background-color,color,box-shadow,transform] duration-150 active:scale-[0.98] ${tabClass} ${
          mode === 'scan'
            ? 'bg-primary-solid text-white shadow-soft'
            : 'text-primary-text hover:bg-primary-bg/75'
        }`}
      >
        <QrCode size={15} className="shrink-0" aria-hidden />
        <span>Mode Scan</span>
      </button>
    </div>
  )
}
