import { useEffect, useRef } from 'react'
import { AlertTriangle, ArrowRight, CheckCircle2, Clock, X } from 'lucide-react'
import type { Arrival, Guest, SeatTable } from '../../data/repository'
import { formatTime, fullName } from '../../lib/guests'
import { GuestPills } from '../../components/ui'
import { RoundTableIcon, SeatIcon } from '../../icons'
import { SeatDots, type BoardMode } from './SeatDots'

export interface InspectTarget {
  table: SeatTable | null // null = kartu "Belum Ada Meja"
  guests: Guest[]
  plannedPeople: number
  arrivedPeople: number
  stillExpected: number
}

export default function TableInspectModal({
  target,
  mode,
  arrivalsByGuest,
  arrivedByGuest,
  onClose,
  onManageTable,
}: {
  target: InspectTarget
  mode: BoardMode
  arrivalsByGuest: Map<string, Arrival[]>
  arrivedByGuest: Map<string, number>
  onClose: () => void
  onManageTable: (tableId: string | null) => void
}) {
  const panelRef = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    panelRef.current?.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
  }, [])

  const { table, guests, plannedPeople, arrivedPeople, stillExpected } = target
  const overPlanned = table ? Math.max(0, plannedPeople - table.capacity) : 0
  const overDemand = table ? Math.max(0, arrivedPeople + stillExpected - table.capacity) : 0
  const over = mode === 'rencana' ? overPlanned : overDemand

  return (
    <div
      className="no-print animate-fade fixed inset-0 z-50 flex justify-end bg-ink/40 [overscroll-behavior:contain]"
      onMouseDown={(e) => e.target === e.currentTarget && onClose()}
    >
      <div
        ref={panelRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={table ? `Rincian ${table.name}` : 'Rincian tamu belum ada meja'}
        className="drawer-panel flex h-full w-full max-w-xl flex-col border-l border-line bg-surface shadow-soft outline-none"
      >
        <div className="flex items-start justify-between gap-4 border-b border-line px-6 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-semibold">{table ? table.name : 'Belum Ada Meja'}</h2>
              {table ? (
                over > 0 ? (
                  <span className="pill bg-warn-bg text-warn-text">
                    <AlertTriangle size={15} aria-hidden /> Kelebihan +{over} kursi
                  </span>
                ) : plannedPeople === table.capacity ? (
                  <span className="pill bg-primary-bg text-primary-text">Penuh</span>
                ) : (
                  <span className="pill bg-subtle text-ink">Sisa {table.capacity - plannedPeople} kursi</span>
                )
              ) : (
                <span className="pill bg-warn-bg text-warn-text">Perlu penempatan</span>
              )}
            </div>
            <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-mute tabular-nums">
              <span className="inline-flex items-center gap-1">
                <SeatIcon size={16} />
                {table ? `Rencana ${plannedPeople} / ${table.capacity} kursi` : `${guests.length} undangan (${plannedPeople} orang)`}
              </span>
              <span>Hadir {arrivedPeople} orang</span>
            </p>
          </div>
          <button className="btn-soft h-12 w-12 shrink-0 !px-0" onClick={onClose} aria-label="Tutup rincian">
            <X size={22} aria-hidden />
          </button>
        </div>

        {table && (
          <div className="border-b border-line bg-subtle/50 px-6 py-3">
            <SeatDots capacity={table.capacity} planned={plannedPeople} arrived={arrivedPeople} stillExpected={stillExpected} mode={mode} />
          </div>
        )}

        <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-6 py-4 [overscroll-behavior:contain]">
          {guests.length === 0 ? (
            <p className="rounded-xl border border-dashed border-line bg-subtle/60 px-4 py-8 text-center text-base text-mute">
              Belum ada tamu yang ditempatkan di meja ini.
            </p>
          ) : (
            guests.map((g) => {
              const arrived = arrivedByGuest.get(g.id) ?? 0
              const logs = (arrivalsByGuest.get(g.id) ?? []).slice().sort((a, b) => a.arrivedAt.localeCompare(b.arrivedAt))
              return (
                <div key={g.id} className="rounded-2xl border border-line bg-surface p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-ink [overflow-wrap:anywhere]">{fullName(g)}</p>
                      <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                        <GuestPills g={g} />
                      </div>
                    </div>
                    <div className="shrink-0 text-right tabular-nums">
                      {arrived > 0 ? (
                        <span className="pill bg-primary-bg text-primary-text">
                          <CheckCircle2 size={14} aria-hidden /> Hadir {arrived}/{g.peopleInvited}
                        </span>
                      ) : (
                        <span className="pill border border-line bg-surface text-mute">{g.peopleInvited} org</span>
                      )}
                    </div>
                  </div>

                  {g.note && (
                    <p className="mt-2.5 rounded-xl bg-subtle px-3 py-2 text-sm text-ink [overflow-wrap:anywhere]">
                      <span className="font-semibold">Catatan: </span>
                      {g.note}
                    </p>
                  )}

                  {logs.length > 0 && (
                    <div className="mt-2.5 flex flex-wrap gap-2 text-xs text-mute">
                      {logs.map((a) => (
                        <span key={a.id} className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 py-1 font-medium tabular-nums">
                          <Clock size={12} aria-hidden /> {a.peopleArrived} org pukul {formatTime(a.arrivedAt)}
                        </span>
                      ))}
                    </div>
                  )}
                </div>
              )
            })
          )}
        </div>

        <div className="flex items-center justify-between gap-3 border-t border-line bg-subtle/60 px-6 py-4">
          <button className="btn-soft" onClick={onClose}>
            Tutup
          </button>
          <button className="btn-primary" onClick={() => onManageTable(table ? table.id : null)}>
            <RoundTableIcon size={20} />
            Kelola di Tab Meja
            <ArrowRight size={18} aria-hidden />
          </button>
        </div>
      </div>
    </div>
  )
}
