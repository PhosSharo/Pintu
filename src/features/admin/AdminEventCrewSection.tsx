/**
 * Seksi 1 Panel Admin: Acara & Kru
 * - Kelola Acara (pemilih acara, buat acara baru, & ubah identitas acara aktif)
 * - Akses Kru Hari-H (Kode Acara, Link Kru, QR Akses Tablet)
 * - PIN Admin (saklar aktif/nonaktif, lihat/salin, ubah PIN)
 * - Daftar Staf & PIN (tambah staf, peran, Usher Utama, lihat/salin/reset PIN)
 * - Pengaturan Tambahan Terlipat (Kategori, Tipe Tamu, Laporan CSV, Catatan Aktivitas)
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  Copy,
  Crown,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Plus,
  SlidersHorizontal,
  Trash2,
  UserCog,
  Users,
  X,
} from 'lucide-react'
import {
  addStaffMember,
  EVENT_TYPE_PRESETS,
  removeStaffMember,
  resetStaffPin,
  updateEvent,
  updateStaffMember,
  useCategories,
  useEvent,
  useEventId,
  useStaff,
  useTiers,
  type EventType,
  type StaffMember,
} from '../../data/repository'
import { roleLabel, useAuth } from '../../lib/session'
import { useCan } from '../../lib/permissions'
import {
  getAdminPinState,
  resolveAdminPinToggleAction,
  setAdminPinEnabled,
  type AdminPinState,
} from '../../lib/adminPin'
import CrewAccessCard from '../../components/CrewAccessCard'
import { AdminConsole } from '../../components/OnboardingFlow'
import PinPad from '../../components/PinPad'
import { AdminPinModal } from '../../components/AdminPinModal'
import { ConfirmDialog, Modal, SelectDropdown, useToast } from '../../components/ui'
import { AuditLogCard, CategoryManager, ReportTiles, TierManager } from './AdminAdvancedExtras'
import AdminCoupleAccessCard from './AdminCoupleAccessCard'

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
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(4.2rem,0.7fr)_minmax(6.8rem,1.4fr)_minmax(5.2rem,0.9fr)] gap-2">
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

async function copyPinText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
    const area = document.createElement('textarea')
    area.value = value
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const ok = document.execCommand('copy')
    area.remove()
    return ok
  } catch {
    return false
  }
}

function EventIdentityCard() {
  const event = useEvent()
  const eventId = useEventId()
  const canManageEvent = useCan('manage_event')
  const toast = useToast()

  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [type, setType] = useState<EventType>('pernikahan')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!event) return
    setName(event.name)
    setDate(event.date ?? '')
    setType(event.type)
  }, [event?.id, event?.name, event?.date, event?.type]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!event) return null

  const dirty = name.trim() !== event.name || (date || null) !== (event.date ?? null) || type !== event.type

  const save = async () => {
    if (!eventId || busy) return
    setBusy(true)
    const res = await updateEvent(eventId, {
      name: name.trim() || event.name,
      date: date || null,
      type,
    })
    setBusy(false)
    toast(res.ok ? 'Identitas acara disimpan' : res.message)
  }

  return (
    <section className="card min-w-0 p-5 sm:p-6">
      <div className="mb-4 flex items-center gap-2.5">
        <Building2 size={20} className="text-primary-text" aria-hidden />
        <h2 className="font-display text-2xl font-semibold text-ink">Identitas Acara Aktif</h2>
      </div>

      <form
        className="space-y-4"
        onSubmit={(e) => {
          e.preventDefault()
          void save()
        }}
      >
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="label" htmlFor="ev-identity-name">
              Nama Acara
            </label>
            <input
              id="ev-identity-name"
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
            <DatePickerId value={date} onChange={setDate} disabled={!canManageEvent} />
          </div>
        </div>

        <div>
          <span className="label">Jenis Acara</span>
          <div className="grid grid-cols-2 gap-2 sm:max-w-md" role="group" aria-label="Jenis acara">
            {(Object.keys(EVENT_TYPE_PRESETS) as EventType[]).map((t) => (
              <button
                key={t}
                type="button"
                aria-pressed={type === t}
                disabled={!canManageEvent}
                onClick={() => setType(t)}
                className={`min-h-[46px] rounded-xl border px-3 text-sm font-bold transition-colors disabled:opacity-50 ${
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
          <div className="flex flex-wrap items-center gap-3">
            <button type="submit" className="btn-primary !min-h-[46px]" disabled={!dirty || busy}>
              <Check size={18} aria-hidden /> {busy ? 'Menyimpan…' : 'Simpan Identitas'}
            </button>
            {dirty && (
              <span className="rounded-full bg-warn-bg px-3 py-1 text-xs font-bold text-warn-text">
                Perubahan belum disimpan
              </span>
            )}
          </div>
        )}
      </form>
    </section>
  )
}

function AdminPinCard() {
  const { claims } = useAuth()
  const toast = useToast()
  const [pinState, setPinState] = useState<AdminPinState | null>(null)
  const [open, setOpen] = useState(false)
  const [toggling, setToggling] = useState(false)
  const [revealed, setRevealed] = useState(false)
  const [copied, setCopied] = useState(false)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(copyTimerRef.current), [])

  const refresh = async () => {
    setPinState(await getAdminPinState())
  }

  useEffect(() => {
    void refresh()
  }, [claims.tenantId])

  const loading = pinState === null
  const enabled = pinState?.enabled === true
  const hasPin = pinState?.hasPin === true
  const pinDisplay = pinState?.pinDisplay ?? null

  const handleToggle = async () => {
    if (!pinState || toggling) return
    const nextEnabled = !pinState.enabled
    if (resolveAdminPinToggleAction(pinState, nextEnabled) === 'setup_required') {
      setOpen(true)
      return
    }
    setToggling(true)
    const res = await setAdminPinEnabled(nextEnabled)
    setToggling(false)
    if (!res.ok) {
      toast(res.message ?? 'Gagal mengubah status PIN Admin.')
      return
    }
    if (res.state) setPinState(res.state)
    else await refresh()
    if (!nextEnabled) setRevealed(false)
    toast(nextEnabled ? 'PIN Admin diaktifkan' : 'PIN Admin dinonaktifkan')
  }

  const handleCopy = async () => {
    if (!pinDisplay) return
    const ok = await copyPinText(pinDisplay)
    if (!ok) {
      toast('Peramban menolak papan klip. Salin PIN secara manual.')
      return
    }
    setCopied(true)
    toast('PIN Admin disalin')
    clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopied(false), 2000)
  }

  return (
    <section className="card space-y-4 p-5 sm:p-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span
            className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-colors duration-150 ${
              enabled ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
            }`}
          >
            <KeyRound size={21} aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-semibold text-ink">PIN Admin</h2>
              <span
                className={`rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  enabled ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
                }`}
              >
                {loading ? 'Memeriksa…' : enabled ? 'Aktif' : 'Nonaktif'}
              </span>
            </div>
            <p className="mt-0.5 text-sm text-mute">
              {enabled
                ? 'Kunci opsional 6 angka untuk membuka Panel Admin dengan cepat di tablet.'
                : 'PIN Admin nonaktif — Anda langsung masuk ke Panel Admin tanpa diminta PIN.'}
            </p>
          </div>
        </div>

        <div className="flex shrink-0 flex-wrap items-center gap-2.5">
          <button
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label={enabled ? 'Nonaktifkan PIN Admin' : 'Aktifkan PIN Admin'}
            disabled={loading || toggling}
            onClick={() => void handleToggle()}
            className="inline-flex min-h-[44px] select-none items-center gap-2.5 rounded-xl border border-line bg-canvas px-3 text-xs font-bold text-ink transition-[transform,background-color,border-color] duration-150 hover:bg-subtle active:scale-[0.98] disabled:opacity-50"
          >
            <span>{enabled ? 'PIN Admin Aktif' : 'PIN Admin Nonaktif'}</span>
            <span
              aria-hidden
              className={`inline-flex h-6 w-11 shrink-0 items-center rounded-full p-0.5 transition-colors duration-150 ${
                enabled ? 'bg-primary-solid' : 'bg-line'
              }`}
            >
              <span
                className={`h-5 w-5 rounded-full bg-white shadow-soft transition-transform duration-150 ${
                  enabled ? 'translate-x-5' : 'translate-x-0'
                }`}
              />
            </span>
          </button>

          <button
            type="button"
            onClick={() => setOpen(true)}
            disabled={loading || toggling}
            className={`!min-h-[44px] !px-4 text-sm ${hasPin ? 'btn-soft' : 'btn-primary'}`}
          >
            <KeyRound size={16} aria-hidden /> {hasPin ? 'Ubah PIN' : 'Atur PIN'}
          </button>
        </div>
      </div>

      {enabled && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-line bg-canvas px-4 py-3">
          {pinDisplay ? (
            <>
              <div className="flex items-center gap-2.5">
                <span className="text-xs font-semibold text-mute">PIN saat ini</span>
                <code
                  className="font-mono text-base font-bold tracking-[0.22em] text-ink tabular-nums"
                  translate="no"
                >
                  {revealed ? pinDisplay : '••••••'}
                </code>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setRevealed((v) => !v)}
                  aria-pressed={revealed}
                  aria-label={revealed ? 'Sembunyikan PIN Admin' : 'Tampilkan PIN Admin'}
                  className="btn-soft !min-h-[38px] !px-3 text-xs"
                >
                  {revealed ? <EyeOff size={15} aria-hidden /> : <Eye size={15} aria-hidden />}
                  <span>{revealed ? 'Sembunyikan' : 'Lihat'}</span>
                </button>
                <button
                  type="button"
                  onClick={() => void handleCopy()}
                  className={`!min-h-[38px] !px-3 text-xs ${copied ? 'btn-tint' : 'btn-soft'}`}
                >
                  {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
                  <span>{copied ? 'Tersalin' : 'Salin'}</span>
                </button>
              </div>
            </>
          ) : (
            <div className="flex w-full flex-wrap items-center justify-between gap-2">
              <p className="text-xs font-medium text-mute">
                <strong className="text-ink">PIN lama</strong> (Perbarui untuk melihat dan menyalin PIN)
              </p>
              <button
                type="button"
                onClick={() => setOpen(true)}
                className="btn-tint !min-h-[36px] !px-3 text-xs"
              >
                Perbarui PIN
              </button>
            </div>
          )}
        </div>
      )}

      <AdminPinModal
        open={open}
        mode="atur"
        tenantId={claims.tenantId}
        onClose={() => setOpen(false)}
        onSaved={(nextState) => {
          if (nextState) setPinState(nextState)
          else void refresh()
          toast(hasPin ? 'PIN Admin diperbarui' : 'PIN Admin aktif')
        }}
        title={hasPin ? 'Ubah PIN Admin' : 'Atur PIN Admin'}
      />
    </section>
  )
}

function ResetPinModal({
  staff,
  onClose,
  onSaved,
}: {
  staff: StaffMember
  onClose: () => void
  onSaved: () => void
}) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const handleSubmitPin = async () => {
    if (busy || pin.length < 4) return
    setBusy(true)
    const res = await resetStaffPin(staff.id, pin)
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    onSaved()
  }

  return (
    <Modal
      title={`Reset PIN — ${staff.name}`}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex flex-wrap items-center justify-end gap-2">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button
            type="button"
            className="btn-primary flex-1 sm:flex-none"
            disabled={busy || pin.length < 4}
            onClick={() => void handleSubmitPin()}
          >
            {busy ? 'Menyimpan…' : 'Simpan PIN Baru'}
          </button>
        </div>
      }
    >
      <div className="space-y-3.5">
        <p className="text-sm text-mute">
          Masukkan PIN baru 4–6 angka. PIN lama langsung tidak berlaku di seluruh tablet.
        </p>
        <PinPad
          pin={pin}
          hideSubmit
          onChange={(v) => {
            setPin(v)
            setError(null)
          }}
          onSubmit={() => void handleSubmitPin()}
          disabled={busy}
          submitLabel={busy ? 'Menyimpan…' : 'Simpan PIN Baru'}
          error={error}
        />
      </div>
    </Modal>
  )
}

function StaffManagementPanel() {
  const eventId = useEventId()
  const hasEvent = Boolean(eventId)
  const staff = useStaff()
  const toast = useToast()

  const [name, setName] = useState('')
  const [role, setRole] = useState<'registration' | 'usher'>('registration')
  const [isLeadUsher, setIsLeadUsher] = useState(false)
  const [pin, setPin] = useState('')
  const [formErr, setFormErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [resetTarget, setResetTarget] = useState<StaffMember | null>(null)
  const [deleting, setDeleting] = useState<StaffMember | null>(null)
  const [rowBusyKey, setRowBusyKey] = useState<string | null>(null)
  const [revealedPinIds, setRevealedPinIds] = useState<Set<string>>(() => new Set())
  const [copiedStaffId, setCopiedStaffId] = useState<string | null>(null)
  const staffCopyTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(staffCopyTimerRef.current), [])

  const toggleStaffPinVisible = (staffId: string) => {
    setRevealedPinIds((prev) => {
      const next = new Set(prev)
      if (next.has(staffId)) next.delete(staffId)
      else next.add(staffId)
      return next
    })
  }

  const copyStaffPin = async (member: StaffMember) => {
    if (!member.pinDisplay) return
    const ok = await copyPinText(member.pinDisplay)
    if (!ok) {
      toast('Peramban menolak papan klip. Salin PIN secara manual.')
      return
    }
    setCopiedStaffId(member.id)
    toast(`PIN ${member.name} disalin`)
    clearTimeout(staffCopyTimerRef.current)
    staffCopyTimerRef.current = setTimeout(() => setCopiedStaffId(null), 2000)
  }

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!eventId || busy) return
    setFormErr(null)
    setBusy(true)
    const res = await addStaffMember({
      eventId,
      name,
      role,
      pin,
      isLeadUsher: role === 'usher' && isLeadUsher,
    })
    setBusy(false)
    if (!res.ok) {
      setFormErr(res.message)
      return
    }
    toast(
      role === 'usher' && isLeadUsher
        ? `Usher Utama "${name.trim()}" ditambahkan`
        : `Staf "${name.trim()}" ditambahkan`,
    )
    setName('')
    setPin('')
    setIsLeadUsher(false)
  }

  return (
    <div className="space-y-4">
      {!hasEvent && (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2.5 rounded-2xl border border-warn-text/45 bg-warn-bg px-4 py-3.5 text-warn-text"
        >
          <AlertTriangle size={18} className="shrink-0" aria-hidden />
          <p className="text-sm font-semibold">
            Buat atau pilih acara di panel Kelola Acara terlebih dahulu sebelum menambahkan staf.
          </p>
        </div>
      )}

      <div className="grid grid-cols-1 gap-4 xl:grid-cols-[minmax(0,1fr)_minmax(0,1.35fr)]">
        <section className={`card space-y-4 p-5 sm:p-6 ${!hasEvent ? 'opacity-75' : ''}`}>
          <div className="flex items-center gap-2.5">
            <UserCog size={21} className="text-primary-text" aria-hidden />
            <h2 className="font-display text-2xl font-semibold text-ink">Tambah Staf Acara</h2>
          </div>
          <p className="text-sm text-mute">
            Setiap staf memiliki PIN unik (4–6 angka) untuk masuk cepat di tablet.
          </p>

          <form onSubmit={handleAddStaff} className="space-y-4">
            <div>
              <label className="label" htmlFor="st-name">
                Nama Staf
              </label>
              <input
                id="st-name"
                name="nama-staf"
                autoComplete="off"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Nadia (Registrasi Pagi)…"
                className="field disabled:cursor-not-allowed disabled:opacity-60"
                disabled={!hasEvent || busy}
                required
              />
            </div>

            <div>
              <span className="label">Peran Staf</span>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Pilih peran staf">
                {(['registration', 'usher'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={role === r}
                    disabled={!hasEvent || busy}
                    onClick={() => setRole(r)}
                    className={`min-h-[46px] rounded-xl border px-3 text-sm font-bold transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                      role === r
                        ? 'border-primary-solid bg-primary-solid text-white'
                        : 'border-line bg-surface text-ink hover:bg-subtle'
                    }`}
                  >
                    {roleLabel(r)}
                  </button>
                ))}
              </div>
            </div>

            {role === 'usher' && (
              <button
                type="button"
                role="switch"
                aria-checked={isLeadUsher}
                disabled={!hasEvent || busy}
                onClick={() => setIsLeadUsher((v) => !v)}
                className={`flex w-full items-start gap-3 rounded-xl border p-3.5 text-left transition-colors disabled:cursor-not-allowed disabled:opacity-60 ${
                  isLeadUsher ? 'border-primary-solid bg-primary-bg' : 'border-line bg-surface hover:bg-subtle'
                }`}
              >
                <span
                  className={`mt-0.5 flex h-5 w-9 shrink-0 items-center rounded-full p-0.5 transition-colors ${
                    isLeadUsher ? 'bg-primary-solid' : 'bg-line'
                  }`}
                >
                  <span
                    className={`h-4 w-4 rounded-full bg-white shadow-soft transition-transform duration-150 ${
                      isLeadUsher ? 'translate-x-4' : ''
                    }`}
                  />
                </span>
                <span className="min-w-0">
                  <span className="block text-sm font-bold text-ink">Jadikan Usher Utama</span>
                  <span className="mt-0.5 block text-xs text-mute">
                    Dapat mengubah tata letak Denah. Satu acara memiliki satu Usher Utama.
                  </span>
                </span>
              </button>
            )}

            <div>
              <label className="label" htmlFor="st-pin">
                PIN Unik (4–6 angka)
              </label>
              <input
                id="st-pin"
                name="pin-staf"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Contoh: 4821…"
                className="field font-bold tracking-widest disabled:cursor-not-allowed disabled:opacity-60"
                disabled={!hasEvent || busy}
                required
              />
            </div>

            {formErr && (
              <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
                {formErr}
              </p>
            )}

            <button
              type="submit"
              className="btn-primary w-full"
              disabled={!hasEvent || !name.trim() || pin.length < 4 || busy}
            >
              {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Plus size={19} aria-hidden />}{' '}
              {busy ? 'Menyimpan…' : 'Simpan Staf Baru'}
            </button>
          </form>
        </section>

        <section className="card flex flex-col gap-3 p-5 sm:p-6">
          <div className="flex items-center justify-between gap-2">
            <h2 className="font-display text-2xl font-semibold text-ink">Daftar Staf ({staff.length})</h2>
          </div>

          <div className="space-y-2.5">
            {staff.map((s) => {
              const pinRevealed = revealedPinIds.has(s.id)
              const pinCopied = copiedStaffId === s.id
              return (
                <div key={s.id} className="space-y-2.5 rounded-2xl border border-line bg-surface px-4 py-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <p className="truncate text-base font-bold text-ink">{s.name}</p>
                      <div className="mt-1 flex flex-wrap items-center gap-1.5">
                        <span
                          className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${
                            s.role === 'usher' ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-ink'
                          }`}
                        >
                          {roleLabel(s.role)}
                        </span>
                        {s.isLeadUsher && (
                          <span className="inline-flex items-center gap-1 rounded-full bg-vip-bg px-2.5 py-0.5 text-xs font-bold text-vip-text">
                            <Crown size={12} aria-hidden /> Usher Utama
                          </span>
                        )}
                        {!s.active && (
                          <span className="inline-flex rounded-full bg-warn-bg px-2 py-0.5 text-xs font-bold text-warn-text">
                            Nonaktif
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {s.role === 'usher' && s.active && (
                        <button
                          type="button"
                          disabled={rowBusyKey === `lead:${s.id}`}
                          onClick={async () => {
                            const key = `lead:${s.id}`
                            setRowBusyKey(key)
                            const res = await updateStaffMember(s.id, { isLeadUsher: !s.isLeadUsher })
                            setRowBusyKey(null)
                            toast(
                              res.ok
                                ? s.isLeadUsher
                                  ? `${s.name} bukan lagi Usher Utama`
                                  : `${s.name} kini Usher Utama`
                                : res.message,
                            )
                          }}
                          className={`btn-soft !min-h-[40px] !px-3 text-xs ${
                            s.isLeadUsher ? '!border-primary-solid !bg-primary-bg !text-primary-text' : ''
                          }`}
                        >
                          {rowBusyKey === `lead:${s.id}` ? (
                            <Loader2 size={14} className="animate-spin" aria-hidden />
                          ) : (
                            <Crown size={14} aria-hidden />
                          )}{' '}
                          {s.isLeadUsher ? 'Cabut Utama' : 'Jadikan Utama'}
                        </button>
                      )}
                      <button
                        type="button"
                        disabled={rowBusyKey === `active:${s.id}`}
                        onClick={async () => {
                          const key = `active:${s.id}`
                          setRowBusyKey(key)
                          const res = await updateStaffMember(s.id, { active: !s.active })
                          setRowBusyKey(null)
                          if (!res.ok) toast(res.message)
                        }}
                        className="btn-soft !min-h-[40px] !px-3 text-xs"
                      >
                        {rowBusyKey === `active:${s.id}` ? (
                          <Loader2 size={14} className="animate-spin" aria-hidden />
                        ) : s.active ? (
                          <X size={14} aria-hidden />
                        ) : (
                          <Check size={14} aria-hidden />
                        )}
                        {s.active ? ' Nonaktifkan' : ' Aktifkan'}
                      </button>
                      <button
                        type="button"
                        onClick={() => setResetTarget(s)}
                        className="btn-soft !min-h-[40px] !px-3 text-xs"
                      >
                        <KeyRound size={14} aria-hidden /> Reset PIN
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeleting(s)}
                        aria-label={`Hapus ${s.name}`}
                        className="btn-danger !min-h-[40px] !px-3 text-xs"
                      >
                        <Trash2 size={14} aria-hidden />
                      </button>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line/80 bg-canvas px-3 py-2">
                    {s.pinDisplay ? (
                      <>
                        <div className="flex items-center gap-2">
                          <span className="text-xs font-semibold text-mute">PIN</span>
                          <code
                            className="font-mono text-sm font-bold tracking-[0.2em] text-ink tabular-nums"
                            translate="no"
                          >
                            {pinRevealed ? s.pinDisplay : '•'.repeat(s.pinDisplay.length)}
                          </code>
                        </div>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => toggleStaffPinVisible(s.id)}
                            aria-pressed={pinRevealed}
                            aria-label={pinRevealed ? `Sembunyikan PIN ${s.name}` : `Tampilkan PIN ${s.name}`}
                            className="btn-soft !min-h-[34px] !px-2.5 text-xs"
                          >
                            {pinRevealed ? <EyeOff size={14} aria-hidden /> : <Eye size={14} aria-hidden />}
                            <span>{pinRevealed ? 'Tutup' : 'Lihat'}</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void copyStaffPin(s)}
                            className={`!min-h-[34px] !px-2.5 text-xs ${pinCopied ? 'btn-tint' : 'btn-soft'}`}
                          >
                            {pinCopied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                            <span>{pinCopied ? 'Tersalin' : 'Salin'}</span>
                          </button>
                        </div>
                      </>
                    ) : (
                      <span className="text-xs font-medium text-mute">
                        PIN lama (Reset untuk melihat)
                      </span>
                    )}
                  </div>
                </div>
              )
            })}
            {staff.length === 0 && (
              <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-mute">
                Belum ada staf. Tambahkan Meja Registrasi dan Usher agar tablet dapat dipakai di pintu.
              </p>
            )}
          </div>
        </section>
      </div>

      <section className="card space-y-1.5 p-5">
        <div className="flex items-center gap-2">
          <Users size={18} className="text-primary-text" aria-hidden />
          <h3 className="font-display text-lg font-semibold text-ink">Tangga Peran</h3>
        </div>
        <p className="text-xs leading-relaxed text-mute">
          <strong className="text-ink">Meja Registrasi</strong> dapat menambah tamu, mencatat kehadiran, menandai tidak
          hadir, dan mengelola rundown. <strong className="text-ink">Usher</strong> ditambah Denah, penempatan kursi,
          dan pelacakan duduk. <strong className="text-ink">Usher Utama</strong> dapat mengubah tata letak Denah.
        </p>
      </section>

      {resetTarget && (
        <ResetPinModal
          staff={resetTarget}
          onClose={() => setResetTarget(null)}
          onSaved={() => {
            setResetTarget(null)
            toast(`PIN ${resetTarget.name} diperbarui`)
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Hapus staf?"
          confirmLabel="Ya, Hapus Staf"
          message={`Staf "${deleting.name}" (${roleLabel(deleting.role)}) tidak akan bisa masuk lagi menggunakan PIN-nya.`}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            const res = await removeStaffMember(deleting.id)
            toast(res.ok ? `Staf ${deleting.name} dihapus` : res.message)
          }}
        />
      )}
    </div>
  )
}

export default function AdminEventCrewSection() {
  const event = useEvent()
  const categories = useCategories()
  const tiers = useTiers()
  const [eventsOpen, setEventsOpen] = useState(!event)
  const [extrasOpen, setExtrasOpen] = useState(false)

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-6">
      {/* 1. Akses Kru Hari-H */}
      {event && <CrewAccessCard eventName={event.name} eventCode={event.eventCode} />}

      {/* 1b. Akses Portal Pengantin */}
      {event && <AdminCoupleAccessCard />}

      {/* 2. Kelola Daftar Acara (switcher, buat acara baru, pairing tablet) */}
      <section className="card min-w-0 overflow-hidden">
        <button
          type="button"
          aria-expanded={eventsOpen}
          aria-controls="admin-events-console-panel"
          onClick={() => setEventsOpen((v) => !v)}
          className="flex min-h-[60px] w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors duration-150 hover:bg-subtle/45"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-bg text-primary-text">
              <Building2 size={19} aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-xl font-semibold text-ink">Kelola Daftar Acara</h2>
              <p className="mt-0.5 truncate text-xs text-mute">
                Ganti acara aktif, buat acara baru, atau cek kuota acara instansi
              </p>
            </div>
          </div>
          <ChevronDown
            size={19}
            aria-hidden
            className={`shrink-0 text-mute transition-transform duration-150 ${eventsOpen ? 'rotate-180 text-primary-text' : ''}`}
          />
        </button>

        {eventsOpen && (
          <div id="admin-events-console-panel" className="border-t border-line bg-canvas/55 p-4 sm:p-5">
            <AdminConsole embedded />
          </div>
        )}
      </section>

      {/* 3. Edit Identitas Acara Aktif */}
      <EventIdentityCard />

      {/* 4. PIN Admin */}
      <AdminPinCard />

      {/* 5. Daftar Staf & PIN */}
      <StaffManagementPanel />

      {/* 6. Pengaturan Tambahan Terlipat: Kategori, Tipe Tamu, Laporan CSV & Catatan Aktivitas */}
      {event && (
        <section className="card min-w-0 overflow-hidden">
          <button
            type="button"
            aria-expanded={extrasOpen}
            aria-controls="admin-event-extras-panel"
            onClick={() => setExtrasOpen((v) => !v)}
            className="flex min-h-[60px] w-full items-center justify-between gap-3 px-5 py-3.5 text-left transition-colors duration-150 hover:bg-subtle/45"
          >
            <div className="flex min-w-0 items-center gap-3">
              <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-subtle text-mute">
                <SlidersHorizontal size={18} aria-hidden />
              </span>
              <div className="min-w-0">
                <h2 className="font-display text-xl font-semibold text-ink">Pengaturan Tambahan &amp; Laporan</h2>
                <p className="mt-0.5 truncate text-xs text-mute">
                  {categories.length} kategori tamu · {tiers.length} tipe tamu · ekspor CSV &amp; catatan aktivitas
                </p>
              </div>
            </div>
            <ChevronDown
              size={19}
              aria-hidden
              className={`shrink-0 text-mute transition-transform duration-150 ${extrasOpen ? 'rotate-180 text-primary-text' : ''}`}
            />
          </button>

          {extrasOpen && (
            <div id="admin-event-extras-panel" className="space-y-4 border-t border-line bg-canvas/55 p-4 sm:p-5">
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                <CategoryManager />
                <TierManager />
              </div>
              <ReportTiles />
              <AuditLogCard />
            </div>
          )}
        </section>
      )}
    </div>
  )
}
