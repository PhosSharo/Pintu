import { useCallback, useEffect, useMemo, useRef, type PointerEvent } from 'react'

export interface AlbumHeroPrintFanItem {
  id: string
  thumbUrl: string | null
}

export interface AlbumHeroPrintFanProps {
  items: readonly AlbumHeroPrintFanItem[]
  monogram: string
  onOpenAt: (index: number) => void
}

const FAN_BASE_TRANSFORMS = [
  { rotate: -14, tx: -18, ty: 6, z: 1 },
  { rotate: -6, tx: -8, ty: 2, z: 2 },
  { rotate: 4, tx: 8, ty: 0, z: 3 },
  { rotate: 12, tx: 18, ty: 4, z: 4 },
  { rotate: 18, tx: 26, ty: 8, z: 5 },
] as const

export default function AlbumHeroPrintFan({
  items,
  monogram,
  onOpenAt,
}: AlbumHeroPrintFanProps) {
  const stackRef = useRef<HTMLDivElement>(null)
  const cardRefs = useRef<(HTMLButtonElement | null)[]>([])
  const dragRef = useRef({
    active: false,
    pointerId: -1,
    startX: 0,
    offset: 0,
    raf: 0 as number | 0,
  })

  const fanItems = useMemo(
    () => items.filter((item) => item.thumbUrl).slice(0, 5),
    [items],
  )

  const applyTransforms = useCallback((dragOffset: number) => {
    const spread = Math.max(-1, Math.min(1, dragOffset / 120))
    for (let i = 0; i < cardRefs.current.length; i++) {
      const el = cardRefs.current[i]
      const base = FAN_BASE_TRANSFORMS[i] ?? FAN_BASE_TRANSFORMS[FAN_BASE_TRANSFORMS.length - 1]
      if (!el) continue
      const rot = base.rotate + spread * (i - 2) * 4
      const tx = base.tx + spread * (i - 2) * 10
      el.style.transform = `translate3d(${tx}px, ${base.ty}px, 0) rotate(${rot}deg)`
    }
  }, [])

  useEffect(() => {
    applyTransforms(0)
    const t = window.setTimeout(() => {
      stackRef.current?.classList.add('album-fan-settled')
    }, 480)
    return () => window.clearTimeout(t)
  }, [applyTransforms, fanItems.length])

  const endDrag = useCallback(() => {
    const drag = dragRef.current
    drag.active = false
    if (drag.raf) {
      cancelAnimationFrame(drag.raf)
      drag.raf = 0
    }
    for (const el of cardRefs.current) {
      if (el) el.style.willChange = ''
    }
    applyTransforms(0)
  }, [applyTransforms])

  const onPointerDown = (e: PointerEvent<HTMLDivElement>) => {
    if (e.button !== 0) return
    dragRef.current.active = true
    dragRef.current.pointerId = e.pointerId
    dragRef.current.startX = e.clientX
    dragRef.current.offset = 0
    e.currentTarget.setPointerCapture(e.pointerId)
    for (const el of cardRefs.current) {
      if (el) el.style.willChange = 'transform'
    }
  }

  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current
    if (!drag.active || e.pointerId !== drag.pointerId) return
    drag.offset = e.clientX - drag.startX
    if (drag.raf) return
    drag.raf = requestAnimationFrame(() => {
      drag.raf = 0
      applyTransforms(drag.offset)
    })
  }

  const onPointerUp = (e: PointerEvent<HTMLDivElement>) => {
    if (e.pointerId !== dragRef.current.pointerId) return
    try {
      e.currentTarget.releasePointerCapture(e.pointerId)
    } catch {
      // Abaikan jika capture sudah lepas
    }
    endDrag()
  }

  if (fanItems.length === 0) {
    return (
      <div className="album-hero-fan flex h-[200px] w-full max-w-sm items-center justify-center border border-line bg-surface p-6">
        <div className="flex flex-col items-center gap-2 text-center">
          <span className="flex h-16 w-16 items-center justify-center border border-line bg-canvas font-display text-2xl font-medium text-primary-text">
            {monogram}
          </span>
          <span className="text-[11px] font-semibold tracking-[0.14em] text-mute">ALBUM ACARA</span>
        </div>
      </div>
    )
  }

  return (
    <div
      ref={stackRef}
      className="album-hero-fan relative mx-auto h-[220px] w-full max-w-sm touch-pan-y select-none"
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={onPointerUp}
      onPointerCancel={endDrag}
    >
      {fanItems.map((item, index) => (
        <button
          key={item.id}
          ref={(node) => {
            cardRefs.current[index] = node
          }}
          type="button"
          onClick={() => onOpenAt(index)}
          className="album-fan-card album-press absolute left-1/2 top-2 h-[188px] w-[140px] -translate-x-1/2 overflow-hidden border-[3px] border-white bg-white shadow-[0_12px_28px_rgba(31,29,27,0.12)]"
          style={{ zIndex: FAN_BASE_TRANSFORMS[index]?.z ?? index }}
          aria-label={`Buka foto ${index + 1}`}
        >
          {item.thumbUrl ? (
            <img
              src={item.thumbUrl}
              alt=""
              className="h-full w-full object-cover"
              draggable={false}
            />
          ) : (
            <span className="flex h-full w-full items-center justify-center font-display text-lg text-mute">
              {monogram}
            </span>
          )}
        </button>
      ))}
    </div>
  )
}