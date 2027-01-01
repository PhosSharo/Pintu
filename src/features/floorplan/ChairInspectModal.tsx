import { useMemo, useState } from 'react'
import {
  CheckCircle2,
  Clock,
  RotateCcw,
  UserMinus,
  UserPlus,
  UserX,
} from 'lucide-react'
import {
  assignGuestToChair,
  checkIn,
  useArrivals,
  useCategories,
  useDefaultTierId,
  useEventId,
  useGuests,
  useTiers,
  type Chair,
  type Guest,
  type SeatedState,
} from '../../data/repository'
import {
  createWalkIn,
  markChairSeated,
  releaseChairSeat,
  setGuestAttendance,
} from '../../data/actions'
import { formatTime, fullName, matchesGuestNameQuery } from '../../lib/guests'
import { GuestPills, Modal, SearchBar, Stepper, StatusPill, useToast } from '../../components/ui'

export default function ChairInspectModal({
  chair,
  tableName,
  guest,
  allGuests,
  arrivedCount,
  seatedTrackingEnabled,
  onClose,
}: {
  chair: Chair
  tableName?: string
  guest?: Guest
  allGuests: Guest[]
  arrivedCount: number
  seatedTrackingEnabled: boolean
  onClose: () => void
}) {
  const toast = useToast()
  const [mode, setMode] = useState<'overview' | 'pick_guest' | 'walkin'>('overview')
  const [query, setQuery] = useState('')
  const [wiName, setWiName] = useState('')
  const [wiPeople, setWiPeople] = useState(1)
  const [wiCategoryId, setWiCategoryId] = useState('')
  const categories = useCategories()
  const tiers = useTiers()
  const defaultTierId = useDefaultTierId()
  const [wiTierId, setWiTierId] = useState(defaultTierId ?? '')
  const eventId = useEventId()
  const allGuestsData = useGuests()
  const allArrivals = useArrivals()

  const isAbsentRed = guest?.attendanceStatus === 'tidak_hadir'
  const isGuestArrived = !isAbsentRed && (arrivedCount > 0 || guest?.attendanceStatus === 'hadir')

  const candidateGuests = useMemo(() => {
    return allGuests
      .filter((g) => g.id !== guest?.id && g.attendanceStatus !== 'tidak_hadir' && matchesGuestNameQuery(g, query))
      .sort((a, b) => {
        const aUn = a.chairIds.length === 0 ? 0 : 1
        const bUn = b.chairIds.length === 0 ? 0 : 1
        return aUn !== bUn ? aUn - bUn : a.name.localeCompare(b.name, 'id')
      })
  }, [allGuests, guest?.id, query])

  return (
    <Modal
      title={`${chair.kind === 'sofa' ? `Kursi Panjang ${chair.label} (${chair.seatCount} Dudukan)` : `Kursi ${chair.label}`}${tableName ? ` · ${tableName}` : ' · Tanpa Meja'}`}
      onClose={onClose}
      footer={
        mode === 'walkin' ? (
          <div className="flex flex-wrap justify-end gap-2">
            <button type="button" className="btn-soft" onClick={() => setMode('overview')}>
              Kembali
            </button>
            <button
              type="submit"
              form="chair-walkin-form"
              className="btn-primary"
              disabled={!wiName.trim() || !wiTierId}
            >
              Simpan &amp; Tempatkan di Kursi Ini
            </button>
          </div>
        ) : undefined
      }
    >
      {mode === 'pick_guest' ? (
        <div className="space-y-3">
          <div className="flex items-center justify-between gap-2">
            <p className="text-sm font-semibold text-mute">
              {isAbsentRed ? 'Pilih tamu pengganti untuk kursi merah ini:' : 'Pilih tamu untuk duduk di kursi ini:'}
            </p>
            <button type="button" className="btn-soft !min-h-[40px] !px-3 text-xs" onClick={() => setMode('overview')}>
              Kembali
            </button>
          </div>
          <SearchBar value={query} onChange={setQuery} placeholder="Cari nama tamu..." />
          <div className="max-h-72 space-y-1.5 overflow-y-auto [overscroll-behavior:contain]">
            {candidateGuests.slice(0, 60).map((g) => (
              <button
                key={g.id}
                type="button"
                onClick={async () => {
                  await assignGuestToChair(g.id, chair.id)
                  toast(`${fullName(g)} ditempatkan di kursi ${chair.label}`)
                  onClose()
                }}
                className="flex min-h-[56px] w-full items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-2 text-left hover:bg-subtle"
              >
                <div className="min-w-0">
                  <p className="truncate text-sm font-bold text-ink">{fullName(g)}</p>
                  <div className="mt-0.5 flex flex-wrap gap-1">
                    <GuestPills g={g} />
                  </div>
                </div>
                <span className="shrink-0 text-xs font-bold tabular-nums text-primary-text">
                  {g.chairIds.length === 0 ? 'Belum duduk' : 'Pindahkan'} · {g.peopleInvited} org
                </span>
              </button>
            ))}
            {candidateGuests.length === 0 && (
              <p className="py-6 text-center text-sm text-mute">Tidak ada tamu yang cocok.</p>
            )}
          </div>
        </div>
      ) : mode === 'walkin' ? (
        <form
          id="chair-walkin-form"
          className="space-y-4"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!wiName.trim() || !eventId) return
            if (!wiTierId) {
              toast('Pilih tipe tamu terlebih dahulu.')
              return
            }
            const res = await createWalkIn({
              eventId,
              name: wiName,
              people: wiPeople,
              categoryId: wiCategoryId || categories[0]?.id || null,
              tierId: wiTierId,
            })
            if (!res.ok) {
              toast(res.message)
              return
            }
            await assignGuestToChair(res.data.id, chair.id)
            toast(`Walk-in ${wiName.trim()} masuk ke kursi ${chair.label}`)
            onClose()
          }}
        >
          <div>
            <label className="label" htmlFor="ci-winame">
              Nama Tamu Walk-in
            </label>
            <input
              id="ci-winame"
              name="walkin-kursi"
              autoComplete="off"
              autoFocus
              value={wiName}
              onChange={(e) => setWiName(e.target.value)}
              placeholder="Contoh: Bpk. Rudi Hartono…"
              className="field"
              required
            />
          </div>
          <div>
            <span className="label">Tipe Tamu (wajib)</span>
            <div className="flex flex-wrap gap-1.5" role="group" aria-label="Tipe walk-in">
              {tiers.map((t) => (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={wiTierId === t.id}
                  onClick={() => setWiTierId(t.id)}
                  className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold ${
                    wiTierId === t.id ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface text-ink'
                  }`}
                >
                  <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ backgroundColor: t.color }} aria-hidden />
                  {t.name}
                </button>
              ))}
              {tiers.length === 0 && <p className="text-xs text-mute">Belum ada tipe tamu.</p>}
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <span className="label">Kategori Tamu</span>
              <div className="flex flex-wrap gap-1.5" role="group" aria-label="Kategori walk-in">
                {categories.map((c) => (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={wiCategoryId === c.id || (!wiCategoryId && categories[0]?.id === c.id)}
                    onClick={() => setWiCategoryId(c.id)}
                    className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3 text-xs font-bold ${
                      wiCategoryId === c.id || (!wiCategoryId && categories[0]?.id === c.id)
                        ? 'border-primary-solid bg-primary-solid text-white'
                        : 'border-line bg-surface text-ink'
                    }`}
                  >
                    <span className="h-2.5 w-2.5 rounded-full border border-black/10" style={{ backgroundColor: c.color }} aria-hidden />
                    {c.name}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <span className="label">Jumlah Orang</span>
              <Stepper value={wiPeople} onChange={setWiPeople} label="Jumlah orang walk-in" />
            </div>
          </div>
        </form>
      ) : (
        <div className="space-y-4">
          {guest ? (
            <>
              <div
                className={`rounded-2xl border p-4 ${
                  isAbsentRed ? 'border-absent-text/40 bg-absent-bg/60' : 'border-line bg-subtle/40'
                }`}
              >
                <div className="min-w-0">
                  <h3 className="font-display text-2xl font-semibold text-ink">{fullName(guest)}</h3>
                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <GuestPills g={guest} />
                    <StatusPill
                      arrived={arrivedCount}
                      invited={guest.peopleInvited}
                      attendanceStatus={guest.attendanceStatus}
                    />
                  </div>
                </div>
                {guest.note && <p className="mt-2.5 text-sm text-ink">Catatan: {guest.note}</p>}
              </div>

              {/* Dropdown Status Duduk Kursi (hanya tampil bila tamu sudah hadir) */}
              {seatedTrackingEnabled && !isAbsentRed && isGuestArrived && (
                <div className="space-y-1.5 rounded-2xl border border-line bg-surface p-4">
                  <label className="label !mb-1" htmlFor="ci-seat-status">
                    Status Duduk di Kursi
                  </label>
                  <select
                    id="ci-seat-status"
                    value={chair.seatedState}
                    onChange={async (e) => {
                      const next = e.target.value as SeatedState
                      const res = await markChairSeated(chair.id, next)
                      toast(
                        res.ok
                          ? `Kursi ${chair.label}: ${
                              next === 'duduk' ? 'Sedang Duduk' : next === 'sedang_pergi' ? 'Sedang Pergi' : 'Belum Dilacak'
                            }`
                          : res.message,
                      )
                    }}
                    className="field font-semibold"
                  >
                    <option value="untracked">Belum Dilacak</option>
                    <option value="duduk">Sedang Duduk</option>
                    <option value="sedang_pergi">Sedang Pergi</option>
                  </select>
                  {chair.seatedUpdatedAt && chair.seatedState !== 'untracked' && (
                    <p className="inline-flex items-center gap-1 pt-1 text-xs text-mute tabular-nums">
                      <Clock size={12} aria-hidden /> Terakhir diperbarui pukul {formatTime(chair.seatedUpdatedAt)}
                    </p>
                  )}
                </div>
              )}

              {isAbsentRed ? (
                <div className="space-y-2.5">
                  <p className="text-sm font-semibold text-absent-text">
                    Tamu ditandai Tidak Hadir. Kursi ini tetap disimpan (merah) sampai Anda memilih tindakan:
                  </p>
                  <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                    <button type="button" className="btn-primary" onClick={() => setMode('pick_guest')}>
                      <UserPlus size={18} aria-hidden /> Alihkan ke Tamu Lain
                    </button>
                    <button type="button" className="btn-tint" onClick={() => setMode('walkin')}>
                      <UserPlus size={18} aria-hidden /> Isi dengan Walk-in
                    </button>
                    <button
                      type="button"
                      className="btn-soft"
                      onClick={async () => {
                        const res = await setGuestAttendance(guest.id, 'belum_hadir')
                        toast(res.ok ? `${fullName(guest)} dipulihkan ke Belum Hadir` : res.message)
                        onClose()
                      }}
                    >
                      <RotateCcw size={18} aria-hidden /> Pulihkan Tamu Ini
                    </button>
                    <button
                      type="button"
                      className="btn-soft"
                      onClick={async () => {
                        const res = await releaseChairSeat(chair.id)
                        toast(res.ok ? `Kursi ${chair.label} dikosongkan` : res.message)
                        onClose()
                      }}
                    >
                      <UserMinus size={18} aria-hidden /> Lepas / Kosongkan Kursi
                    </button>
                  </div>
                </div>
              ) : (
                <div className="flex flex-wrap gap-2">
                  {arrivedCount === 0 && (
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={async () => {
                        const res = await checkIn({ guests: allGuestsData, arrivals: allArrivals }, guest.id, guest.peopleInvited)
                        toast(res.ok ? res.message : res.message)
                        onClose()
                      }}
                    >
                      <CheckCircle2 size={18} aria-hidden /> Tandai Hadir ({guest.peopleInvited} Org)
                    </button>
                  )}
                  <button type="button" className="btn-soft" onClick={() => setMode('pick_guest')}>
                    <UserPlus size={18} aria-hidden /> Ganti Tamu
                  </button>
                  <button
                    type="button"
                    className="btn-absent"
                    onClick={async () => {
                      const res = await setGuestAttendance(guest.id, 'tidak_hadir')
                      toast(res.ok ? `${fullName(guest)} ditandai Tidak Hadir (kursi merah)` : res.message)
                      onClose()
                    }}
                  >
                    <UserX size={18} aria-hidden /> Tandai Tidak Hadir
                  </button>
                  <button
                    type="button"
                    className="btn-soft"
                    onClick={async () => {
                      const res = await releaseChairSeat(chair.id)
                      toast(res.ok ? `Kursi ${chair.label} dilepas` : res.message)
                      onClose()
                    }}
                  >
                    <UserMinus size={18} aria-hidden /> Lepas Kursi
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="space-y-3">
              <p className="text-base text-mute">
                Kursi ini masih kosong ({chair.kind === 'sofa' ? `Kursi Panjang (${chair.seatCount} Dudukan)` : '1 dudukan'}).
              </p>
              <div className="flex flex-wrap gap-2.5">
                <button type="button" className="btn-primary" onClick={() => setMode('pick_guest')}>
                  <UserPlus size={18} aria-hidden /> Tempatkan Tamu Terdaftar
                </button>
                <button type="button" className="btn-tint" onClick={() => setMode('walkin')}>
                  <UserPlus size={18} aria-hidden /> Isi Tamu Walk-in
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </Modal>
  )
}
