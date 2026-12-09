import { useMemo, useState } from 'react'
import { Armchair, Check, CircleSlash, Clock3, Layers, Search } from 'lucide-react'
import type { Guest, Room, SeatTable, SeatedState } from '../../data/repository'
import { fullName, matchesQuery } from '../../lib/guests'
import { MetaText } from '../../components/badges'

interface BoardTable {
  table: SeatTable
  roomName?: string
  guests: Guest[]
  /** Kursi (unit) yang masih kosong di meja ini. */
  freeUnits: number
  totalUnits: number
  occupiedUnits: number
}

const SEATED_ICON: Record<SeatedState, typeof Check> = {
  duduk: Check,
  sedang_pergi: CircleSlash,
  untracked: Clock3,
}

const SEATED_TONE: Record<SeatedState, string> = {
  duduk: 'bg-primary-text text-white',
  sedang_pergi: 'bg-surface text-primary-text ring-1 ring-primary-text/40',
  untracked: 'bg-subtle text-mute',
}

/**
 * Papan Luas: ringkasan seluruh ballroom dalam satu layar.
 *
 * Dirancang untuk dua situasi berbeda pada perangkat yang sama:
 * - Tablet potret: satu kolom kartu ringkas (bisa digulir dengan ibu jari).
 * - Tablet lanskap / laptop: kisi multi-kolom 2–4 kolom agar koordinator dapat
 *   melihat seluruh ruangan tanpa menggulir.
 *
 * Keadaan duduk tetap dapat diubah dari sini (satu ketukan), karena papan yang
 * hanya-baca memaksa usher bolak-balik ke tampilan Detail.
 */
export default function WideBoardView({
  tables,
  rooms,
  guestsByTable,
  seatsByTable,
  arrivedByGuest,
  query,
  onSetGuestSeated,
  onOpenTable,
}: {
  tables: SeatTable[]
  rooms: Room[]
  /** Daftar tamu terkelompok per meja (dari layar Meja). */
  guestsByTable: Map<string, Guest[]>
  /** Ringkasan unit kursi per meja. */
  seatsByTable: Map<string, { totalUnits: number; occupiedUnits: number; freeUnits: number }>
  arrivedByGuest?: Map<string, number>
  query: string
  onSetGuestSeated: (guestId: string, state: SeatedState) => void
  onOpenTable: (tableId: string | null) => void
}) {
  const [onlyUnseated, setOnlyUnseated] = useState(false)
  const roomNameById = useMemo(() => new Map(rooms.map((r) => [r.id, r.name])), [rooms])
  const showRoom = rooms.length > 1

  const cards = useMemo<BoardTable[]>(() => {
    const list: BoardTable[] = []
    for (const t of tables) {
      const guests = (guestsByTable.get(t.id) ?? []).filter((g) => matchesQuery(g, query))
      const seat = seatsByTable.get(t.id) ?? { totalUnits: 0, occupiedUnits: 0, freeUnits: 0 }
      if (query && guests.length === 0 && !matchesQuery({ title: null, name: t.name, category: 'Meja', note: '' }, query)) {
        continue
      }
      if (onlyUnseated && !guests.some((g) => g.seatedState !== 'duduk')) continue
      list.push({
        table: t,
        roomName: showRoom ? roomNameById.get(t.roomId ?? '') : undefined,
        guests,
        totalUnits: seat.totalUnits,
        occupiedUnits: seat.occupiedUnits,
        freeUnits: seat.freeUnits,
      })
    }
    return list
  }, [tables, guestsByTable, seatsByTable, query, onlyUnseated, showRoom, roomNameById])

  const totals = useMemo(
    () =>
      cards.reduce(
        (acc, c) => ({
          free: acc.free + c.freeUnits,
          total: acc.total + c.totalUnits,
          unseated: acc.unseated + c.guests.filter((g) => g.seatedState !== 'duduk').length,
        }),
        { free: 0, total: 0, unseated: 0 },
      ),
    [cards],
  )

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs font-semibold text-mute tabular-nums">
          <span className="inline-flex items-center gap-1.5 text-ink">
            <Armchair size={13} aria-hidden /> {totals.free} kursi kosong
          </span>
          <span>{totals.total} dudukan total</span>
          <span>{totals.unseated} belum duduk</span>
        </div>
        <button
          type="button"
          aria-pressed={onlyUnseated}
          onClick={() => setOnlyUnseated((v) => !v)}
          className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-full border px-3 text-[11px] font-bold transition-colors ${
            onlyUnseated ? 'border-warn-text/50 bg-warn-bg text-warn-text' : 'border-line bg-surface text-mute hover:text-ink'
          }`}
        >
          <Clock3 size={13} aria-hidden /> Hanya meja dengan tamu belum duduk
        </button>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto pb-2 [overscroll-behavior:contain]">
        {cards.length === 0 ? (
          <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-line bg-subtle/50 px-6 py-12 text-center">
            <Search size={22} className="text-mute" aria-hidden />
            <p className="mt-2 text-sm font-semibold text-ink">Tidak ada meja yang cocok</p>
            <p className="mt-0.5 text-xs text-mute">Ubah kata kunci pencarian atau matikan filter cepat.</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">
            {cards.map((c) => {
              const pct = c.totalUnits > 0 ? Math.min(1, c.occupiedUnits / c.totalUnits) : 0
              return (
                <section
                  key={c.table.id}
                  className="card flex flex-col gap-2 p-3"
                  aria-label={`Meja ${c.table.name}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <button
                        type="button"
                        onClick={() => onOpenTable(c.table.id)}
                        className="truncate text-left font-display text-base font-semibold leading-tight text-ink hover:text-primary-text"
                      >
                        {c.table.name}
                      </button>
                      {c.roomName && (
                        <MetaText className="mt-0.5">
                          <Layers size={11} aria-hidden /> {c.roomName}
                        </MetaText>
                      )}
                    </div>
                    <span
                      className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-extrabold tabular-nums ${
                        c.freeUnits === 0 ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-ink'
                      }`}
                    >
                      {c.freeUnits === 0 ? 'Penuh' : `${c.freeUnits} kosong`}
                    </span>
                  </div>

                  <div className="flex items-center gap-2">
                    <div className="h-1.5 min-w-0 flex-1 overflow-hidden rounded-full bg-subtle" aria-hidden>
                      <div
                        className="h-full origin-left rounded-full bg-primary-solid"
                        style={{ transform: `scaleX(${pct})` }}
                      />
                    </div>
                    <span className="shrink-0 text-[11px] font-bold tabular-nums text-mute">
                      {c.occupiedUnits}/{c.totalUnits}
                    </span>
                  </div>

                  {c.guests.length === 0 ? (
                    <p className="py-1 text-xs text-mute">Belum ada tamu.</p>
                  ) : (
                    <ul className="space-y-1">
                      {c.guests.slice(0, 6).map((g) => {
                        const Icon = SEATED_ICON[g.seatedState]
                        const isArrived =
                          g.attendanceStatus !== 'tidak_hadir' &&
                          ((arrivedByGuest?.get(g.id) ?? 0) > 0 || g.attendanceStatus === 'hadir')
                        return (
                          <li key={g.id} className="flex items-center justify-between gap-1.5">
                            <span className="min-w-0 flex-1 truncate text-xs font-semibold text-ink">{fullName(g)}</span>
                            <button
                              type="button"
                              disabled={!isArrived}
                              onClick={() => {
                                // Ketukan pada ikon selalu menuju "Duduk"; "Belum" hanya lewat tampilan Detail.
                                if (isArrived && g.seatedState !== 'duduk') onSetGuestSeated(g.id, 'duduk')
                              }}
                              aria-pressed={isArrived && g.seatedState === 'duduk'}
                              aria-label={`Status duduk ${fullName(g)}`}
                              title={
                                !isArrived
                                  ? g.attendanceStatus === 'tidak_hadir'
                                    ? 'Tidak hadir'
                                    : 'Belum hadir — tandai hadir dulu'
                                  : g.seatedState === 'duduk'
                                    ? 'Sudah duduk'
                                    : g.seatedState === 'sedang_pergi'
                                      ? 'Pergi'
                                      : 'Belum duduk'
                              }
                              className={`flex h-7 w-7 shrink-0 items-center justify-center rounded-lg transition-colors disabled:cursor-not-allowed disabled:opacity-40 ${SEATED_TONE[g.seatedState]}`}
                            >
                              <Icon size={13} aria-hidden />
                            </button>
                          </li>
                        )
                      })}
                      {c.guests.length > 6 && (
                        <li className="text-[11px] font-semibold text-mute">+{c.guests.length - 6} tamu lain</li>
                      )}
                    </ul>
                  )}
                </section>
              )
            })}
          </div>
        )}
      </div>
    </div>
  )
}
