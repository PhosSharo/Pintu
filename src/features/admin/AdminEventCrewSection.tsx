/**
 * Seksi 1 Panel Admin: Acara
 * - Kelola Daftar Acara (pemilih acara, buat acara baru, & kuota instansi)
 * - Identitas Acara Aktif (nama, tanggal, jenis acara)
 * - Akses Portal Pengantin (slug portal, tautan pengantin, & akun login pengantin)
 */
import { useEffect, useMemo, useState } from 'react'
import { Building2, Check, ChevronDown, Globe, Sparkles, X } from 'lucide-react'
import {
  EVENT_TYPE_PRESETS,
  updateEvent,
  useEvent,
  useEventId,
  type EventType,
} from '../../data/repository'
import {
  buildEventSubdomainPreviewUrl,
  buildGuestInvitationUrl,
  generateEventSlug,
  isValidEventSlug,
  normalizeEventSlug,
  resolveEventVanitySlug,
} from '../../lib/invitationUrl'
import { useCan } from '../../lib/permissions'
import { useAdminEvents } from '../../lib/adminEvents'
import { AdminConsole } from '../../components/OnboardingFlow'
import { SelectDropdown, useToast } from '../../components/ui'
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
    <div className="flex min-w-0 flex-wrap items-center gap-2">
      <SelectDropdown
        fitTrigger
        noTruncate
        ariaLabel="Tanggal acara"
        placeholder="Tgl"
        value={rawD}
        options={dayOptions}
        disabled={disabled}
        onChange={(nextD) => commit(rawY || String(baseYear), rawM || fallbackM, nextD)}
        className="min-w-[5rem] flex-[0.7_1_5rem] tabular-nums"
      />
      <SelectDropdown
        noTruncate
        ariaLabel="Bulan acara"
        placeholder="Bulan"
        value={rawM}
        options={MONTH_OPTIONS}
        disabled={disabled}
        onChange={(nextM) => commit(rawY || String(baseYear), nextM, rawD || fallbackD)}
        className="min-w-[8.75rem] flex-[1.5_1_8.75rem]"
      />
      <SelectDropdown
        fitTrigger
        noTruncate
        ariaLabel="Tahun acara"
        placeholder="Tahun"
        value={rawY}
        options={yearOptions}
        disabled={disabled}
        onChange={(nextY) => commit(nextY, rawM || fallbackM, rawD || fallbackD)}
        className="min-w-[5.75rem] flex-[0.9_1_5.75rem] tabular-nums"
      />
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

function EventIdentityCard() {
  const event = useEvent()
  const eventId = useEventId()
  const canManageEvent = useCan('manage_event')
  const { upsertEvent } = useAdminEvents()
  const toast = useToast()

  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [type, setType] = useState<EventType>('pernikahan')
  const [slugDraft, setSlugDraft] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    if (!event) return
    setName(event.name)
    setDate(event.date ?? '')
    setType(event.type)
    setSlugDraft(event.slug ?? resolveEventVanitySlug(event) ?? '')
  }, [event?.id, event?.name, event?.date, event?.type, event?.slug, event?.portalSlug]) // eslint-disable-line react-hooks/exhaustive-deps

  const normalizedSlug = useMemo(() => normalizeEventSlug(slugDraft), [slugDraft])
  const slugValid = isValidEventSlug(normalizedSlug)

  if (!event) return null

  const savedSlug = event.slug ?? ''
  const slugDirty = normalizedSlug !== savedSlug
  const dirty =
    name.trim() !== event.name ||
    (date || null) !== (event.date ?? null) ||
    type !== event.type ||
    slugDirty

  const previewSlug = slugValid
    ? normalizedSlug
    : (resolveEventVanitySlug(event) ?? 'slug-acara')
  const subdomainPreviewUrl = buildEventSubdomainPreviewUrl(previewSlug, {
    guestSlug: 'nama-tamu',
    sampleToken: '5cPbeE82',
  })
  const activeGuestPreviewUrl = buildGuestInvitationUrl({
    token: '5cPbeE82',
    eventSlug: previewSlug,
    guestName: 'nama-tamu',
  })
  const showFallbackPreview = activeGuestPreviewUrl !== subdomainPreviewUrl

  const save = async () => {
    if (!eventId || busy || !slugValid) return
    const nextName = name.trim() || event.name
    const nextDate = date || null
    const nextSlug = normalizedSlug || generateEventSlug(nextName)
    setBusy(true)
    const res = await updateEvent(eventId, {
      name: nextName,
      date: nextDate,
      type,
      slug: nextSlug,
    })
    setBusy(false)
    if (res.ok) {
      setSlugDraft(nextSlug)
      upsertEvent({
        ...event,
        name: nextName,
        date: nextDate,
        type,
        slug: nextSlug,
      })
      toast('Identitas acara disimpan & disinkronkan ke Undangan Digital')
    } else {
      toast(
        res.code === 'DUPLICATE'
          ? 'Slug subdomain undangan ini sudah dipakai acara lain. Pilih nama lain.'
          : res.message,
      )
    }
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

        {/* Slug Subdomain Undangan */}
        <div className="space-y-2.5 rounded-2xl border border-line bg-canvas p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex flex-wrap items-center gap-2">
              <label className="label !mb-0 flex items-center gap-1.5" htmlFor="ev-vanity-slug">
                <Globe size={14} className="text-primary-text" aria-hidden />
                <span>Slug Subdomain Undangan</span>
              </label>
              {!event.slug && (
                <span className="rounded-full bg-primary-bg px-2 py-0.5 text-[10.5px] font-bold text-primary-text">
                  Otomatis
                </span>
              )}
            </div>
            {canManageEvent && (
              <button
                type="button"
                onClick={() => setSlugDraft(generateEventSlug(name || event.name))}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11px] font-semibold text-ink transition-colors hover:bg-subtle active:scale-[0.98]"
              >
                <Sparkles size={12} className="text-primary-text" aria-hidden />
                <span>Ambil dari Nama Acara</span>
              </button>
            )}
          </div>

          <input
            id="ev-vanity-slug"
            name="slug-subdomain-undangan"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className="field !min-h-[46px] font-mono text-sm"
            value={slugDraft}
            onChange={(e) => setSlugDraft(e.target.value)}
            placeholder="adi-suci"
            disabled={!canManageEvent || busy}
          />

          {!slugValid && (
            <p role="alert" className="text-xs font-semibold text-warn-text">
              Gunakan huruf kecil, angka, dan tanda hubung (2–64 karakter, contoh: zhaky-paul; hindari kata tercadang seperti www, admin, app, api).
            </p>
          )}

          <div className="space-y-1.5 rounded-xl border border-line bg-surface px-3.5 py-2.5">
            <p className="text-[11px] font-semibold text-mute">
              Pratinjau Tautan Undangan Tamu
            </p>
            <p
              title={subdomainPreviewUrl}
              className="truncate font-mono text-xs font-semibold text-primary-text"
            >
              {subdomainPreviewUrl}
            </p>
            {showFallbackPreview && (
              <p
                title={activeGuestPreviewUrl}
                className="truncate font-mono text-[11px] text-mute"
              >
                Aktif saat ini: {activeGuestPreviewUrl}
              </p>
            )}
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
            <button
              type="submit"
              className="btn-primary !min-h-[46px]"
              disabled={!dirty || busy || !slugValid}
            >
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

export default function AdminEventCrewSection() {
  const event = useEvent()
  const [eventsOpen, setEventsOpen] = useState(!event)

  return (
    <div className="mx-auto max-w-5xl space-y-4 pb-6">
      {/* 1. Kelola Daftar Acara (switcher, buat acara baru, pairing tablet) */}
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

      {/* 2. Identitas Acara Aktif */}
      <EventIdentityCard />

      {/* 3. Akses Portal Pengantin */}
      {event && <AdminCoupleAccessCard />}
    </div>
  )
}
