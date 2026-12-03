import { Crown, DoorOpen, Sparkles, Tag, Utensils } from 'lucide-react'
import type { FloorBlock, FloorBlockKind } from '../../data/repository'

export type ResizeHandleDir = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se'

const BLOCK_THEME: Record<
  FloorBlockKind,
  {
    classes: string
    innerBorder: string
    Icon: React.ComponentType<{ size?: number; className?: string }>
  }
> = {
  stage: {
    classes: 'border-2 border-vip-text/50 bg-vip-bg/90 text-vip-text',
    innerBorder: 'border border-vip-text/25',
    Icon: Crown,
  },
  entrance: {
    classes: 'border-2 border-dashed border-primary-solid bg-primary-bg/85 text-primary-text',
    innerBorder: 'border border-dashed border-primary-solid/30',
    Icon: DoorOpen,
  },
  catering: {
    classes: 'border-2 border-warn-text/50 bg-warn-bg/90 text-warn-text',
    innerBorder: 'border border-warn-text/25',
    Icon: Utensils,
  },
  label: {
    classes: 'border-2 border-line bg-subtle/95 text-ink',
    innerBorder: 'border border-line/60',
    Icon: Tag,
  },
  custom: {
    classes: 'border-2 border-line bg-surface/95 text-ink',
    innerBorder: 'border border-line/60',
    Icon: Sparkles,
  },
}

const HANDLES: { dir: ResizeHandleDir; posClass: string; cursor: string }[] = [
  { dir: 'nw', posClass: '-left-3 -top-3', cursor: 'cursor-nwse-resize' },
  { dir: 'ne', posClass: '-right-3 -top-3', cursor: 'cursor-nesw-resize' },
  { dir: 'sw', posClass: '-bottom-3 -left-3', cursor: 'cursor-nesw-resize' },
  { dir: 'se', posClass: '-bottom-3 -right-3', cursor: 'cursor-nwse-resize' },
  { dir: 'n', posClass: 'left-1/2 -top-3 -translate-x-1/2', cursor: 'cursor-ns-resize' },
  { dir: 's', posClass: 'left-1/2 -bottom-3 -translate-x-1/2', cursor: 'cursor-ns-resize' },
  { dir: 'w', posClass: '-left-3 top-1/2 -translate-y-1/2', cursor: 'cursor-ew-resize' },
  { dir: 'e', posClass: '-right-3 top-1/2 -translate-y-1/2', cursor: 'cursor-ew-resize' },
]

export default function FloorBlockNode({
  block,
  x,
  y,
  width,
  height,
  interactiveDrag,
  selected,
  onPointerDown,
  onResizeStart,
  onClick,
}: {
  block: FloorBlock
  x: number
  y: number
  width: number
  height: number
  interactiveDrag: boolean
  selected: boolean
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void
  onResizeStart: (dir: ResizeHandleDir, e: React.PointerEvent<HTMLDivElement>) => void
  onClick: (e: React.MouseEvent<HTMLDivElement>) => void
}) {
  const theme = BLOCK_THEME[block.kind] ?? BLOCK_THEME.custom
  const Icon = theme.Icon

  return (
    <div
      role={interactiveDrag ? 'button' : undefined}
      tabIndex={interactiveDrag ? 0 : -1}
      aria-label={`Area ${block.label}`}
      style={{ left: x, top: y, width, height }}
      onPointerDown={onPointerDown}
      onClick={onClick}
      className={`floor-node print-card absolute flex select-none items-center justify-center rounded-2xl p-1.5 text-center shadow-soft outline-none ${
        theme.classes
      } ${interactiveDrag ? 'cursor-grab active:cursor-grabbing [touch-action:none]' : 'pointer-events-none'} ${
        selected ? 'z-30 ring-2 ring-primary-solid' : 'z-[5]'
      }`}
    >
      {/* Bingkai arsitektural bagian dalam */}
      <div className={`pointer-events-none flex h-full w-full flex-col items-center justify-center gap-1 rounded-xl px-3 py-1.5 ${theme.innerBorder}`}>
        <div className="flex items-center justify-center gap-2">
          <Icon size={18} className="shrink-0 opacity-85" aria-hidden />
          <span className="font-display text-base font-bold leading-tight tracking-wide [overflow-wrap:anywhere]">{block.label}</span>
        </div>

        {/* Ornamen stasiun prasmanan saat cukup besar */}
        {block.kind === 'catering' && (width >= 200 || height >= 200) && (
          <div className="mt-1 flex items-center gap-2 opacity-45" aria-hidden>
            <span className="h-2.5 w-2.5 rounded-full border border-current" />
            <span className="h-2.5 w-2.5 rounded-full border border-current" />
            <span className="h-2.5 w-2.5 rounded-full border border-current" />
          </div>
        )}
      </div>

      {/* 8 Titik Tarik Ukuran (Resize Handles) ala Figma saat terpilih */}
      {selected && interactiveDrag && (
        <>
          {HANDLES.map((h) => (
            <div
              key={h.dir}
              onPointerDown={(e) => onResizeStart(h.dir, e)}
              className={`no-print absolute ${h.posClass} ${h.cursor} flex h-6 w-6 items-center justify-center [touch-action:none]`}
            >
              <span className="h-3 w-3 rounded-sm border-2 border-primary-solid bg-surface shadow-soft" />
            </div>
          ))}
          <span className="no-print pointer-events-none absolute -bottom-7 left-1/2 -translate-x-1/2 whitespace-nowrap rounded-md bg-primary-solid px-2 py-0.5 text-[11px] font-bold tabular-nums text-white shadow-soft">
            {width} × {height}
          </span>
        </>
      )}
    </div>
  )
}
