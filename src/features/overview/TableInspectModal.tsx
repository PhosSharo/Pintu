import { AlertTriangle, ArrowRight, CheckCircle2, Clock, Layers, UserMinus, X } from 'lucide-react'
import {
  releaseAllGuestChairs,
  type Arrival,
  type Guest,
  type SeatTable,
} from '../../data/repository'
import { canPerform } from '../../lib/auth'
import { formatTime, fullName } from '../../lib/guests'
import { GuestPills, StatusPill } from '../../components/ui'
import { RoundTableIcon, SeatIcon } from '../../icons'
import { SeatDots, type BoardMode } from './SeatDots'

export interface InspectTarget {
  table: SeatTable | null
  roomName?: string
  guests: Guest[]
  plannedPeople: number
  arrivedPeople: number
  stillExpected: number
}

/**
 * Panel Rincian Meja Samping Inline (tanpa latar modal yang memblokir layar).
 * Bersifat baca-saja (view-only) penuh untuk Meja Registrasi.
 */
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
  const canManageSeating = canPerform('manage_seating')

  const { table, roomName, guests, plannedPeople, arrivedPeople, stillExpected } = target
  const overPlanned = table && table.capacity > 0 ? Math.max(0, plannedPeople - table.capacity) : 0
  const overDemand = table && table.capacity > 0 ? Math.max(0, arrivedPeople + stillExpected - table.capacity) : 0
  const over = mode === 'rencana' ? overPlanned : overDemand

  return (
    <aside
      aria-label={table ? `Rincian ${table.name}` : 'Rincian tamu belum ada meja'}
      className="no-print card flex h-full min-h-0 flex-col overflow-hidden"
    >
      <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-3.5">
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <h2 className="font-display text-xl font-semibold text-ink">{table ? table.name : 'Belum Ada Meja'}</h2>
            {roomName && (
              <span className="inline-flex items-center gap-1 rounded-full border border-line bg-canvas px-2.5 py-0.5 text-xs font-bold text-mute">
                <Layers size={12} aria-hidden /> {roomName}
              </span>
            )}
            {table ? (
              over > 0 ? (
                <span className="pill bg-warn-bg text-warn-text">
                  <AlertTriangle size={14} aria-hidden /> Kelebihan +{over}
                </span>
              ) : table.capacity > 0 && plannedPeople === table.capacity ? (
                <span className="pill bg-primary-bg text-primary-text">Penuh</span>
              ) : (
                <span className="pill bg-subtle text-ink">Sisa {Math.max(0, table.capacity - plannedPeople)} kursi</span>
              )
            ) : (
              <span className="pill bg-warn-bg text-warn-text">Belum ditempatkan</span>
            )}
          </div>
          <p className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-mute tabular-nums">
            <span className="inline-flex items-center gap-1">
              <SeatIcon size={15} />
              {table ? `Rencana ${plannedPeople} / ${table.capacity} kursi` : `${guests.length} undangan (${plannedPeople} orang)`}
            </span>
            <span>Hadir {arrivedPeople} orang</span>
          </p>
        </div>
        <button
          type="button"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-mute hover:bg-subtle hover:text-ink"
          onClick={onClose}
          aria-label="Tutup rincian"
        >
          <X size={18} aria-hidden />
        </button>
      </div>

      {table && table.capacity > 0 && (
        <div className="shrink-0 border-b border-line bg-subtle/50 px-5 py-2.5">
          <SeatDots capacity={table.capacity} planned={plannedPeople} arrived={arrivedPeople} stillExpected={stillExpected} mode={mode} />
        </div>
      )}

      <div className="min-h-0 flex-1 space-y-2.5 overflow-y-auto px-5 py-4 [overscroll-behavior:contain]">
        {guests.length === 0 ? (
          <p className="rounded-xl border border-dashed border-line bg-subtle/60 px-4 py-8 text-center text-sm text-mute">
            Belum ada tamu yang ditempatkan di meja ini.
          </p>
        ) : (
          guests.map((g) => {
            const isAbsent = g.attendanceStatus === 'tidak_hadir'
            const arrived = isAbsent ? 0 : (arrivedByGuest.get(g.id) ?? 0)
            const logs = (arrivalsByGuest.get(g.id) ?? []).slice().sort((a, b) => a.arrivedAt.localeCompare(b.arrivedAt))
            return (
              <div
                key={g.id}
                className={`rounded-2xl border p-3.5 ${
                  isAbsent ? 'border-absent-text/45 bg-absent-bg/35' : 'border-line bg-surface'
                }`}
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-ink [overflow-wrap:anywhere]">{fullName(g)}</p>
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <GuestPills g={g} />
                    </div>
                  </div>
                  <div className="shrink-0 text-right tabular-nums">
                    {isAbsent ? (
                      <StatusPill arrived={0} invited={g.peopleInvited} attendanceStatus="tidak_hadir" />
                    ) : arrived > 0 ? (
                      <span className="pill bg-primary-bg text-primary-text">
                        <CheckCircle2 size={14} aria-hidden /> Hadir {arrived}/{g.peopleInvited}
                      </span>
                    ) : (
                      <span className="pill border border-line bg-surface text-mute">{g.peopleInvited} org</span>
                    )}
                  </div>
                </div>

                {g.note && (
                  <p className="mt-2 rounded-xl bg-subtle px-3 py-2 text-xs text-ink [overflow-wrap:anywhere]">
                    <span className="font-semibold">Catatan: </span>
                    {g.note}
                  </p>
                )}

                {/* Hanya Usher yang dapat melepas kursi merah dari sini; Meja Registrasi murni baca-saja */}
                {canManageSeating && isAbsent && g.chairIds.length > 0 && (
                  <div className="mt-2.5 flex flex-wrap gap-2">
                    <button
                      type="button"
                      onClick={() => void releaseAllGuestChairs(g.id)}
                      className="btn-soft !min-h-[36px] !px-3 text-xs"
                    >
                      <UserMinus size={14} aria-hidden /> Kosongkan Kursi Merah
                    </button>
                  </div>
                )}

                {logs.length > 0 && (
                  <div className="mt-2 flex flex-wrap gap-1.5 text-xs text-mute">
                    {logs.map((a) => (
                      <span
                        key={a.id}
                        className="inline-flex items-center gap-1 rounded-lg border border-line bg-canvas px-2 py-0.5 font-medium tabular-nums"
                      >
                        <Clock size={11} aria-hidden /> {a.peopleArrived} org · {formatTime(a.arrivedAt)}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            )
          })
        )}
      </div>

      <div className="flex shrink-0 items-center justify-between gap-3 border-t border-line bg-subtle/60 px-5 py-3">
        <button type="button" className="btn-soft !min-h-[40px] text-sm" onClick={onClose}>
          Tutup
        </button>
        {canManageSeating ? (
          <button type="button" className="btn-primary !min-h-[40px] text-sm" onClick={() => onManageTable(table ? table.id : null)}>
            <RoundTableIcon size={18} />
            Kelola di Tab Meja
            <ArrowRight size={16} aria-hidden />
          </button>
        ) : (
          <span className="text-xs font-semibold text-mute">Mode baca-saja (Meja Registrasi)</span>
        )}
      </div>
    </aside>
  )
}
