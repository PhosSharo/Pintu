import { useMemo, useState } from 'react'
import { AlertTriangle, Check, Crown, Plus } from 'lucide-react'
import {
  saveGuest,
  useCategories,
  useDefaultTierId,
  useEventId,
  useFloorBlocks,
  useChairs,
  useGuests,
  useTables,
  useTiers,
  type Guest,
  type GuestSessionScope,
} from '../data/repository'
import { useCan } from '../lib/permissions'
import { normalizeGuestSessionScope } from '../lib/guestSession'
import { countGuestSeatsOnTable } from '../data/seating'
import { computeTableLoads, findSimilar, fullName } from '../lib/guests'
import { Modal, SelectDropdown, Stepper, useToast } from './ui'

const TITLES = ['Bpk.', 'Ibu', 'Bpk./Ibu', 'Dr.', 'H.', 'Hj.', 'Sdr.']

/**
 * Dialog Modal Tambah / Ubah Tamu yang lega, proporsional, dan mudah dibaca di tablet.
 * Kategori tamu kini data per-acara (bukan pilihan tetap), lengkap dengan warna.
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
  const eventId = useEventId()
  const categories = useCategories()
  const tiers = useTiers()
  const defaultTierId = useDefaultTierId()
  const guests = useGuests()
  const tables = useTables()
  const chairs = useChairs()
  const blocks = useFloorBlocks()
  const toast = useToast()

  const canManageSeating = useCan('manage_seating')

  const [title, setTitle] = useState(guest?.title ?? '')
  const [name, setName] = useState(guest?.name ?? '')
  const [people, setPeople] = useState(guest?.peopleInvited ?? 2)
  const [categoryId, setCategoryId] = useState(guest?.categoryId ?? categories[0]?.id ?? '')
  const [tierId, setTierId] = useState(guest?.tierId ?? defaultTierId ?? '')
  const [tableId, setTableId] = useState(guest?.tableId ?? '')
  const [areaId, setAreaId] = useState(guest?.areaId ?? '')
  const [sessionScope, setSessionScope] = useState<GuestSessionScope>(
    normalizeGuestSessionScope(guest?.sessionScope),
  )
  const [phoneWa, setPhoneWa] = useState(guest?.phoneWa ?? '')
  const [note, setNote] = useState(guest?.note ?? '')
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)

  const areaBlocks = useMemo(() => blocks.filter((b) => b.elementType === 'area'), [blocks])
  const loads = useMemo(() => computeTableLoads(tables, guests, chairs), [tables, guests, chairs])
  const similar = useMemo(() => findSimilar(guests, name, guest?.id), [guests, name, guest?.id])

  const chosen = loads.find((l) => l.table.id === tableId)
  const seatsAlreadyHere =
    guest && tableId ? countGuestSeatsOnTable(chairs, guest.id, tableId) : 0
  const projected = chosen ? chosen.people + people - seatsAlreadyHere : 0
  const overBy = chosen ? projected - chosen.table.capacity : 0

  const submit = async (keepOpenForNext = false) => {
    if (!name.trim() || !eventId || saving) return
    if (!tierId) {
      setError('Pilih tipe tamu (VIP, Reguler, atau Umum) terlebih dahulu.')
      return
    }
    setSaving(true)
    setError(null)
    const savedName = name.trim()
    const res = await saveGuest(
      eventId,
      {
        title,
        name: savedName,
        peopleInvited: people,
        categoryId,
        tierId,
        tableId: canManageSeating ? tableId || null : (guest?.tableId ?? null),
        areaId: areaId || null,
        note,
        phoneWa: phoneWa.trim() || null,
        sessionScope,
      },
      guest?.id,
    )
    setSaving(false)

    if (!res.ok) {
      setError(res.message)
      return
    }

    onSaved?.(guest ? `Data ${savedName} diperbarui` : `Tamu ${savedName} ditambahkan`)
    if (!onSaved) toast(guest ? `Data ${savedName} diperbarui` : `Tamu ${savedName} ditambahkan`)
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
      footer={
        <div className="flex flex-wrap justify-end gap-2">
          <button type="button" className="btn-soft !min-h-[42px] !px-4 text-sm" onClick={onClose}>
            Batal
          </button>
          {!guest && (
            <button
              type="button"
              disabled={!name.trim() || !tierId || saving}
              onClick={() => void submit(true)}
              className="btn-tint !min-h-[42px] !px-4 text-sm"
            >
              <Plus size={16} aria-hidden /> Simpan &amp; Tambah Lagi
            </button>
          )}
          <button
            type="submit"
            form="guest-form"
            className="btn-primary !min-h-[42px] !px-5 text-sm"
            disabled={!name.trim() || !tierId || saving}
          >
            <Check size={16} aria-hidden /> {saving ? 'Menyimpan…' : guest ? 'Simpan Perubahan' : 'Simpan Tamu'}
          </button>
        </div>
      }
    >
      <form
        id="guest-form"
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

        {/* Baris 2: Tipe Wajib (VIP/Reguler/Umum) — dimensi terpisah dari kategori */}
        <div className="rounded-2xl border border-line bg-canvas/65 p-3.5">
          <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-ink">
              Tipe Tamu <span className="font-semibold text-warn-text">(wajib)</span>
            </span>
            {!tierId && <span className="text-xs font-semibold text-warn-text">Pilih salah satu</span>}
          </div>
          <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3" role="group" aria-label="Tipe tamu">
            {tiers.map((t) => {
              const active = tierId === t.id
              const tierKey = t.name.trim().toLowerCase()
              const neutralTier = !t.isPriority && tierKey === 'umum'
              const softTier = !t.isPriority && (tierKey === 'reguler' || tierKey === 'regular')
              const softTierStyle: React.CSSProperties | undefined =
                !active && softTier && t.color
                  ? {
                      borderColor: `color-mix(in srgb, ${t.color} 28%, transparent)`,
                      backgroundColor: `color-mix(in srgb, ${t.color} 14%, var(--bg-subtle))`,
                      color: `color-mix(in srgb, ${t.color} 58%, var(--text-secondary))`,
                    }
                  : undefined
              return (
                <button
                  key={t.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setTierId(t.id)}
                  style={softTierStyle}
                  className={`flex min-h-[44px] select-none items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors sm:text-sm ${
                    active
                      ? 'border-primary-solid bg-primary-solid text-white'
                      : neutralTier
                        ? 'border-transparent bg-subtle text-mute hover:bg-line/40'
                        : softTier
                          ? 'border-transparent hover:brightness-[0.98]'
                          : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  <span
                    className="h-3 w-3 shrink-0 rounded-full border border-black/10"
                    style={{ backgroundColor: t.color }}
                    aria-hidden
                  />
                  <span className="truncate">{t.name}</span>
                  {t.isPriority && !active && <Crown size={13} className="shrink-0 text-vip-text" aria-hidden />}
                </button>
              )
            })}
            {tiers.length === 0 && <p className="text-xs text-mute">Belum ada tipe tamu.</p>}
          </div>
        </div>

        {/* Baris 3: Kategori Acara & Jumlah Orang */}
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-[1.2fr_0.8fr]">
          <div>
            <span className="mb-1.5 block text-xs font-bold text-ink">Kategori Tamu</span>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3" role="group" aria-label="Kategori tamu">
              {categories.map((c) => {
                const active = categoryId === c.id
                return (
                  <button
                    key={c.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setCategoryId(c.id)}
                    className={`flex min-h-[44px] select-none items-center justify-center gap-1.5 rounded-xl border px-3 text-xs font-bold transition-colors sm:text-sm ${
                      active
                        ? 'border-primary-solid bg-primary-solid text-white'
                        : 'border-line bg-surface text-ink hover:bg-subtle'
                    }`}
                  >
                    <span
                      className="h-3 w-3 shrink-0 rounded-full border border-black/10"
                      style={{ backgroundColor: c.color }}
                      aria-hidden
                    />
                    <span className="truncate">{c.name}</span>
                    {c.isVip && !active && <Crown size={13} className="shrink-0 text-vip-text" aria-hidden />}
                  </button>
                )
              })}
              {categories.length === 0 && <p className="text-xs text-mute">Belum ada kategori.</p>}
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-bold text-ink">Jumlah Orang Diundang</span>
            <Stepper value={people} onChange={setPeople} label="Jumlah orang diundang" />
          </div>
        </div>

        {/* Baris 4: Area Tempat Duduk & Meja */}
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
                    const onTable =
                      guest && guest.id ? countGuestSeatsOnTable(chairs, guest.id, l.table.id) : 0
                    const rem = l.table.capacity - (l.people - onTable)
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

        {/* Sesi Undangan (Split Invitation) */}
        <div>
          <span className="mb-1.5 block text-xs font-bold text-ink">Sesi Undangan</span>
          <div className="grid grid-cols-3 gap-1.5" role="group" aria-label="Sesi undangan tamu">
            {(
              [
                { value: 'all', label: 'Semua' },
                { value: 'akad', label: 'Akad' },
                { value: 'resepsi', label: 'Resepsi' },
              ] as const
            ).map((opt) => {
              const active = sessionScope === opt.value
              return (
                <button
                  key={opt.value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setSessionScope(opt.value)}
                  className={`flex min-h-[42px] select-none items-center justify-center rounded-xl border px-3 text-xs font-bold transition-colors sm:text-sm ${
                    active
                      ? 'border-primary-solid bg-primary-solid text-white'
                      : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        <div>
          <label className="mb-1.5 block text-xs font-bold text-ink" htmlFor="g-wa">
            No. WA (opsional)
          </label>
          <input
            id="g-wa"
            type="tel"
            inputMode="tel"
            autoComplete="tel"
            className="field"
            value={phoneWa}
            onChange={(e) => setPhoneWa(e.target.value)}
            placeholder="08xx atau 62xx"
          />
        </div>

        {/* Baris 5: Catatan Khusus */}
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

        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
      </form>
    </Modal>
  )
}
