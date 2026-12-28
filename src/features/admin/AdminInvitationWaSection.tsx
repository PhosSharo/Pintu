/**
 * Seksi 3 Panel Admin: Undangan & WA
 * - Template Pesan WhatsApp (chip placeholder + pratinjau langsung)
 * - Readout Kuota Blast WA
 * - Pengaturan Kartu Akses QR & Detail Undangan Digital (slot perluasan undangan)
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  ChevronDown,
  ChevronUp,
  ExternalLink,
  Eye,
  Loader2,
  MessageSquareText,
  Printer,
  QrCode,
  RotateCcw,
  Send,
} from 'lucide-react'
import {
  updateEvent,
  useEvent,
  useEventId,
  useGuests,
  useTables,
  type InvitationConfig,
} from '../../data/repository'
import { useCan } from '../../lib/permissions'
import { formatDate } from '../../lib/format'
import { publicInvitationUrl } from '../../lib/inviteToken'
import {
  DEFAULT_WA_INVITE_TEMPLATE,
  SAMPLE_WA_PREVIEW_GUEST,
  WA_INVITE_PLACEHOLDERS,
  formatWaGuestName,
  renderWaInviteMessage,
  type WaInviteGuestInput,
} from '../../lib/waInvite'
import {
  getQrPrintPreset,
  printQrCard,
  QR_PRINT_PRESETS,
  setQrPrintPreset,
  subscribeQrPrintPreset,
  type QrPrintPreset,
} from '../../lib/qrPrint'
import { SelectDropdown, useToast } from '../../components/ui'
import AdminGuestTableSection from './AdminGuestTableSection'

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

function WaTemplateCard({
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
  const effectiveSaved =
    savedTemplate && savedTemplate.trim().length > 0 ? savedTemplate : DEFAULT_WA_INVITE_TEMPLATE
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
  const sampleLabel = previewGuest
    ? formatWaGuestName(previewGuest)
    : `${formatWaGuestName(SAMPLE_WA_PREVIEW_GUEST)} (contoh)`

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

  const quotaPct = waBlastQuota > 0 ? Math.min(100, Math.round((waBlastUsed / waBlastQuota) * 100)) : 0

  return (
    <section className="card min-w-0 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <MessageSquareText size={20} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-semibold text-ink">Template Pesan WhatsApp</h2>
              <span className="inline-flex items-center rounded-full bg-subtle px-2.5 py-0.5 text-[11px] font-bold text-mute">
                {isCustom ? 'Kustom' : 'Bawaan'}
              </span>
            </div>
            <p className="mt-1 text-sm text-mute">
              Dipakai otomatis saat mengirim undangan lewat tombol WhatsApp di tab{' '}
              <strong className="text-ink">Tamu</strong>.
            </p>
          </div>
        </div>
      </div>

      {/* Readout Kuota Blast WA */}
      <div className="mt-4 rounded-2xl border border-line bg-canvas px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Send size={15} className="shrink-0 text-primary-text" aria-hidden />
            <span className="text-xs font-bold text-ink">Kuota Blast WA</span>
          </div>
          {waBlastQuota > 0 ? (
            <span className="rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold tabular-nums text-primary-text">
              {waBlastUsed} / {waBlastQuota} tamu
            </span>
          ) : (
            <span className="rounded-full bg-subtle px-2.5 py-0.5 text-xs font-semibold text-mute">
              Kirim manual 1-ketuk aktif
            </span>
          )}
        </div>
        {waBlastQuota > 0 ? (
          <>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-subtle">
              <div
                className="h-full origin-left rounded-full bg-primary-solid transition-transform duration-200"
                style={{ transform: `scaleX(${quotaPct / 100})` }}
              />
            </div>
            <p className="mt-1.5 text-[11px] text-mute">
              Siap digunakan otomatis saat integrasi gateway WhatsApp Blast diaktifkan untuk acara ini.
            </p>
          </>
        ) : (
          <p className="mt-1 text-xs text-mute">
            Belum ada kuota blast massal yang ditetapkan. Pengiriman undangan 1-ketuk lewat WhatsApp tetap dapat dipakai tanpa batas.
          </p>
        )}
      </div>

      <div className="mt-5 grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.15fr)_minmax(0,0.85fr)]">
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
              rows={8}
              className="field min-h-[196px] resize-y py-3 text-sm leading-relaxed"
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
          <div className="flex-1 whitespace-pre-wrap break-words rounded-2xl rounded-tl-sm border border-primary-solid/20 bg-primary-bg/55 px-4 py-3 text-sm leading-relaxed text-ink">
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

export default function AdminInvitationWaSection() {
  const event = useEvent()
  const eventId = useEventId()
  const guests = useGuests()
  const tables = useTables()
  const toast = useToast()
  const canManageEvent = useCan('manage_event')

  const [inv, setInv] = useState<InvitationConfig>({})
  const [invBusy, setInvBusy] = useState(false)
  const [invSaved, setInvSaved] = useState(false)
  const [invExtraOpen, setInvExtraOpen] = useState(false)
  const [flagBusy, setFlagBusy] = useState(false)
  const [printPreset, setPrintPresetState] = useState<QrPrintPreset>(() => getQrPrintPreset())

  const sampleGuest = useMemo(() => guests.find((g) => Boolean(g.inviteToken)), [guests])
  const printPresetOptions = useMemo(
    () => QR_PRINT_PRESETS.map((p) => ({ value: p.id, label: p.label })),
    [],
  )

  useEffect(() => subscribeQrPrintPreset(setPrintPresetState), [])

  useEffect(() => {
    if (!event) return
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

  if (!event) {
    return (
      <div className="mx-auto max-w-4xl">
        <div className="card p-6 text-center text-sm text-mute">
          Pilih atau buat acara terlebih dahulu di tab <strong className="text-ink">Acara &amp; Kru</strong>.
        </div>
      </div>
    )
  }

  const invitationActive = Boolean(event.moduleFlags?.invitation)
  const invDirty = JSON.stringify(invNormalized) !== JSON.stringify(invBaseline)

  const setInvField = (key: keyof InvitationConfig, value: string) => {
    setInvSaved(false)
    setInv((prev) => ({ ...prev, [key]: value }))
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
          ? 'Undangan Digital & Kartu QR diaktifkan'
          : 'Undangan Digital & Kartu QR dinonaktifkan'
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
      toast('Pengaturan Undangan & Kartu QR disimpan')
    } else {
      toast(res.message)
    }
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
    <div className="mx-auto max-w-5xl space-y-4 pb-6">
      {/* 1. Template Pesan WhatsApp + Kuota Blast WA */}
      <WaTemplateCard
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

      {/* 2. Pengaturan Undangan Digital, Kartu Akses QR & Ukuran Cetak */}
      <section className="card min-w-0 p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span
              className={`mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl transition-colors duration-150 ${
                invitationActive ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
              }`}
            >
              <QrCode size={20} aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-2xl font-semibold text-ink">Undangan Digital &amp; Kartu QR</h2>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    invitationActive ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
                  }`}
                >
                  {invitationActive ? 'Aktif' : 'Nonaktif'}
                </span>
              </div>
              <p className="mt-1 text-sm text-mute">
                Identitas yang tampil pada halaman undangan tamu (<code className="font-mono text-xs">/i/:token</code>), formulir Ucapan &amp; Doa, Kartu QR, serta Layar Sapa TV.
              </p>
            </div>
          </div>

          {canManageEvent && (
            <button
              type="button"
              role="switch"
              aria-checked={invitationActive}
              aria-label="Aktifkan Undangan Digital dan Kartu QR"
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

        {invitationActive && (
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-canvas px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              {sampleGuest ? (
                <a
                  href={publicInvitationUrl(sampleGuest.inviteToken)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-tint !min-h-[40px] !px-3.5 text-xs font-bold"
                >
                  <Eye size={15} aria-hidden /> Buka Pratinjau Undangan &amp; QR
                  <ExternalLink size={13} aria-hidden />
                </a>
              ) : (
                <span className="text-xs text-mute">
                  Tambahkan minimal 1 tamu di tab <strong className="text-ink">Tamu</strong> untuk membuka pratinjau undangan.
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SelectDropdown<QrPrintPreset>
                compact
                ariaLabel="Ukuran cetak QR"
                value={printPreset}
                options={printPresetOptions}
                className="min-w-[11.5rem]"
                onChange={(next) => {
                  setPrintPresetState(next)
                  setQrPrintPreset(next)
                }}
              />
              {sampleGuest && (
                <button
                  type="button"
                  className="btn-soft !min-h-[40px] shrink-0 !px-3 text-xs font-bold"
                  onClick={() => void testPrintQr()}
                >
                  <Printer size={14} aria-hidden /> Tes Cetak QR
                </button>
              )}
            </div>
          </div>
        )}

        <form
          className="mt-4 space-y-3.5"
          onSubmit={(e) => {
            e.preventDefault()
            void saveInvitation()
          }}
        >
          <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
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

            <div>
              <label className="label" htmlFor="inv-eventDate">
                Tanggal Tampilan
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

          <div className="rounded-xl border border-line/90 bg-subtle/35">
            <button
              type="button"
              aria-expanded={invExtraOpen}
              onClick={() => setInvExtraOpen((open) => !open)}
              className="flex min-h-[46px] w-full items-center justify-between gap-2 px-3.5 text-left text-sm font-semibold text-ink transition-colors hover:bg-subtle/60"
            >
              <span className="flex items-center gap-2">
                <span>Detail tambahan undangan (opsional)</span>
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
              <div className="grid grid-cols-1 gap-3 border-t border-line/80 px-3.5 py-3.5 md:grid-cols-2">
                {EXTRA_INVITATION_FIELDS.map((field) => (
                  <div key={field.key} className={field.multiline ? 'md:col-span-2' : ''}>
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
                <Check size={19} aria-hidden /> {invBusy ? 'Menyimpan…' : 'Simpan Pengaturan Undangan'}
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
      {/* 3. Tabel Tamu Bergaya Spreadsheet Notion & Ekspor Excel/CSV */}
      <AdminGuestTableSection />
    </div>
  )
}
