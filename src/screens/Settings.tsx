import { useEffect, useMemo, useState } from 'react'
import {
  Check,
  ChevronsUp,
  ChevronDown,
  Download,
  FileSpreadsheet,
  KeyRound,
  Pencil,
  Plus,
  Printer,
  Trash2,
  X,
} from 'lucide-react'
import {
  addCategory,
  deleteCategory,
  reassignCategoryGuests,
  reorderCategories,
  updateCategory,
  updateEvent,
  useCategories,
  useEvent,
  useEventId,
  useEventSnapshot,
  useGuests,
  CATEGORY_PALETTE,
  EVENT_TYPE_PRESETS,
  type EventType,
  type GuestCategory,
} from '../data/repository'
import { useCan } from '../lib/permissions'
import { usePairedDevice } from '../data/device'
import { unpairDevice } from '../lib/pairing'
import { signOut, fetchTenantInfo } from '../lib/session'
import { formatDate } from '../lib/guests'
import { ConfirmDialog, Modal, SelectDropdown, useToast } from '../components/ui'

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="card min-w-0 p-4 sm:p-6">
      <h2 className="font-display text-2xl font-semibold">{title}</h2>
      {hint ? <p className="mb-4 mt-1 text-base text-mute">{hint}</p> : <div className="mb-4" />}
      {children}
    </section>
  )
}

const MONTH_OPTIONS = [
  { value: '01', label: 'Januari' },
  { value: '02', label: 'Februari' },
  { value: '03', label: 'Maret' },
  { value: '04', label: 'April' },
  { value: '05', label: 'Mei' },
  { value: '06', label: 'Juni' },
  { value: '07', label: 'Juli' },
  { value: '08', label: 'Agustus' },
  { value: '09', label: 'September' },
  { value: '10', label: 'Oktober' },
  { value: '11', label: 'November' },
  { value: '12', label: 'Desember' },
]

function daysInMonth(year: number, month: number): number {
  return new Date(year, month, 0).getDate()
}

/** Pemilih tanggal acara berbahasa Indonesia agar kotak tanggal rapi di semua perangkat. */
function DatePickerId({
  value,
  onChange,
  disabled,
}: {
  value: string
  onChange: (next: string) => void
  disabled?: boolean
}) {
  const [rawY = '', rawM = '', rawD = ''] = value ? value.split('-') : []
  const now = new Date()
  const baseYear = now.getFullYear()
  const parsedYear = Number.parseInt(rawY, 10)
  const effectiveYear = Number.isFinite(parsedYear) ? parsedYear : baseYear
  const parsedMonth = Number.parseInt(rawM, 10)
  const effectiveMonth = Number.isFinite(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12 ? parsedMonth : 1

  const maxDay = daysInMonth(effectiveYear, effectiveMonth)
  const dayOptions = useMemo(
    () =>
      Array.from({ length: maxDay }, (_, i) => {
        const v = String(i + 1).padStart(2, '0')
        return { value: v, label: String(i + 1) }
      }),
    [maxDay],
  )

  const yearOptions = useMemo(() => {
    const years = new Set<number>()
    for (let y = baseYear - 1; y <= baseYear + 5; y++) years.add(y)
    if (Number.isFinite(parsedYear)) years.add(parsedYear)
    return Array.from(years)
      .sort((a, b) => a - b)
      .map((y) => ({ value: String(y), label: String(y) }))
  }, [baseYear, parsedYear])

  const commit = (nextY: string, nextM: string, nextD: string) => {
    const yNum = Number.parseInt(nextY, 10)
    const mNum = Number.parseInt(nextM, 10)
    const dNum = Number.parseInt(nextD, 10)
    const clampedD = Math.min(dNum, daysInMonth(yNum, mNum))
    onChange(`${yNum}-${String(mNum).padStart(2, '0')}-${String(clampedD).padStart(2, '0')}`)
  }

  const fallbackM = String(now.getMonth() + 1).padStart(2, '0')
  const fallbackD = String(now.getDate()).padStart(2, '0')

  return (
    <div className="flex min-w-0 items-center gap-2">
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(4.5rem,0.7fr)_minmax(7.25rem,1.4fr)_minmax(5.5rem,0.9fr)] gap-2">
        <SelectDropdown
          fitTrigger
          ariaLabel="Tanggal acara"
          placeholder="Tgl"
          value={rawD}
          options={dayOptions}
          disabled={disabled}
          onChange={(nextD) => commit(rawY || String(baseYear), rawM || fallbackM, nextD)}
          className="tabular-nums"
        />
        <SelectDropdown
          fitTrigger
          ariaLabel="Bulan acara"
          placeholder="Bulan"
          value={rawM}
          options={MONTH_OPTIONS}
          disabled={disabled}
          onChange={(nextM) => commit(rawY || String(baseYear), nextM, rawD || fallbackD)}
        />
        <SelectDropdown
          fitTrigger
          ariaLabel="Tahun acara"
          placeholder="Tahun"
          value={rawY}
          options={yearOptions}
          disabled={disabled}
          onChange={(nextY) => commit(nextY, rawM || fallbackM, rawD || fallbackD)}
          className="tabular-nums"
        />
      </div>
      {value && !disabled && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label="Kosongkan tanggal acara"
          title="Kosongkan tanggal acara"
          className="flex h-[48px] w-[48px] shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-mute transition-colors hover:bg-subtle hover:text-ink"
        >
          <X size={16} aria-hidden />
        </button>
      )}
    </div>
  )
}

/**
 * Pengaturan acara: identitas acara, kategori tamu (kini data per-acara dengan
 * warna terkurasi), ekspor laporan, dan pemasangan perangkat.
 */
export default function Settings() {
  const event = useEvent()
  const eventId = useEventId()
  const paired = usePairedDevice()
  const toast = useToast()
  const canManageEvent = useCan('manage_event')
  const tenantInfo = useTenantInfo()

  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [type, setType] = useState<EventType>('pernikahan')
  const [busy, setBusy] = useState(false)

  const [unpairOpen, setUnpairOpen] = useState(false)
  const [signOutOpen, setSignOutOpen] = useState(false)

  useEffect(() => {
    if (!event) return
    setName(event.name)
    setDate(event.date ?? '')
    setType(event.type)
  }, [event?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!event) return null
  const dirty = name.trim() !== event.name || (date || null) !== (event.date ?? null) || type !== event.type

  const save = async () => {
    if (!eventId || busy) return
    setBusy(true)
    const res = await updateEvent(eventId, { name: name.trim() || event.name, date: date || null, type })
    setBusy(false)
    toast(res.ok ? 'Pengaturan acara disimpan' : res.message)
  }

  return (
    <div className="mx-auto h-full max-w-5xl space-y-4 overflow-y-auto pb-6">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <Section title="Identitas Acara">
          <form
            className="space-y-4"
            onSubmit={(e) => {
              e.preventDefault()
              void save()
            }}
          >
            <div>
              <label className="label" htmlFor="s-name">
                Nama Acara
              </label>
              <input
                id="s-name"
                name="nama-acara"
                autoComplete="off"
                className="field"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Resepsi Keluarga Aruna & Bagas"
                disabled={!canManageEvent}
              />
            </div>
            <div className="min-w-0">
              <span className="label">Tanggal Acara</span>
              <DatePickerId
                value={date}
                onChange={setDate}
                disabled={!canManageEvent}
              />
            </div>
            <div>
              <span className="label">Jenis Acara</span>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Jenis acara">
                {(Object.keys(EVENT_TYPE_PRESETS) as EventType[]).map((t) => (
                  <button
                    key={t}
                    type="button"
                    aria-pressed={type === t}
                    disabled={!canManageEvent}
                    onClick={() => setType(t)}
                    className={`min-h-[48px] rounded-xl border px-3 text-sm font-bold transition-colors disabled:opacity-50 ${
                      type === t
                        ? 'border-primary-solid bg-primary-solid text-white'
                        : 'border-line bg-surface text-ink hover:bg-subtle'
                    }`}
                  >
                    {EVENT_TYPE_PRESETS[t].label}
                  </button>
                ))}
              </div>
              <p className="mt-1.5 text-xs text-mute">{EVENT_TYPE_PRESETS[type].hint}</p>
            </div>

            {canManageEvent && (
              <button className="btn-primary" disabled={!dirty || busy}>
                <Check size={20} /> {busy ? 'Menyimpan…' : 'Simpan'}
              </button>
            )}
            {!canManageEvent && (
              <p className="rounded-xl bg-subtle px-3.5 py-2.5 text-sm text-mute">
                Hanya Admin yang dapat mengubah konfigurasi acara. Hubungi Admin bila perlu perubahan.
              </p>
            )}
          </form>

          {tenantInfo && (
            <dl className="mt-5 grid grid-cols-2 gap-3 rounded-xl bg-subtle px-4 py-3 text-sm">
              <div>
                <dt className="text-xs font-semibold text-mute">Layanan</dt>
                <dd className="font-bold text-ink">{tenantInfo.name}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-mute">Masa aktif</dt>
                <dd className="font-bold text-ink">
                  {tenantInfo.validUntil ? formatDate(tenantInfo.validUntil.slice(0, 10)) : 'Tanpa batas'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-mute">Kuota acara</dt>
                <dd className="font-bold text-ink">{tenantInfo.maxEvents} acara</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-mute">Status akun</dt>
                <dd className={`font-bold ${tenantInfo.status === 'active' ? 'text-primary-text' : 'text-absent-text'}`}>
                  {tenantInfo.status === 'active' ? 'Aktif' : 'Ditangguhkan'}
                </dd>
              </div>
            </dl>
          )}
        </Section>

        <CategoryManager />
      </div>

      <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
        <ReportTiles />

        <Section
          title="Perangkat & Sesi"
          hint="Tablet yang sudah dipasangkan tidak dapat membuka panel admin sampai dipasangkan ulang oleh Admin."
        >
          <div className="space-y-3">
            <div className="rounded-xl border border-line bg-canvas px-4 py-3">
              <p className="text-xs font-semibold text-mute">Perangkat terpasang</p>
              <p className="text-base font-bold text-ink">{paired?.eventName ?? event.name}</p>
              <p className="mt-0.5 font-mono text-[11px] text-mute">{paired?.eventId ?? event.id}</p>
            </div>
            <div className="flex flex-wrap gap-2">
              <button type="button" className="btn-soft" onClick={() => setUnpairOpen(true)}>
                <KeyRound size={19} aria-hidden /> Lepas perangkat
              </button>
              <button type="button" className="btn-danger" onClick={() => setSignOutOpen(true)}>
                <X size={19} aria-hidden /> Keluar dari akun
              </button>
            </div>
          </div>
        </Section>
      </div>

      {unpairOpen && (
        <ConfirmDialog
          title="Lepas perangkat ini?"
          confirmLabel="Ya, Lepas Perangkat"
          message="Tablet ini tidak lagi membuka acara secara otomatis dan harus dipasangkan ulang dengan kode admin."
          onClose={() => setUnpairOpen(false)}
          onConfirm={() => unpairDevice()}
        />
      )}

      {signOutOpen && (
        <ConfirmDialog
          title="Keluar dari akun?"
          confirmLabel="Ya, Keluar"
          message="Anda perlu masuk kembali dengan email dan kata sandi untuk mengelola acara."
          onClose={() => setSignOutOpen(false)}
          onConfirm={() => signOut()}
        />
      )}
    </div>
  )
}

function useTenantInfo() {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof fetchTenantInfo>>>(null)
  const canManageEvent = useCan('manage_event')
  useEffect(() => {
    if (!canManageEvent) return
    void fetchTenantInfo().then(setInfo)
  }, [canManageEvent])
  return info
}

/* ------------------------------ Kategori tamu ------------------------------ */

function CategoryManager() {
  const categories = useCategories()
  const guests = useGuests()
  const eventId = useEventId()
  const toast = useToast()
  const canManageEvent = useCan('manage_event')

  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState<string>(CATEGORY_PALETTE[0].value)
  const [editing, setEditing] = useState<GuestCategory | null>(null)
  const [deleting, setDeleting] = useState<GuestCategory | null>(null)
  const [error, setError] = useState<string | null>(null)

  const usage = useMemo(() => {
    const map = new Map<string, number>()
    for (const g of guests) {
      if (!g.categoryId) continue
      map.set(g.categoryId, (map.get(g.categoryId) ?? 0) + 1)
    }
    return map
  }, [guests])

  const move = async (index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= categories.length) return
    const next = categories.slice()
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    const res = await reorderCategories(next.map((c, order) => ({ id: c.id, sortOrder: order })))
    if (!res.ok) toast(res.message)
  }

  return (
    <Section
      title="Kategori Tamu"
      hint="Kategori kini milik acara ini. Merah tidak tersedia karena khusus untuk status Tidak Hadir."
    >
      {canManageEvent && (
        <form
          className="mb-4 space-y-2.5"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!eventId || !newName.trim()) return
            setError(null)
            const res = await addCategory(eventId, newName, newColor)
            if (!res.ok) {
              setError(res.message)
              return
            }
            setNewName('')
            toast('Kategori ditambahkan')
          }}
        >
          <div className="flex gap-2">
            <input
              className="field"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Kategori baru, contoh: Alumni SMA"
              aria-label="Nama kategori baru"
            />
            <button className="btn-primary shrink-0" disabled={!newName.trim()}>
              <Plus size={20} /> Tambah
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Warna kategori baru">
            {CATEGORY_PALETTE.map((color) => (
              <button
                key={color.value}
                type="button"
                aria-pressed={newColor === color.value}
                aria-label={color.label}
                title={color.label}
                onClick={() => setNewColor(color.value)}
                className={`flex h-9 w-9 items-center justify-center rounded-full border-2 transition-transform ${
                  newColor === color.value ? 'scale-110 border-ink' : 'border-transparent'
                }`}
                style={{ backgroundColor: color.value }}
              >
                {newColor === color.value && <Check size={16} className="text-white" aria-hidden />}
              </button>
            ))}
          </div>
          {error && <p className="text-sm font-semibold text-warn-text">{error}</p>}
        </form>
      )}

      <ul className="max-h-80 space-y-2 overflow-y-auto">
        {categories.map((c, index) => (
          <li key={c.id} className="flex min-h-[52px] items-center gap-2 rounded-xl border border-line px-3 py-1.5">
            <span className="h-5 w-5 shrink-0 rounded-full border border-black/10" style={{ backgroundColor: c.color }} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-ink">{c.name}</p>
              <p className="text-[11px] text-mute tabular-nums">
                {usage.get(c.id) ?? 0} tamu{c.isVip ? ' · VIP' : ''}
              </p>
            </div>
            {canManageEvent && (
              <>
                <button
                  type="button"
                  aria-label={`Naikkan ${c.name}`}
                  disabled={index === 0}
                  onClick={() => void move(index, -1)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink disabled:opacity-30"
                >
                  <ChevronsUp size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label={`Turunkan ${c.name}`}
                  disabled={index === categories.length - 1}
                  onClick={() => void move(index, 1)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink disabled:opacity-30"
                >
                  <ChevronDown size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(c)}
                  className="btn-soft !min-h-[38px] !px-2.5 text-xs"
                  aria-label={`Ubah ${c.name}`}
                >
                  <Pencil size={14} /> Ubah
                </button>
                <button
                  type="button"
                  onClick={() => setDeleting(c)}
                  className="btn-danger !min-h-[38px] !px-2.5 text-xs"
                  aria-label={`Hapus ${c.name}`}
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </li>
        ))}
        {categories.length === 0 && <li className="text-base text-mute">Belum ada kategori.</li>}
      </ul>

      {editing && (
        <CategoryEditModal
          category={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            toast('Kategori diperbarui')
          }}
        />
      )}

      {deleting && (
        <DeleteCategoryDialog
          category={deleting}
          usageCount={usage.get(deleting.id) ?? 0}
          isLast={categories.length <= 1}
          onClose={() => setDeleting(null)}
          onDone={(msg) => {
            setDeleting(null)
            toast(msg)
          }}
        />
      )}
    </Section>
  )
}

function CategoryEditModal({
  category,
  onClose,
  onSaved,
}: {
  category: GuestCategory
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(category.name)
  const [color, setColor] = useState(category.color)
  const [error, setError] = useState<string | null>(null)

  return (
    <Modal title={`Ubah Kategori — ${category.name}`} onClose={onClose} dismissOnBackdrop={false}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault()
          setError(null)
          const res = await updateCategory(category.id, { name, color })
          if (!res.ok) {
            setError(res.message)
            return
          }
          onSaved()
        }}
      >
        <div>
          <label className="label" htmlFor="cat-name">
            Nama Kategori
          </label>
          <input id="cat-name" className="field" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <span className="label">Warna</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Warna kategori">
            {CATEGORY_PALETTE.map((c) => (
              <button
                key={c.value}
                type="button"
                aria-pressed={color === c.value}
                aria-label={c.label}
                title={c.label}
                onClick={() => setColor(c.value)}
                className={`flex h-9 w-9 items-center justify-center rounded-full border-2 transition-transform ${
                  color === c.value ? 'scale-110 border-ink' : 'border-transparent'
                }`}
                style={{ backgroundColor: c.value }}
              >
                {color === c.value && <Check size={16} className="text-white" aria-hidden />}
              </button>
            ))}
          </div>
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <button type="button" className="btn-soft" onClick={onClose}>
            Batal
          </button>
          <button type="submit" className="btn-primary" disabled={!name.trim()}>
            <Check size={18} aria-hidden /> Simpan
          </button>
        </div>
      </form>
    </Modal>
  )
}

function DeleteCategoryDialog({
  category,
  usageCount,
  isLast,
  onClose,
  onDone,
}: {
  category: GuestCategory
  usageCount: number
  isLast: boolean
  onClose: () => void
  onDone: (message: string) => void
}) {
  const categories = useCategories()
  const [target, setTarget] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const others = categories.filter((c) => c.id !== category.id)

  if (isLast) {
    return (
      <Modal title="Kategori terakhir" onClose={onClose}>
        <p className="mb-4 rounded-xl bg-warn-bg px-4 py-3 text-base text-warn-text">
          Minimal harus ada satu kategori tamu. Tambahkan kategori lain sebelum menghapus yang ini.
        </p>
        <div className="flex justify-end">
          <button type="button" className="btn-primary" onClick={onClose}>
            Mengerti
          </button>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title={`Hapus kategori "${category.name}"?`} onClose={onClose} dismissOnBackdrop={false}>
      <div className="space-y-4">
        {usageCount > 0 ? (
          <>
            <p className="rounded-xl bg-warn-bg px-4 py-3 text-base text-warn-text">
              Kategori ini masih dipakai {usageCount} tamu. Pindahkan mereka ke kategori lain terlebih dahulu.
            </p>
            <div>
              <label className="label" htmlFor="cat-target">
                Pindahkan ke
              </label>
              <select
                id="cat-target"
                className="field"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                required
              >
                <option value="">Pilih kategori tujuan…</option>
                {others.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>
          </>
        ) : (
          <p className="text-base text-mute">
            Kategori ini tidak dipakai tamu mana pun dan akan dihapus permanen.
          </p>
        )}

        {error && <p className="text-sm font-semibold text-warn-text">{error}</p>}

        <div className="flex justify-end gap-2 border-t border-line pt-3">
          <button type="button" className="btn-soft" onClick={onClose}>
            Batal
          </button>
          <button
            type="button"
            className="btn-danger"
            disabled={busy || (usageCount > 0 && !target)}
            onClick={async () => {
              setBusy(true)
              setError(null)
              if (usageCount > 0) {
                const moved = await reassignCategoryGuests(category.id, target)
                if (!moved.ok) {
                  setBusy(false)
                  setError(moved.message)
                  return
                }
              }
              const res = await deleteCategory(category.id)
              setBusy(false)
              if (!res.ok) {
                setError(res.message)
                return
              }
              onDone(
                usageCount > 0
                  ? `Kategori ${category.name} dihapus dan ${usageCount} tamu dipindahkan`
                  : `Kategori ${category.name} dihapus`,
              )
            }}
          >
            <Trash2 size={17} aria-hidden /> {busy ? 'Menghapus…' : 'Hapus Kategori'}
          </button>
        </div>
      </div>
    </Modal>
  )
}

/* -------------------------------- Laporan -------------------------------- */

function ReportTiles() {
  const { snapshot } = useEventSnapshot()
  const event = useEvent()
  const toast = useToast()

  const exportCsv = () => {
    if (!snapshot) return
    const tableName = new Map(snapshot.tables.map((t) => [t.id, t.name]))
    const chairLabel = new Map(snapshot.chairs.map((c) => [c.id, c.label]))
    const arrivalsByGuest = new Map<string, { total: number; first: string }>()
    for (const a of snapshot.arrivals) {
      const cur = arrivalsByGuest.get(a.guestId) ?? { total: 0, first: a.arrivedAt }
      cur.total += a.peopleArrived
      if (a.arrivedAt < cur.first) cur.first = a.arrivedAt
      arrivalsByGuest.set(a.guestId, cur)
    }
    const fmt = (iso: string) => new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
    const header = ['Gelar', 'Nama', 'Kategori', 'Meja', 'Kursi', 'Jumlah Undangan', 'Total Hadir', 'Waktu Hadir Pertama', 'Status', 'Walkin', 'Catatan']
    const escape = (v: string) => `"${v.replace(/"/g, '""')}"`
    const rows = snapshot.guests
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'id'))
      .map((g) => {
        const arrived = arrivalsByGuest.get(g.id)
        const status =
          g.attendanceStatus === 'tidak_hadir' ? 'Tidak Hadir' : arrived && arrived.total > 0 ? 'Hadir' : 'Belum Hadir'
        return [
          g.title ?? '',
          g.name,
          g.category ?? '',
          g.tableId ? tableName.get(g.tableId) ?? '' : 'Belum Ada Meja',
          g.chairIds.map((cid) => chairLabel.get(cid) ?? cid).join(', '),
          String(g.peopleInvited),
          String(arrived?.total ?? 0),
          arrived ? fmt(arrived.first) : '',
          status,
          g.isWalkIn ? 'Ya' : 'Tidak',
          g.note,
        ].map(escape).join(',')
      })
    const csv = '﻿' + [header.map(escape).join(','), ...rows].join('\r\n')
    const slug = (event?.name ?? 'acara').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')
    const url = URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' }))
    const a = document.createElement('a')
    a.href = url
    a.download = `kehadiran-${slug}.csv`
    document.body.appendChild(a)
    a.click()
    a.remove()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
    toast('Berkas CSV kehadiran diunduh')
  }

  return (
    <Section title="Laporan" hint="Unduh rekap kehadiran untuk arsip acara. Data selalu diambil langsung dari server acara.">
      <div className="flex flex-wrap gap-3">
        <button type="button" className="btn-tint" onClick={exportCsv}>
          <FileSpreadsheet size={20} /> Unduh CSV Kehadiran
        </button>
        <button type="button" className="btn-soft" onClick={() => window.print()}>
          <Printer size={20} /> Cetak Ringkasan
        </button>
      </div>
      <p className="mt-4 flex items-start gap-2 rounded-xl bg-subtle px-4 py-3 text-sm text-mute">
        <Download size={18} className="mt-0.5 shrink-0 text-primary-text" aria-hidden />
        Berkas cadangan JSON tidak lagi diperlukan: data tersimpan di server dan setiap tablet selalu sinkron.
      </p>
    </Section>
  )
}
