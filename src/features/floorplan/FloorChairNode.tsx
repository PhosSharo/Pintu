import { memo, useRef } from 'react'
import { Lock, RotateCw } from 'lucide-react'
import type { Chair, Guest } from '../../data/repository'
import { formatTime } from '../../lib/guests'

export type ChairVisualState =
  | 'blueprint'
  | 'empty'
  | 'assigned'
  | 'arrived_unseated'
  | 'seated_duduk'
  | 'seated_pergi'
  | 'absent_red'

export type ChairDropHighlight = 'valid' | 'swap' | 'blocked' | null

/** Palet penanda grup rombongan (tidak ada warna merah agar tidak pernah bentrok dengan kursi Tidak Hadir!). */
const GROUP_SWATCHES = [
  '#23533E', // Hijau cemara
  '#1D4ED8', // Biru safir
  '#6D28D9', // Ungu plum
  '#0F766E', // Toska gelap
  '#B45309', // Amber tua
  '#4338CA', // Indigo
]

export function partyGroupColor(guestId: string): string {
  let h = 0
  for (let i = 0; i < guestId.length; i++) h = (h * 31 + guestId.charCodeAt(i)) | 0
  return GROUP_SWATCHES[Math.abs(h) % GROUP_SWATCHES.length]
}

export function shortGuestCallName(guest: Guest): string {
  const tokens = guest.name.trim().split(/\s+/).filter(Boolean)
  if (tokens.length === 0) return 'Tamu'
  const first = tokens[0]
  return first.length > 9 ? `${first.slice(0, 8)}…` : first
}

export interface ChairSlotVisual {
  slotIndex: number
  visualState: ChairVisualState
  guest?: Guest
  groupSwatch?: string | null
  partySeatIndex?: number
  partySeatTotal?: number
}

function getVisualStyle(visualState: ChairVisualState, guest?: Guest) {
  if (visualState === 'absent_red') {
    return {
      fill: 'var(--accent-absent-solid)',
      stroke: 'var(--accent-absent-text)',
      strokeWidth: 2.3,
      isAway: false,
      isArrivedUnseated: false,
      isDarkFill: true,
    }
  }
  if (visualState === 'seated_duduk') {
    return {
      fill: 'var(--accent-primary-text)',
      stroke: 'var(--accent-primary-text)',
      strokeWidth: 2.2,
      isAway: false,
      isArrivedUnseated: false,
      isDarkFill: true,
    }
  }
  if (visualState === 'seated_pergi') {
    return {
      fill: 'var(--bg-surface)',
      stroke: 'var(--accent-primary-text)',
      strokeWidth: 2.4,
      isAway: true,
      isArrivedUnseated: false,
      isDarkFill: false,
    }
  }
  if (visualState === 'arrived_unseated') {
    return {
      fill: 'var(--accent-primary-bg)',
      stroke: 'var(--accent-primary-text)',
      strokeWidth: 2.2,
      isAway: false,
      isArrivedUnseated: true,
      isDarkFill: false,
    }
  }
  if (visualState === 'assigned') {
    if (guest?.isVip) {
      return {
        fill: 'var(--accent-vip-bg)',
        stroke: 'var(--accent-vip-text)',
        strokeWidth: 2.1,
        isAway: false,
        isArrivedUnseated: false,
        isDarkFill: false,
      }
    }
    return {
      fill: '#DDD4C8',
      stroke: 'var(--floor-outline-strong)',
      strokeWidth: 2,
      isAway: false,
      isArrivedUnseated: false,
      isDarkFill: false,
    }
  }
  return {
    fill: 'var(--bg-surface)',
    stroke: 'var(--floor-outline-strong)',
    strokeWidth: 1.9,
    isAway: false,
    isArrivedUnseated: false,
    isDarkFill: false,
  }
}

function hitTestSofaSlot(
  el: HTMLElement,
  clientX: number,
  clientY: number,
  width: number,
  height: number,
  rotationDeg: number,
  seats: number,
): number {
  const rect = el.getBoundingClientRect()
  const cx = rect.left + rect.width / 2
  const cy = rect.top + rect.height / 2
  const dx = clientX - cx
  const dy = clientY - cy
  const rad = (rotationDeg * Math.PI) / 180
  const isPortrait = height > width
  const proj = isPortrait ? -Math.sin(rad) * dx + Math.cos(rad) * dy : Math.cos(rad) * dx + Math.sin(rad) * dy
  const span = Math.max(1, isPortrait ? height : width)
  const norm = Math.max(0, Math.min(0.9999, (proj + span / 2) / span))
  return Math.min(seats - 1, Math.max(0, Math.floor(norm * seats)))
}

function summarizeSlotVisuals(slotVisuals?: ChairSlotVisual[], fallbackGuest?: Guest) {
  if (!slotVisuals || slotVisuals.length === 0) {
    return { occupiedCount: fallbackGuest ? 1 : 0, namesLabel: fallbackGuest?.name ?? '' }
  }
  const seen = new Set<string>()
  const names: string[] = []
  let occupiedCount = 0
  for (const sv of slotVisuals) {
    if (sv.guest) {
      occupiedCount++
      if (!seen.has(sv.guest.id)) {
        seen.add(sv.guest.id)
        names.push(sv.guest.name)
      }
    }
  }
  return { occupiedCount, namesLabel: names.join(', ') }
}

function FloorChairNode({
  chair,
  x,
  y,
  width,
  height,
  rotation,
  visualState,
  guest,
  slotVisuals,
  activeSlotIndex,
  showPartyRelations = false,
  partySeatIndex,
  partySeatTotal,
  partyGroupHighlighted,
  individuallySelected,
  parentTableSelected,
  showFreeRotate,
  liveMode,
  dimmed,
  highlighted,
  dropHighlight,
  onPointerDown,
  onStartSeatDrag,
  onHoverPartyGuest,
  onRotateStart,
  onResizeStart,
  onClick,
  onSlotClick,
  onSelectIndividual,
}: {
  chair: Chair
  x: number
  y: number
  width: number
  height: number
  rotation: number
  visualState: ChairVisualState
  guest?: Guest
  /** Status visual tiap dudukan pada Kursi Panjang agar menyala bertahap saat tamu duduk. */
  slotVisuals?: ChairSlotVisual[]
  /** Indeks dudukan yang sedang difokuskan di inspektor. */
  activeSlotIndex?: number | null
  /** Default false agar kanvas tetap tenang; bila dinyalakan, tampilkan nomor urutan, label & garis relasi rombongan. */
  showPartyRelations?: boolean
  /** Urutan kursi ini dalam rombongan tamu (1..N, mis. Bpk. Hendri 2/4). */
  partySeatIndex?: number
  partySeatTotal?: number
  /** Menyala saat pengguna mengarahkan kursor / memilih salah satu kursi dari rombongan tamu yang sama. */
  partyGroupHighlighted?: boolean
  individuallySelected: boolean
  parentTableSelected?: boolean
  showFreeRotate: boolean
  liveMode: boolean
  dimmed?: boolean
  highlighted?: boolean
  dropHighlight?: ChairDropHighlight
  onPointerDown: (id: string, e: React.PointerEvent<HTMLDivElement>) => void
  onStartSeatDrag?: (
    guest: Guest,
    fromChairId: string,
    clientX: number,
    clientY: number,
    fromSlotIndex?: number,
  ) => void
  onHoverPartyGuest?: (guestId: string | null) => void
  onRotateStart: (id: string, e: React.PointerEvent<HTMLDivElement>) => void
  onResizeStart: (id: string, dir: 'w' | 'e' | 'se', e: React.PointerEvent<HTMLDivElement>) => void
  onClick: (chair: Chair, e: React.MouseEvent<HTMLDivElement>) => void
  onSlotClick?: (slotIndex: number) => void
  onSelectIndividual: (id: string) => void
}) {
  const dragStartRef = useRef<{
    pointerId: number
    x: number
    y: number
    fired: boolean
    dragGuest: Guest
    slotIndex?: number
  } | null>(null)

  const isSofa = chair.kind === 'sofa' || chair.seatCount >= 2
  const isPortrait = height > width
  const isLocked = Boolean(chair.locked)
  const seats = Math.max(1, chair.seatCount || 1)
  const hasPerSlotRender = isSofa && seats >= 2 && Boolean(slotVisuals && slotVisuals.length > 0)

  const baseStyle = getVisualStyle(visualState, guest)
  const isAway = baseStyle.isAway
  const isArrivedUnseated = baseStyle.isArrivedUnseated
  const isDarkFill = baseStyle.isDarkFill
  const fill = baseStyle.fill
  const stroke = baseStyle.stroke
  const strokeWidth = baseStyle.strokeWidth

  const rx = isSofa ? 9 : Math.min(width, height) * 0.34
  const pad = 2
  const innerW = Math.max(10, width - pad * 2 - (isPortrait ? 4 : 0))
  const innerH = Math.max(10, height - pad * 2 - (isPortrait ? 0 : 4))

  const sofaOccupants = summarizeSlotVisuals(slotVisuals, guest)

  const isMultiSeatBundle = Boolean(showPartyRelations && guest && (partySeatTotal ?? 0) > 1 && partySeatIndex)
  const groupSwatch =
    showPartyRelations && guest && isMultiSeatBundle && visualState !== 'absent_red'
      ? partyGroupColor(guest.id)
      : null
  const shortName = guest ? shortGuestCallName(guest) : ''
  const bundleTag =
    showPartyRelations && guest && liveMode
      ? isMultiSeatBundle
        ? `${shortName} ${partySeatIndex}/${partySeatTotal}`
        : shortName
      : null

  const statusText =
    visualState === 'blueprint'
      ? isSofa
        ? `Kursi Panjang (${seats} Dudukan)`
        : 'Kursi Biasa (1 Dudukan)'
      : hasPerSlotRender && sofaOccupants.occupiedCount > 0
        ? `${sofaOccupants.occupiedCount}/${seats} dudukan terisi${sofaOccupants.namesLabel ? `: ${sofaOccupants.namesLabel}` : ''}`
        : visualState === 'absent_red'
          ? 'Tidak Hadir (Merah)'
          : visualState === 'seated_duduk'
            ? 'Sudah Duduk'
            : visualState === 'seated_pergi'
              ? 'Sedang Pergi'
              : visualState === 'arrived_unseated'
                ? 'Hadir · Belum Duduk'
                : visualState === 'assigned'
                  ? 'Terjadwal (Belum Hadir)'
                  : 'Kosong'

  const anySlotOccupied = hasPerSlotRender ? sofaOccupants.occupiedCount > 0 : Boolean(guest)

  return (
    <div
      data-chair-id={chair.id}
      role="button"
      tabIndex={0}
      title={
        liveMode && anySlotOccupied
          ? hasPerSlotRender
            ? `${chair.label} · ${sofaOccupants.namesLabel || 'Terisi'} (${sofaOccupants.occupiedCount}/${seats})`
            : `${chair.label} · ${guest?.name ?? ''}${isMultiSeatBundle ? ` (Kursi ${partySeatIndex}/${partySeatTotal})` : ''} — ${statusText}`
          : `${chair.label} (${statusText})${isLocked && !liveMode ? ' · Terkunci' : ''}`
      }
      aria-label={`Kursi ${chair.label}${anySlotOccupied && liveMode ? ` — ${sofaOccupants.namesLabel || guest?.name || ''}` : ''} (${statusText})`}
      style={{
        left: 0,
        top: 0,
        width,
        height,
        transform: `translate3d(${x}px, ${y}px, 0) rotate(${rotation}deg)${
          individuallySelected || dropHighlight
            ? ' scale(1.1)'
            : partyGroupHighlighted
              ? ' scale(1.05)'
              : ''
        }`,
        transformOrigin: '50% 50%',
      }}
      onPointerEnter={() => {
        if (!liveMode || !showPartyRelations || !onHoverPartyGuest) return
        const hoverGuest = guest ?? slotVisuals?.find((sv) => Boolean(sv.guest))?.guest
        if (hoverGuest) onHoverPartyGuest(hoverGuest.id)
      }}
      onPointerLeave={() => {
        if (liveMode && showPartyRelations && onHoverPartyGuest) onHoverPartyGuest(null)
      }}
      onPointerDown={(e) => {
        if (liveMode) {
          e.stopPropagation()
          if (onStartSeatDrag && (e.pointerType !== 'mouse' || e.button === 0)) {
            if (hasPerSlotRender && slotVisuals) {
              const hitIdx = hitTestSofaSlot(e.currentTarget, e.clientX, e.clientY, width, height, rotation, seats)
              const hitSlot = slotVisuals[hitIdx] ?? slotVisuals.find((s) => Boolean(s.guest))
              if (hitSlot?.guest) {
                dragStartRef.current = {
                  pointerId: e.pointerId,
                  x: e.clientX,
                  y: e.clientY,
                  fired: false,
                  dragGuest: hitSlot.guest,
                  slotIndex: hitSlot.slotIndex,
                }
              }
            } else if (guest) {
              dragStartRef.current = {
                pointerId: e.pointerId,
                x: e.clientX,
                y: e.clientY,
                fired: false,
                dragGuest: guest,
              }
            }
          }
          return
        }
        onPointerDown(chair.id, e)
      }}
      onPointerMove={(e) => {
        if (!liveMode || !dragStartRef.current || !onStartSeatDrag) return
        const st = dragStartRef.current
        if (e.pointerId !== st.pointerId || st.fired) return
        if (Math.hypot(e.clientX - st.x, e.clientY - st.y) >= 6) {
          st.fired = true
          onStartSeatDrag(st.dragGuest, chair.id, e.clientX, e.clientY, st.slotIndex)
        }
      }}
      onPointerUp={() => {
        dragStartRef.current = null
      }}
      onPointerCancel={() => {
        dragStartRef.current = null
      }}
      onClick={(e) => {
        e.stopPropagation()
        if (!liveMode && parentTableSelected && !e.shiftKey) {
          onSelectIndividual(chair.id)
          return
        }
        if (liveMode && hasPerSlotRender && onSlotClick) {
          const hitIdx = hitTestSofaSlot(e.currentTarget, e.clientX, e.clientY, width, height, rotation, seats)
          onSlotClick(hitIdx)
        }
        onClick(chair, e)
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        onSelectIndividual(chair.id)
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (liveMode) onClick(chair, e as unknown as React.MouseEvent<HTMLDivElement>)
          else onSelectIndividual(chair.id)
        }
      }}
      className={`floor-node group absolute select-none outline-none transition-opacity duration-150 ${
        liveMode
          ? anySlotOccupied
            ? 'cursor-grab active:cursor-grabbing [touch-action:none]'
            : 'cursor-pointer [touch-action:manipulation]'
          : isLocked
            ? 'cursor-pointer [touch-action:manipulation]'
            : 'cursor-grab active:cursor-grabbing [touch-action:none]'
      } ${dimmed ? 'opacity-25' : 'opacity-100'} ${
        individuallySelected || dropHighlight
          ? 'z-40'
          : partyGroupHighlighted
            ? 'z-35'
            : highlighted
              ? 'z-30'
              : 'z-25'
      }`}
    >
      {/* Area klik/sentuh diperluas agar memilih kursi di sekeliling meja sangat mudah */}
      <span className="absolute -inset-2.5 rounded-xl" aria-hidden />

      {/* Cincin hover ala Figma */}
      {!individuallySelected && !dropHighlight && !partyGroupHighlighted && (
        <span className="no-print pointer-events-none absolute -inset-1 rounded-xl ring-0 transition-shadow group-hover:ring-2 group-hover:ring-primary-solid/80" />
      )}

      {/* Halo grup rombongan: hanya tampil bila sakelar Relasi Rombongan dinyalakan */}
      {showPartyRelations && partyGroupHighlighted && !individuallySelected && !dropHighlight && (
        <span
          style={{ borderColor: groupSwatch ?? 'var(--accent-primary-solid)' }}
          className="no-print pointer-events-none absolute -inset-1.5 rounded-xl border-2 bg-primary-bg/25 shadow-soft"
        />
      )}

      {/* Indikator drop yang jujur */}
      {dropHighlight === 'valid' && (
        <span className="no-print pointer-events-none absolute -inset-1.5 rounded-xl bg-primary-bg/45 ring-4 ring-primary-solid" />
      )}
      {dropHighlight === 'swap' && (
        <span className="no-print pointer-events-none absolute -inset-1.5 rounded-xl bg-vip-bg/55 ring-4 ring-vip-text" />
      )}
      {dropHighlight === 'blocked' && (
        <span className="no-print pointer-events-none absolute -inset-1.5 rounded-xl bg-warn-bg/55 ring-4 ring-warn-text" />
      )}

      {individuallySelected && (
        <span className="no-print pointer-events-none absolute -inset-1.5 rounded-xl border-2 border-primary-solid bg-primary-bg/20 shadow-soft" />
      )}

      {highlighted && !individuallySelected && (
        <span className="no-print pointer-events-none absolute -inset-1.5 rounded-xl ring-4 ring-primary-solid/70" />
      )}

      {/* Lencana isi kursi panjang: "2/3" selalu terbaca bahkan saat zoom kecil. */}
      {liveMode && hasPerSlotRender && sofaOccupants.occupiedCount > 0 && (
        <span
          className={`no-print pointer-events-none absolute -right-1 -top-2 rounded-full px-1.5 py-px text-[9px] font-extrabold tabular-nums ring-1 ring-white ${
            sofaOccupants.occupiedCount === seats ? 'bg-primary-text text-white' : 'bg-surface text-primary-text ring-primary-text/40'
          }`}
        >
          {sofaOccupants.occupiedCount}/{seats}
        </span>
      )}

      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="pointer-events-none block overflow-visible" aria-hidden>
        {hasPerSlotRender && slotVisuals ? (
          <>
            {/* Rangka luar Kursi Panjang */}
            <rect
              x={pad}
              y={pad}
              width={innerW}
              height={innerH}
              rx={rx}
              fill="var(--bg-canvas)"
              stroke="var(--floor-outline-strong)"
              strokeWidth={1.7}
            />
            {/* Tiap bantalan / dudukan menyala bertahap sesuai tamu yang duduk di slot tersebut */}
            {Array.from({ length: seats }, (_, idx) => {
              const sv = slotVisuals[idx] ?? { slotIndex: idx, visualState: 'empty' as const }
              const slotSt = getVisualStyle(sv.visualState, sv.guest)
              const gap = 2
              const inset = 2.5
              const segW = isPortrait
                ? Math.max(4, innerW - inset * 2)
                : Math.max(4, (innerW - inset * 2 - gap * (seats - 1)) / seats)
              const segH = isPortrait
                ? Math.max(4, (innerH - inset * 2 - gap * (seats - 1)) / seats)
                : Math.max(4, innerH - inset * 2)
              const sx = isPortrait ? pad + inset : pad + inset + idx * (segW + gap)
              const sy = isPortrait ? pad + inset + idx * (segH + gap) : pad + inset
              const isEmptySlot = sv.visualState === 'empty' || sv.visualState === 'blueprint'
              const isFocusedSlot = liveMode && individuallySelected && activeSlotIndex === idx
              const initial = sv.guest?.name?.trim()?.[0]?.toUpperCase() ?? ''

              return (
                <g key={idx}>
                  <rect
                    x={sx}
                    y={sy}
                    width={segW}
                    height={segH}
                    rx={4.5}
                    fill={isEmptySlot ? 'var(--bg-surface)' : slotSt.fill}
                    stroke={isFocusedSlot ? 'var(--accent-primary-solid)' : isEmptySlot ? 'var(--border-line)' : slotSt.stroke}
                    strokeWidth={isFocusedSlot ? 2.4 : isEmptySlot ? 1.1 : 1.7}
                    strokeDasharray={slotSt.isAway ? '3.5 2' : isEmptySlot ? '2.5 2' : undefined}
                  />
                  {liveMode && sv.guest && segW >= 14 && segH >= 14 && (
                    <text
                      x={sx + segW / 2}
                      y={sy + segH / 2 + 3}
                      textAnchor="middle"
                      fontSize={Math.min(11, Math.max(8, Math.min(segW, segH) * 0.62))}
                      fontWeight={800}
                      fill={slotSt.isDarkFill ? '#FFFFFF' : 'var(--text-primary)'}
                      style={{ pointerEvents: 'none' }}
                    >
                      {initial}
                    </text>
                  )}
                  {/* Nomor dudukan pada kursi panjang kosong: usher langsung tahu
                      dudukan mana yang masih bebas tanpa membuka inspektor. */}
                  {liveMode && !sv.guest && seats >= 2 && segW >= 12 && segH >= 12 && (
                    <text
                      x={sx + segW / 2}
                      y={sy + segH / 2 + 3}
                      textAnchor="middle"
                      fontSize={8}
                      fontWeight={700}
                      fill="var(--text-secondary)"
                      style={{ pointerEvents: 'none' }}
                    >
                      {idx + 1}
                    </text>
                  )}
                  {liveMode && showPartyRelations && sv.guest && sv.groupSwatch && sv.visualState !== 'absent_red' && (
                    <circle cx={sx + 4.5} cy={sy + 4.5} r={2.8} fill={sv.groupSwatch} stroke="#FFFFFF" strokeWidth={1} />
                  )}
                  {slotSt.isArrivedUnseated && (
                    <circle cx={sx + segW - 3.5} cy={sy + 3.5} r={3.6} fill="#D97706" stroke="#FFFFFF" strokeWidth={1.2} />
                  )}
                </g>
              )
            })}
          </>
        ) : (
          <>
            <rect
              x={pad}
              y={pad}
              width={innerW}
              height={innerH}
              rx={rx}
              fill={fill}
              stroke={stroke}
              strokeWidth={strokeWidth}
              strokeDasharray={isAway ? '4 2.5' : undefined}
            />

            {isSofa &&
              seats >= 2 &&
              Array.from({ length: seats - 1 }, (_, idx) => {
                const frac = (idx + 1) / seats
                const divStroke = isDarkFill ? '#FFFFFF' : stroke
                return isPortrait ? (
                  <line
                    key={idx}
                    x1={pad + 3}
                    y1={pad + innerH * frac}
                    x2={pad + innerW - 3}
                    y2={pad + innerH * frac}
                    stroke={divStroke}
                    strokeOpacity={0.5}
                    strokeWidth={1.4}
                  />
                ) : (
                  <line
                    key={idx}
                    x1={pad + innerW * frac}
                    y1={pad + 3}
                    x2={pad + innerW * frac}
                    y2={pad + innerH - 3}
                    stroke={divStroke}
                    strokeOpacity={0.5}
                    strokeWidth={1.4}
                  />
                )
              })}
          </>
        )}

        {isPortrait ? (
          <>
            <path
              d={`M ${width - 3.5} ${pad + 2} Q ${width + 1.8} ${height / 2} ${width - 3.5} ${height - pad - 2}`}
              fill="none"
              stroke={!hasPerSlotRender && visualState === 'absent_red' ? 'var(--accent-absent-text)' : stroke}
              strokeWidth={isSofa ? 3 : 2.3}
              strokeLinecap="round"
            />
            {isSofa && (
              <line
                x1={width - 7}
                y1={pad + 4}
                x2={width - 7}
                y2={height - pad - 4}
                stroke={!hasPerSlotRender && isDarkFill ? '#FFFFFF' : 'var(--floor-outline-strong)'}
                strokeOpacity={0.65}
                strokeWidth={1.5}
                strokeLinecap="round"
              />
            )}
          </>
        ) : (
          <>
            <path
              d={`M ${pad + 2} ${height - 3.5} Q ${width / 2} ${height + 1.8} ${width - pad - 2} ${height - 3.5}`}
              fill="none"
              stroke={!hasPerSlotRender && visualState === 'absent_red' ? 'var(--accent-absent-text)' : stroke}
              strokeWidth={isSofa ? 3 : 2.3}
              strokeLinecap="round"
            />
            {isSofa && (
              <line
                x1={pad + 4}
                y1={height - 7}
                x2={width - pad - 4}
                y2={height - 7}
                stroke={!hasPerSlotRender && isDarkFill ? '#FFFFFF' : 'var(--floor-outline-strong)'}
                strokeOpacity={0.65}
                strokeWidth={1.5}
                strokeLinecap="round"
              />
            )}
          </>
        )}

        {/* Titik penanda grup rombongan (warna konsisten per keluarga) di kiri-atas kursi tunggal */}
        {!hasPerSlotRender && liveMode && groupSwatch && (
          <circle
            cx={5}
            cy={5}
            r={3.5}
            fill={groupSwatch}
            stroke="#FFFFFF"
            strokeWidth={1.3}
          />
        )}

        {/* Titik amber untuk tamu yang SUDAH HADIR di pintu tetapi BELUM DUDUK di kursi tunggal */}
        {!hasPerSlotRender && isArrivedUnseated && (
          <circle
            cx={width - 4}
            cy={4}
            r={4.5}
            fill="#D97706"
            stroke="#FFFFFF"
            strokeWidth={1.5}
          />
        )}
      </svg>

      {/* Indikator jumlah dudukan pada Kursi Panjang saat mode Atur Denah */}
      {!liveMode && isSofa && seats >= 2 && (
        <span
          style={{ transform: `rotate(${-rotation}deg)` }}
          className="no-print pointer-events-none absolute inset-0 flex items-center justify-center text-[9px] font-extrabold leading-none tabular-nums text-mute"
        >
          {seats}D
        </span>
      )}

      {/* Angka urutan rombongan (1, 2, 3, 4) hanya untuk kursi tunggal bila Relasi Rombongan dinyalakan */}
      {!hasPerSlotRender && showPartyRelations && liveMode && guest && (
        <span
          style={{ transform: `rotate(${-rotation}deg)` }}
          className={`pointer-events-none absolute inset-0 flex items-center justify-center text-[10px] font-extrabold leading-none tabular-nums ${
            isDarkFill ? 'text-white' : 'text-ink'
          }`}
        >
          {isMultiSeatBundle ? partySeatIndex : shortName.slice(0, 2)}
        </span>
      )}

      {/* Lencana Nama Rombongan ("Hendri 1/4" .. "Hendri 4/4"): HANYA tampil bila tampilan Relasi Rombongan dinyalakan */}
      {showPartyRelations &&
        liveMode &&
        bundleTag &&
        (partyGroupHighlighted || individuallySelected || (isMultiSeatBundle && partySeatIndex === 1)) && (
        <span
          style={{
            transform: `translate(-50%, 0) rotate(${-rotation}deg)`,
            borderColor: groupSwatch ?? 'var(--floor-outline-strong)',
          }}
          className={`no-print pointer-events-none absolute -top-5 left-1/2 z-40 whitespace-nowrap rounded-md border px-1.5 py-0.2 text-[9px] font-extrabold leading-tight shadow-soft ${
            partyGroupHighlighted || individuallySelected
              ? 'bg-ink text-canvas'
              : 'bg-surface/95 text-ink'
          }`}
        >
          {partyGroupHighlighted || individuallySelected
            ? bundleTag
            : `${shortName} (${partySeatTotal})`}
        </span>
      )}

      {!liveMode && isLocked && individuallySelected && (
        <span
          style={{ transform: `translate(-50%, 0) rotate(${-rotation}deg)` }}
          className="no-print pointer-events-none absolute -top-5 left-1/2 flex items-center gap-0.5 whitespace-nowrap rounded bg-warn-bg px-1.5 py-0.5 text-[9px] font-bold text-warn-text"
        >
          <Lock size={9} aria-hidden /> Terkunci
        </span>
      )}

      {liveMode && chair.seatedUpdatedAt && individuallySelected && chair.seatedState !== 'untracked' && (
        <span
          style={{ transform: `translate(-50%, 0) rotate(${-rotation}deg)` }}
          className="no-print pointer-events-none absolute -bottom-5 left-1/2 whitespace-nowrap rounded bg-ink/85 px-1.5 py-0.5 text-[9px] font-bold tabular-nums text-canvas"
        >
          {chair.seatedState === 'duduk' ? 'Duduk' : 'Pergi'} · {formatTime(chair.seatedUpdatedAt)}
        </span>
      )}

      {individuallySelected && !liveMode && !isLocked && (
        <>
          {showFreeRotate && (
            <div
              onPointerDown={(e) => onRotateStart(chair.id, e)}
              title="Tarik untuk memutar sudut bebas"
              className="no-print absolute -top-8 left-1/2 flex h-7 w-7 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border-2 border-primary-solid bg-surface text-primary-text shadow-soft active:cursor-grabbing [touch-action:none]"
            >
              <RotateCw size={12} aria-hidden />
            </div>
          )}
          {isSofa && (
            <>
              <div
                onPointerDown={(e) => onResizeStart(chair.id, 'w', e)}
                title="Lebarkan kursi panjang ke kiri"
                className="no-print absolute -left-3 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-ew-resize items-center justify-center [touch-action:none]"
              >
                <span className="h-3.5 w-2 rounded-sm border-2 border-primary-solid bg-surface shadow-soft" />
              </div>
              <div
                onPointerDown={(e) => onResizeStart(chair.id, 'e', e)}
                title="Lebarkan kursi panjang ke kanan"
                className="no-print absolute -right-3 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-ew-resize items-center justify-center [touch-action:none]"
              >
                <span className="h-3.5 w-2 rounded-sm border-2 border-primary-solid bg-surface shadow-soft" />
              </div>
              <div
                onPointerDown={(e) => onResizeStart(chair.id, 'se', e)}
                title="Tarik ukuran kursi panjang"
                className="no-print absolute -bottom-2.5 -right-2.5 flex h-6 w-6 cursor-nwse-resize items-center justify-center [touch-action:none]"
              >
                <span className="h-3 w-3 rounded-sm border-2 border-primary-solid bg-surface shadow-soft" />
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

export default memo(FloorChairNode)
