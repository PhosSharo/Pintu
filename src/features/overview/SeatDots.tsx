export type BoardMode = 'rencana' | 'kehadiran'

const MAX_RENDERED_DOTS = 48

/**
 * Indikator kursi bundar murni CSS (tanpa emoji) yang mengikuti variabel warna tema
 * dan tetap jelas saat dicetak.
 */
export function SeatDots({
  capacity,
  planned,
  arrived,
  stillExpected,
  mode,
}: {
  capacity: number
  planned: number
  arrived: number
  stillExpected: number
  mode: BoardMode
}) {
  if (mode === 'rencana') {
    const filled = Math.min(planned, capacity)
    const over = Math.max(0, planned - capacity)
    const capShown = Math.min(capacity, MAX_RENDERED_DOTS)
    const filledShown = Math.min(filled, capShown)
    const emptyShown = Math.max(0, capShown - filledShown)
    const hiddenCap = capacity - capShown
    const overShown = Math.min(over, 24)

    return (
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="img"
        aria-label={` Terisi ${planned} dari ${capacity} kursi${over > 0 ? `, kelebihan ${over} kursi` : ''}`}
      >
        {Array.from({ length: filledShown }, (_, i) => (
          <span key={`f-${i}`} className="seat-dot h-3 w-3 rounded-full border border-primary-text/30 bg-primary-solid" />
        ))}
        {Array.from({ length: emptyShown }, (_, i) => (
          <span key={`e-${i}`} className="seat-dot h-3 w-3 rounded-full border-2 border-mute/35 bg-surface" />
        ))}
        {hiddenCap > 0 && <span className="text-xs font-semibold tabular-nums text-mute">+{hiddenCap} kursi</span>}
        {over > 0 && (
          <>
            {Array.from({ length: overShown }, (_, i) => (
              <span key={`o-${i}`} className="seat-dot h-3 w-3 rounded-full border-2 border-warn-text bg-warn-bg" />
            ))}
            <span className="rounded-full bg-warn-bg px-2 py-0.5 text-xs font-bold tabular-nums text-warn-text">+{over} lebih</span>
          </>
        )}
      </div>
    )
  }

  // Mode Kehadiran: hijau tua = sudah hadir, sage muda = terjadwal belum hadir, garis = kosong, peach = melebihi kapasitas
  const arrivedInCap = Math.min(arrived, capacity)
  const remAfterArrived = Math.max(0, capacity - arrivedInCap)
  const pendingInCap = Math.min(stillExpected, remAfterArrived)
  const emptyInCap = Math.max(0, remAfterArrived - pendingInCap)
  const totalDemand = arrived + stillExpected
  const over = Math.max(0, totalDemand - capacity)

  const capShown = Math.min(capacity, MAX_RENDERED_DOTS)
  const aShown = Math.min(arrivedInCap, capShown)
  const pShown = Math.min(pendingInCap, Math.max(0, capShown - aShown))
  const eShown = Math.max(0, capShown - aShown - pShown)
  const hiddenCap = capacity - capShown
  const overShown = Math.min(over, 24)

  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      role="img"
      aria-label={`Hadir ${arrived}, belum hadir ${stillExpected}, kosong ${emptyInCap} dari ${capacity} kursi${over > 0 ? `, kelebihan ${over} kursi` : ''}`}
    >
      {Array.from({ length: aShown }, (_, i) => (
        <span key={`a-${i}`} className="seat-dot h-3 w-3 rounded-full border border-primary-text bg-primary-text" />
      ))}
      {Array.from({ length: pShown }, (_, i) => (
        <span key={`p-${i}`} className="seat-dot h-3 w-3 rounded-full border border-primary-solid/70 bg-primary-bg" />
      ))}
      {Array.from({ length: eShown }, (_, i) => (
        <span key={`e-${i}`} className="seat-dot h-3 w-3 rounded-full border-2 border-mute/35 bg-surface" />
      ))}
      {hiddenCap > 0 && <span className="text-xs font-semibold tabular-nums text-mute">+{hiddenCap} kursi</span>}
      {over > 0 && (
        <>
          {Array.from({ length: overShown }, (_, i) => (
            <span key={`o-${i}`} className="seat-dot h-3 w-3 rounded-full border-2 border-warn-text bg-warn-bg" />
          ))}
          <span className="rounded-full bg-warn-bg px-2 py-0.5 text-xs font-bold tabular-nums text-warn-text">+{over} lebih</span>
        </>
      )}
    </div>
  )
}

export function SeatLegend({ mode }: { mode: BoardMode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold text-mute">
      {mode === 'rencana' ? (
        <>
          <span className="inline-flex items-center gap-1.5">
            <span className="seat-dot h-2.5 w-2.5 rounded-full border border-primary-text/30 bg-primary-solid" aria-hidden />
            Terisi (Rencana)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="seat-dot h-2.5 w-2.5 rounded-full border-2 border-mute/35 bg-surface" aria-hidden />
            Kursi Kosong
          </span>
          <span className="inline-flex items-center gap-1.5 text-warn-text">
            <span className="seat-dot h-2.5 w-2.5 rounded-full border-2 border-warn-text bg-warn-bg" aria-hidden />
            Kelebihan Kursi
          </span>
        </>
      ) : (
        <>
          <span className="inline-flex items-center gap-1.5 text-ink">
            <span className="seat-dot h-2.5 w-2.5 rounded-full border border-primary-text bg-primary-text" aria-hidden />
            Sudah Hadir
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="seat-dot h-2.5 w-2.5 rounded-full border border-primary-solid/70 bg-primary-bg" aria-hidden />
            Terjadwal (Belum Hadir)
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="seat-dot h-2.5 w-2.5 rounded-full border-2 border-mute/35 bg-surface" aria-hidden />
            Kursi Kosong
          </span>
          <span className="inline-flex items-center gap-1.5 text-warn-text">
            <span className="seat-dot h-2.5 w-2.5 rounded-full border-2 border-warn-text bg-warn-bg" aria-hidden />
            Kelebihan Kursi
          </span>
        </>
      )}
    </div>
  )
}
