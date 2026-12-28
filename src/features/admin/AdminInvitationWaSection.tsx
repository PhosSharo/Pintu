/**
 * Seksi 3 Panel Admin: Undangan & WA
 * - Studio Undangan Digital Interaktif (Live-Canvas Editor 390px + 3 Template + Kuota Media)
 * - Kontrol Aktifkan Modul Undangan, Pratinjau Langsung, & Preset Cetak Kartu QR
 * - Template Pesan WhatsApp (chip placeholder + pratinjau langsung + Kuota Blast WA)
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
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
} from '../../data/repository'
import { optimisticPatch } from '../../data/optimistic'
import { requestResync } from '../../data/refresh'
import { getHostAlbumConfig } from '../album/albumApi'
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
import InvitationStudioEditor from '../invitation/InvitationStudioEditor'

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

  const [flagBusy, setFlagBusy] = useState(false)
  const [albumSlug, setAlbumSlug] = useState<string | null>(null)
  const [printPreset, setPrintPresetState] = useState<QrPrintPreset>(() => getQrPrintPreset())

  const sampleGuest = useMemo(() => guests.find((g) => Boolean(g.inviteToken)), [guests])
  const sampleTableName = useMemo(
    () =>
      sampleGuest?.tableId
        ? (tables.find((t) => t.id === sampleGuest.tableId)?.name ?? null)
        : null,
    [sampleGuest?.tableId, tables],
  )
  const printPresetOptions = useMemo(
    () => QR_PRINT_PRESETS.map((p) => ({ value: p.id, label: p.label })),
    [],
  )

  useEffect(() => subscribeQrPrintPreset(setPrintPresetState), [])

  useEffect(() => {
    if (!event?.id) {
      setAlbumSlug(null)
      return
    }
    let alive = true
    void getHostAlbumConfig(event.id).then((res) => {
      if (!alive) return
      setAlbumSlug(res.ok ? res.data?.slug ?? null : null)
    })
    return () => {
      alive = false
    }
  }, [event?.id])

  if (!event) {
    return (
      <div className="mx-auto max-w-4xl">
        <div className="card p-6 text-center text-sm text-mute">
          Pilih atau buat acara terlebih dahulu di tab <strong className="text-ink">Acara</strong>.
        </div>
      </div>
    )
  }

  const invitationActive = Boolean(event.moduleFlags?.invitation)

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

  const testPrintQr = async () => {
    if (!sampleGuest) return
    const couple = event.invitationConfig.coupleNames?.trim() || event.name
    const evDate =
      event.invitationConfig.eventDate?.trim() || (event.date ? formatDate(event.date) : undefined)
    const venue = event.invitationConfig.venueName?.trim() || undefined
    await printQrCard({
      inviteToken: sampleGuest.inviteToken,
      guestTitle: sampleGuest.title,
      guestName: sampleGuest.name,
      pax:
        sampleGuest.rsvpStatus === 'attending' && sampleGuest.rsvpPax
          ? Math.min(sampleGuest.peopleInvited, sampleGuest.rsvpPax)
          : sampleGuest.peopleInvited,
      tableName: sampleTableName,
      coupleNames: couple,
      eventDate: evDate,
      venueName: venue,
      preset: printPreset,
    })
  }

  return (
    <div className="mx-auto max-w-7xl space-y-5 pb-6">
      {/* 1. Status Modul Undangan Digital, Pratinjau Langsung & Preset Cetak QR */}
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
                <h2 className="font-display text-2xl font-semibold text-ink">
                  Undangan Digital &amp; Kartu QR
                </h2>
                <span
                  className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                    invitationActive ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
                  }`}
                >
                  {invitationActive ? 'Aktif' : 'Nonaktif'}
                </span>
              </div>
              <p className="mt-1 text-sm text-mute">
                Halaman undangan tamu personal (<code className="font-mono text-xs">/i/:token</code>),
                mode Kartu QR cepat (<code className="font-mono text-xs">?qr=1</code>), Ucapan &amp; Doa, serta Layar Sapa TV.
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
                  <Eye size={15} aria-hidden /> Buka Tautan Undangan Tamu
                  <ExternalLink size={13} aria-hidden />
                </a>
              ) : (
                <span className="text-xs text-mute">
                  Tambahkan minimal 1 tamu di tab <strong className="text-ink">Tamu</strong> untuk membuka tautan undangan publik.
                </span>
              )}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <SelectDropdown<QrPrintPreset>
                variant="pill"
                noTruncate
                ariaLabel="Ukuran cetak QR"
                value={printPreset}
                options={printPresetOptions}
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
      </section>

      {/* 2. Live-Canvas Invitation Studio Editor */}
      <InvitationStudioEditor
        event={event}
        albumSlug={albumSlug}
        canEdit={canManageEvent}
        sampleGuest={
          sampleGuest
            ? {
                id: sampleGuest.id,
                title: sampleGuest.title,
                name: sampleGuest.name,
                peopleInvited: sampleGuest.peopleInvited,
                inviteToken: sampleGuest.inviteToken,
                tableName: sampleTableName,
              }
            : null
        }
        onSaved={({ invitationTemplate, invitationConfig }) => {
          optimisticPatch((snap) => ({
            ...snap,
            event: {
              ...snap.event,
              invitationTemplate,
              invitationConfig,
            },
          }))
          requestResync()
        }}
      />

      {/* 3. Template Pesan WhatsApp + Kuota Blast WA */}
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
                tableName: sampleTableName,
              }
            : null
        }
      />
    </div>
  )
}
