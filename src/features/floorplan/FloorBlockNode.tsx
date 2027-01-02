import { memo } from 'react'
import { Building2, Crown, DoorOpen, Lock, MapPin, RotateCw, Sparkles, Utensils } from 'lucide-react'
import type { FloorBlock, FloorBlockKind } from '../../data/repository'

export type ResizeHandleDir = 'n' | 's' | 'e' | 'w' | 'nw' | 'ne' | 'sw' | 'se'

const FACILITY_ICONS: Record<FloorBlockKind, React.ComponentType<{ size?: number; strokeWidth?: number; className?: string }>> = {
  stage: Crown,
  entrance: DoorOpen,
  catering: Utensils,
  label: Building2,
  custom: Sparkles,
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

function FloorBlockNode({
  block,
  x,
  y,
  width,
  height,
  rotation,
  interactiveDrag,
  showFreeRotate,
  selected,
  singleSelected,
  onPointerDown,
  onResizeStart,
  onRotateStart,
  onClick,
}: {
  block: FloorBlock
  x: number
  y: number
  width: number
  height: number
  rotation: number
  interactiveDrag: boolean
  showFreeRotate: boolean
  selected: boolean
  singleSelected: boolean
  onPointerDown?: (id: string, e: React.PointerEvent<HTMLDivElement>) => void
  onResizeStart?: (id: string, dir: ResizeHandleDir, e: React.PointerEvent<HTMLDivElement>) => void
  onRotateStart?: (id: string, e: React.PointerEvent<HTMLDivElement>) => void
  onClick?: (id: string, e: React.MouseEvent<HTMLDivElement>) => void
}) {
  const isArea = block.elementType === 'area'
  const isLocked = Boolean(block.locked)
  const Icon = isArea ? MapPin : (FACILITY_ICONS[block.kind] ?? Building2)

  return (
    <div
      data-block-id={block.id}
      role={interactiveDrag ? 'button' : undefined}
      tabIndex={interactiveDrag ? 0 : -1}
      aria-label={`${isArea ? 'Area' : 'Fasilitas'} ${block.label}${isLocked ? ' (Terkunci)' : ''}`}
      style={{
        left: 0,
        top: 0,
        width,
        height,
        transform: `translate3d(${x}px, ${y}px, 0) rotate(${rotation}deg)`,
        transformOrigin: '50% 50%',
        backgroundColor: isArea ? 'var(--floor-area-bg)' : 'var(--floor-facility-bg)',
        borderColor: selected
          ? 'var(--accent-primary-solid)'
          : isArea
            ? 'var(--floor-area-border)'
            : 'var(--floor-facility-border)',
      }}
      onPointerDown={interactiveDrag && onPointerDown ? (e) => onPointerDown(block.id, e) : undefined}
      onClick={interactiveDrag && onClick ? (e) => onClick(block.id, e) : undefined}
      className={`floor-node print-card absolute flex select-none items-center justify-center rounded-2xl border-[1.5px] px-3 py-2 text-center text-ink outline-none ${
        isArea ? 'border-dashed' : 'border-solid'
      } ${
        interactiveDrag
          ? isLocked
            ? 'cursor-pointer [touch-action:manipulation]'
            : 'cursor-grab active:cursor-grabbing [touch-action:none]'
          : 'pointer-events-none'
      } ${selected ? 'z-30 ring-2 ring-primary-solid/80' : 'z-[5]'}`}
    >
      {isLocked && interactiveDrag && (
        <span
          title="Posisi terkunci"
          className="no-print pointer-events-none absolute right-1.5 top-1.5 flex h-5 w-5 items-center justify-center rounded-full bg-warn-bg text-warn-text"
        >
          <Lock size={11} strokeWidth={2} aria-hidden />
        </span>
      )}

      <div
        data-upright
        style={{ transform: `rotate(${-rotation}deg)` }}
        className="pointer-events-none flex max-w-full flex-col items-center justify-center gap-0.5"
      >
        <div className="flex max-w-full items-center justify-center gap-1.5">
          <Icon
            size={16}
            strokeWidth={1.9}
            className={`shrink-0 ${isArea ? 'text-primary-text' : 'text-ink/80'}`}
            aria-hidden
          />
          <span className="whitespace-pre-wrap break-words font-display text-sm font-bold leading-snug text-ink sm:text-base">
            {block.label}
          </span>
        </div>
        <span className="text-[10px] font-semibold tracking-wide text-mute">
          {isArea ? 'Area Duduk' : 'Fasilitas'}
        </span>
      </div>

      {singleSelected && interactiveDrag && !isLocked && (
        <>
          {showFreeRotate && onRotateStart && (
            <div
              onPointerDown={(e) => onRotateStart(block.id, e)}
              title="Tarik untuk putar sudut bebas"
              className="no-print absolute -top-9 left-1/2 flex h-7 w-7 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border-2 border-primary-solid bg-surface text-primary-text active:cursor-grabbing [touch-action:none]"
            >
              <RotateCw size={13} strokeWidth={2} aria-hidden />
            </div>
          )}
          {onResizeStart &&
            HANDLES.map((h) => (
              <div
                key={h.dir}
                onPointerDown={(e) => onResizeStart(block.id, h.dir, e)}
                className={`no-print absolute ${h.posClass} ${h.cursor} flex h-6 w-6 items-center justify-center [touch-action:none]`}
              >
                <span className="h-3 w-3 rounded-sm border-2 border-primary-solid bg-surface" />
              </div>
            ))}
        </>
      )}
    </div>
  )
}

export default memo(FloorBlockNode)
