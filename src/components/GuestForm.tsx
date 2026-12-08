import { useMemo, useState } from 'react'
import { AlertTriangle, Check, Crown, Plus } from 'lucide-react'
import {
  saveGuest,
  useFloorBlocks,
  useGuests,
  useTables,
  useWedding,
  type Guest,
  type GuestTier,
} from '../data/repository'
import { canPerform } from '../lib/auth'
import { computeTableLoads, findSimilar, fullName } from '../lib/guests'
import { Modal, SelectDropdown, Stepper } from './ui'

const TITLES = ['Bpk.', 'Ibu', 'Bpk./Ibu', 'Dr.', 'H.', 'Hj.', 'Sdr.']
const TIERS: GuestTier[] = ['VIP', 'Reguler', 'Umum']

/**
 * Dialog Modal Tambah / Ubah Tamu yang lega, proporsional, dan mudah dibaca di tablet.
 */
export default function GuestForm({
  guest,
  onClose,
  onSaved,
}: {
  guest?: Guest
  onClose: () => void
  onSaved?: (message: string) => void
}) {
  const wedding = useWedding()
  const guests = useGuests()
  const tables = useTables()
  const blocks = useFloorBlocks()

  const canManageSeating = canPerform('manage_seating')

  const [title, setTitle] = useState(guest?.title ?? '')
  const [name, setName] = useState(guest?.name ?? '')
  const [people, setPeople] = useState(guest?.peopleInvited ?? 2)
  const [tier, setTier] = useState<GuestTier>(guest?.tier ?? (guest?.isVip ? 'VIP' : 'Reguler'))
  const [category, setCategory] = useState(guest?.category ?? '')
  const [tableId, setTableId] = useState(guest?.tableId ?? '')
  const [areaId, setAreaId] = useState(guest?.areaId ?? '')
  const [note, setNote] = useState(guest?.note ?? '')

  // Hanya elemen bertipe 'area' (bukan 'fasilitas' seperti Pelaminan/Prasmanan/Pintu Masuk) yang dapat dipilih sebagai Area tamu
  const areaBlocks = useMemo(() => blocks.filter((b) => b.elementType === 'area'), [blocks])
  const loads = useMemo(() => computeTableLoads(tables, guests), [tables, guests])
  const similar = useMemo(() => findSimilar(guests, name, guest?.id), [guests, name, guest?.id])
  const categories = wedding?.customCategories ?? []

  const chosen = loads.find((l) => l.table.id === tableId)
  const projected = chosen ? chosen.people + people - (guest?.tableId === chosen.table.id ? guest.peopleInvited : 0) : 0
  const overBy = chosen ? projected - chosen.table.capacity : 0

  const submit = async (keepOpenForNext = false) => {
    if (!name.trim()) return
    const savedName = name.trim()
    await saveGuest(
      {
        title,
        name: savedName,
        peopleInvited: people,
        tier,
        category,
        tableId: canManageSeating ? tableId || null : (guest?.tableId ?? null),
        areaId: areaId || null,
        isVip: tier === 'VIP',
        note,
      },
      guest?.id,
    )
    onSaved?.(guest ? `Data ${savedName} diperbarui` : `Tamu ${savedName} ditambahkan`)
    if (keepOpenForNext && !guest) {
      setName('')
      setNote('')
      return
    }
    onClose()
  }

  return (
    <Modal
      wide
      dismissOnBackdrop={false}
      title={guest ? 'Ubah Data Tamu' : 'Tambah Tamu Baru'}
      onClose={onClose}
    >
      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void submit(false)
        }}
      >
        {/* Baris 1: Gelar/Sapaan & Nama Tamu */}
        <div className="space-y-3 rounded-2xl border border-line bg-canvas/65 p-3.5">
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-bold text-ink" htmlFor="g-title">
                Gelar / Sapaan (opsional)
              </label>
              <div className="flex flex-wrap gap-1">
                {TITLES.map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={title === t}
                    onClick={() => setTitle(title === t ? '' : t)}
                    className={`rounded-full border px-2.5 py-0.5 text-xs font-semibold transition-colors ${
                      title === t
                        ? 'border-primary-solid bg-primary-solid text-white'
                        : 'border-line bg-surface text-ink hover:bg-subtle'
                    }`}
                  >
                    {t}
                  </button>
                ))}
              </div>
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-[0.42fr_1fr]">
              <input
                id="g-title"
                name="gelar"
                autoComplete="off"
                className="field !min-h-[44px] text-sm"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Gelar (Prof., Drs.…)"
              />
              <div>
                <label className="sr-only" htmlFor="g-name">
                  Nama Tamu
                </label>
                <input
                  id="g-name"
                  name="nama"
                  autoComplete="off"
                  className="field !min-h-[44px] text-sm font-semibold sm:text-base"
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="Nama lengkap tamu, contoh: Hendra Wijaya…"
                  autoFocus={!guest}
                  required
                />
              </div>
            </div>
          </div>

          {similar.length > 0 && (
            <div className="flex gap-2 rounded-xl bg-warn-bg px-3 py-2 text-warn-text" role="status">
              <AlertTriangle size={16} className="mt-0.5 shrink-0" />
              <p className="text-xs font-medium">
                <span className="font-bold">Nama mirip sudah terdaftar: </span>
                {similar.slice(0, 3).map(fullName).join(', ')}. Tetap bisa disimpan bila orang berbeda.
              </p>
            </div>
          )}
        </div>

        {/* Baris 2: Kategori Undangan & Jumlah Orang */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1.2fr_0.8fr]">
          <div>
            <span className="mb-1.5 block text-xs font-bold text-ink">Kategori Undangan</span>
            <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Kategori undangan">
              {TIERS.map((t) => {
                const active = tier === t
                return (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTier(t)}
                    className={`flex min-h-[44px] select-none items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold sm:text-sm transition-colors ${
                      active
                        ? t === 'VIP'
                          ? 'border-vip-text bg-vip-bg text-vip-text'
                          : 'border-primary-solid bg-primary-solid text-white'
                        : 'border-line bg-surface text-ink hover:bg-subtle'
                    }`}
                  >
                    {t === 'VIP' && <Crown size={15} aria-hidden />}
                    {t}
                  </button>
                )
              })}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-bold text-ink">Jumlah Orang Diundang</span>
            <Stepper value={people} onChange={setPeople} label="Jumlah orang diundang" />
          </div>
        </div>

        {/* Baris 3: Area Tempat Duduk & Meja (bila diizinkan) */}
        <div className={`grid grid-cols-1 gap-3 ${canManageSeating ? 'sm:grid-cols-2' : ''}`}>
          <div>
            <span className="mb-1.5 block text-xs font-bold text-ink">Area Tempat Duduk (opsional)</span>
            <SelectDropdown
              compact
              ariaLabel="Area Tempat Duduk"
              value={areaId}
              onChange={setAreaId}
              options={[
                { value: '', label: 'Tanpa Area Tertentu' },
                ...areaBlocks.map((b) => ({ value: b.id, label: b.label })),
              ]}
            />
          </div>

          {canManageSeating && (
            <div>
              <span className="mb-1.5 block text-xs font-bold text-ink">Meja (opsional)</span>
              <SelectDropdown
                compact
                ariaLabel="Pilih meja tamu"
                value={tableId}
                onChange={setTableId}
                options={[
                  { value: '', label: 'Belum Ada Meja' },
                  ...loads.map((l) => {
                    const rem =
                      l.table.capacity - (l.people - (guest?.tableId === l.table.id ? guest.peopleInvited : 0))
                    return {
                      value: l.table.id,
                      label: l.table.name,
                      badge: rem >= 0 ? `sisa ${rem} kursi` : `+${-rem} penuh`,
                    }
                  }),
                ]}
              />
              {overBy > 0 && (
                <p className="mt-1.5 flex items-center gap-1.5 rounded-xl bg-warn-bg px-2.5 py-1.5 text-xs font-semibold text-warn-text">
                  <AlertTriangle size={14} /> Kelebihan +{overBy} kursi (tetap bisa disimpan)
                </p>
              )}
            </div>
          )}
        </div>

        {/* Baris 4: Grup / Relasi & Catatan */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1.5 block text-xs font-bold text-ink" htmlFor="g-cat">
              Grup / Relasi (opsional)
            </label>
            <input
              id="g-cat"
              name="kategori"
              autoComplete="off"
              className="field !min-h-[42px] text-sm"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="Contoh: Keluarga Pria, Rekan Kerja…"
            />
            {categories.length > 0 && (
              <div className="mt-1.5 flex flex-wrap gap-1">
                {categories.map((c) => (
                  <button
                    key={c}
                    type="button"
                    aria-pressed={category === c}
                    onClick={() => setCategory(category === c ? '' : c)}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                      category === c
                        ? 'border-primary-solid bg-primary-solid text-white'
                        : 'border-line bg-surface text-mute hover:bg-subtle hover:text-ink'
                    }`}
                  >
                    {c}
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1.5 block text-xs font-bold text-ink" htmlFor="g-note">
              Catatan Khusus (opsional)
            </label>
            <input
              id="g-note"
              name="catatan"
              autoComplete="off"
              className="field !min-h-[42px] text-sm"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Contoh: lansia, butuh kursi dekat pintu…"
            />
          </div>
        </div>

        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3.5">
          <button type="button" className="btn-soft !min-h-[42px] !px-4 text-sm" onClick={onClose}>
            Batal
          </button>
          {!guest && (
            <button
              type="button"
              disabled={!name.trim()}
              onClick={() => void submit(true)}
              className="btn-tint !min-h-[42px] !px-4 text-sm"
            >
              <Plus size={16} aria-hidden /> Simpan & Tambah Lagi
            </button>
          )}
          <button type="submit" className="btn-primary !min-h-[42px] !px-5 text-sm" disabled={!name.trim()}>
            <Check size={16} aria-hidden /> {guest ? 'Simpan Perubahan' : 'Simpan Tamu'}
          </button>
        </div>
      </form>
    </Modal>
  )
}
