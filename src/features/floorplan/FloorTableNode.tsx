import { useMemo } from 'react'
import { AlertTriangle, Crown } from 'lucide-react'
import type { SeatTable, TableShape } from '../../data/repository'
import type { BoardMode } from '../overview/SeatDots'

export const ROUND_NODE_SIZE = { w: 176, h: 176 }
export const RECT_NODE_SIZE = { w: 208, h: 160 }

export function getTableNodeSize(shape: TableShape = 'round') {
  return shape === 'rect' ? RECT_NODE_SIZE : ROUND_NODE_SIZE
}

type SeatState = 'occupied' | 'arrived' | 'pending' | 'empty' | 'over'

interface SeatCoord {
  cx: number
  cy: number
  r: number
  state: SeatState
}

/** Hitung titik koordinat kursi mengelilingi meja bundar (mulai -90 derajat / atas, searah jarum jam). */
function computeRoundSeats(totalDots: number, states: SeatState[]): SeatCoord[] {
  const cx0 = ROUND_NODE_SIZE.w / 2
  const cy0 = ROUND_NODE_SIZE.h / 2
  const orbit = 70
  const r = totalDots > 22 ? 4.8 : totalDots > 14 ? 6 : 7.5
  return Array.from({ length: totalDots }, (_, i) => {
    const angle = -Math.PI / 2 + (2 * Math.PI * i) / totalDots
    return {
      cx: cx0 + orbit * Math.cos(angle),
      cy: cy0 + orbit * Math.sin(angle),
      r,
      state: states[i] ?? 'empty',
    }
  })
}

/** Hitung titik koordinat kursi mengelilingi meja persegi panjang searah jarum jam (atas -> kanan -> bawah -> kiri). */
function computeRectSeats(totalDots: number, states: SeatState[]): SeatCoord[] {
  const r = totalDots > 22 ? 4.8 : totalDots > 14 ? 6 : 7.2
  if (totalDots === 0) return []

  const sideEnds = totalDots >= 16 ? 2 : totalDots >= 8 ? 1 : 0
  const remaining = Math.max(0, totalDots - sideEnds * 2)
  const topCount = Math.ceil(remaining / 2)
  const bottomCount = Math.floor(remaining / 2)
  const leftCount = sideEnds
  const rightCount = sideEnds

  const coords: { cx: number; cy: number }[] = []

  // Sisi atas: kiri ke kanan (x: 48..160, y: 20)
  for (let i = 0; i < topCount; i++) {
    const t = topCount === 1 ? 0.5 : i / (topCount - 1)
    coords.push({ cx: 50 + t * 108, cy: 20 })
  }
  // Sisi kanan: atas ke bawah (x: 190, y: 56..104)
  for (let i = 0; i < rightCount; i++) {
    const t = rightCount === 1 ? 0.5 : i / (rightCount - 1)
    coords.push({ cx: 190, cy: 56 + t * 48 })
  }
  // Sisi bawah: kanan ke kiri (x: 160..48, y: 140)
  for (let i = 0; i < bottomCount; i++) {
    const t = bottomCount === 1 ? 0.5 : i / (bottomCount - 1)
    coords.push({ cx: 158 - t * 108, cy: 140 })
  }
  // Sisi kiri: bawah ke atas (x: 18, y: 104..56)
  for (let i = 0; i < leftCount; i++) {
    const t = leftCount === 1 ? 0.5 : i / (leftCount - 1)
    coords.push({ cx: 18, cy: 104 - t * 48 })
  }

  return coords.map((pt, i) => ({
    cx: pt.cx,
    cy: pt.cy,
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

  // Mode kehadiran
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

const SEAT_STYLE: Record<SeatState, { fill: string; stroke: string; strokeWidth: number }> = {
  occupied: { fill: 'var(--accent-primary-solid)', stroke: 'var(--accent-primary-text)', strokeWidth: 1.5 },
  arrived: { fill: 'var(--accent-primary-text)', stroke: 'var(--accent-primary-text)', strokeWidth: 1.5 },
  pending: { fill: 'var(--accent-primary-bg)', stroke: 'var(--accent-primary-solid)', strokeWidth: 1.6 },
  empty: { fill: 'var(--bg-surface)', stroke: 'var(--border-soft)', strokeWidth: 2 },
  over: { fill: 'var(--accent-warning-bg)', stroke: 'var(--accent-warning-text)', strokeWidth: 2.2 },
}

export default function FloorTableNode({
  table,
  x,
  y,
  planned,
  arrived,
  stillExpected,
  hasVip,
  mode,
  editMode,
  selected,
  onPointerDown,
  onClick,
}: {
  table: SeatTable
  x: number
  y: number
  planned: number
  arrived: number
  stillExpected: number
  hasVip: boolean
  mode: BoardMode
  editMode: boolean
  selected: boolean
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void
  onClick: () => void
}) {
  const shape: TableShape = table.shape ?? 'round'
  const size = getTableNodeSize(shape)
  const occupied = mode === 'rencana' ? planned : arrived
  const demand = mode === 'rencana' ? planned : arrived + stillExpected
  const over = Math.max(0, demand - table.capacity)

  const { seats, hiddenExtra } = useMemo(() => {
    const { states, hiddenExtra: extra } = buildSeatStates(table.capacity, planned, arrived, stillExpected, mode)
    const pts = shape === 'rect' ? computeRectSeats(states.length, states) : computeRoundSeats(states.length, states)
    return { seats: pts, hiddenExtra: extra }
  }, [table.capacity, planned, arrived, stillExpected, mode, shape])

  const borderStroke = selected
    ? 'var(--accent-primary-solid)'
    : over > 0
      ? 'var(--accent-warning-text)'
      : 'var(--border-soft)'

  return (
    <div
      role="button"
      tabIndex={0}
      aria-label={`Meja ${table.name}, ${occupied} dari ${table.capacity} kursi${over > 0 ? `, kelebihan ${over} kursi` : ''}`}
      style={{ left: x, top: y, width: size.w, height: size.h }}
      onPointerDown={onPointerDown}
      onClick={onClick}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          onClick()
        }
      }}
      className={`floor-node group absolute select-none rounded-3xl outline-none ${
        editMode ? 'cursor-grab active:cursor-grabbing [touch-action:none]' : 'cursor-pointer [touch-action:manipulation]'
      } ${selected ? 'z-20 ring-2 ring-primary-solid ring-offset-2 ring-offset-canvas' : 'z-10'}`}
    >
      {/* Lapisan SVG untuk meja & kursi keliling */}
      <svg width={size.w} height={size.h} viewBox={`0 0 ${size.w} ${size.h}`} className="pointer-events-none block overflow-visible" aria-hidden>
        {/* Bayangan lembut meja */}
        {shape === 'round' ? (
          <>
            <circle cx={size.w / 2} cy={size.h / 2 + 2} r={52} fill="rgb(60 40 30 / 0.06)" />
            <circle
              cx={size.w / 2}
              cy={size.h / 2}
              r={52}
              fill="var(--bg-surface)"
              stroke={borderStroke}
              strokeWidth={selected ? 3 : 2.2}
            />
            <circle cx={size.w / 2} cy={size.h / 2} r={46} fill="none" stroke="var(--bg-subtle)" strokeWidth={1.2} />
          </>
        ) : (
          <>
            <rect x={36} y={40} width={136} height={84} rx={18} fill="rgb(60 40 30 / 0.06)" />
            <rect
              x={36}
              y={38}
              width={136}
              height={84}
              rx={18}
              fill="var(--bg-surface)"
              stroke={borderStroke}
              strokeWidth={selected ? 3 : 2.2}
            />
            <rect x={42} y={44} width={124} height={72} rx={13} fill="none" stroke="var(--bg-subtle)" strokeWidth={1.2} />
          </>
        )}

        {/* Lingkaran kursi di sekeliling meja */}
        {seats.map((s, idx) => {
          const st = SEAT_STYLE[s.state]
          return (
            <circle
              key={idx}
              cx={s.cx}
              cy={s.cy}
              r={s.r}
              fill={st.fill}
              stroke={st.stroke}
              strokeWidth={st.strokeWidth}
              className="seat-dot"
            />
          )
        })}
      </svg>

      {/* Isi tengah meja: Nama Meja + Pill terisi/kapasitas */}
      <div
        className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center px-11 text-center"
      >
        <div className="flex max-w-full items-center justify-center gap-1">
          {hasVip && <Crown size={12} className="shrink-0 text-vip-text" aria-hidden />}
          <span className="line-clamp-2 text-xs font-extrabold uppercase leading-tight tracking-wide text-ink">
            {table.name}
          </span>
        </div>

        <span
          className={`pill mt-1 !px-2 !py-0.5 !text-[11px] font-bold tabular-nums ${
            over > 0
              ? 'bg-warn-bg text-warn-text'
              : occupied === table.capacity && table.capacity > 0
                ? 'bg-primary-bg text-primary-text'
                : 'bg-subtle text-ink'
          }`}
        >
          {over > 0 && <AlertTriangle size={11} aria-hidden />}
          {occupied}/{table.capacity}
        </span>

        {hiddenExtra > 0 && (
          <span className="mt-0.5 text-[10px] font-semibold tabular-nums text-mute">+{hiddenExtra} kursi</span>
        )}
      </div>

      {/* Lencana peringatan kelebihan kursi di sudut atas bila over > 0 */}
      {over > 0 && (
        <span className="pill pointer-events-none absolute -right-1 top-1 border border-warn-text/40 bg-warn-bg !px-2 !py-0.5 !text-[11px] font-bold tabular-nums text-warn-text shadow-soft">
          +{over}
        </span>
      )}
    </div>
  )
}
