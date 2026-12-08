import { useRef } from 'react'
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

export default function FloorChairNode({
  chair,
  x,
  y,
  width,
  height,
  rotation,
  visualState,
  guest,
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
  onPointerDown: (e: React.PointerEvent<HTMLDivElement>) => void
  onStartSeatDrag?: (guest: Guest, fromChairId: string, clientX: number, clientY: number) => void
  onHoverPartyGuest?: (guestId: string | null) => void
  onRotateStart: (e: React.PointerEvent<HTMLDivElement>) => void
  onResizeStart: (dir: 'w' | 'e' | 'se', e: React.PointerEvent<HTMLDivElement>) => void
  onClick: (e: React.MouseEvent<HTMLDivElement>) => void
  onSelectIndividual: () => void
}) {
  const dragStartRef = useRef<{ pointerId: number; x: number; y: number; fired: boolean } | null>(null)

  const isSofa = chair.kind === 'sofa' || chair.seatCount >= 2
  const isPortrait = height > width
  const isLocked = Boolean(chair.locked)
  const isAway = visualState === 'seated_pergi'
  const isArrivedUnseated = visualState === 'arrived_unseated'
  const isDarkFill = visualState === 'seated_duduk' || visualState === 'absent_red'

  let fill = 'var(--bg-surface)'
  let stroke = 'var(--floor-outline-strong)'
  let strokeWidth = 1.9

  if (visualState === 'blueprint' || visualState === 'empty') {
    fill = 'var(--bg-surface)'
    stroke = 'var(--floor-outline-strong)'
    strokeWidth = 1.9
  } else if (visualState === 'absent_red') {
    fill = 'var(--accent-absent-solid)'
    stroke = 'var(--accent-absent-text)'
    strokeWidth = 2.3
  } else if (visualState === 'seated_duduk') {
    fill = 'var(--accent-primary-text)'
    stroke = 'var(--accent-primary-text)'
    strokeWidth = 2.2
  } else if (visualState === 'seated_pergi') {
    fill = 'var(--bg-surface)'
    stroke = 'var(--accent-primary-text)'
    strokeWidth = 2.6
  } else if (visualState === 'arrived_unseated') {
    fill = 'var(--accent-primary-bg)'
    stroke = 'var(--accent-primary-text)'
    strokeWidth = 2.4
  } else if (visualState === 'assigned') {
    if (guest?.tier === 'VIP') {
      fill = 'var(--accent-vip-bg)'
      stroke = 'var(--accent-vip-text)'
      strokeWidth = 2.1
    } else {
      fill = '#DDD4C8'
      stroke = 'var(--floor-outline-strong)'
      strokeWidth = 2
    }
  }

  const rx = isSofa ? 9 : Math.min(width, height) * 0.34
  const pad = 2
  const innerW = Math.max(10, width - pad * 2 - (isPortrait ? 4 : 0))
  const innerH = Math.max(10, height - pad * 2 - (isPortrait ? 0 : 4))
  const seats = Math.max(1, chair.seatCount || 1)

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

  return (
    <div
      data-chair-id={chair.id}
      role="button"
      tabIndex={0}
      title={
        guest && liveMode
          ? `${chair.label} · ${guest.name}${isMultiSeatBundle ? ` (Kursi ${partySeatIndex}/${partySeatTotal})` : ''} — ${statusText}`
          : `${chair.label} (${statusText})${isLocked && !liveMode ? ' · Terkunci' : ''}`
      }
      aria-label={`Kursi ${chair.label}${guest && liveMode ? ` — ${guest.name}` : ''} (${statusText})`}
      style={{
        left: x,
        top: y,
        width,
        height,
        transform: `rotate(${rotation}deg)`,
        transformOrigin: '50% 50%',
      }}
      onPointerEnter={() => {
        if (liveMode && showPartyRelations && guest && onHoverPartyGuest) onHoverPartyGuest(guest.id)
      }}
      onPointerLeave={() => {
        if (liveMode && showPartyRelations && onHoverPartyGuest) onHoverPartyGuest(null)
      }}
      onPointerDown={(e) => {
        if (liveMode) {
          e.stopPropagation()
          if (guest && onStartSeatDrag && (e.pointerType !== 'mouse' || e.button === 0)) {
            dragStartRef.current = { pointerId: e.pointerId, x: e.clientX, y: e.clientY, fired: false }
          }
          return
        }
        onPointerDown(e)
      }}
      onPointerMove={(e) => {
        if (!liveMode || !dragStartRef.current || !guest || !onStartSeatDrag) return
        const st = dragStartRef.current
        if (e.pointerId !== st.pointerId || st.fired) return
        if (Math.hypot(e.clientX - st.x, e.clientY - st.y) >= 6) {
          st.fired = true
          onStartSeatDrag(guest, chair.id, e.clientX, e.clientY)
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
          onSelectIndividual()
          return
        }
        onClick(e)
      }}
      onDoubleClick={(e) => {
        e.stopPropagation()
        onSelectIndividual()
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault()
          if (liveMode) onClick(e as unknown as React.MouseEvent<HTMLDivElement>)
          else onSelectIndividual()
        }
      }}
      className={`floor-node group absolute select-none outline-none transition-[opacity,transform] duration-150 ${
        liveMode
          ? guest
            ? 'cursor-grab active:cursor-grabbing [touch-action:none]'
            : 'cursor-pointer [touch-action:manipulation]'
          : isLocked
            ? 'cursor-pointer [touch-action:manipulation]'
            : 'cursor-grab active:cursor-grabbing [touch-action:none]'
      } ${dimmed ? 'opacity-25' : 'opacity-100'} ${
        individuallySelected || dropHighlight
          ? 'z-40 scale-110'
          : partyGroupHighlighted
            ? 'z-35 scale-105'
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

      <svg width={width} height={height} viewBox={`0 0 ${width} ${height}`} className="pointer-events-none block overflow-visible" aria-hidden>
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

        {isPortrait ? (
          <>
            <path
              d={`M ${width - 3.5} ${pad + 2} Q ${width + 1.8} ${height / 2} ${width - 3.5} ${height - pad - 2}`}
              fill="none"
              stroke={visualState === 'absent_red' ? 'var(--accent-absent-text)' : stroke}
              strokeWidth={isSofa ? 3 : 2.3}
              strokeLinecap="round"
            />
            {isSofa && (
              <line
                x1={width - 7}
                y1={pad + 4}
                x2={width - 7}
                y2={height - pad - 4}
                stroke={isDarkFill ? '#FFFFFF' : stroke}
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
              stroke={visualState === 'absent_red' ? 'var(--accent-absent-text)' : stroke}
              strokeWidth={isSofa ? 3 : 2.3}
              strokeLinecap="round"
            />
            {isSofa && (
              <line
                x1={pad + 4}
                y1={height - 7}
                x2={width - pad - 4}
                y2={height - 7}
                stroke={isDarkFill ? '#FFFFFF' : stroke}
                strokeOpacity={0.65}
                strokeWidth={1.5}
                strokeLinecap="round"
              />
            )}
          </>
        )}

        {/* Titik penanda grup rombongan (warna konsisten per keluarga) di kiri-atas kursi */}
        {liveMode && groupSwatch && (
          <circle
            cx={5}
            cy={5}
            r={3.5}
            fill={groupSwatch}
            stroke="#FFFFFF"
            strokeWidth={1.3}
          />
        )}

        {/* Titik amber untuk tamu yang SUDAH HADIR di pintu tetapi BELUM DUDUK di kursinya */}
        {isArrivedUnseated && (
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

      {/* Angka urutan rombongan (1, 2, 3, 4) HANYA tampil bila tampilan Relasi Rombongan dinyalakan (default: mati) */}
      {showPartyRelations && liveMode && guest && (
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
              onPointerDown={onRotateStart}
              title="Tarik untuk memutar sudut bebas"
              className="no-print absolute -top-8 left-1/2 flex h-7 w-7 -translate-x-1/2 cursor-grab items-center justify-center rounded-full border-2 border-primary-solid bg-surface text-primary-text shadow-soft active:cursor-grabbing [touch-action:none]"
            >
              <RotateCw size={12} aria-hidden />
            </div>
          )}
          {isSofa && (
            <>
              <div
                onPointerDown={(e) => onResizeStart('w', e)}
                title="Lebarkan kursi panjang ke kiri"
                className="no-print absolute -left-3 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-ew-resize items-center justify-center [touch-action:none]"
              >
                <span className="h-3.5 w-2 rounded-sm border-2 border-primary-solid bg-surface shadow-soft" />
              </div>
              <div
                onPointerDown={(e) => onResizeStart('e', e)}
                title="Lebarkan kursi panjang ke kanan"
                className="no-print absolute -right-3 top-1/2 flex h-6 w-6 -translate-y-1/2 cursor-ew-resize items-center justify-center [touch-action:none]"
              >
                <span className="h-3.5 w-2 rounded-sm border-2 border-primary-solid bg-surface shadow-soft" />
              </div>
              <div
                onPointerDown={(e) => onResizeStart('se', e)}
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
