import { useMemo, useRef, useState } from 'react'
import { Crown, GripVertical, Plus, Search, X } from 'lucide-react'
import type { Guest, SeatTable } from '../../data/repository'
import { fullName, matchesQuery } from '../../lib/guests'

export interface DraggingGuestState {
  guest: Guest
  clientX: number
  clientY: number
  hoverTableId: string | null
}

function findTableIdAtPoint(clientX: number, clientY: number): string | null {
  const els = document.elementsFromPoint(clientX, clientY)
  for (const el of els) {
    const node = (el as HTMLElement).closest?.('[data-table-id]') as HTMLElement | null
    if (node?.dataset.tableId) return node.dataset.tableId
  }
  return null
}

export default function UnassignedGuestDrawer({
  open,
  unassignedGuests,
  selectedTable,
  onClose,
  onDragStateChange,
  onDropGuestOnTable,
}: {
  open: boolean
  unassignedGuests: Guest[]
  selectedTable: SeatTable | null
  onClose: () => void
  onDragStateChange: (state: DraggingGuestState | null) => void
  onDropGuestOnTable: (guest: Guest, tableId: string) => void
}) {
  const [query, setQuery] = useState('')
  const dragSessionRef = useRef<{
    pointerId: number
    guest: Guest
    startX: number
    startY: number
    started: boolean
    forceImmediate: boolean
  } | null>(null)

  const filtered = useMemo(
    () => unassignedGuests.filter((g) => matchesQuery(g, query)),
    [unassignedGuests, query],
  )
  const totalPeople = useMemo(() => unassignedGuests.reduce((s, g) => s + g.peopleInvited, 0), [unassignedGuests])

  if (!open) return null

  const beginGuestPointer = (guest: Guest, forceImmediate: boolean) => (e: React.PointerEvent<HTMLElement>) => {
    if (e.button !== 0 && e.pointerType === 'mouse') return
    if (dragSessionRef.current) return
    e.stopPropagation()

    const target = e.currentTarget
    if (forceImmediate || e.pointerType === 'mouse') {
      target.setPointerCapture(e.pointerId)
    }

    dragSessionRef.current = {
      pointerId: e.pointerId,
      guest,
      startX: e.clientX,
      startY: e.clientY,
      started: false,
      forceImmediate,
    }
  }

  const moveGuestPointer = (e: React.PointerEvent<HTMLElement>) => {
    const sess = dragSessionRef.current
    if (!sess || e.pointerId !== sess.pointerId) return

    const dx = e.clientX - sess.startX
    const dy = e.clientY - sess.startY

    if (!sess.started) {
      if (!sess.forceImmediate && e.pointerType !== 'mouse') {
        // Pada sentuhan di badan kartu: bila mengusap tegak, biarkan daftar bergulir alami
        if (Math.abs(dy) > 10 && Math.abs(dy) > Math.abs(dx)) {
          dragSessionRef.current = null
          return
        }
        if (Math.hypot(dx, dy) < 10) return
        e.currentTarget.setPointerCapture(e.pointerId)
      } else if (Math.hypot(dx, dy) < 6) {
        return
      }
      sess.started = true
    }

    const hoverTableId = findTableIdAtPoint(e.clientX, e.clientY)
    onDragStateChange({
      guest: sess.guest,
      clientX: e.clientX,
      clientY: e.clientY,
      hoverTableId,
    })
  }

  const endGuestPointer = (e: React.PointerEvent<HTMLElement>) => {
    const sess = dragSessionRef.current
    if (!sess || e.pointerId !== sess.pointerId) return
    dragSessionRef.current = null

    try {
      if (e.currentTarget.hasPointerCapture(e.pointerId)) {
        e.currentTarget.releasePointerCapture(e.pointerId)
      }
    } catch {
      /* abaikan */
    }

    if (sess.started) {
      const targetTableId = findTableIdAtPoint(e.clientX, e.clientY)
      onDragStateChange(null)
      if (targetTableId) {
        onDropGuestOnTable(sess.guest, targetTableId)
      }
    } else if (selectedTable) {
      // Ketukan cepat saat meja sedang terpilih langsung memasukkan tamu ke meja tersebut
      onDropGuestOnTable(sess.guest, selectedTable.id)
    }
  }

  return (
    <aside
      onPointerDown={(e) => e.stopPropagation()}
      aria-label="Tamu belum duduk"
      className="no-print absolute bottom-20 left-3 top-16 z-30 flex w-72 flex-col overflow-hidden rounded-2xl border border-line bg-surface/95 shadow-soft backdrop-blur-md"
    >
      <div className="flex items-center justify-between gap-2 border-b border-line px-3.5 py-2.5">
        <div className="min-w-0">
          <h3 className="font-display text-base font-bold text-ink">Tamu Belum Duduk</h3>
          <p className="text-xs text-mute tabular-nums">
            {unassignedGuests.length} undangan · {totalPeople} orang
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label="Tutup panel tamu"
          className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink"
        >
          <X size={16} aria-hidden />
        </button>
      </div>

      <div className="border-b border-line/70 bg-subtle/50 px-3 py-2">
        <p className="text-[11px] font-medium leading-snug text-mute">
          <strong className="text-ink">Seret tamu</strong> langsung ke meja di denah
          {selectedTable ? (
            <>
              , atau <strong className="text-primary-text">ketuk</strong> untuk masuk ke <strong>{selectedTable.name}</strong>.
            </>
          ) : (
            '.'
          )}
        </p>
        <div className="relative mt-2">
          <Search size={14} className="pointer-events-none absolute left-2.5 top-1/2 -translate-y-1/2 text-mute" aria-hidden />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Cari tamu…"
            className="h-8 w-full rounded-lg border border-line bg-surface pl-8 pr-7 text-xs text-ink placeholder:text-mute/75 [&::-webkit-search-cancel-button]:hidden"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              aria-label="Hapus pencarian"
              className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-0.5 text-mute hover:text-ink"
            >
              <X size={13} aria-hidden />
            </button>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 space-y-1.5 overflow-y-auto p-2.5 [overscroll-behavior:contain]">
        {filtered.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line px-3 py-6 text-center text-xs text-mute">
            {unassignedGuests.length === 0 ? 'Semua tamu sudah mendapat meja.' : 'Tidak ada tamu yang cocok.'}
          </p>
        ) : (
          filtered.map((g) => (
            <div
              key={g.id}
              onPointerDown={beginGuestPointer(g, false)}
              onPointerMove={moveGuestPointer}
              onPointerUp={endGuestPointer}
              onPointerCancel={() => {
                dragSessionRef.current = null
                onDragStateChange(null)
              }}
              className="group flex cursor-grab select-none items-center gap-2 rounded-xl border border-line bg-surface px-2.5 py-2 transition-colors hover:border-primary-solid/60 hover:bg-subtle/60 active:cursor-grabbing [touch-action:pan-y]"
            >
              <span
                onPointerDown={beginGuestPointer(g, true)}
                className="flex h-7 w-5 shrink-0 items-center justify-center rounded text-mute group-hover:text-ink [touch-action:none]"
                aria-hidden
              >
                <GripVertical size={15} />
              </span>

              <div className="min-w-0 flex-1">
                <p className="truncate text-xs font-bold text-ink">{fullName(g)}</p>
                <div className="mt-0.5 flex flex-wrap items-center gap-1">
                  {g.isVip && (
                    <span className="inline-flex items-center gap-0.5 rounded-full bg-vip-bg px-1.5 py-0.2 text-[10px] font-bold text-vip-text">
                      <Crown size={9} aria-hidden /> VIP
                    </span>
                  )}
                  {g.category && <span className="max-w-[7rem] truncate text-[10px] text-mute">{g.category}</span>}
                </div>
              </div>

              <span className="inline-flex shrink-0 items-center gap-0.5 rounded-full bg-primary-bg px-2 py-0.5 text-[11px] font-bold tabular-nums text-primary-text">
                {selectedTable && <Plus size={11} aria-hidden />}
                {g.peopleInvited} org
              </span>
            </div>
          ))
        )}
      </div>
    </aside>
  )
}
