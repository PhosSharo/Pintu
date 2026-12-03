import { Crown, DoorOpen, Sparkles, Tag, Utensils } from 'lucide-react'
import type { FloorBlock, FloorBlockKind } from '../../data/repository'

const BLOCK_THEME: Record<
  FloorBlockKind,
  {
    classes: string
    Icon: React.ComponentType<{ size?: number; className?: string }>
  }
> = {
  stage: {
    classes: 'border-2 border-vip-text/45 bg-vip-bg/85 text-vip-text',
    Icon: Crown,
  },
  entrance: {
    classes: 'border-2 border-dashed border-primary-solid bg-primary-bg/80 text-primary-text',
    Icon: DoorOpen,
  },
  catering: {
    classes: 'border-2 border-warn-text/45 bg-warn-bg/85 text-warn-text',
    Icon: Utensils,
  },
  label: {
    classes: 'border-2 border-line bg-subtle/95 text-ink',
    Icon: Tag,
  },
  custom: {
    classes: 'border-2 border-line bg-surface/95 text-ink',
    Icon: Sparkles,
  },
}

export default function FloorBlockNode({
  block,
  x,
  y,
  editMode,
  selected,
  onPointerDown,
  onClick,
}: {
  block: FloorBlock
  x: number
  y: number
  editMode: boolean
  selected: boolean
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void
  onClick: () => void
}) {
  const theme = BLOCK_THEME[block.kind] ?? BLOCK_THEME.custom
  const Icon = theme.Icon

  return (
    <div
      role={editMode ? 'button' : undefined}
      tabIndex={editMode ? 0 : -1}
      aria-label={`Area ${block.label}`}
      style={{ left: x, top: y, width: block.width, height: block.height }}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onKeyDown={(e) => {
        if (editMode && (e.key === 'Enter' || e.key === ' ')) {
          e.preventDefault()
          onClick()
        }
      }}
      className={`floor-node print-card absolute flex select-none items-center justify-center gap-2 rounded-2xl px-4 py-2 text-center shadow-soft outline-none ${
        theme.classes
      } ${editMode ? 'cursor-grab active:cursor-grabbing [touch-action:none]' : 'pointer-events-none'} ${
        selected ? 'z-20 ring-2 ring-primary-solid ring-offset-2 ring-offset-canvas' : 'z-[5]'
      }`}
    >
      <Icon size={20} className="shrink-0 opacity-85" aria-hidden />
      <span className="font-display text-base font-bold tracking-wide [overflow-wrap:anywhere]">{block.label}</span>
    </div>
  )
}
