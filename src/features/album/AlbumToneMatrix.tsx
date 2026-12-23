import { ALBUM_FILM_PRESETS } from './imagePipeline'
import type { AlbumFilterId } from './types'

const TONE_INDEX: Record<AlbumFilterId, string> = {
  original: '01',
  warm: '02',
  mono: '03',
  night: '04',
}

export interface AlbumToneMatrixProps {
  selectedFilter: AlbumFilterId
  onSelect: (filterId: AlbumFilterId) => void
  /** Ringkas untuk sel tappable di bilah bawah mobile */
  compactLabel?: boolean
  className?: string
}

export function formatToneCellLabel(filterId: AlbumFilterId, presetLabel: string): string {
  return `${TONE_INDEX[filterId]} ${presetLabel}`
}

export default function AlbumToneMatrix({
  selectedFilter,
  onSelect,
  compactLabel = false,
  className = '',
}: AlbumToneMatrixProps) {
  return (
    <div
      className={`grid grid-cols-2 border border-line bg-surface ${className}`}
      role="radiogroup"
      aria-label="Pilih tone film unggahan"
    >
      {ALBUM_FILM_PRESETS.map((preset, idx) => {
        const active = preset.id === selectedFilter
        const isRight = idx % 2 === 1
        const isBottom = idx >= 2
        return (
          <button
            key={preset.id}
            type="button"
            role="radio"
            aria-checked={active}
            onClick={() => onSelect(preset.id)}
            className={`album-tone-cell album-press relative flex min-h-[44px] items-center justify-between gap-2 px-3 py-2.5 text-left text-xs font-semibold transition-[background-color,color,transform] duration-150 ${
              active
                ? 'bg-primary-solid text-white'
                : 'bg-surface text-ink hover:bg-subtle/80'
            } ${!isRight ? 'border-r border-line' : ''} ${!isBottom ? 'border-b border-line' : ''}`}
          >
            <span className={compactLabel ? 'truncate' : ''}>
              {formatToneCellLabel(preset.id, preset.label)}
            </span>
            <span
              className={`shrink-0 tabular-nums text-[10px] font-bold tracking-wider ${
                active ? 'text-white/80' : 'text-mute'
              }`}
              aria-hidden
            >
              {TONE_INDEX[preset.id]}
            </span>
          </button>
        )
      })}
    </div>
  )
}