export type BoardMode = 'rencana' | 'kehadiran'

const MAX_RENDERED_DOTS = 48

/**
 * Indikator kursi bundar murni CSS (tanpa emoji):
 * - Tidak Hadir = MERAH (`bg-absent-solid`)
 * - Sudah Hadir = Hijau tua (`bg-primary-text`)
 * - Kelebihan Kursi = Amber (`bg-warn-bg border-warn-text`)
 */
export function SeatDots({
  capacity,
  planned,
  arrived,
  stillExpected,
  absent = 0,
  mode,
}: {
  capacity: number
  planned: number
  arrived: number
  stillExpected: number
  absent?: number
  mode: BoardMode
}) {
  if (mode === 'rencana') {
    const absInCap = Math.min(absent, capacity)
    const activePlanned = Math.max(0, planned - absent)
    const filled = Math.min(activePlanned, Math.max(0, capacity - absInCap))
    const over = Math.max(0, planned - capacity)
    const capShown = Math.min(capacity, MAX_RENDERED_DOTS)
    const absShown = Math.min(absInCap, capShown)
    const filledShown = Math.min(filled, Math.max(0, capShown - absShown))
    const emptyShown = Math.max(0, capShown - absShown - filledShown)
    const hiddenCap = capacity - capShown
    const overShown = Math.min(over, 24)

    return (
      <div
        className="flex flex-wrap items-center gap-1.5"
        role="img"
        aria-label={`Terisi ${planned} dari ${capacity} kursi${absent > 0 ? `, tidak hadir ${absent}` : ''}${over > 0 ? `, kelebihan ${over} kursi` : ''}`}
      >
        {Array.from({ length: filledShown }, (_, i) => (
          <span key={`f-${i}`} className="seat-dot h-3 w-3 rounded-full border border-primary-text/30 bg-primary-solid" />
        ))}
        {Array.from({ length: absShown }, (_, i) => (
          <span key={`r-${i}`} className="seat-dot h-3 w-3 rounded-full border border-absent-text bg-absent-solid" />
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

  const arrivedInCap = Math.min(arrived, capacity)
  const remAfterArrived = Math.max(0, capacity - arrivedInCap)
  const absInCap = Math.min(absent, remAfterArrived)
  const remAfterAbs = Math.max(0, remAfterArrived - absInCap)
  const pendingInCap = Math.min(stillExpected, remAfterAbs)
  const emptyInCap = Math.max(0, remAfterAbs - pendingInCap)
  const totalDemand = arrived + stillExpected + absent
  const over = Math.max(0, totalDemand - capacity)

  const capShown = Math.min(capacity, MAX_RENDERED_DOTS)
  const aShown = Math.min(arrivedInCap, capShown)
  const rShown = Math.min(absInCap, Math.max(0, capShown - aShown))
  const pShown = Math.min(pendingInCap, Math.max(0, capShown - aShown - rShown))
  const eShown = Math.max(0, capShown - aShown - rShown - pShown)
  const hiddenCap = capacity - capShown
  const overShown = Math.min(over, 24)

  return (
    <div
      className="flex flex-wrap items-center gap-1.5"
      role="img"
      aria-label={`Hadir ${arrived}, tidak hadir ${absent}, belum hadir ${stillExpected}, kosong ${emptyInCap} dari ${capacity} kursi`}
    >
      {Array.from({ length: aShown }, (_, i) => (
        <span key={`a-${i}`} className="seat-dot h-3 w-3 rounded-full border border-primary-text bg-primary-text" />
      ))}
      {Array.from({ length: rShown }, (_, i) => (
        <span key={`r-${i}`} className="seat-dot h-3 w-3 rounded-full border border-absent-text bg-absent-solid" />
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

export function SeatLegend({
  mode,
  seatedTrackingEnabled = false,
}: {
  mode: BoardMode
  seatedTrackingEnabled?: boolean
}) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs font-semibold text-mute">
      {seatedTrackingEnabled ? (
        <>
          <span className="inline-flex items-center gap-1.5 text-ink">
            <span className="seat-dot h-2.5 w-2.5 rounded-sm border border-primary-text bg-primary-text" aria-hidden />
            Duduk (Terisi)
          </span>
          <span className="inline-flex items-center gap-1.5 text-ink">
            <span className="seat-dot h-2.5 w-2.5 rounded-sm border-2 border-primary-text bg-surface" aria-hidden />
            Sedang Pergi (Garis Tepi)
          </span>
        </>
      ) : mode === 'rencana' ? (
        <span className="inline-flex items-center gap-1.5">
          <span className="seat-dot h-2.5 w-2.5 rounded-full border border-primary-text/30 bg-primary-solid" aria-hidden />
          Terisi (Rencana)
        </span>
      ) : (
        <>
          <span className="inline-flex items-center gap-1.5 text-ink">
            <span className="seat-dot h-2.5 w-2.5 rounded-full border border-primary-text bg-primary-text" aria-hidden />
            Hadir
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="seat-dot h-2.5 w-2.5 rounded-full border border-primary-solid/70 bg-primary-bg" aria-hidden />
            Belum Hadir
          </span>
        </>
      )}
      <span className="inline-flex items-center gap-1.5 text-absent-text">
        <span className="seat-dot h-2.5 w-2.5 rounded-full border border-absent-text bg-absent-solid" aria-hidden />
        Tidak Hadir
      </span>
      <span className="inline-flex items-center gap-1.5">
        <span className="seat-dot h-2.5 w-2.5 rounded-full border-2 border-mute/35 bg-surface" aria-hidden />
        Kosong
      </span>
    </div>
  )
}
