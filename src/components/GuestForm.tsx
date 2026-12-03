import { useMemo, useState } from 'react'
import { AlertTriangle, Crown } from 'lucide-react'
import { saveGuest, useGuests, useTables, useWedding, type Guest } from '../data/repository'
import { findSimilar, computeTableLoads, fullName } from '../lib/guests'
import { Modal, Stepper, useToast } from './ui'

const TITLES = ['Bpk.', 'Ibu', 'Bpk./Ibu', 'Dr.', 'H.', 'Sdr.']

export default function GuestForm({ guest, onClose }: { guest?: Guest; onClose: () => void }) {
  const wedding = useWedding()
  const guests = useGuests()
  const tables = useTables()
  const toast = useToast()

  const [title, setTitle] = useState(guest?.title ?? '')
  const [name, setName] = useState(guest?.name ?? '')
  const [people, setPeople] = useState(guest?.peopleInvited ?? 2)
  const [category, setCategory] = useState(guest?.category ?? '')
  const [tableId, setTableId] = useState(guest?.tableId ?? '')
  const [isVip, setIsVip] = useState(guest?.isVip ?? false)
  const [note, setNote] = useState(guest?.note ?? '')

  const loads = useMemo(() => computeTableLoads(tables, guests), [tables, guests])
  const similar = useMemo(() => findSimilar(guests, name, guest?.id), [guests, name, guest?.id])
  const categories = wedding?.customCategories ?? []

  // Peringatan kelebihan bila pindah ke meja ini
  const chosen = loads.find((l) => l.table.id === tableId)
  const projected = chosen ? chosen.people + people - (guest?.tableId === chosen.table.id ? guest.peopleInvited : 0) : 0
  const overBy = chosen ? projected - chosen.table.capacity : 0

  const submit = async () => {
    if (!name.trim()) return
    await saveGuest({ title, name, peopleInvited: people, category, tableId: tableId || null, isVip, note }, guest?.id)
    toast(guest ? 'Data tamu diperbarui' : 'Tamu ditambahkan')
    onClose()
  }

  return (
    <Modal title={guest ? 'Ubah Data Tamu' : 'Tambah Tamu'} onClose={onClose} wide dismissOnBackdrop={false}>
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault()
          void submit()
        }}
      >
        <div>
          <label className="label" htmlFor="g-title">Gelar / Sapaan</label>
          <div className="mb-2 flex flex-wrap gap-2">
            {TITLES.map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={title === t}
                onClick={() => setTitle(title === t ? '' : t)}
                className={`min-h-[48px] rounded-full border px-5 text-base font-semibold ${title === t ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface hover:bg-subtle'}`}
              >
                {t}
              </button>
            ))}
          </div>
          <input id="g-title" name="gelar" autoComplete="off" className="field" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="Atau ketik sendiri, contoh: Prof., Drs. H." />
        </div>

        <div>
          <label className="label" htmlFor="g-name">Nama Tamu</label>
          <input id="g-name" name="nama" autoComplete="off" className="field text-lg" value={name} onChange={(e) => setName(e.target.value)} placeholder="Contoh: Hendra Wijaya…" autoFocus={!guest} required />
          {similar.length > 0 && (
            <div className="mt-2 flex gap-3 rounded-xl bg-warn-bg p-3 text-warn-text" role="alert">
              <AlertTriangle size={22} className="mt-0.5 shrink-0" />
              <p className="text-base">
                <span className="font-semibold">Nama mirip sudah ada: </span>
                {similar.slice(0, 3).map(fullName).join(', ')}. Tetap bisa disimpan bila memang orang berbeda.
              </p>
            </div>
          )}
        </div>

        <div className="grid grid-cols-2 gap-5">
          <div>
            <span className="label">Jumlah Orang</span>
            <Stepper value={people} onChange={setPeople} label="Jumlah orang diundang" />
          </div>
          <div>
            <label className="label" htmlFor="g-table">Meja (opsional)</label>
            <select id="g-table" className="field" value={tableId} onChange={(e) => setTableId(e.target.value)}>
              <option value="">Belum Ada Meja</option>
              {loads.map((l) => {
                const rem = l.table.capacity - (l.people - (guest?.tableId === l.table.id ? guest.peopleInvited : 0))
                return (
                  <option key={l.table.id} value={l.table.id}>
                    {l.table.name} ({rem >= 0 ? `sisa ${rem} kursi` : `kelebihan ${-rem} kursi`})
                  </option>
                )
              })}
            </select>
            {overBy > 0 && (
              <p className="mt-2 flex items-center gap-2 rounded-xl bg-warn-bg px-3 py-2 text-base font-semibold text-warn-text">
                <AlertTriangle size={18} /> Kelebihan +{overBy} kursi (tetap bisa disimpan)
              </p>
            )}
          </div>
        </div>

        <div>
          <label className="label" htmlFor="g-cat">Kategori</label>
          <div className="mb-2 flex flex-wrap gap-2">
            {categories.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={category === c}
                onClick={() => setCategory(category === c ? '' : c)}
                className={`min-h-[48px] rounded-full border px-5 text-base font-semibold ${category === c ? 'border-primary-solid bg-primary-solid text-white' : 'border-line bg-surface hover:bg-subtle'}`}
              >
                {c}
              </button>
            ))}
          </div>
          <input id="g-cat" name="kategori" autoComplete="off" className="field" value={category} onChange={(e) => setCategory(e.target.value)} placeholder="Atau ketik kategori baru (otomatis tersimpan)" />
        </div>

        <div className="grid grid-cols-[auto_1fr] items-end gap-5">
          <button
            type="button"
            role="switch"
            aria-checked={isVip}
            onClick={() => setIsVip(!isVip)}
            className={`flex min-h-[52px] items-center gap-2 rounded-xl border px-5 text-base font-semibold ${isVip ? 'border-vip-text bg-vip-bg text-vip-text' : 'border-line bg-surface'}`}
          >
            <Crown size={20} /> VIP: {isVip ? 'Ya' : 'Tidak'}
          </button>
          <div>
            <label className="label" htmlFor="g-note">Catatan</label>
            <input id="g-note" name="catatan" autoComplete="off" className="field" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Contoh: butuh kursi dekat pintu" />
          </div>
        </div>

        <div className="flex justify-end gap-3 border-t border-line pt-4">
          <button type="button" className="btn-soft" onClick={onClose}>Batal</button>
          <button type="submit" className="btn-primary" disabled={!name.trim()}>{guest ? 'Simpan Perubahan' : 'Simpan Tamu'}</button>
        </div>
      </form>
    </Modal>
  )
}
