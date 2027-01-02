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
  '#5B2E8A', // Ungu plum
  '#0F766E', // Toska gelap
  '#8F4F10', // Amber hangat
  '#4338CA', // Indigo lembut
  '#854D0E', // Oker tua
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

interface ChairPalette {
  fill: string
  stroke: string
  backFill: string
  strokeWidth: number
  dashed: boolean
  isDarkFill: boolean
}

function getVisualStyle(visualState: ChairVisualState, guest?: Guest): ChairPalette {
  switch (visualState) {
    case 'absent_red':
      return {
        fill: 'var(--accent-absent-solid)',
        stroke: 'var(--accent-absent-text)',
        backFill: 'var(--accent-absent-text)',
        strokeWidth: 1.9,
        dashed: false,
        isDarkFill: true,
      }
    case 'seated_duduk':
      return {
        fill: 'var(--accent-primary-solid)',
        stroke: 'var(--accent-primary-text)',
        backFill: 'var(--accent-primary-text)',
        strokeWidth: 1.9,
        dashed: false,
        isDarkFill: true,
      }
    case 'seated_pergi':
      return {
        fill: 'var(--accent-primary-bg)',
        stroke: 'var(--accent-primary-text)',
        backFill: 'var(--floor-chair-pergi-back)',
        strokeWidth: 1.9,
        dashed: true,
        isDarkFill: false,
      }
    case 'arrived_unseated':
      return {
        fill: 'var(--accent-warning-bg)',
        stroke: 'var(--accent-warning-text)',
        backFill: 'var(--floor-chair-arrived-back)',
        strokeWidth: 2.1,
        dashed: false,
        isDarkFill: false,
      }
    case 'assigned':
      if (guest?.isVip) {
        return {
          fill: 'var(--accent-vip-bg)',
          stroke: 'var(--accent-vip-text)',
          backFill: 'var(--floor-chair-vip-back)',
          strokeWidth: 1.8,
          dashed: false,
          isDarkFill: false,
        }
      }
      return {
        fill: 'var(--floor-chair-assigned-fill)',
        stroke: 'var(--floor-outline-strong)',
        backFill: 'var(--floor-chair-assigned-back)',
        strokeWidth: 1.7,
        dashed: false,
        isDarkFill: false,
      }
    case 'empty':
      return {
        fill: 'var(--bg-surface)',
        stroke: 'var(--floor-outline-soft)',
        backFill: 'var(--floor-chair-empty-back)',
        strokeWidth: 1.5,
        dashed: false,
        isDarkFill: false,
      }
    default:
      // blueprint (Atur Denah)
      return {
        fill: 'var(--bg-surface)',
        stroke: 'var(--floor-outline-strong)',
        backFill: 'var(--floor-chair-blueprint-back)',
        strokeWidth: 1.6,
        dashed: false,
        isDarkFill: false,
      }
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
  onPointerDown?: (id: string, e: React.PointerEvent<HTMLDivElement>) => void
  onStartSeatDrag?: (
    guest: Guest,
    fromChairId: string,
    clientX: number,
    clientY: number,
    fromSlotIndex?: number,
  ) => void
  onHoverPartyGuest?: (guestId: string | null) => void
  onRotateStart?: (id: string, e: React.PointerEvent<HTMLDivElement>) => void
  onResizeStart?: (id: string, dir: 'w' | 'e' | 'se', e: React.PointerEvent<HTMLDivElement>) => void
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
  const pad = 1.5
  const backThick = isSofa ? 5.5 : 4.5
  const seatW = Math.max(10, width - pad * 2 - (isPortrait ? backThick - 1 : 0))
  const seatH = Math.max(10, height - pad * 2 - (isPortrait ? 0 : backThick - 1))
  const seatRx = isSofa ? 7 : Math.min(seatW, seatH) * 0.34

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
  const counterRot = -rotation
  const canDragLiveSeat = liveMode && Boolean(onStartSeatDrag) && anySlotOccupied
  const canDragLayout = !liveMode && Boolean(onPointerDown)
  const canHoverParty = liveMode && showPartyRelations && Boolean(onHoverPartyGuest)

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
        transform: `translate3d(${x}px, ${y}px, 0) rotate(${rotation}deg)`,
        transformOrigin: '50% 50%',
      }}
      onPointerEnter={
        canHoverParty
          ? () => {
              const hoverGuest = guest ?? slotVisuals?.find((sv) => Boolean(sv.guest))?.guest
              if (hoverGuest) onHoverPartyGuest?.(hoverGuest.id)
            }
          : undefined
      }
      onPointerLeave={canHoverParty ? () => onHoverPartyGuest?.(null) : undefined}
      onPointerDown={
        canDragLiveSeat
          ? (e) => {
              e.stopPropagation()
              if (e.pointerType !== 'mouse' || e.button === 0) {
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
            }
          : canDragLayout
            ? (e) => onPointerDown?.(chair.id, e)
            : undefined
      }
      onPointerMove={
        canDragLiveSeat
          ? (e) => {
              if (!dragStartRef.current || !onStartSeatDrag) return
              const st = dragStartRef.current
              if (e.pointerId !== st.pointerId || st.fired) return
              if (Math.hypot(e.clientX - st.x, e.clientY - st.y) >= 6) {
                st.fired = true
                onStartSeatDrag(st.dragGuest, chair.id, e.clientX, e.clientY, st.slotIndex)
              }
            }
          : undefined
      }
      onPointerUp={canDragLiveSeat ? () => { dragStartRef.current = null } : undefined}
      onPointerCancel={canDragLiveSeat ? () => { dragStartRef.current = null } : undefined}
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
      onDoubleClick={
        !liveMode
          ? (e) => {
              e.stopPropagation()
              onSelectIndividual(chair.id)
            }
          : undefined
      }
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (liveMode) onClick(chair, e as unknown as React.MouseEvent<HTMLDivElement>)
          else onSelectIndividual(chair.id)
        }
      }}
      className={`floor-node floor-chair-node absolute select-none outline-none transition-opacity duration-150 ${
        liveMode
          ? canDragLiveSeat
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
      {/* Area sentuh diperluas untuk ketukan mudah di tablet */}
      <span className="absolute -inset-2 rounded-xl" aria-hidden />

      {/* Halo grup rombongan (hanya saat aktif) */}
      {showPartyRelations && partyGroupHighlighted && !individuallySelected && !dropHighlight && (
        <span
          style={{ borderColor: groupSwatch ?? 'var(--accent-primary-solid)' }}
          className="no-print pointer-events-none absolute -inset-1 rounded-xl border-2 bg-primary-bg/25"
        />
      )}

      {/* Indikator target drop */}
      {dropHighlight === 'valid' && (
        <span className="no-print pointer-events-none absolute -inset-1.5 rounded-xl bg-primary-bg/45 ring-2 ring-primary-solid" />
      )}
      {dropHighlight === 'swap' && (
        <span className="no-print pointer-events-none absolute -inset-1.5 rounded-xl bg-vip-bg/55 ring-2 ring-vip-text" />
      )}
      {dropHighlight === 'blocked' && (
        <span className="no-print pointer-events-none absolute -inset-1.5 rounded-xl bg-warn-bg/55 ring-2 ring-warn-text" />
      )}

      {individuallySelected && (
        <span className="no-print pointer-events-none absolute -inset-1.5 rounded-xl border-2 border-primary-solid bg-primary-bg/20" />
      )}

      {highlighted && !individuallySelected && (
        <span className="no-print pointer-events-none absolute -inset-1.5 rounded-xl ring-2 ring-primary-solid" />
      )}

      {/* Lencana isi kursi panjang ("2/3"): selalu tegak meski sofa diputar 180° */}
      {liveMode && hasPerSlotRender && sofaOccupants.occupiedCount > 0 && (
        <span className="no-print pointer-events-none absolute -right-1.5 -top-2.5 z-10">
          <span
            data-upright
            style={{ transform: `rotate(${counterRot}deg)` }}
            className={`inline-block rounded-full px-1.5 py-px text-[9px] font-extrabold leading-tight tabular-nums ring-1 ring-surface ${
              sofaOccupants.occupiedCount === seats
                ? 'bg-primary-text text-white'
                : 'bg-surface text-primary-text ring-primary-text/35'
            }`}
          >
            {sofaOccupants.occupiedCount}/{seats}
          </span>
        </span>
      )}

      {/* Siluet kursi arsitektural ramping (minimal node SVG, tanpa bayangan/filter per kursi) */}
      <svg
        width={width}
        height={height}
        viewBox={`0 0 ${width} ${height}`}
        className="pointer-events-none block overflow-visible"
        aria-hidden
      >
        {/* Sandaran kursi arsitektural tunggal yang bersih */}
        {isPortrait ? (
          <rect
            x={width - backThick - 0.5}
            y={pad + 1.5}
            width={backThick}
            height={Math.max(8, height - pad * 2 - 3)}
            rx={2.5}
            fill={hasPerSlotRender ? 'var(--floor-chair-slot-back)' : baseStyle.backFill}
            stroke={hasPerSlotRender ? 'var(--floor-outline-strong)' : baseStyle.stroke}
            strokeWidth={1.3}
          />
        ) : (
          <rect
            x={pad + 1.5}
            y={height - backThick - 0.5}
            width={Math.max(8, width - pad * 2 - 3)}
            height={backThick}
            rx={2.5}
            fill={hasPerSlotRender ? 'var(--floor-chair-slot-back)' : baseStyle.backFill}
            stroke={hasPerSlotRender ? 'var(--floor-outline-strong)' : baseStyle.stroke}
            strokeWidth={1.3}
          />
        )}

        {hasPerSlotRender && slotVisuals ? (
          <>
            {/* Rangka dudukan Kursi Panjang */}
            <rect
              x={pad}
              y={pad}
              width={seatW}
              height={seatH}
              rx={seatRx}
              fill="var(--bg-canvas)"
              stroke="var(--floor-outline-strong)"
              strokeWidth={1.5}
            />
            {Array.from({ length: seats }, (_, idx) => {
              const sv = slotVisuals[idx] ?? { slotIndex: idx, visualState: 'empty' as const }
              const slotSt = getVisualStyle(sv.visualState, sv.guest)
              const gap = 2
              const inset = 2
              const segW = isPortrait
                ? Math.max(4, seatW - inset * 2)
                : Math.max(4, (seatW - inset * 2 - gap * (seats - 1)) / seats)
              const segH = isPortrait
                ? Math.max(4, (seatH - inset * 2 - gap * (seats - 1)) / seats)
                : Math.max(4, seatH - inset * 2)
              const sx = isPortrait ? pad + inset : pad + inset + idx * (segW + gap)
              const sy = isPortrait ? pad + inset + idx * (segH + gap) : pad + inset
              const cx = sx + segW / 2
              const cy = sy + segH / 2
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
                    rx={4}
                    fill={slotSt.fill}
                    stroke={isFocusedSlot ? 'var(--accent-primary-solid)' : slotSt.stroke}
                    strokeWidth={isFocusedSlot ? 2.2 : isEmptySlot ? 1.1 : slotSt.strokeWidth}
                    strokeDasharray={slotSt.dashed ? '3.5 2' : isEmptySlot ? '2.5 2' : undefined}
                  />
                  {liveMode && sv.guest && segW >= 13 && segH >= 13 && (
                    <text
                      x={cx}
                      y={cy}
                      data-upright-svg={`${cx},${cy}`}
                      transform={counterRot !== 0 ? `rotate(${counterRot} ${cx} ${cy})` : undefined}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={Math.min(10.5, Math.max(8, Math.min(segW, segH) * 0.56))}
                      fontWeight={800}
                      fill={slotSt.isDarkFill ? '#FFFFFF' : sv.visualState === 'arrived_unseated' ? 'var(--accent-warning-text)' : 'var(--text-primary)'}
                    >
                      {initial}
                    </text>
                  )}
                  {liveMode && !sv.guest && seats >= 2 && segW >= 12 && segH >= 12 && (
                    <text
                      x={cx}
                      y={cy}
                      data-upright-svg={`${cx},${cy}`}
                      transform={counterRot !== 0 ? `rotate(${counterRot} ${cx} ${cy})` : undefined}
                      textAnchor="middle"
                      dominantBaseline="central"
                      fontSize={8}
                      fontWeight={700}
                      fill="var(--text-secondary)"
                    >
                      {idx + 1}
                    </text>
                  )}
                </g>
              )
            })}
          </>
        ) : (
          <>
            {/* Bantalan kursi tunggal / kursi panjang (mode Atur Denah) */}
            <rect
              x={pad}
              y={pad}
              width={seatW}
              height={seatH}
              rx={seatRx}
              fill={baseStyle.fill}
              stroke={baseStyle.stroke}
              strokeWidth={baseStyle.strokeWidth}
              strokeDasharray={baseStyle.dashed ? '3.5 2' : undefined}
            />
            {isSofa &&
              seats >= 2 &&
              Array.from({ length: seats - 1 }, (_, idx) => {
                const frac = (idx + 1) / seats
                const divStroke = baseStyle.isDarkFill ? '#FFFFFF' : baseStyle.stroke
                return isPortrait ? (
                  <line
                    key={idx}
                    x1={pad + 3}
                    y1={pad + seatH * frac}
                    x2={pad + seatW - 3}
                    y2={pad + seatH * frac}
                    stroke={divStroke}
                    strokeOpacity={0.4}
                    strokeWidth={1.2}
                  />
                ) : (
                  <line
                    key={idx}
                    x1={pad + seatW * frac}
                    y1={pad + 3}
                    x2={pad + seatW * frac}
                    y2={pad + seatH - 3}
                    stroke={divStroke}
                    strokeOpacity={0.4}
                    strokeWidth={1.2}
                  />
                )
              })}
          </>
        )}
      </svg>

      {/* Indikator jumlah dudukan Kursi Panjang saat Atur Denah (selalu tegak) */}
      {!liveMode && isSofa && seats >= 2 && (
        <span className="no-print pointer-events-none absolute inset-0 flex items-center justify-center pb-1">
          <span
            data-upright
            style={{ transform: `rotate(${counterRot}deg)` }}
            className="text-[9px] font-extrabold leading-none tabular-nums text-mute"
          >
            {seats}D
          </span>
        </span>
      )}

      {/* Angka urutan rombongan (1, 2, 3, 4) untuk kursi tunggal saat Relasi Rombongan aktif */}
      {!hasPerSlotRender && showPartyRelations && liveMode && guest && (
        <span className="pointer-events-none absolute inset-0 flex items-center justify-center pb-0.5">
          <span
            data-upright
            style={{ transform: `rotate(${counterRot}deg)` }}
            className={`text-[10px] font-extrabold leading-none tabular-nums ${
              baseStyle.isDarkFill
                ? 'text-white'
                : visualState === 'arrived_unseated'
                  ? 'text-warn-text'
                  : 'text-ink'
            }`}
          >
            {isMultiSeatBundle ? partySeatIndex : shortName.slice(0, 2)}
          </span>
        </span>
      )}

      {/* Lencana Nama Rombongan (hanya saat Relasi Rombongan aktif, selalu tegak) */}
      {showPartyRelations &&
        liveMode &&
        bundleTag &&
        (partyGroupHighlighted || individuallySelected || (isMultiSeatBundle && partySeatIndex === 1)) && (
          <span className="no-print pointer-events-none absolute -top-5 left-1/2 z-40 -translate-x-1/2">
            <span
              data-upright
              style={{
                transform: `rotate(${counterRot}deg)`,
                borderColor: groupSwatch ?? 'var(--floor-outline-strong)',
              }}
              className={`inline-block whitespace-nowrap rounded-md border px-1.5 py-0.5 text-[9px] font-extrabold leading-none ${
                partyGroupHighlighted || individuallySelected ? 'bg-ink text-canvas' : 'bg-surface text-ink'
              }`}
            >
              {partyGroupHighlighted || individuallySelected ? bundleTag : `${shortName} (${partySeatTotal})`}
            </span>
          </span>
        )}

      {!liveMode && isLocked && individuallySelected && (
        <span className="no-print pointer-events-none absolute -top-5 left-1/2 -translate-x-1/2">
          <span
            data-upright
            style={{ transform: `rotate(${counterRot}deg)` }}
            className="inline-flex items-center gap-0.5 whitespace-nowrap rounded bg-warn-bg px-1.5 py-0.5 text-[9px] font-bold text-warn-text"
          >
            <Lock size={9} strokeWidth={2} aria-hidden /> Terkunci
          </span>
        </span>
      )}

      {liveMode && chair.seatedUpdatedAt && individuallySelected && chair.seatedState !== 'untracked' && (
        <span className="no-print pointer-events-none absolute -bottom-5 left-1/2 -translate-x-1/2">
          <span
            data-upright
            style={{ transform: `rotate(${counterRot}deg)` }}
            className="inline-block whitespace-nowrap rounded bg-ink px-1.5 py-0.5 text-[9px] font-bold tabular-nums text-canvas"
          >
            {chair.seatedState === 'duduk' ? 'Duduk' : 'Pergi'} · {formatTime(chair.seatedUpdatedAt)}
          </span>
        </span>
      )}

      {individuallySelected && !liveMode && !isLocked && (
        <>
          {showFreeRotate && onRotateStart && (
            <div
              onPointerDown={(e) => onRotateStart(chair.id, e)}
              title="Tarik untuk memutar sudut bebas"
              className="no-print absolute -top-8 left-1/2 flex h-7 w-7 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border-2 border-primary-solid bg-surface text-primary-text active:cursor-grabbing [touch-action:none]"
            >
              <RotateCw size={12} strokeWidth={2} aria-hidden />
            </div>
          )}
          {isSofa && onResizeStart && (
            <>
              <div
                onPointerDown={(e) => onResizeStart(chair.id, 'w', e)}
                title="Lebarkan kursi panjang ke kiri"
                className="no-print absolute -left-3 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-ew-resize items-center justify-center [touch-action:none]"
              >
                <span className="h-3.5 w-2 rounded-sm border-2 border-primary-solid bg-surface" />
              </div>
              <div
                onPointerDown={(e) => onResizeStart(chair.id, 'e', e)}
                title="Lebarkan kursi panjang ke kanan"
                className="no-print absolute -right-3 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-ew-resize items-center justify-center [touch-action:none]"
              >
                <span className="h-3.5 w-2 rounded-sm border-2 border-primary-solid bg-surface" />
              </div>
              <div
                onPointerDown={(e) => onResizeStart(chair.id, 'se', e)}
                title="Tarik ukuran kursi panjang"
                className="no-print absolute -bottom-2.5 -right-2.5 flex h-6 w-6 cursor-nwse-resize items-center justify-center [touch-action:none]"
              >
                <span className="h-3 w-3 rounded-sm border-2 border-primary-solid bg-surface" />
              </div>
            </>
          )}
        </>
      )}
    </div>
  )
}

export default memo(FloorChairNode)
