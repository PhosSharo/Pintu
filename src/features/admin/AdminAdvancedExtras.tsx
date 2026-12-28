/**
 * Panel tambahan terlipat di dalam seksi Acara & Kru:
 * Kategori Tamu, Tipe Tamu, Laporan CSV/Cetak, dan Catatan Aktivitas.
 */
import { useMemo, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronsUp,
  Clock,
  Download,
  FileSpreadsheet,
  Pencil,
  Plus,
  Printer,
  Trash2,
} from 'lucide-react'
import {
  addCategory,
  addTier,
  CATEGORY_PALETTE,
  deleteCategory,
  deleteTier,
  reassignCategoryGuests,
  reassignTierGuests,
  reorderCategories,
  reorderTiers,
  updateCategory,
  updateTier,
  useAuditLogs,
  useCategories,
  useEvent,
  useEventId,
  useEventSnapshot,
  useGuests,
  useTiers,
  type GuestCategory,
  type GuestTier,
} from '../../data/repository'
import { useCan } from '../../lib/permissions'
import { roleLabel } from '../../lib/session'
import { formatTime } from '../../lib/guests'
import { Modal, SelectDropdown, useToast } from '../../components/ui'

function SubCard({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="card min-w-0 p-4 sm:p-5">
      <h3 className="font-display text-xl font-semibold text-ink">{title}</h3>
      {hint ? <p className="mb-3.5 mt-1 text-xs text-mute">{hint}</p> : <div className="mb-3.5" />}
      {children}
    </section>
  )
}

export function CategoryManager() {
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
    <SubCard
      title="Kategori Tamu"
      hint="Kategori milik acara ini. Merah dikhususkan untuk status Tidak Hadir."
    >
      {canManageEvent && (
        <form
          className="mb-3.5 space-y-2.5"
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
              className="field !min-h-[46px] text-sm"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Contoh: Alumni SMA"
              aria-label="Nama kategori baru"
            />
            <button className="btn-primary !min-h-[46px] shrink-0 !px-3.5 text-sm" disabled={!newName.trim()}>
              <Plus size={18} aria-hidden /> Tambah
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
                className={`flex h-8 w-8 items-center justify-center rounded-full border-2 transition-transform ${
                  newColor === color.value ? 'scale-110 border-ink' : 'border-transparent'
                }`}
                style={{ backgroundColor: color.value }}
              >
                {newColor === color.value && <Check size={14} className="text-white" aria-hidden />}
              </button>
            ))}
          </div>
          {error && <p className="text-xs font-semibold text-warn-text">{error}</p>}
        </form>
      )}

      <ul className="max-h-72 space-y-1.5 overflow-y-auto">
        {categories.map((c, index) => (
          <li key={c.id} className="flex min-h-[48px] items-center gap-2 rounded-xl border border-line px-3 py-1.5">
            <span className="h-4 w-4 shrink-0 rounded-full border border-black/10" style={{ backgroundColor: c.color }} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="truncate text-sm font-bold text-ink">{c.name}</p>
              <p className="text-[11px] tabular-nums text-mute">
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
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink disabled:opacity-30"
                >
                  <ChevronsUp size={15} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label={`Turunkan ${c.name}`}
                  disabled={index === categories.length - 1}
                  onClick={() => void move(index, 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink disabled:opacity-30"
                >
                  <ChevronDown size={15} aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(c)}
                  className="btn-soft !min-h-[34px] !px-2.5 text-xs"
                  aria-label={`Ubah ${c.name}`}
                >
                  <Pencil size={13} aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => setDeleting(c)}
                  className="btn-danger !min-h-[34px] !px-2.5 text-xs"
                  aria-label={`Hapus ${c.name}`}
                >
                  <Trash2 size={13} aria-hidden />
                </button>
              </>
            )}
          </li>
        ))}
        {categories.length === 0 && <li className="text-sm text-mute">Belum ada kategori.</li>}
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
    </SubCard>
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
    <Modal
      title={`Ubah Kategori — ${category.name}`}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-soft" onClick={onClose}>
            Batal
          </button>
          <button type="submit" form="cat-edit-form" className="btn-primary" disabled={!name.trim()}>
            <Check size={18} aria-hidden /> Simpan
          </button>
        </div>
      }
    >
      <form
        id="cat-edit-form"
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
      <Modal
        title="Kategori terakhir"
        onClose={onClose}
        footer={
          <div className="flex justify-end">
            <button type="button" className="btn-primary" onClick={onClose}>
              Mengerti
            </button>
          </div>
        }
      >
        <p className="rounded-xl bg-warn-bg px-4 py-3 text-base text-warn-text">
          Minimal harus ada satu kategori tamu. Tambahkan kategori lain sebelum menghapus yang ini.
        </p>
      </Modal>
    )
  }

  return (
    <Modal
      title={`Hapus kategori "${category.name}"?`}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex justify-end gap-2">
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
      }
    >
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
              <SelectDropdown
                id="cat-target"
                ariaLabel="Pindahkan tamu ke kategori tujuan"
                placeholder="Pilih kategori tujuan…"
                value={target}
                options={others.map((c) => ({
                  value: c.id,
                  label: c.name,
                  dotColor: c.color,
                }))}
                onChange={setTarget}
              />
            </div>
          </>
        ) : (
          <p className="text-base text-mute">
            Kategori ini tidak dipakai tamu mana pun dan akan dihapus permanen.
          </p>
        )}
        {error && <p className="text-sm font-semibold text-warn-text">{error}</p>}
      </div>
    </Modal>
  )
}

export function TierManager() {
  const tiers = useTiers()
  const guests = useGuests()
  const eventId = useEventId()
  const toast = useToast()
  const canManageEvent = useCan('manage_event')

  const [newName, setNewName] = useState('')
  const [newColor, setNewColor] = useState<string>(CATEGORY_PALETTE[0].value)
  const [editing, setEditing] = useState<GuestTier | null>(null)
  const [deleting, setDeleting] = useState<GuestTier | null>(null)
  const [error, setError] = useState<string | null>(null)

  const usage = useMemo(() => {
    const map = new Map<string, number>()
    for (const g of guests) {
      if (!g.tierId) continue
      map.set(g.tierId, (map.get(g.tierId) ?? 0) + 1)
    }
    return map
  }, [guests])

  const move = async (index: number, direction: -1 | 1) => {
    const target = index + direction
    if (target < 0 || target >= tiers.length) return
    const next = tiers.slice()
    const [item] = next.splice(index, 1)
    next.splice(target, 0, item)
    const res = await reorderTiers(next.map((t, order) => ({ id: t.id, sortOrder: order })))
    if (!res.ok) toast(res.message)
  }

  return (
    <SubCard
      title="Tipe Tamu"
      hint="Dimensi prioritas tamu (VIP, Reguler, Umum) yang tampil di seluruh layar."
    >
      {canManageEvent && (
        <form
          className="mb-3.5 space-y-2.5"
          onSubmit={async (e) => {
            e.preventDefault()
            if (!eventId || !newName.trim()) return
            setError(null)
            const res = await addTier(eventId, newName, newColor)
            if (!res.ok) {
              setError(res.message)
              return
            }
            setNewName('')
            toast('Tipe tamu ditambahkan')
          }}
        >
          <div className="flex gap-2">
            <input
              className="field !min-h-[46px] text-sm"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Contoh: Keluarga Inti"
              aria-label="Nama tipe tamu baru"
            />
            <button className="btn-primary !min-h-[46px] shrink-0 !px-3.5 text-sm" disabled={!newName.trim()}>
              <Plus size={18} aria-hidden /> Tambah
            </button>
          </div>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Warna tipe tamu baru">
            {CATEGORY_PALETTE.map((color) => (
              <button
                key={color.value}
                type="button"
                aria-pressed={newColor === color.value}
                aria-label={color.label}
                title={color.label}
                onClick={() => setNewColor(color.value)}
                className={`flex h-8 w-8 items-center justify-center rounded-full border-2 transition-transform ${
                  newColor === color.value ? 'scale-110 border-ink' : 'border-transparent'
                }`}
                style={{ backgroundColor: color.value }}
              >
                {newColor === color.value && <Check size={14} className="text-white" aria-hidden />}
              </button>
            ))}
          </div>
          {error && <p className="text-xs font-semibold text-warn-text">{error}</p>}
        </form>
      )}

      <ul className="max-h-72 space-y-1.5 overflow-y-auto">
        {tiers.map((t, index) => (
          <li key={t.id} className="flex min-h-[48px] items-center gap-2 rounded-xl border border-line px-3 py-1.5">
            <span className="h-4 w-4 shrink-0 rounded-full border border-black/10" style={{ backgroundColor: t.color }} aria-hidden />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-1.5 truncate text-sm font-bold text-ink">
                {t.name}
                {t.isDefault && (
                  <span className="rounded-full bg-primary-bg px-1.5 py-px text-[10px] font-bold text-primary-text">Bawaan</span>
                )}
                {t.isPriority && (
                  <span className="rounded-full bg-vip-bg px-1.5 py-px text-[10px] font-bold text-vip-text">Prioritas</span>
                )}
              </p>
              <p className="text-[11px] tabular-nums text-mute">{usage.get(t.id) ?? 0} tamu</p>
            </div>
            {canManageEvent && (
              <>
                <button
                  type="button"
                  aria-label={`Naikkan ${t.name}`}
                  disabled={index === 0}
                  onClick={() => void move(index, -1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink disabled:opacity-30"
                >
                  <ChevronsUp size={15} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label={`Turunkan ${t.name}`}
                  disabled={index === tiers.length - 1}
                  onClick={() => void move(index, 1)}
                  className="flex h-8 w-8 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink disabled:opacity-30"
                >
                  <ChevronDown size={15} aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(t)}
                  className="btn-soft !min-h-[34px] !px-2.5 text-xs"
                  aria-label={`Ubah ${t.name}`}
                >
                  <Pencil size={13} aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => setDeleting(t)}
                  className="btn-danger !min-h-[34px] !px-2.5 text-xs"
                  aria-label={`Hapus ${t.name}`}
                >
                  <Trash2 size={13} aria-hidden />
                </button>
              </>
            )}
          </li>
        ))}
        {tiers.length === 0 && <li className="text-sm text-mute">Belum ada tipe tamu.</li>}
      </ul>

      {editing && (
        <TierEditModal
          tier={editing}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null)
            toast('Tipe tamu diperbarui')
          }}
        />
      )}

      {deleting && (
        <DeleteTierDialog
          tier={deleting}
          usageCount={usage.get(deleting.id) ?? 0}
          isLast={tiers.length <= 1}
          onClose={() => setDeleting(null)}
          onDone={(msg) => {
            setDeleting(null)
            toast(msg)
          }}
        />
      )}
    </SubCard>
  )
}

function TierEditModal({
  tier,
  onClose,
  onSaved,
}: {
  tier: GuestTier
  onClose: () => void
  onSaved: () => void
}) {
  const [name, setName] = useState(tier.name)
  const [color, setColor] = useState(tier.color)
  const [isDefault, setIsDefault] = useState(tier.isDefault)
  const [isPriority, setIsPriority] = useState(tier.isPriority)
  const [error, setError] = useState<string | null>(null)

  return (
    <Modal
      title={`Ubah Tipe — ${tier.name}`}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex justify-end gap-2">
          <button type="button" className="btn-soft" onClick={onClose}>
            Batal
          </button>
          <button type="submit" form="tier-edit-form" className="btn-primary" disabled={!name.trim()}>
            <Check size={18} aria-hidden /> Simpan
          </button>
        </div>
      }
    >
      <form
        id="tier-edit-form"
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault()
          setError(null)
          const res = await updateTier(tier.id, { name, color, isDefault, isPriority })
          if (!res.ok) {
            setError(res.message)
            return
          }
          onSaved()
        }}
      >
        <div>
          <label className="label" htmlFor="tier-name">
            Nama Tipe
          </label>
          <input id="tier-name" className="field" value={name} onChange={(e) => setName(e.target.value)} required />
        </div>
        <div>
          <span className="label">Warna</span>
          <div className="flex flex-wrap gap-1.5" role="group" aria-label="Warna tipe">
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
        <div className="space-y-2">
          <button
            type="button"
            role="switch"
            aria-checked={isDefault}
            onClick={() => setIsDefault((v) => !v)}
            className={`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border px-3.5 text-left text-sm font-semibold transition-colors ${
              isDefault ? 'border-primary-solid bg-primary-bg text-primary-text' : 'border-line bg-surface text-ink'
            }`}
          >
            <span>
              Tipe bawaan di formulir
              <span className="block text-[11px] font-normal text-mute">Terpilih otomatis saat menambah tamu &amp; walk-in.</span>
            </span>
            <span className="shrink-0 text-xs font-bold">{isDefault ? 'Ya' : 'Tidak'}</span>
          </button>
          <button
            type="button"
            role="switch"
            aria-checked={isPriority}
            onClick={() => setIsPriority((v) => !v)}
            className={`flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl border px-3.5 text-left text-sm font-semibold transition-colors ${
              isPriority ? 'border-vip-text/60 bg-vip-bg text-vip-text' : 'border-line bg-surface text-ink'
            }`}
          >
            <span>
              Tandai prioritas
              <span className="block text-[11px] font-normal text-mute">Mendapat sorotan mahkota di denah &amp; daftar tamu.</span>
            </span>
            <span className="shrink-0 text-xs font-bold">{isPriority ? 'Ya' : 'Tidak'}</span>
          </button>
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

function DeleteTierDialog({
  tier,
  usageCount,
  isLast,
  onClose,
  onDone,
}: {
  tier: GuestTier
  usageCount: number
  isLast: boolean
  onClose: () => void
  onDone: (message: string) => void
}) {
  const tiers = useTiers()
  const [target, setTarget] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const others = tiers.filter((t) => t.id !== tier.id)

  if (isLast) {
    return (
      <Modal
        title="Tipe terakhir"
        onClose={onClose}
        footer={
          <div className="flex justify-end">
            <button type="button" className="btn-primary" onClick={onClose}>
              Mengerti
            </button>
          </div>
        }
      >
        <p className="rounded-xl bg-warn-bg px-4 py-3 text-base text-warn-text">
          Minimal harus ada satu tipe tamu. Tambahkan tipe lain sebelum menghapus yang ini.
        </p>
      </Modal>
    )
  }

  return (
    <Modal
      title={`Hapus tipe "${tier.name}"?`}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex justify-end gap-2">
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
                const moved = await reassignTierGuests(tier.id, target)
                if (!moved.ok) {
                  setBusy(false)
                  setError(moved.message)
                  return
                }
              }
              const res = await deleteTier(tier.id)
              setBusy(false)
              if (!res.ok) {
                setError(res.message)
                return
              }
              onDone(
                usageCount > 0
                  ? `Tipe ${tier.name} dihapus dan ${usageCount} tamu dipindahkan`
                  : `Tipe ${tier.name} dihapus`,
              )
            }}
          >
            <Trash2 size={17} aria-hidden /> {busy ? 'Menghapus…' : 'Hapus Tipe'}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        {usageCount > 0 ? (
          <>
            <p className="rounded-xl bg-warn-bg px-4 py-3 text-base text-warn-text">
              Tipe ini masih dipakai {usageCount} tamu. Pindahkan mereka ke tipe lain terlebih dahulu.
            </p>
            <div>
              <label className="label" htmlFor="tier-target">
                Pindahkan ke
              </label>
              <SelectDropdown
                id="tier-target"
                ariaLabel="Pindahkan tamu ke tipe tujuan"
                placeholder="Pilih tipe tujuan…"
                value={target}
                options={others.map((t) => ({
                  value: t.id,
                  label: t.name,
                  dotColor: t.color,
                  tone: t.name.trim().toLowerCase().includes('vip') ? 'vip' : undefined,
                }))}
                onChange={setTarget}
              />
            </div>
          </>
        ) : (
          <p className="text-base text-mute">Tipe ini tidak dipakai tamu mana pun dan akan dihapus permanen.</p>
        )}
        {error && <p className="text-sm font-semibold text-warn-text">{error}</p>}
      </div>
    </Modal>
  )
}

export function ReportTiles() {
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
    const fmt = (iso: string) =>
      new Date(iso).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })
    const header = [
      'Gelar',
      'Nama',
      'Tipe',
      'Kategori',
      'Meja',
      'Kursi',
      'Jumlah Undangan',
      'Total Hadir',
      'Waktu Hadir Pertama',
      'Status',
      'Walkin',
      'Catatan',
    ]
    const escape = (v: string) => `"${v.replace(/"/g, '""')}"`
    const rows = snapshot.guests
      .slice()
      .sort((a, b) => a.name.localeCompare(b.name, 'id'))
      .map((g) => {
        const arrived = arrivalsByGuest.get(g.id)
        const status =
          g.attendanceStatus === 'tidak_hadir'
            ? 'Tidak Hadir'
            : arrived && arrived.total > 0
              ? 'Hadir'
              : 'Belum Hadir'
        return [
          g.title ?? '',
          g.name,
          g.tier ?? '',
          g.category ?? '',
          g.tableId ? tableName.get(g.tableId) ?? '' : 'Belum Ada Meja',
          g.chairIds.map((cid) => chairLabel.get(cid) ?? cid).join(', '),
          String(g.peopleInvited),
          String(arrived?.total ?? 0),
          arrived ? fmt(arrived.first) : '',
          status,
          g.isWalkIn ? 'Ya' : 'Tidak',
          g.note,
        ]
          .map(escape)
          .join(',')
      })
    const csv = '\uFEFF' + [header.map(escape).join(','), ...rows].join('\r\n')
    const slug = (event?.name ?? 'acara')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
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
    <SubCard
      title="Laporan Kehadiran"
      hint="Unduh rekap kehadiran langsung dari server acara."
    >
      <div className="flex flex-wrap gap-2.5">
        <button type="button" className="btn-tint !min-h-[44px] text-sm" onClick={exportCsv}>
          <FileSpreadsheet size={18} aria-hidden /> Unduh CSV Kehadiran
        </button>
        <button type="button" className="btn-soft !min-h-[44px] text-sm" onClick={() => window.print()}>
          <Printer size={18} aria-hidden /> Cetak Ringkasan
        </button>
      </div>
      <p className="mt-3 flex items-start gap-2 rounded-xl bg-subtle px-3.5 py-2.5 text-xs text-mute">
        <Download size={15} className="mt-0.5 shrink-0 text-primary-text" aria-hidden />
        Data tersimpan langsung di server dan setiap tablet selalu sinkron secara real-time.
      </p>
    </SubCard>
  )
}

export function AuditLogCard() {
  const logs = useAuditLogs()
  return (
    <section className="card overflow-hidden">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-3.5 sm:px-5">
        <div>
          <h3 className="font-display text-xl font-semibold text-ink">Catatan Aktivitas</h3>
          <p className="text-xs text-mute">
            Riwayat perubahan penting yang tercatat dari sesi server.
          </p>
        </div>
        <span className="rounded-full bg-subtle px-2.5 py-0.5 text-xs font-bold tabular-nums text-ink">
          {logs.length} entri
        </span>
      </div>

      {logs.length === 0 ? (
        <p className="px-5 py-8 text-center text-sm text-mute">Belum ada aktivitas yang tercatat.</p>
      ) : (
        <ul className="max-h-80 divide-y divide-line overflow-y-auto">
          {logs.slice(0, 60).map((l) => (
            <li key={l.id} className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-3 sm:px-5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-ink">{l.summary}</p>
                <p className="mt-0.5 text-xs text-mute">
                  Oleh <strong className="text-ink">{l.actorName || 'Sistem'}</strong>
                  {l.actorRole === 'registration' || l.actorRole === 'usher' || l.actorRole === 'customer_admin'
                    ? ` (${roleLabel(l.actorRole)})`
                    : ''}
                </p>
              </div>
              <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold tabular-nums text-mute">
                <Clock size={12} aria-hidden />
                {formatTime(l.createdAt)}
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}
