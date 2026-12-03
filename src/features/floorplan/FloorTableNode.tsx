import { useMemo } from 'react'
import { AlertTriangle, Crown } from 'lucide-react'
import type { SeatTable, TableShape } from '../../data/repository'
import type { BoardMode } from '../overview/SeatDots'

export const ROUND_NODE_SIZE = { w: 184, h: 184 }
export const RECT_NODE_SIZE = { w: 224, h: 168 }

export function getTableNodeSize(shape: TableShape = 'round') {
  return shape === 'rect' ? RECT_NODE_SIZE : ROUND_NODE_SIZE
}

type SeatState = 'occupied' | 'arrived' | 'pending' | 'empty' | 'over'

interface SeatCoord {
  cx: number
  cy: number
  deg: number
  r: number
  state: SeatState
}

/** Titik kursi melingkari meja bundar (mulai -90° / atas, searah jarum jam, sandaran menghadap luar). */
function computeRoundSeats(totalDots: number, states: SeatState[]): SeatCoord[] {
  const cx0 = ROUND_NODE_SIZE.w / 2
  const cy0 = ROUND_NODE_SIZE.h / 2
  const orbit = 72
  const r = totalDots > 22 ? 5 : totalDots > 14 ? 6.2 : 7.4
  return Array.from({ length: totalDots }, (_, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / totalDots
    const deg = (angle * 180) / Math.PI - 90
    return {
      cx: cx0 + orbit * Math.cos(angle),
      cy: cy0 + orbit * Math.sin(angle),
      deg,
      r,
      state: states[i] ?? 'empty',
    }
  })
}

/** Titik kursi mengelilingi meja persegi panjang searah jarum jam dengan sandaran menghadap luar. */
function computeRectSeats(totalDots: number, states: SeatState[]): SeatCoord[] {
  const r = totalDots > 22 ? 5 : totalDots > 14 ? 6.2 : 7.2
  if (totalDots === 0) return []

  const sideEnds = totalDots >= 16 ? 2 : totalDots >= 8 ? 1 : 0
  const remaining = Math.max(0, totalDots - sideEnds * 2)
  const topCount = Math.ceil(remaining / 2)
  const bottomCount = Math.floor(remaining / 2)
  const leftCount = sideEnds
  const rightCount = sideEnds

  const coords: { cx: number; cy: number; deg: number }[] = []

  // Sisi atas: kiri ke kanan (sandaran menghadap atas = 180°)
  for (let i = 0; i < topCount; i++) {
    const t = topCount === 1 ? 0.5 : i / (topCount - 1)
    coords.push({ cx: 54 + t * 116, cy: 21, deg: 180 })
  }
  // Sisi kanan: atas ke bawah (sandaran menghadap kanan = -90°)
  for (let i = 0; i < rightCount; i++) {
    const t = rightCount === 1 ? 0.5 : i / (rightCount - 1)
    coords.push({ cx: 203, cy: 60 + t * 48, deg: -90 })
  }
  // Sisi bawah: kanan ke kiri (sandaran menghadap bawah = 0°)
  for (let i = 0; i < bottomCount; i++) {
    const t = bottomCount === 1 ? 0.5 : i / (bottomCount - 1)
    coords.push({ cx: 170 - t * 116, cy: 147, deg: 0 })
  }
  // Sisi kiri: bawah ke atas (sandaran menghadap kiri = 90°)
  for (let i = 0; i < leftCount; i++) {
    const t = leftCount === 1 ? 0.5 : i / (leftCount - 1)
    coords.push({ cx: 21, cy: 108 - t * 48, deg: 90 })
  }

  return coords.map((pt, i) => ({
    ...pt,
    r,
    state: states[i] ?? 'empty',
  }))
}

function buildSeatStates(
  capacity: number,
  planned: number,
  arrived: number,
  stillExpected: number,
  mode: BoardMode,
): { states: SeatState[]; hiddenExtra: number } {
  const maxDots = 36
  if (mode === 'rencana') {
    const total = Math.max(capacity, planned)
    const count = Math.min(total, maxDots)
    const filled = Math.min(planned, capacity)
    const states: SeatState[] = []
    for (let i = 0; i < count; i++) {
      if (i < filled) states.push('occupied')
      else if (i < capacity) states.push('empty')
      else states.push('over')
    }
    return { states, hiddenExtra: Math.max(0, total - maxDots) }
  }

  const arrivedInCap = Math.min(arrived, capacity)
  const pendingInCap = Math.min(stillExpected, Math.max(0, capacity - arrivedInCap))
  const totalDemand = arrived + stillExpected
  const total = Math.max(capacity, totalDemand)
  const count = Math.min(total, maxDots)
  const states: SeatState[] = []
  for (let i = 0; i < count; i++) {
    if (i < arrivedInCap) states.push('arrived')
    else if (i < arrivedInCap + pendingInCap) states.push('pending')
    else if (i < capacity) states.push('empty')
    else states.push('over')
  }
  return { states, hiddenExtra: Math.max(0, total - maxDots) }
}

const SEAT_STYLE: Record<SeatState, { fill: string; stroke: string; strokeWidth: number; backStroke: string }> = {
  occupied: {
    fill: 'var(--accent-primary-solid)',
    stroke: 'var(--accent-primary-text)',
    strokeWidth: 1.4,
    backStroke: 'var(--accent-primary-text)',
  },
  arrived: {
    fill: 'var(--accent-primary-text)',
    stroke: 'var(--accent-primary-text)',
    strokeWidth: 1.4,
    backStroke: 'var(--accent-primary-text)',
  },
  pending: {
    fill: 'var(--accent-primary-bg)',
    stroke: 'var(--accent-primary-solid)',
    strokeWidth: 1.5,
    backStroke: 'var(--accent-primary-solid)',
  },
  empty: {
    fill: 'var(--bg-surface)',
    stroke: 'var(--border-soft)',
    strokeWidth: 1.8,
    backStroke: 'var(--border-soft)',
  },
  over: {
    fill: 'var(--accent-warning-bg)',
    stroke: 'var(--accent-warning-text)',
    strokeWidth: 2,
    backStroke: 'var(--accent-warning-text)',
  },
}

export default function FloorTableNode({
  table,
  x,
  y,
  planned,
  arrived,
  stillExpected,
  guestGroupCount,
  hasVip,
  mode,
  interactiveDrag,
  selected,
  dimmed,
  highlighted,
  dropPreviewPeople,
  onPointerDown,
  onClick,
  onDoubleClick,
}: {
  table: SeatTable
  x: number
  y: number
  planned: number
  arrived: number
  stillExpected: number
  guestGroupCount: number
  hasVip: boolean
  mode: BoardMode
  interactiveDrag: boolean
  selected: boolean
  dimmed?: boolean
  highlighted?: boolean
  dropPreviewPeople?: number | null
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void
  onClick: (e: React.MouseEvent<HTMLDivElement>) => void
  onDoubleClick: () => void
}) {
  const shape: TableShape = table.shape ?? 'round'
  const size = getTableNodeSize(shape)
  const previewPlanned = dropPreviewPeople ? planned + dropPreviewPeople : planned
  const occupied = mode === 'rencana' ? previewPlanned : arrived
  const demand = mode === 'rencana' ? previewPlanned : arrived + stillExpected + (dropPreviewPeople ?? 0)
  const over = Math.max(0, demand - table.capacity)
  const isDropActive = typeof dropPreviewPeople === 'number' && dropPreviewPeople > 0

  const { seats, hiddenExtra } = useMemo(() => {
    const { states, hiddenExtra: extra } = buildSeatStates(table.capacity, previewPlanned, arrived, stillExpected, mode)
    const pts = shape === 'rect' ? computeRectSeats(states.length, states) : computeRoundSeats(states.length, states)
    return { seats: pts, hiddenExtra: extra }
  }, [table.capacity, previewPlanned, arrived, stillExpected, mode, shape])

  const borderStroke = isDropActive
    ? over > 0
      ? 'var(--accent-warning-text)'
      : 'var(--accent-primary-solid)'
    : selected || highlighted
      ? 'var(--accent-primary-solid)'
      : over > 0
        ? 'var(--accent-warning-text)'
        : 'var(--border-soft)'

  return (
    <div
      data-table-id={table.id}
      role="button"
      tabIndex={0}
      aria-label={`Meja ${table.name}, ${occupied} dari ${table.capacity} kursi${over > 0 ? `, kelebihan ${over} kursi` : ''}`}
      style={{ left: x, top: y, width: size.w, height: size.h }}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onDoubleClick()
        }
      }}
      className={`floor-node group absolute select-none rounded-2xl outline-none transition-opacity duration-150 ${
        interactiveDrag ? 'cursor-grab active:cursor-grabbing [touch-action:none]' : 'cursor-pointer [touch-action:manipulation]'
      } ${dimmed ? 'opacity-25' : 'opacity-100'} ${selected || isDropActive ? 'z-30' : highlighted ? 'z-20' : 'z-10'}`}
    >
      {/* Kotak seleksi ala Figma saat terpilih */}
      {selected && (
        <div className="no-print pointer-events-none absolute inset-1 rounded-2xl border-2 border-primary-solid">
          <span className="absolute -left-1.5 -top-1.5 h-2.5 w-2.5 rounded-sm border-2 border-primary-solid bg-surface" />
          <span className="absolute -right-1.5 -top-1.5 h-2.5 w-2.5 rounded-sm border-2 border-primary-solid bg-surface" />
          <span className="absolute -bottom-1.5 -left-1.5 h-2.5 w-2.5 rounded-sm border-2 border-primary-solid bg-surface" />
          <span className="absolute -bottom-1.5 -right-1.5 h-2.5 w-2.5 rounded-sm border-2 border-primary-solid bg-surface" />
        </div>
      )}

      {/* Sorotan saat tamu diseret ke atas meja ini */}
      {isDropActive && (
        <div
          className={`no-print pointer-events-none absolute inset-0 rounded-3xl ring-4 transition-transform ${
            over > 0 ? 'bg-warn-bg/35 ring-warn-text' : 'bg-primary-bg/40 ring-primary-solid'
          }`}
        />
      )}

      {/* Sorotan hasil pencarian */}
      {highlighted && !selected && (
        <div className="no-print pointer-events-none absolute inset-1 rounded-3xl ring-4 ring-primary-solid/55" />
      )}

      {/* SVG Meja & Kursi Berorientasi Radial */}
      <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} className="pointer-events-none block overflow-visible" aria-hidden>
        {/* Kursi di sekeliling meja */}
        {seats.map((s, idx) => {
          const st = SEAT_STYLE[s.state]
          return (
            <g key={idx} transform={`translate(${s.cx}, ${s.cy}) rotate(${s.deg})`} className="seat-dot">
              {/* Bantalan kursi */}
              <rect
                x={-s.r}
                y={-s.r * 0.85}
                width={s.r * 2}
                height={s.r * 1.65}
                rx={s.r * 0.62}
                fill={st.fill}
                stroke={st.stroke}
                strokeWidth={st.strokeWidth}
              />
              {/* Sandaran lengkung menghadap luar meja */}
              <path
                d={`M ${-s.r * 0.92} ${s.r * 0.85} Q 0 ${s.r * 1.48} ${s.r * 0.92} ${s.r * 0.85}`}
                fill="none"
                stroke={st.backStroke}
                strokeWidth={1.8}
                strokeLinecap="round"
              />
            </g>
          )
        })}

        {/* Permukaan meja tengah */}
        {shape === 'round' ? (
          <>
            <circle cx={size.w / 2} cy={size.h / 2 + 3} r={54} fill="rgb(60 40 30 / 0.08)" />
            <circle
              cx={size.w / 2}
              cy={size.h / 2}
              r={54}
              fill="var(--bg-surface)"
              stroke={borderStroke}
              strokeWidth={selected || isDropActive ? 2.8 : 2}
            />
            <circle cx={size.w / 2} cy={size.h / 2} r={47} fill="var(--bg-canvas)" stroke="var(--border-soft)" strokeWidth={1} />
          </>
        ) : (
          <>
            <rect x={38} y={41} width={148} height={90} rx={20} fill="rgb(60 40 30 / 0.08)" />
            <rect
              x={38}
              y={39}
              width={148}
              height={90}
              rx={20}
              fill="var(--bg-surface)"
              stroke={borderStroke}
              strokeWidth={selected || isDropActive ? 2.8 : 2}
            />
            <rect x={45} y={46} width={134} height={76} rx={14} fill="var(--bg-canvas)" stroke="var(--border-soft)" strokeWidth={1} />
          </>
        )}
      </svg>

      {/* Label tengah meja */}
      <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-12 text-center">
        <div className="flex max-w-full items-center justify-center gap-1">
          {hasVip && <Crown size={12} className="shrink-0 text-vip-text" aria-hidden />}
          <span className="line-clamp-2 text-xs font-extrabold uppercase leading-tight tracking-wide text-ink">
            {table.name}
          </span>
        </div>

        <span
          className={`pill mt-1 border !px-2.5 !py-0.5 !text-[11px] font-bold tabular-nums ${
            over > 0
              ? 'border-warn-text/30 bg-warn-bg text-warn-text'
              : occupied === table.capacity && table.capacity > 0
                ? 'border-primary-solid/30 bg-primary-bg text-primary-text'
                : 'border-line bg-surface text-ink'
          }`}
        >
          {over > 0 && <AlertTriangle size={11} aria-hidden />}
          {occupied}/{table.capacity}
        </span>

        <span className="mt-0.5 text-[10px] font-medium text-mute tabular-nums">
          {hiddenExtra > 0 ? `+${hiddenExtra} kursi` : guestGroupCount > 0 ? `${guestGroupCount} undangan` : 'Kosong'}
        </span>
      </div>

      {/* Lencana kelebihan kursi */}
      {over > 0 && (
        <span className="pill pointer-events-none absolute right-0 top-1 border border-warn-text/45 bg-warn-bg !px-2 !py-0.5 !text-[11px] font-bold tabular-nums text-warn-text shadow-soft">
          +{over}
        </span>
      )}
    </div>
  )
}
