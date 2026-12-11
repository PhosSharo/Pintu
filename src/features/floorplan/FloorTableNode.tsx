import { memo } from 'react'
import { AlertTriangle, Crown, Link2, Lock, RotateCw } from 'lucide-react'
import type { SeatTable, TableShape } from '../../data/repository'

export type TableResizeDir = 'nw' | 'ne' | 'sw' | 'se'
export type TableDropHighlight = 'valid' | 'full' | 'attach_chair' | null

const HANDLES: { dir: TableResizeDir; posClass: string; cursor: string }[] = [
  { dir: 'nw', posClass: '-left-2.5 -top-2.5', cursor: 'cursor-nwse-resize' },
  { dir: 'ne', posClass: '-right-2.5 -top-2.5', cursor: 'cursor-nesw-resize' },
  { dir: 'sw', posClass: '-bottom-2.5 -left-2.5', cursor: 'cursor-nesw-resize' },
  { dir: 'se', posClass: '-bottom-2.5 -right-2.5', cursor: 'cursor-nwse-resize' },
]

function FloorTableNode({
  table,
  x,
  y,
  width,
  height,
  rotation,
  blueprintMode,
  occupiedSeats,
  totalSeats,
  absentSeats,
  arrivedUnseatedCount,
  hasVip,
  interactiveDrag,
  showFreeRotate,
  selected,
  singleSelected,
  dimmed,
  highlighted,
  dropHighlight,
  onPointerDown,
  onResizeStart,
  onRotateStart,
  onClick,
}: {
  table: SeatTable
  x: number
  y: number
  width: number
  height: number
  rotation: number
  blueprintMode?: boolean
  occupiedSeats: number
  totalSeats: number
  absentSeats: number
  arrivedUnseatedCount?: number
  hasVip: boolean
  interactiveDrag: boolean
  showFreeRotate: boolean
  selected: boolean
  singleSelected: boolean
  dimmed?: boolean
  highlighted?: boolean
  dropHighlight?: TableDropHighlight
  onPointerDown: (id: string, e: React.PointerEvent<HTMLDivElement>) => void
  onResizeStart: (id: string, dir: TableResizeDir, e: React.PointerEvent<HTMLDivElement>) => void
  onRotateStart: (id: string, e: React.PointerEvent<HTMLDivElement>) => void
  onClick: (id: string, e: React.MouseEvent<HTMLDivElement>) => void
}) {
  const shape: TableShape = table.shape ?? 'round'
  const isLocked = Boolean(table.locked)
  const cap = totalSeats
  const over = !blueprintMode && cap > 0 ? Math.max(0, occupiedSeats - cap) : 0

  const borderStroke =
    dropHighlight === 'valid' || dropHighlight === 'attach_chair'
      ? 'var(--accent-primary-solid)'
      : dropHighlight === 'full'
        ? 'var(--accent-warning-text)'
        : !blueprintMode && absentSeats > 0
          ? 'var(--accent-absent-solid)'
          : selected || highlighted
            ? 'var(--accent-primary-solid)'
            : over > 0
              ? 'var(--accent-warning-text)'
              : 'var(--floor-outline-strong)'

  return (
    <div
      data-table-id={table.id}
      role="button"
      tabIndex={0}
      aria-label={`Meja ${table.name}, ${blueprintMode ? `${cap} kursi` : `${occupiedSeats} dari ${cap} kursi`}${isLocked ? ' (Terkunci)' : ''}`}
      style={{
        left: 0,
        top: 0,
        width,
        height,
        transform: `translate3d(${x}px, ${y}px, 0) rotate(${rotation}deg)`,
        transformOrigin: '50% 50%',
      }}
      onPointerDown={(e) => {
        // Mode Pantau: ketukan di meja harus sampai ke `click` untuk menempatkan
        // tamu. Tanpa ini pointerdown menggelembung ke kanvas, kanvas mengambil
        // pointer capture, dan `click` meja tidak pernah terpicu.
        if (!interactiveDrag) e.stopPropagation()
        if (interactiveDrag) onPointerDown(table.id, e)
      }}
      onClick={(e) => onClick(table.id, e)}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick(table.id, e as unknown as React.MouseEvent<HTMLDivElement>)
        }
      }}
      className={`floor-node group absolute select-none outline-none transition-opacity duration-150 ${
        interactiveDrag && !isLocked
          ? 'cursor-grab active:cursor-grabbing [touch-action:none]'
          : 'cursor-pointer [touch-action:manipulation]'
      } ${dimmed ? 'opacity-25' : 'opacity-100'} ${selected || dropHighlight ? 'z-20' : highlighted ? 'z-18' : 'z-15'}`}
    >
      {dropHighlight === 'valid' && (
        <div className="no-print pointer-events-none absolute -inset-2.5 rounded-3xl bg-primary-bg/45 ring-4 ring-primary-solid" />
      )}
      {dropHighlight === 'attach_chair' && (
        <div className="no-print pointer-events-none absolute -inset-3 flex items-start justify-center rounded-3xl border-2 border-dashed border-primary-solid bg-primary-bg/40 pt-1">
          <span
            style={{ transform: `rotate(${-rotation}deg)` }}
            className="-mt-7 inline-flex items-center gap-1 whitespace-nowrap rounded-full bg-primary-solid px-2.5 py-0.5 text-[10px] font-extrabold text-white shadow-soft"
          >
            <Link2 size={11} aria-hidden /> Pasang Kursi ke {table.name}
          </span>
        </div>
      )}
      {dropHighlight === 'full' && (
        <div className="no-print pointer-events-none absolute -inset-2.5 rounded-3xl bg-warn-bg/45 ring-4 ring-warn-text" />
      )}

      {highlighted && !selected && (
        <div className="no-print pointer-events-none absolute -inset-2 rounded-3xl ring-4 ring-primary-solid/65" />
      )}

      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="pointer-events-none block overflow-visible" aria-hidden>
        {shape === 'round' ? (
          <>
            <ellipse cx={width / 2} cy={height / 2 + 2.5} rx={width / 2 - 2} ry={height / 2 - 2} fill="rgb(31 29 27 / 0.12)" />
            <ellipse
              cx={width / 2}
              cy={height / 2}
              rx={width / 2 - 2}
              ry={height / 2 - 2}
              fill="var(--bg-surface)"
              stroke={borderStroke}
              strokeWidth={selected || dropHighlight ? 2.6 : 2.1}
            />
          </>
        ) : (
          <>
            <rect
              x={2}
              y={4.5}
              width={Math.max(20, width - 4)}
              height={Math.max(20, height - 4)}
              rx={shape === 'long' ? 14 : 18}
              fill="rgb(31 29 27 / 0.12)"
            />
            <rect
              x={2}
              y={2}
              width={Math.max(20, width - 4)}
              height={Math.max(20, height - 4)}
              rx={shape === 'long' ? 14 : 18}
              fill="var(--bg-surface)"
              stroke={borderStroke}
              strokeWidth={selected || dropHighlight ? 2.6 : 2.1}
            />
          </>
        )}
      </svg>

      {/* Label tengah meja kontras tinggi */}
      <div
        style={{ transform: `rotate(${-rotation}deg)` }}
        className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-2.5 text-center"
      >
        <div className="flex max-w-full items-center justify-center gap-1">
          {isLocked && blueprintMode && <Lock size={10} className="shrink-0 text-warn-text" aria-hidden />}
          {!blueprintMode && hasVip && <Crown size={11} className="shrink-0 text-vip-text" aria-hidden />}
          <span className="line-clamp-2 text-xs font-extrabold leading-tight tracking-tight text-ink">
            {table.name}
          </span>
        </div>

        {blueprintMode ? (
          <span
            className={`pill mt-1 border !px-2 !py-0 !text-[10px] font-bold tabular-nums ${
              cap === 0 ? 'border-dashed border-warn-text/45 bg-warn-bg/60 text-warn-text' : 'border-ink/25 bg-subtle text-ink'
            }`}
          >
            {cap === 0 ? 'Meja Saja (0 kursi)' : `${cap} kursi`}
          </span>
        ) : (
          <div className="mt-1 flex items-center gap-1">
            <span
              className={`pill border !px-2 !py-0 !text-[10px] font-bold tabular-nums ${
                absentSeats > 0
                  ? 'border-absent-text/50 bg-absent-bg text-absent-text'
                  : over > 0
                    ? 'border-warn-text/45 bg-warn-bg text-warn-text'
                    : occupiedSeats === cap && cap > 0
                      ? 'border-primary-text/35 bg-primary-bg text-primary-text'
                      : 'border-ink/25 bg-subtle text-ink'
              }`}
            >
              {over > 0 && <AlertTriangle size={10} aria-hidden />}
              {occupiedSeats}/{cap}
            </span>
            {Boolean(arrivedUnseatedCount && arrivedUnseatedCount > 0) && (
              <span
                title={`${arrivedUnseatedCount} tamu hadir belum duduk`}
                className="rounded-full bg-warn-bg px-1.5 py-0.2 text-[9px] font-extrabold tabular-nums text-warn-text ring-1 ring-warn-text/40"
              >
                {arrivedUnseatedCount} hadir
              </span>
            )}
          </div>
        )}
      </div>

      {/* Gagang ubah ukuran meja & putar bebas (hanya bila tidak terkunci di Atur Denah) */}
      {singleSelected && interactiveDrag && !isLocked && (
        <>
          {showFreeRotate && (
            <div
              onPointerDown={(e) => onRotateStart(table.id, e)}
              title="Tarik untuk memutar meja beserta kursinya"
              className="no-print absolute -top-11 left-1/2 flex h-7 w-7 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border-2 border-primary-solid bg-surface text-primary-text shadow-soft active:cursor-grabbing [touch-action:none]"
            >
              <RotateCw size={13} aria-hidden />
            </div>
          )}
          {HANDLES.map((h) => (
            <div
              key={h.dir}
              onPointerDown={(e) => onResizeStart(table.id, h.dir, e)}
              className={`no-print absolute ${h.posClass} ${h.cursor} flex h-6 w-6 items-center justify-center [touch-action:none]`}
            >
              <span className="h-3 w-3 rounded-sm border-2 border-primary-solid bg-surface shadow-soft" />
            </div>
          ))}
        </>
      )}
    </div>
  )
}

export default memo(FloorTableNode)
