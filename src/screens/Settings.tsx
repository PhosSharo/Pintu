import { Suspense, lazy, useEffect, useMemo, useRef, useState } from 'react'
import {
  Camera,
  Check,
  ChevronsUp,
  ChevronDown,
  ChevronUp,
  Download,
  ExternalLink,
  Eye,
  FileSpreadsheet,
  KeyRound,
  Loader2,
  MessageSquareText,
  Monitor,
  Pencil,
  Phone,
  Plus,
  Printer,
  RotateCcw,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react'
import {
  addCategory,
  addTier,
  deleteCategory,
  deleteTier,
  reassignCategoryGuests,
  reassignTierGuests,
  reorderCategories,
  reorderTiers,
  updateCategory,
  updateEvent,
  updateTier,
  useCategories,
  useEvent,
  useEventId,
  useEventSnapshot,
  useGuests,
  useTables,
  useTiers,
  CATEGORY_PALETTE,
  EVENT_TYPE_PRESETS,
  type EventType,
  type InvitationConfig,
  type GuestCategory,
  type GuestTier,
} from '../data/repository'
import { useQueryClient } from '@tanstack/react-query'
import { useCan } from '../lib/permissions'
import { usePairedDevice } from '../data/device'
import { signOutToFrontDoor, switchEventSession } from '../lib/eventPass'
import { fetchTenantInfo } from '../lib/session'
import { getMyAdminProfile, updateMyAdminPhone, type AdminProfileInfo } from '../lib/onboarding'
import { formatIndonesianPhoneDisplay } from '../lib/adminIdentity'
import { formatDate } from '../lib/guests'
import { publicInvitationUrl } from '../lib/inviteToken'
import {
  DEFAULT_WA_INVITE_TEMPLATE,
  SAMPLE_WA_PREVIEW_GUEST,
  WA_INVITE_PLACEHOLDERS,
  formatWaGuestName,
  renderWaInviteMessage,
  type WaInviteGuestInput,
} from '../lib/waInvite'
import {
  getQrPrintPreset,
  printQrCard,
  QR_PRINT_PRESETS,
  setQrPrintPreset,
  subscribeQrPrintPreset,
  type QrPrintPreset,
} from '../lib/qrPrint'
import CrewAccessCard from '../components/CrewAccessCard'
import { ThemeSegmentedControl } from '../components/ThemeToggle'
import { ConfirmDialog, Modal, SelectDropdown, useToast } from '../components/ui'

// Panel konfigurasi Album Acara (termasuk kanvas QR & alat cetak kartu meja)
// dimuat malas hanya saat modul Album Acara diaktifkan agar bundel awal tetap ringan.
const AlbumHostSettings = lazy(() => import('../features/album/AlbumHostSettings'))

function AlbumSettingsFallback() {
  return (
    <div
      className="grid grid-cols-1 gap-6 lg:grid-cols-[minmax(0,1.25fr)_minmax(19rem,0.85fr)]"
      role="status"
      aria-label="Menyiapkan pengaturan Album Acara"
      aria-busy="true"
    >
      <div className="space-y-4">
        <div className="skeleton h-20 rounded-xl border border-line" />
        <div className="skeleton h-32 rounded-xl border border-line" />
        <div className="skeleton h-28 rounded-xl border border-line" />
      </div>
      <div className="skeleton h-[24rem] rounded-2xl border border-line" />
    </div>
  )
}

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="card min-w-0 p-4 sm:p-6">
      <h2 className="font-display text-2xl font-semibold">{title}</h2>
      {hint ? <p className="mb-4 mt-1 text-base text-mute">{hint}</p> : <div className="mb-4" />}
      {children}
    </section>
  )
}

function WaTemplateSection({
  eventId,
  eventName,
  savedTemplate,
  waBlastQuota,
  waBlastUsed,
  canManageEvent,
  previewGuest,
}: {
  eventId: string
  eventName: string
  savedTemplate: string | null
  waBlastQuota: number
  waBlastUsed: number
  canManageEvent: boolean
  previewGuest: WaInviteGuestInput | null
}) {
  const toast = useToast()
  const textareaRef = useRef<HTMLTextAreaElement>(null)
  const effectiveSaved = savedTemplate && savedTemplate.trim().length > 0 ? savedTemplate : DEFAULT_WA_INVITE_TEMPLATE
  const [draft, setDraft] = useState(effectiveSaved)
  const [busy, setBusy] = useState(false)
  const [savedFlag, setSavedFlag] = useState(false)

  useEffect(() => {
    setDraft(effectiveSaved)
    setSavedFlag(false)
  }, [eventId, effectiveSaved])

  const dirty = draft !== effectiveSaved
  const isCustom = savedTemplate !== null && savedTemplate.trim().length > 0
  const canReset = !busy && (draft !== DEFAULT_WA_INVITE_TEMPLATE || isCustom)

  const sample = previewGuest ?? SAMPLE_WA_PREVIEW_GUEST
  const sampleLabel = previewGuest ? formatWaGuestName(previewGuest) : `${formatWaGuestName(SAMPLE_WA_PREVIEW_GUEST)} (contoh)`

  const renderedPreview = useMemo(
    () => renderWaInviteMessage(draft, sample, { name: eventName }),
    [draft, sample, eventName],
  )

  const insertPlaceholder = (token: string) => {
    if (!canManageEvent || busy) return
    const el = textareaRef.current
    if (!el) {
      setDraft((prev) => (prev ? `${prev} ${token}` : token))
      setSavedFlag(false)
      return
    }
    const start = el.selectionStart ?? draft.length
    const end = el.selectionEnd ?? draft.length
    const next = `${draft.slice(0, start)}${token}${draft.slice(end)}`
    setDraft(next)
    setSavedFlag(false)
    requestAnimationFrame(() => {
      el.focus()
      const caret = start + token.length
      el.setSelectionRange(caret, caret)
    })
  }

  const handleSave = async () => {
    if (!canManageEvent || busy) return
    setBusy(true)
    const trimmed = draft.trim()
    const payload = trimmed.length === 0 || draft === DEFAULT_WA_INVITE_TEMPLATE ? null : draft
    const res = await updateEvent(eventId, { waInviteTemplate: payload })
    setBusy(false)
    if (res.ok) {
      if (payload === null) setDraft(DEFAULT_WA_INVITE_TEMPLATE)
      setSavedFlag(true)
      toast('Template pesan WhatsApp disimpan')
    } else {
      toast(res.message)
    }
  }

  const handleReset = async () => {
    if (!canManageEvent || busy) return
    if (isCustom) {
      setBusy(true)
      const res = await updateEvent(eventId, { waInviteTemplate: null })
      setBusy(false)
      if (res.ok) {
        setDraft(DEFAULT_WA_INVITE_TEMPLATE)
        setSavedFlag(true)
        toast('Template WhatsApp dikembalikan ke bawaan')
      } else {
        toast(res.message)
      }
      return
    }
    setDraft(DEFAULT_WA_INVITE_TEMPLATE)
    setSavedFlag(false)
    toast('Teks dikembalikan ke template bawaan')
  }

  return (
    <section className="card min-w-0 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <MessageSquareText size={20} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-semibold">Template Pesan WhatsApp</h2>
              <span className="inline-flex items-center rounded-full bg-subtle px-2.5 py-0.5 text-[11px] font-bold text-mute">
                {isCustom ? 'Kustom' : 'Bawaan'}
              </span>
            </div>
            <p className="mt-1 text-sm text-mute">
              Dipakai otomatis saat mengirim undangan lewat tombol WhatsApp di tab <strong className="text-ink">Tamu</strong>.
            </p>
          </div>
        </div>
      </div>

      {waBlastQuota > 0 && (
        <div className="mt-4 flex flex-wrap items-center gap-2 rounded-xl border border-primary-solid/25 bg-primary-bg/60 px-3.5 py-2.5 text-xs font-semibold text-primary-text">
          <span className="inline-block h-2 w-2 shrink-0 rounded-full bg-primary-solid" aria-hidden />
          <span className="tabular-nums">
            Kuota Blast WA: {waBlastUsed} / {waBlastQuota} tamu · Segera aktif saat integrasi gateway tersambung
          </span>
        </div>
      )}

      <div className="mt-4 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
        <div className="min-w-0 space-y-3">
          <div>
            <div className="mb-1.5 flex flex-wrap items-center justify-between gap-2">
              <label className="label !mb-0" htmlFor="wa-invite-template">
                Isi Pesan Undangan
              </label>
              <span className="text-[11px] font-medium text-mute">
                Ketuk variabel untuk menyisipkan
              </span>
            </div>

            <div className="mb-2.5 flex flex-wrap gap-1.5" role="group" aria-label="Sisipkan placeholder WhatsApp">
              {WA_INVITE_PLACEHOLDERS.map((item) => (
                <button
                  key={item.token}
                  type="button"
                  disabled={!canManageEvent || busy}
                  onClick={() => insertPlaceholder(item.token)}
                  title={`Sisipkan ${item.label}`}
                  className="inline-flex min-h-[34px] items-center rounded-lg border border-line bg-subtle px-2.5 font-mono text-xs font-semibold text-ink transition-[background-color,border-color,color,transform] duration-150 hover:border-primary-solid/45 hover:bg-primary-bg hover:text-primary-text active:scale-[0.97] disabled:opacity-50"
                >
                  + {item.token}
                </button>
              ))}
            </div>

            <textarea
              ref={textareaRef}
              id="wa-invite-template"
              rows={9}
              className="field min-h-[210px] resize-y py-3 text-sm leading-relaxed"
              value={draft}
              onChange={(e) => {
                setDraft(e.target.value)
                setSavedFlag(false)
              }}
              disabled={!canManageEvent || busy}
              placeholder={DEFAULT_WA_INVITE_TEMPLATE}
            />
          </div>

          {canManageEvent ? (
            <div className="flex flex-wrap items-center gap-2.5 pt-0.5">
              <button
                type="button"
                className="btn-primary"
                disabled={!dirty || busy}
                onClick={() => void handleSave()}
              >
                {busy ? (
                  <Loader2 size={18} className="animate-spin" aria-hidden />
                ) : (
                  <Check size={18} aria-hidden />
                )}
                {busy ? 'Menyimpan…' : 'Simpan Template'}
              </button>
              <button
                type="button"
                className="btn-soft"
                disabled={!canReset}
                onClick={() => void handleReset()}
              >
                <RotateCcw size={16} aria-hidden /> Reset Bawaan
              </button>
              {dirty ? (
                <span className="rounded-full bg-warn-bg px-3 py-1 text-xs font-bold text-warn-text">
                  Perubahan belum disimpan
                </span>
              ) : savedFlag ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-3 py-1 text-xs font-bold text-primary-text">
                  <Check size={14} aria-hidden /> Tersimpan
                </span>
              ) : null}
            </div>
          ) : (
            <p className="rounded-xl bg-subtle px-3.5 py-2.5 text-sm text-mute">
              Hanya Admin yang dapat mengubah template pesan WhatsApp.
            </p>
          )}
        </div>

        <div className="flex min-w-0 flex-col rounded-2xl border border-line bg-canvas p-4">
          <div className="mb-2.5 flex flex-wrap items-center justify-between gap-2">
            <p className="text-xs font-bold uppercase tracking-[0.14em] text-mute">
              Pratinjau Pesan
            </p>
            <span className="max-w-full truncate rounded-full border border-line bg-surface px-2.5 py-0.5 text-[11px] font-semibold text-ink">
              {sampleLabel}
            </span>
          </div>
          <div className="flex-1 rounded-2xl rounded-tl-sm border border-primary-solid/20 bg-primary-bg/55 px-4 py-3 text-sm leading-relaxed text-ink whitespace-pre-wrap break-words">
            {renderedPreview}
          </div>
          <p className="mt-2.5 text-[11px] leading-relaxed text-mute">
            Tautan <code className="font-mono font-semibold text-ink">[link qr]</code> langsung membuka Kartu QR Hari-H
            dengan tombol unduh cepat untuk tamu.
          </p>
        </div>
      </div>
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

const INVITATION_ALL_KEYS: readonly (keyof InvitationConfig)[] = [
  'coupleNames',
  'eventDate',
  'eventTime',
  'venueName',
  'venueAddress',
  'mapsUrl',
  'dressCode',
  'giftBankInfo',
  'welcomeNote',
]

const EXTRA_INVITATION_FIELDS: readonly {
  key: keyof InvitationConfig
  label: string
  placeholder: string
  multiline?: boolean
  inputType?: 'text' | 'url'
}[] = [
  {
    key: 'venueAddress',
    label: 'Alamat Venue',
    multiline: true,
    placeholder: 'Contoh: Jl. Asia Afrika No. 8, Senayan, Jakarta Pusat',
  },
  {
    key: 'mapsUrl',
    label: 'Link Google Maps',
    inputType: 'url',
    placeholder: 'https://maps.app.goo.gl/...',
  },
  {
    key: 'dressCode',
    label: 'Dress code',
    placeholder: 'Contoh: Batik / Formal Earth Tone',
  },
  {
    key: 'giftBankInfo',
    label: 'Amplop Digital',
    multiline: true,
    placeholder: 'Contoh: Bank BCA · 1234567890 a.n. Shefa & Adel',
  },
  {
    key: 'welcomeNote',
    label: 'Pesan Sambutan',
    multiline: true,
    placeholder: 'Merupakan suatu kehormatan apabila Bapak/Ibu/Saudara/i berkenan hadir…',
  },
]

function normalizeInvitationDraft(draft: InvitationConfig): InvitationConfig {
  const out: InvitationConfig = {}
  for (const key of INVITATION_ALL_KEYS) {
    const val = draft[key]?.trim()
    if (val) out[key] = val
  }
  return out
}

function buildInvitationFormState(
  cfg: InvitationConfig | undefined,
  fallbackName: string,
  fallbackDate: string | null,
): InvitationConfig {
  const next: InvitationConfig = { ...cfg }
  if (!next.coupleNames?.trim() && fallbackName.trim()) {
    next.coupleNames = fallbackName.trim()
  }
  if (!next.eventDate?.trim() && fallbackDate) {
    next.eventDate = formatDate(fallbackDate)
  }
  return next
}

/**
 * Pengaturan acara: identitas acara, kategori tamu (kini data per-acara dengan
 * warna terkurasi), ekspor laporan, dan pemasangan perangkat.
 */
export default function Settings() {
  const queryClient = useQueryClient()
  const event = useEvent()
  const eventId = useEventId()
  const guests = useGuests()
  const tables = useTables()
  const paired = usePairedDevice()
  const toast = useToast()
  const canManageEvent = useCan('manage_event')
  const tenantInfo = useTenantInfo()

  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [type, setType] = useState<EventType>('pernikahan')
  const [busy, setBusy] = useState(false)
  const [inv, setInv] = useState<InvitationConfig>({})
  const [invBusy, setInvBusy] = useState(false)
  const [invSaved, setInvSaved] = useState(false)
  const [invExtraOpen, setInvExtraOpen] = useState(false)
  const [flagBusy, setFlagBusy] = useState(false)
  const [printPreset, setPrintPresetState] = useState<QrPrintPreset>(() => getQrPrintPreset())

  const [unpairOpen, setUnpairOpen] = useState(false)
  const [signOutOpen, setSignOutOpen] = useState(false)
  const [advancedOpen, setAdvancedOpen] = useState(false)

  const categories = useCategories()
  const tiers = useTiers()

  const sampleGuest = useMemo(() => guests.find((g) => Boolean(g.inviteToken)), [guests])
  const printPresetOptions = useMemo(
    () => QR_PRINT_PRESETS.map((p) => ({ value: p.id, label: p.label })),
    [],
  )

  useEffect(() => subscribeQrPrintPreset(setPrintPresetState), [])

  useEffect(() => {
    if (!event) return
    setName(event.name)
    setDate(event.date ?? '')
    setType(event.type)
    setInv(buildInvitationFormState(event.invitationConfig, event.name, event.date))
    setInvSaved(false)
    setInvExtraOpen(false)
  }, [event?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  const invBaseline = useMemo(() => {
    if (!event) return {}
    return normalizeInvitationDraft(buildInvitationFormState(event.invitationConfig, event.name, event.date))
  }, [event])

  const invNormalized = useMemo(() => normalizeInvitationDraft(inv), [inv])
  const extraFilledCount = useMemo(
    () => EXTRA_INVITATION_FIELDS.filter((f) => Boolean(inv[f.key]?.trim())).length,
    [inv],
  )

  if (!event) return null
  const invitationActive = Boolean(event.moduleFlags?.invitation)
  const albumActive = Boolean(event.moduleFlags?.album)
  const invDirty = JSON.stringify(invNormalized) !== JSON.stringify(invBaseline)
  const dirty = name.trim() !== event.name || (date || null) !== (event.date ?? null) || type !== event.type
  const sapaUrl = `/sapa/${encodeURIComponent(event.id)}`

  const save = async () => {
    if (!eventId || busy) return
    setBusy(true)
    const nextName = name.trim() || event.name
    const nextDate = date || null
    const res = await updateEvent(eventId, { name: nextName, date: nextDate, type })
    setBusy(false)
    if (res.ok && !invDirty) {
      setInv(buildInvitationFormState(event.invitationConfig, nextName, nextDate))
    }
    toast(res.ok ? 'Pengaturan acara disimpan' : res.message)
  }

  const toggleInvitationModule = async () => {
    if (!eventId || flagBusy || !canManageEvent) return
    const nextActive = !invitationActive
    setFlagBusy(true)
    const res = await updateEvent(eventId, {
      moduleFlags: {
        ...event.moduleFlags,
        invitation: nextActive,
      },
    })
    setFlagBusy(false)
    toast(
      res.ok
        ? nextActive
          ? 'Kartu Akses QR & Layar Sapa diaktifkan'
          : 'Kartu Akses QR & Layar Sapa dinonaktifkan'
        : res.message,
    )
  }

  const toggleAlbumModule = async () => {
    if (!eventId || flagBusy || !canManageEvent) return
    const nextActive = !albumActive
    setFlagBusy(true)
    const res = await updateEvent(eventId, {
      moduleFlags: {
        ...event.moduleFlags,
        album: nextActive,
      },
    })
    setFlagBusy(false)
    toast(
      res.ok
        ? nextActive
          ? 'Album Acara diaktifkan'
          : 'Album Acara dinonaktifkan'
        : res.message,
    )
  }

  const saveInvitation = async () => {
    if (!eventId || invBusy) return
    setInvBusy(true)
    const payload = normalizeInvitationDraft(inv)
    const res = await updateEvent(eventId, { invitationConfig: payload })
    setInvBusy(false)
    if (res.ok) {
      setInv(buildInvitationFormState(payload, event.name, event.date))
      setInvSaved(true)
      toast('Pengaturan Kartu QR & Layar Sapa disimpan')
    } else {
      toast(res.message)
    }
  }

  const setInvField = (key: keyof InvitationConfig, value: string) => {
    setInvSaved(false)
    setInv((prev) => ({ ...prev, [key]: value }))
  }

  const testPrintQr = async () => {
    if (!sampleGuest) return
    const sampleTable = sampleGuest.tableId ? tables.find((t) => t.id === sampleGuest.tableId)?.name : null
    const couple = inv.coupleNames?.trim() || event.name
    const evDate = inv.eventDate?.trim() || (event.date ? formatDate(event.date) : undefined)
    const venue = inv.venueName?.trim() || undefined
    await printQrCard({
      inviteToken: sampleGuest.inviteToken,
      guestTitle: sampleGuest.title,
      guestName: sampleGuest.name,
      pax:
        sampleGuest.rsvpStatus === 'attending' && sampleGuest.rsvpPax
          ? Math.min(sampleGuest.peopleInvited, sampleGuest.rsvpPax)
          : sampleGuest.peopleInvited,
      tableName: sampleTable,
      coupleNames: couple,
      eventDate: evDate,
      venueName: venue,
      preset: printPreset,
    })
  }

  return (
    <div className="mx-auto h-full max-w-5xl space-y-4 overflow-y-auto pb-6">
      {/* 1. Akses Kru Hari-H — selalu paling atas agar 1-tap siap bagikan ke tablet kru */}
      <CrewAccessCard eventName={event.name} eventCode={event.eventCode} />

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
        </Section>

        <section className="card min-w-0 p-4 sm:p-6">
          {/* Header ringkas: judul, status, dan tombol pratinjau cepat */}
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-2xl font-semibold">Kartu Akses QR &amp; Layar Sapa</h2>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    invitationActive ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
                  }`}
                >
                  {invitationActive ? 'Aktif' : 'Nonaktif'}
                </span>
              </div>
              <p className="mt-1 text-sm text-mute">
                Tampil pada Kartu QR yang diunduh, tautan akses tamu, dan Layar Sapa.
              </p>
            </div>
            {!invitationActive && canManageEvent && (
              <button
                type="button"
                disabled={flagBusy}
                onClick={() => void toggleInvitationModule()}
                className="btn-tint !min-h-[40px] shrink-0 !px-3.5 text-xs font-bold"
              >
                Aktifkan
              </button>
            )}
          </div>

          {invitationActive && (
            <div className="mt-3.5 border-y border-line/80 py-3">
              <div className="flex flex-wrap gap-2">
                {sampleGuest ? (
                  <a
                    href={publicInvitationUrl(sampleGuest.inviteToken)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-soft !min-h-[40px] !px-3 text-xs font-bold"
                  >
                    <Eye size={15} aria-hidden /> Buka Pratinjau Kartu QR
                    <ExternalLink size={13} className="text-mute" aria-hidden />
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled
                    className="btn-soft !min-h-[40px] !px-3 text-xs font-bold"
                    title="Tambahkan minimal 1 tamu terlebih dahulu untuk membuka pratinjau"
                  >
                    <Eye size={15} aria-hidden /> Buka Pratinjau Kartu QR
                  </button>
                )}
                <a
                  href={sapaUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-tint !min-h-[40px] !px-3 text-xs font-bold"
                >
                  <Monitor size={15} aria-hidden /> Buka Layar Sapa
                  <ExternalLink size={13} aria-hidden />
                </a>
              </div>
              {!sampleGuest && (
                <p className="mt-2 text-xs text-mute">
                  Tambahkan minimal 1 tamu di tab <strong className="text-ink">Tamu</strong> untuk melihat pratinjau
                  Kartu QR.
                </p>
              )}
            </div>
          )}

          <form
            className="mt-4 space-y-3.5"
            onSubmit={(e) => {
              e.preventDefault()
              void saveInvitation()
            }}
          >
            <div>
              <label className="label" htmlFor="inv-coupleNames">
                Nama Acara / Mempelai
              </label>
              <input
                id="inv-coupleNames"
                className="field"
                value={inv.coupleNames ?? ''}
                placeholder="Contoh: Shefa & Adel"
                onChange={(e) => setInvField('coupleNames', e.target.value)}
                disabled={!canManageEvent}
              />
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="label" htmlFor="inv-eventDate">
                  Tanggal Acara
                </label>
                <input
                  id="inv-eventDate"
                  className="field"
                  value={inv.eventDate ?? ''}
                  placeholder="Contoh: Sabtu, 24 Mei 2026"
                  onChange={(e) => setInvField('eventDate', e.target.value)}
                  disabled={!canManageEvent}
                />
              </div>
              <div>
                <label className="label" htmlFor="inv-eventTime">
                  Waktu Acara
                </label>
                <input
                  id="inv-eventTime"
                  className="field"
                  value={inv.eventTime ?? ''}
                  placeholder="Contoh: 09.00 – 13.00 WIB"
                  onChange={(e) => setInvField('eventTime', e.target.value)}
                  disabled={!canManageEvent}
                />
              </div>
            </div>

            <div>
              <label className="label" htmlFor="inv-venueName">
                Lokasi / Venue <span className="font-normal text-mute">(opsional)</span>
              </label>
              <input
                id="inv-venueName"
                className="field"
                value={inv.venueName ?? ''}
                placeholder="Contoh: Grand Ballroom Hotel Mulia"
                onChange={(e) => setInvField('venueName', e.target.value)}
                disabled={!canManageEvent}
              />
            </div>

            <div className="rounded-xl border border-line/90 bg-subtle/35">
              <button
                type="button"
                aria-expanded={invExtraOpen}
                onClick={() => setInvExtraOpen((open) => !open)}
                className="flex min-h-[46px] w-full items-center justify-between gap-2 px-3.5 text-left text-sm font-semibold text-ink transition-colors hover:bg-subtle/60"
              >
                <span className="flex items-center gap-2">
                  <span>Detail tambahan (opsional)</span>
                  {extraFilledCount > 0 && !invExtraOpen && (
                    <span className="rounded-full bg-surface px-2 py-0.5 text-[11px] font-bold text-primary-text ring-1 ring-line">
                      {extraFilledCount} terisi
                    </span>
                  )}
                </span>
                {invExtraOpen ? (
                  <ChevronUp size={17} className="shrink-0 text-mute" aria-hidden />
                ) : (
                  <ChevronDown size={17} className="shrink-0 text-mute" aria-hidden />
                )}
              </button>

              {invExtraOpen && (
                <div className="space-y-3 border-t border-line/80 px-3.5 py-3.5">
                  {EXTRA_INVITATION_FIELDS.map((field) => (
                    <div key={field.key}>
                      <label className="label" htmlFor={`inv-${field.key}`}>
                        {field.label} <span className="font-normal text-mute">(opsional)</span>
                      </label>
                      {field.multiline ? (
                        <textarea
                          id={`inv-${field.key}`}
                          className="field min-h-[72px] resize-y py-2"
                          value={inv[field.key] ?? ''}
                          placeholder={field.placeholder}
                          onChange={(e) => setInvField(field.key, e.target.value)}
                          disabled={!canManageEvent}
                        />
                      ) : (
                        <input
                          id={`inv-${field.key}`}
                          type={field.inputType ?? 'text'}
                          className="field"
                          value={inv[field.key] ?? ''}
                          placeholder={field.placeholder}
                          onChange={(e) => setInvField(field.key, e.target.value)}
                          disabled={!canManageEvent}
                        />
                      )}
                    </div>
                  ))}
                </div>
              )}
            </div>

            {canManageEvent && (
              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button type="submit" className="btn-primary" disabled={!invDirty || invBusy}>
                  <Check size={20} aria-hidden /> {invBusy ? 'Menyimpan…' : 'Simpan'}
                </button>
                {invDirty ? (
                  <span className="rounded-full bg-warn-bg px-3 py-1 text-xs font-bold text-warn-text">
                    Perubahan belum disimpan
                  </span>
                ) : invSaved ? (
                  <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-3 py-1 text-xs font-bold text-primary-text">
                    <Check size={14} aria-hidden /> Tersimpan
                  </span>
                ) : null}
              </div>
            )}
          </form>
        </section>
      </div>

      {/* Template Pesan WhatsApp per acara + info kuota blast bila tersedia */}
      <WaTemplateSection
        eventId={event.id}
        eventName={event.name}
        savedTemplate={event.waInviteTemplate}
        waBlastQuota={event.waBlastQuota}
        waBlastUsed={event.waBlastUsed}
        canManageEvent={canManageEvent}
        previewGuest={
          sampleGuest
            ? {
                title: sampleGuest.title,
                name: sampleGuest.name,
                inviteToken: sampleGuest.inviteToken,
                tableName: sampleGuest.tableId
                  ? (tables.find((t) => t.id === sampleGuest.tableId)?.name ?? null)
                  : null,
              }
            : null
        }
      />

      {/* Album Acara: langsung siap pakai secara bawaan */}
      <section className="card min-w-0 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span
              className={`mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-colors duration-150 ${
                albumActive ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
              }`}
            >
              <Camera size={21} aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-2xl font-semibold">Album Acara</h2>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    albumActive ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
                  }`}
                >
                  {albumActive ? 'Siap dipakai' : 'Nonaktif'}
                </span>
              </div>
              <p className="mt-1 text-sm text-mute">
                Ruang foto bersama agar tamu dapat memotret dan mengunggah momen langsung lewat QR meja.
              </p>
            </div>
          </div>

          {!albumActive && canManageEvent && (
            <button
              type="button"
              disabled={flagBusy}
              onClick={() => void toggleAlbumModule()}
              className="btn-primary !min-h-[42px] shrink-0 !px-4 text-sm font-bold"
            >
              Aktifkan Album Acara
            </button>
          )}
        </div>

        {albumActive && (
          <div className="mt-5 border-t border-line pt-5">
            <Suspense fallback={<AlbumSettingsFallback />}>
              <AlbumHostSettings key={event.id} event={event} canManageEvent={canManageEvent} />
            </Suspense>
          </div>
        )}
      </section>

      <Section
        title="Tampilan & Tema"
        hint="Pilih tema terang atau gelap untuk perangkat ini. Tersimpan otomatis di peramban."
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <p className="text-sm text-mute">
            Mode gelap mengurangi silau layar tablet saat resepsi malam atau di ruang redup.
          </p>
          <ThemeSegmentedControl />
        </div>
      </Section>

      <ReportTiles />

      {canManageEvent && <AdminPhoneLoginCard />}

      {/* Pengaturan Lanjutan (terlipat secara bawaan agar layar tetap tenang) */}
      <section className="card min-w-0 overflow-hidden">
        <button
          type="button"
          aria-expanded={advancedOpen}
          aria-controls="settings-advanced-panel"
          onClick={() => setAdvancedOpen((v) => !v)}
          className="flex min-h-[64px] w-full items-center justify-between gap-3 px-4 py-4 text-left transition-colors duration-150 hover:bg-subtle/45 sm:px-6"
        >
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-subtle text-mute">
              <SlidersHorizontal size={18} aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-xl font-semibold text-ink">Pengaturan Lanjutan</h2>
              <p className="mt-0.5 truncate text-xs text-mute">
                Saklar modul, ukuran cetak QR, {categories.length} kategori, {tiers.length} tipe tamu, perangkat &amp; sesi
              </p>
            </div>
          </div>
          <ChevronDown
            size={20}
            aria-hidden
            className={`shrink-0 text-mute transition-transform duration-150 ${advancedOpen ? 'rotate-180 text-primary-text' : ''}`}
          />
        </button>

        {advancedOpen && (
          <div id="settings-advanced-panel" className="space-y-4 border-t border-line bg-canvas/55 p-4 sm:p-6">
            {/* Modul & Cetak QR */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <Section
                title="Modul Acara"
                hint="Aktifkan atau nonaktifkan fitur publik acara ini kapan saja."
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">Kartu Akses QR &amp; Layar Sapa</p>
                      <p className="mt-0.5 text-xs text-mute">Tautan kartu akses /i/:token dan layar sambutan /sapa.</p>
                    </div>
                    {canManageEvent && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={invitationActive}
                        aria-label="Aktifkan Kartu Akses QR dan Layar Sapa"
                        disabled={flagBusy}
                        onClick={() => void toggleInvitationModule()}
                        className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full p-1 transition-[transform,background-color] duration-150 active:scale-[0.97] disabled:opacity-50 ${
                          invitationActive ? 'bg-primary-solid' : 'bg-line'
                        }`}
                      >
                        <span
                          className={`h-6 w-6 rounded-full bg-white shadow-soft transition-transform duration-150 ${
                            invitationActive ? 'translate-x-6' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    )}
                  </div>

                  <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-surface px-3.5 py-3">
                    <div className="min-w-0">
                      <p className="text-sm font-semibold text-ink">Album Acara</p>
                      <p className="mt-0.5 text-xs text-mute">Galeri foto tamu /a/:slug dan layar proyektor /a/:slug/layar.</p>
                    </div>
                    {canManageEvent && (
                      <button
                        type="button"
                        role="switch"
                        aria-checked={albumActive}
                        aria-label="Aktifkan Album Acara"
                        disabled={flagBusy}
                        onClick={() => void toggleAlbumModule()}
                        className={`relative inline-flex h-8 w-14 shrink-0 items-center rounded-full p-1 transition-[transform,background-color] duration-150 active:scale-[0.97] disabled:opacity-50 ${
                          albumActive ? 'bg-primary-solid' : 'bg-line'
                        }`}
                      >
                        <span
                          className={`h-6 w-6 rounded-full bg-white shadow-soft transition-transform duration-150 ${
                            albumActive ? 'translate-x-6' : 'translate-x-0'
                          }`}
                        />
                      </button>
                    )}
                  </div>
                </div>
              </Section>

              <Section
                title="Ukuran Cetak QR"
                hint="Dipakai saat menekan ikon cetak pada baris tamu di tab Tamu (khusus perangkat ini)."
              >
                <div className="flex flex-wrap items-center gap-2">
                  <SelectDropdown<QrPrintPreset>
                    compact
                    ariaLabel="Ukuran cetak QR"
                    value={printPreset}
                    options={printPresetOptions}
                    className="min-w-[12.5rem] flex-1"
                    onChange={(next) => {
                      setPrintPresetState(next)
                      setQrPrintPreset(next)
                    }}
                  />
                  {sampleGuest && (
                    <button
                      type="button"
                      className="btn-soft !min-h-[42px] shrink-0 !px-3.5 text-xs font-bold"
                      onClick={() => void testPrintQr()}
                    >
                      <Printer size={15} aria-hidden /> Tes Cetak
                    </button>
                  )}
                </div>
              </Section>
            </div>

            {/* Kategori & Tipe Tamu */}
            <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
              <CategoryManager />
              <TierManager />
            </div>

            {/* Layanan, Perangkat & Sesi */}
            <Section
              title="Layanan, Perangkat & Sesi"
              hint="Informasi paket instansi serta kontrol pelepasan perangkat dan sesi admin."
            >
              <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
                {tenantInfo && (
                  <dl className="grid grid-cols-2 gap-3 rounded-xl bg-subtle px-4 py-3 text-sm">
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
                      <dd
                        className={`font-bold ${
                          tenantInfo.status === 'active' ? 'text-primary-text' : 'text-absent-text'
                        }`}
                      >
                        {tenantInfo.status === 'active' ? 'Aktif' : 'Ditangguhkan'}
                      </dd>
                    </div>
                  </dl>
                )}

                <div className="space-y-3">
                  <div className="rounded-xl border border-line bg-canvas px-4 py-3">
                    <p className="text-xs font-semibold text-mute">Perangkat terhubung</p>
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
              </div>
            </Section>
          </div>
        )}
      </section>

      {unpairOpen && (
        <ConfirmDialog
          title="Lepas perangkat ini?"
          confirmLabel="Ya, Lepas Perangkat"
          message="Tablet ini akan kembali ke layar Kode Acara dan tidak lagi terhubung otomatis ke acara ini."
          onClose={() => setUnpairOpen(false)}
          onConfirm={() => void switchEventSession(queryClient)}
        />
      )}

      {signOutOpen && (
        <ConfirmDialog
          title="Keluar dari akun?"
          confirmLabel="Ya, Keluar"
          message="Anda perlu masuk kembali dengan email atau nomor HP dan kata sandi untuk mengelola acara."
          onClose={() => setSignOutOpen(false)}
          onConfirm={() => void signOutToFrontDoor(queryClient)}
        />
      )}
    </div>
  )
}

/**
 * Pengaturan Nomor HP Login Admin: memungkinkan admin berbasis email untuk
 * menambahkan/memperbarui nomor WhatsApp sehingga bisa masuk lewat Email ATAU Nomor HP.
 */
function AdminPhoneLoginCard() {
  const toast = useToast()
  const [profile, setProfile] = useState<AdminProfileInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [phoneInput, setPhoneInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void getMyAdminProfile().then((res) => {
      if (cancelled) return
      setProfile(res)
      setPhoneInput(res?.phone ? formatIndonesianPhoneDisplay(res.phone) : '')
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (loading || !profile) return null

  const savedDisplay = profile.phone ? formatIndonesianPhoneDisplay(profile.phone) : ''
  const dirty = phoneInput.trim() !== savedDisplay

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    const res = await updateMyAdminPhone(phoneInput)
    setSaving(false)
    if (!res.ok) {
      setError(res.message ?? 'Gagal menyimpan nomor HP.')
      return
    }
    if (res.profile) {
      setProfile(res.profile)
      setPhoneInput(res.profile.phone ? formatIndonesianPhoneDisplay(res.profile.phone) : '')
    }
    toast(res.profile?.phone ? 'Nomor HP login disimpan' : 'Nomor HP login dihapus')
  }

  return (
    <section className="card min-w-0 p-4 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <Phone size={20} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-2xl font-semibold text-ink">Akun &amp; Login Nomor HP</h2>
            <p className="mt-1 text-sm text-mute">
              Tambahkan nomor HP (WhatsApp) agar Anda bisa masuk dengan Email atau Nomor HP menggunakan kata sandi yang sama.
            </p>
          </div>
        </div>
        {savedDisplay && (
          <span className="inline-flex items-center rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-primary-text">
            {savedDisplay}
          </span>
        )}
      </div>

      {profile.isShadowPinSession ? (
        <p className="mt-4 rounded-xl bg-subtle px-4 py-3 text-sm text-mute">
          Anda sedang masuk lewat sesi PIN Admin. Keluar lalu masuk dengan email atau nomor HP Anda untuk menambahkan atau mengubah nomor HP akun.
        </p>
      ) : (
        <form className="mt-4 space-y-3" onSubmit={(e) => void handleSave(e)}>
          {profile.email && (
            <p className="text-xs text-mute">
              Email terdaftar: <strong className="text-ink">{profile.email}</strong>
            </p>
          )}
          <div className="flex flex-wrap items-end gap-2.5">
            <div className="min-w-[14rem] flex-1">
              <label className="label" htmlFor="admin-login-phone">
                Nomor HP (WhatsApp)
              </label>
              <input
                id="admin-login-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                className="field tabular-nums"
                value={phoneInput}
                onChange={(e) => {
                  setPhoneInput(e.target.value)
                  if (error) setError(null)
                }}
                placeholder="081234567890 atau +6281234567890"
                disabled={saving}
              />
            </div>
            <button
              type="submit"
              disabled={saving || !dirty}
              className="btn-primary !min-h-[52px] shrink-0"
            >
              <Check size={18} aria-hidden /> {saving ? 'Menyimpan…' : 'Simpan Nomor HP'}
            </button>
          </div>
          {error && (
            <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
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
      </div>
    </Modal>
  )
}

/* -------------------------------- Tipe tamu -------------------------------- */

/**
 * Tipe tamu adalah dimensi wajib yang terpisah dari kategori: kategori menjawab
 * "pihak siapa", tipe menjawab "seberapa penting kursinya". Admin mengubah nama,
 * warna, urutan, tipe bawaan, dan penanda prioritasnya di sini.
 */
function TierManager() {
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
    <Section
      title="Tipe Tamu"
      hint="Setiap tamu wajib punya satu tipe. Tipe tampil berdampingan dengan kategori di seluruh layar."
    >
      {canManageEvent && (
        <form
          className="mb-4 space-y-2.5"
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
              className="field"
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Tipe baru, contoh: Keluarga"
              aria-label="Nama tipe tamu baru"
            />
            <button className="btn-primary shrink-0" disabled={!newName.trim()}>
              <Plus size={20} /> Tambah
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
        {tiers.map((t, index) => (
          <li key={t.id} className="flex min-h-[52px] items-center gap-2 rounded-xl border border-line px-3 py-1.5">
            <span className="h-5 w-5 shrink-0 rounded-full border border-black/10" style={{ backgroundColor: t.color }} aria-hidden />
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
              <p className="text-[11px] text-mute tabular-nums">{usage.get(t.id) ?? 0} tamu</p>
            </div>
            {canManageEvent && (
              <>
                <button
                  type="button"
                  aria-label={`Naikkan ${t.name}`}
                  disabled={index === 0}
                  onClick={() => void move(index, -1)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink disabled:opacity-30"
                >
                  <ChevronsUp size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label={`Turunkan ${t.name}`}
                  disabled={index === tiers.length - 1}
                  onClick={() => void move(index, 1)}
                  className="flex h-9 w-9 items-center justify-center rounded-lg text-mute hover:bg-subtle hover:text-ink disabled:opacity-30"
                >
                  <ChevronDown size={16} aria-hidden />
                </button>
                <button
                  type="button"
                  onClick={() => setEditing(t)}
                  className="btn-soft !min-h-[38px] !px-2.5 text-xs"
                  aria-label={`Ubah ${t.name}`}
                >
                  <Pencil size={14} /> Ubah
                </button>
                <button
                  type="button"
                  onClick={() => setDeleting(t)}
                  className="btn-danger !min-h-[38px] !px-2.5 text-xs"
                  aria-label={`Hapus ${t.name}`}
                >
                  <Trash2 size={14} />
                </button>
              </>
            )}
          </li>
        ))}
        {tiers.length === 0 && <li className="text-base text-mute">Belum ada tipe tamu.</li>}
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
    </Section>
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
              <span className="block text-[11px] font-normal text-mute">Terpilih otomatis saat menambah tamu & walk-in.</span>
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
              <span className="block text-[11px] font-normal text-mute">Mendapat sorotan mahkota di denah & daftar tamu.</span>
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
              <select
                id="tier-target"
                className="field"
                value={target}
                onChange={(e) => setTarget(e.target.value)}
                required
              >
                <option value="">Pilih tipe tujuan…</option>
                {others.map((t) => (
                  <option key={t.id} value={t.id}>
                    {t.name}
                  </option>
                ))}
              </select>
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
    const header = ['Gelar', 'Nama', 'Tipe', 'Kategori', 'Meja', 'Kursi', 'Jumlah Undangan', 'Total Hadir', 'Waktu Hadir Pertama', 'Status', 'Walkin', 'Catatan']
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
