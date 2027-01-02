/**
 * Seksi Panel Admin: Undangan & WA
 * - Kontrol Aktifkan Modul Undangan, Tautan Tamu, & Preset Cetak Kartu QR
 * - Template Pesan WhatsApp (chip placeholder + pratinjau langsung + Kuota Blast WA)
 * (Editor desain dipisahkan ke tab penuh layar `NERO Studio`.)
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertCircle,
  ArrowLeft,
  Check,
  CheckCheck,
  Clock3,
  Copy,
  ExternalLink,
  Eye,
  ImagePlus,
  Loader2,
  MessageSquareText,
  Palette,
  Printer,
  QrCode,
  RotateCcw,
  Send,
  X,
} from 'lucide-react'
import {
  markWaSent,
  unmarkWaSent,
  updateEvent,
  useEvent,
  useEventId,
  useGuests,
  useTables,
  type Guest,
} from '../../data/repository'
import type { InvitationConfig } from '../../data/types'
import { useCan } from '../../lib/permissions'
import { fullName } from '../../lib/guests'
import { resolveWaHandoffGuests } from '../../lib/notionTableRows'
import {
  buildGuestInvitationUrl,
  resolveDisplayRootDomain,
  resolveEventVanitySlug,
} from '../../lib/invitationUrl'
import { resolveLiveEventDisplay, resolveWaShareThumbnail } from '../invitation/schema'
import { compressWaThumbnail, uploadStudioMedia } from '../../lib/mediaStorage'
import { formatInvitationOgTitle } from '../../lib/waOgCrawler'
import {
  DEFAULT_WA_INVITE_TEMPLATE,
  SAMPLE_WA_PREVIEW_GUEST,
  WA_INVITE_PLACEHOLDERS,
  buildWhatsAppInviteUrl,
  formatWaGuestName,
  isWaInviteSent,
  normalizeIndonesianPhone,
  renderWaInviteMessage,
  resolveWaStatusDisplay,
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
import {
  confirmPendingWa,
  dismissPendingWa,
  handleManualWaClickTransition,
  isManualWaSent,
  reconcilePendingWa,
  type PendingWaConfirm,
} from '../../lib/waManualConfirm'
import { SelectDropdown, useToast } from '../../components/ui'
import WaReturnConfirmBar from '../../components/WaReturnConfirmBar'
import { resolveEventEntitlements, resolveEventPackagePreset } from '../../lib/entitlements'
import AdminModuleUpgradeCard from './AdminModuleUpgradeCard'

function formatApproxKb(bytes: number): string {
  const kb = Math.max(1, Math.round(bytes / 1024))
  return `~${kb} KB`
}

function WaShareThumbnailCard({
  eventId,
  invitationConfig,
  invitationTemplate,
  welcomeBackdropUrls,
  canManageEvent,
}: {
  eventId: string
  invitationConfig: InvitationConfig
  invitationTemplate: string
  welcomeBackdropUrls: string[]
  canManageEvent: boolean
}) {
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [busy, setBusy] = useState(false)
  const [uploadedBytes, setUploadedBytes] = useState<number | null>(null)
  const [imgFailed, setImgFailed] = useState(false)

  const pageOrigin = typeof window !== 'undefined' ? window.location.origin : ''
  const resolved = useMemo(
    () =>
      resolveWaShareThumbnail(invitationConfig, {
        origin: pageOrigin,
        templateId: invitationTemplate,
        welcomeBackdropUrls,
      }),
    [invitationConfig, invitationTemplate, pageOrigin, welcomeBackdropUrls],
  )

  const isCustom = resolved.source === 'custom'
  const previewSrc = resolved.absoluteUrl || resolved.url
  const persistedBytes =
    typeof invitationConfig.waShareThumbnailBytes === 'number' &&
    Number.isFinite(invitationConfig.waShareThumbnailBytes) &&
    invitationConfig.waShareThumbnailBytes > 0
      ? invitationConfig.waShareThumbnailBytes
      : null
  const customBytes = isCustom ? (uploadedBytes ?? persistedBytes) : null

  useEffect(() => {
    setImgFailed(false)
  }, [previewSrc])

  const handleUpload = async (file: File | undefined) => {
    if (!file || !canManageEvent || busy) return
    const mime = (file.type || '').toLowerCase()
    const validMime = ['image/jpeg', 'image/jpg', 'image/png', 'image/webp'].includes(mime)
    const validExt = /\.(jpe?g|png|webp)$/i.test(file.name)
    if (!validMime && !validExt) {
      toast('Unggah berkas JPG, PNG, atau WebP.')
      return
    }
    setBusy(true)
    try {
      const blob = await compressWaThumbnail(file)
      const jpeg = new File([blob], `wa-thumbnail-${Date.now()}.jpg`, { type: 'image/jpeg' })
      const uploaded = await uploadStudioMedia({
        eventId,
        purpose: 'invitation_cover',
        file: jpeg,
        skipClientCompression: true,
      })
      const res = await updateEvent(eventId, {
        invitationConfig: {
          ...invitationConfig,
          waShareThumbnailUrl: uploaded.publicUrl,
          waShareThumbnailBytes: blob.size,
        },
      })
      if (!res.ok) {
        toast(res.message)
        return
      }
      setUploadedBytes(blob.size)
      toast(`Thumbnail pratinjau WhatsApp disimpan (${formatApproxKb(blob.size)})`)
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengunggah thumbnail WhatsApp.')
    } finally {
      setBusy(false)
      if (fileRef.current) fileRef.current.value = ''
    }
  }

  const handleUseDefault = async () => {
    if (!canManageEvent || busy || !isCustom) return
    setBusy(true)
    const res = await updateEvent(eventId, {
      invitationConfig: {
        ...invitationConfig,
        waShareThumbnailUrl: '',
        waShareThumbnailBytes: undefined,
      },
    })
    setBusy(false)
    if (res.ok) {
      setUploadedBytes(null)
      toast('Thumbnail dikembalikan ke sampul potret undangan')
    } else {
      toast(res.message)
    }
  }

  return (
    <div className="mt-4">
      <div className="rounded-2xl border border-line bg-canvas p-3.5">
        <div className="flex items-start gap-3.5">
          <div className="relative aspect-[3/4] w-[72px] shrink-0 overflow-hidden rounded-xl border border-line bg-subtle shadow-soft">
            {previewSrc && !imgFailed ? (
              <img
                src={previewSrc}
                alt="Pratinjau thumbnail tautan WhatsApp"
                onError={() => setImgFailed(true)}
                className="h-full w-full object-cover object-[center_22%]"
              />
            ) : (
              <div className="flex h-full w-full items-center justify-center text-mute">
                <ImagePlus size={18} aria-hidden />
              </div>
            )}
            {busy ? (
              <div className="absolute inset-0 flex items-center justify-center bg-canvas/75 text-ink">
                <Loader2 size={16} className="animate-spin" aria-hidden />
              </div>
            ) : null}
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-xs font-bold text-ink">Thumbnail Preview Link WhatsApp</p>
              <span
                className={`inline-flex max-w-full items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold tabular-nums ${
                  isCustom ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-mute'
                }`}
              >
                {isCustom
                  ? `Thumbnail Kustom${customBytes ? ` · ${formatApproxKb(customBytes)}` : ''}`
                  : 'Default Cover Undangan (Potret)'}
              </span>
            </div>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-mute">
              Otomatis dikompres ringan (&lt; 220 KB) agar preview WhatsApp cepat muncul.
            </p>
            {canManageEvent ? (
              <div className="mt-2.5 flex flex-wrap items-center gap-2">
                <input
                  ref={fileRef}
                  type="file"
                  accept="image/jpeg,image/png,image/webp"
                  className="sr-only"
                  onChange={(e) => void handleUpload(e.target.files?.[0])}
                />
                <button
                  type="button"
                  className="btn-soft !min-h-[36px] !px-3 text-xs font-bold"
                  disabled={busy}
                  onClick={() => fileRef.current?.click()}
                >
                  {busy ? (
                    <Loader2 size={14} className="animate-spin" aria-hidden />
                  ) : (
                    <ImagePlus size={14} aria-hidden />
                  )}
                  {busy ? 'Mengompres & Mengunggah…' : 'Unggah Thumbnail'}
                </button>
                {isCustom ? (
                  <button
                    type="button"
                    className="btn-ghost !min-h-[36px] !px-2.5 text-xs font-semibold"
                    disabled={busy}
                    onClick={() => void handleUseDefault()}
                  >
                    Pakai Default
                  </button>
                ) : null}
              </div>
            ) : (
              <p className="mt-2 text-[11px] text-mute">Hanya Admin yang dapat mengganti thumbnail.</p>
            )}
          </div>
        </div>
      </div>
    </div>
  )
}

function WaTemplateCard({
  eventId,
  eventName,
  eventDate,
  eventSlug,
  savedTemplate,
  invitationConfig,
  invitationTemplate,
  welcomeBackdropUrls,
  waBlastQuota,
  waBlastUsed,
  canManageEvent,
  previewGuest,
}: {
  eventId: string
  eventName: string
  eventDate: string | null
  eventSlug: string | null
  savedTemplate: string | null
  invitationConfig: InvitationConfig
  invitationTemplate: string
  welcomeBackdropUrls: string[]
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
    () => renderWaInviteMessage(draft, sample, { name: eventName, slug: eventSlug }),
    [draft, sample, eventName, eventSlug],
  )

  const pageOrigin = typeof window !== 'undefined' ? window.location.origin : ''
  const shareThumb = useMemo(
    () =>
      resolveWaShareThumbnail(invitationConfig, {
        origin: pageOrigin,
        templateId: invitationTemplate,
        welcomeBackdropUrls,
      }),
    [invitationConfig, invitationTemplate, pageOrigin, welcomeBackdropUrls],
  )
  const livePreview = useMemo(
    () => resolveLiveEventDisplay({ eventName, eventDate, invitationConfig }),
    [eventDate, eventName, invitationConfig],
  )
  const ogTitle = formatInvitationOgTitle(livePreview.coupleNames || eventName)
  const ogSubtitle =
    [
      previewGuest ? `Undangan untuk ${formatWaGuestName(previewGuest)}` : null,
      [livePreview.eventDateLabel, livePreview.venueName].filter(Boolean).join(' · ') || null,
    ]
      .filter(Boolean)
      .join(' — ') || 'Undangan digital personal'
  const previewLink = buildGuestInvitationUrl({
    token: sample.inviteToken ?? 'pratinjau',
    eventSlug,
    guestName: sample.name,
    origin: pageOrigin,
  })
  const displayRootDomain = resolveDisplayRootDomain(pageOrigin)
  let previewHost = displayRootDomain
  try {
    const parsedUrl = new URL(previewLink, pageOrigin || `https://${displayRootDomain}`)
    const compactPath = eventSlug && !parsedUrl.host.startsWith(`${eventSlug}.`)
      ? `/${eventSlug}`
      : ''
    previewHost = `${parsedUrl.host}${compactPath}`
  } catch {
    /* domain cadangan */
  }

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

      <WaShareThumbnailCard
        eventId={eventId}
        invitationConfig={invitationConfig}
        invitationTemplate={invitationTemplate}
        welcomeBackdropUrls={welcomeBackdropUrls}
        canManageEvent={canManageEvent}
      />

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
          <div className="flex-1 space-y-2.5 break-words rounded-2xl rounded-tl-sm border border-primary-solid/20 bg-primary-bg/55 px-3 py-3 text-sm leading-relaxed text-ink">
            <div className="overflow-hidden rounded-xl border border-line bg-surface shadow-soft">
              <div className="aspect-[16/10] w-full overflow-hidden bg-subtle sm:max-h-44">
                {shareThumb.url ? (
                  <img
                    src={shareThumb.absoluteUrl || shareThumb.url}
                    alt={`Pratinjau tautan ${ogTitle}`}
                    className="h-full w-full object-cover object-[center_22%]"
                  />
                ) : null}
              </div>
              <div className="border-t border-line/70 px-3 py-2.5">
                <p className="truncate text-[13px] font-bold leading-snug text-ink">{ogTitle}</p>
                <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-snug text-mute">
                  {ogSubtitle}
                </p>
                <p className="mt-1 truncate text-[11px] font-medium text-mute">{previewHost}</p>
              </div>
            </div>
            <div className="whitespace-pre-wrap px-1">{renderedPreview}</div>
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

function WaSelectedDispatchCard({
  selectedGuests,
  tableNameById,
  eventName,
  eventSlug,
  waInviteTemplate,
  invitationActive,
  waBlastQuota,
  waBlastUsed,
  onRemoveGuest,
  onClearSelection,
  onOpenGuestTable,
}: {
  selectedGuests: readonly Guest[]
  tableNameById: ReadonlyMap<string, string>
  eventName: string
  eventSlug: string | null
  waInviteTemplate: string | null
  invitationActive: boolean
  waBlastQuota: number
  waBlastUsed: number
  onRemoveGuest?: (guestId: string) => void
  onClearSelection?: () => void
  onOpenGuestTable?: () => void
}) {
  const toast = useToast()
  const [filter, setFilter] = useState<'all' | 'unsent' | 'sent'>('all')
  const [copiedId, setCopiedId] = useState<string | null>(null)
  const [pendingWaConfirm, setPendingWaConfirm] = useState<PendingWaConfirm | null>(null)
  const [waConfirmBusy, setWaConfirmBusy] = useState(false)
  const copyTimerRef = useRef<number | null>(null)

  useEffect(() => {
    return () => {
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
    }
  }, [])

  useEffect(() => {
    setPendingWaConfirm((prev) => reconcilePendingWa(prev, selectedGuests))
  }, [selectedGuests])

  const stats = useMemo(() => {
    let sent = 0
    let unsent = 0
    let withPhone = 0
    for (const g of selectedGuests) {
      if (isWaInviteSent(g)) sent += 1
      else unsent += 1
      if (normalizeIndonesianPhone(g.phoneWa)) withPhone += 1
    }
    return { sent, unsent, withPhone }
  }, [selectedGuests])

  const filteredGuests = useMemo(() => {
    if (filter === 'unsent') return selectedGuests.filter((g) => !isWaInviteSent(g))
    if (filter === 'sent') return selectedGuests.filter((g) => isWaInviteSent(g))
    return selectedGuests
  }, [selectedGuests, filter])

  const nextUnsentGuest = useMemo(
    () => selectedGuests.find((g) => !isWaInviteSent(g)) ?? null,
    [selectedGuests],
  )

  const buildGuestPayload = (g: Guest) => {
    const tableName = g.tableId ? (tableNameById.get(g.tableId) ?? null) : null
    const message = renderWaInviteMessage(
      waInviteTemplate,
      {
        title: g.title,
        name: g.name,
        inviteToken: g.inviteToken,
        tableName,
        sessionScope: g.sessionScope,
      },
      { name: eventName, slug: eventSlug },
    )
    const waLink = buildWhatsAppInviteUrl(g.phoneWa, message)
    return { message, waLink }
  }

  const handleManualSendClick = (g: Guest, hasValidPhone: boolean) => {
    setPendingWaConfirm((prev) =>
      handleManualWaClickTransition(prev, {
        id: g.id,
        name: fullName(g),
        waInviteStatus: g.waInviteStatus,
        waSentAt: g.waSentAt,
      }),
    )
    if (!hasValidPhone) {
      toast(`Membuka WhatsApp untuk ${fullName(g)} — pilih kontak tujuan`)
      return
    }
    if (!invitationActive) {
      toast(`Membuka WhatsApp untuk ${fullName(g)} — pastikan Undangan Digital aktif`)
    }
  }

  const confirmWaSentForGuest = async (guestId: string, guestName: string) => {
    if (waConfirmBusy) return
    setWaConfirmBusy(true)
    const { nextPending, guestIdToMark } = confirmPendingWa(pendingWaConfirm, guestId)
    const res = guestIdToMark ? await markWaSent(guestIdToMark) : { ok: true as const }
    setWaConfirmBusy(false)
    if (res.ok) {
      setPendingWaConfirm(nextPending)
      toast(`Undangan WA ${guestName} ditandai terkirim`)
    } else {
      toast(res.message)
    }
  }

  const undoWaSentForGuest = async (guestId: string, guestName: string) => {
    if (waConfirmBusy) return
    setWaConfirmBusy(true)
    const res = await unmarkWaSent(guestId)
    setWaConfirmBusy(false)
    if (res.ok) {
      setPendingWaConfirm((prev) => dismissPendingWa(prev, guestId))
      toast(`Status WA ${guestName} dibatalkan`)
    } else {
      toast(res.message)
    }
  }

  const handleCopyMessage = async (g: Guest, message: string) => {
    let ok = false
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(message)
        ok = true
      }
    } catch {
      /* fallback di bawah */
    }
    if (!ok) {
      try {
        const el = document.createElement('textarea')
        el.value = message
        el.setAttribute('readonly', '')
        el.style.position = 'fixed'
        el.style.opacity = '0'
        document.body.appendChild(el)
        el.select()
        ok = document.execCommand('copy')
        el.remove()
      } catch {
        ok = false
      }
    }
    if (ok) {
      setCopiedId(g.id)
      if (copyTimerRef.current !== null) window.clearTimeout(copyTimerRef.current)
      copyTimerRef.current = window.setTimeout(() => setCopiedId(null), 1500)
      toast(`Pesan undangan ${fullName(g)} disalin`)
    }
  }

  const remainingQuota = Math.max(0, waBlastQuota - waBlastUsed)
  const nextUnsentPayload = nextUnsentGuest ? buildGuestPayload(nextUnsentGuest) : null

  return (
    <section
      aria-label="Antrean kirim undangan WhatsApp dari Daftar Tamu"
      className="card min-w-0 space-y-4 border-primary-solid/35 p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <Send size={20} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-semibold text-ink">
                Kirim Undangan Terpilih
              </h2>
              <span className="rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold tabular-nums text-primary-text">
                {selectedGuests.length} tamu dari Daftar Tamu
              </span>
            </div>
            <p className="mt-1 text-sm tabular-nums text-mute">
              {stats.unsent} belum dikirim · {stats.sent} terkirim · {stats.withPhone} memiliki nomor HP valid.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {nextUnsentGuest && nextUnsentPayload && (
            <a
              href={nextUnsentPayload.waLink.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={() =>
                handleManualSendClick(nextUnsentGuest, Boolean(nextUnsentPayload.waLink.phone))
              }
              className="btn-primary !min-h-[40px] !px-3.5 text-xs font-bold"
            >
              <Send size={14} aria-hidden />
              <span>Kirim WA Berikutnya ({stats.unsent})</span>
            </a>
          )}
          {onOpenGuestTable && (
            <button
              type="button"
              onClick={onOpenGuestTable}
              className="btn-soft !min-h-[40px] !px-3 text-xs font-bold"
            >
              <ArrowLeft size={14} aria-hidden />
              <span>Ubah Pilihan</span>
            </button>
          )}
          {onClearSelection && (
            <button
              type="button"
              onClick={onClearSelection}
              className="btn-ghost !min-h-[40px] !px-2.5 text-xs font-semibold"
            >
              <X size={14} aria-hidden />
              <span>Tutup</span>
            </button>
          )}
        </div>
      </div>

      {/* Ringkasan mode pengiriman: Manual 1-Ketuk & Kesiapan Smart WA Blast */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-line bg-canvas px-3.5 py-2.5">
        <div
          role="group"
          aria-label="Filter antrean tamu terpilih"
          className="inline-flex flex-wrap items-center gap-1"
        >
          {(
            [
              { id: 'all', label: `Semua (${selectedGuests.length})` },
              { id: 'unsent', label: `Belum Dikirim (${stats.unsent})` },
              { id: 'sent', label: `Terkirim (${stats.sent})` },
            ] as const
          ).map((item) => {
            const active = filter === item.id
            return (
              <button
                key={item.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(item.id)}
                className={`inline-flex min-h-[32px] items-center rounded-lg px-2.5 text-xs font-bold tabular-nums transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                  active
                    ? 'bg-primary-bg text-primary-text'
                    : 'text-mute hover:bg-subtle hover:text-ink'
                }`}
              >
                {item.label}
              </button>
            )
          })}
        </div>

        <p className="text-xs tabular-nums text-mute">
          {waBlastQuota > 0 ? (
            <>
              <strong className="text-ink">Kuota WA Blast:</strong> sisa {remainingQuota} /{' '}
              {waBlastQuota} · {stats.withPhone} siap kirim saat gateway aktif
            </>
          ) : (
            <>Kirim manual 1-ketuk memakai template pesan acara di bawah</>
          )}
        </p>
      </div>

      {/* Daftar Tamu Terpilih Siap Kirim */}
      {filteredGuests.length === 0 ? (
        <div className="rounded-xl border border-dashed border-line bg-canvas px-4 py-6 text-center text-xs text-mute">
          {filter === 'unsent'
            ? 'Semua tamu terpilih sudah ditandai terkirim WA.'
            : 'Belum ada tamu terpilih yang berstatus terkirim.'}
        </div>
      ) : (
        <div className="max-h-[22rem] divide-y divide-line overflow-y-auto rounded-xl border border-line bg-surface [overscroll-behavior:contain]">
          {filteredGuests.map((g) => {
            const { message, waLink } = buildGuestPayload(g)
            const hasValidPhone = Boolean(waLink.phone)
            const wa = resolveWaStatusDisplay({
              waInviteStatus: g.waInviteStatus,
              waSentAt: g.waSentAt,
            })
            const isCopied = copiedId === g.id
            const isPendingWaThisGuest = !wa.isSent && pendingWaConfirm?.guestId === g.id
            const canUndoManualWa = isManualWaSent(g)

            return (
              <div
                key={g.id}
                className="flex flex-wrap items-center justify-between gap-2.5 px-3.5 py-2.5 transition-colors hover:bg-subtle/35 sm:flex-nowrap"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex min-w-0 items-center gap-2">
                    <p className="truncate text-sm font-semibold text-ink">{fullName(g)}</p>
                    {g.tier && (
                      <span
                        className={`shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold ${
                          g.tierIsPriority ? 'bg-vip-bg text-vip-text' : 'bg-subtle text-mute'
                        }`}
                      >
                        {g.tier}
                      </span>
                    )}
                    {g.category && (
                      <span className="hidden truncate text-xs text-mute sm:inline">
                        · {g.category}
                      </span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate text-xs tabular-nums text-mute">
                    {hasValidPhone ? g.phoneWa : 'Tanpa No HP — pilih kontak di WhatsApp'}
                  </p>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  {/* Status WA live atau pil konfirmasi cepat */}
                  {isPendingWaThisGuest ? (
                    <button
                      type="button"
                      disabled={waConfirmBusy}
                      onClick={() => void confirmWaSentForGuest(g.id, fullName(g))}
                      title="Ketuk untuk menandai undangan WA sudah terkirim"
                      className="inline-flex items-center gap-1 rounded-full border border-primary-solid/45 bg-primary-bg/75 px-2.5 py-0.5 text-[11px] font-semibold text-primary-text transition-[background-color,border-color,transform] duration-150 hover:bg-primary-bg active:scale-[0.97] disabled:opacity-50"
                    >
                      <Check size={11} strokeWidth={2.4} aria-hidden />
                      <span>Konfirmasi WA?</span>
                    </button>
                  ) : (
                    <span
                      title={wa.shortTitle}
                      className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-semibold tabular-nums ${
                        wa.tone === 'sent' || wa.tone === 'read'
                          ? 'bg-primary-bg text-primary-text'
                          : wa.tone === 'failed'
                            ? 'bg-absent-bg text-absent-text'
                            : 'bg-subtle text-mute'
                      }`}
                    >
                      {wa.kind === 'read' || wa.kind === 'delivered' ? (
                        <CheckCheck size={12} aria-hidden />
                      ) : wa.isSent ? (
                        <Check size={12} aria-hidden />
                      ) : wa.kind === 'failed' ? (
                        <AlertCircle size={12} aria-hidden />
                      ) : wa.kind === 'queued' ? (
                        <Clock3 size={12} aria-hidden />
                      ) : null}
                      <span>
                        {wa.kind === 'unsent' ? 'Belum' : wa.label}
                        {wa.timestampLabel ? ` · ${wa.timestampLabel}` : ''}
                      </span>
                    </span>
                  )}

                  {canUndoManualWa && (
                    <button
                      type="button"
                      disabled={waConfirmBusy}
                      onClick={() => void undoWaSentForGuest(g.id, fullName(g))}
                      title="Batalkan status terkirim WA manual"
                      aria-label={`Batalkan status WA untuk ${fullName(g)}`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.96] disabled:opacity-50"
                    >
                      <RotateCcw size={13} aria-hidden />
                    </button>
                  )}

                  <button
                    type="button"
                    onClick={() => void handleCopyMessage(g, message)}
                    title={isCopied ? 'Pesan tersalin' : 'Salin isi pesan undangan'}
                    aria-label={`Salin pesan untuk ${fullName(g)}`}
                    className={`inline-flex h-8 w-8 items-center justify-center rounded-lg border transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.96] ${
                      isCopied
                        ? 'border-primary-solid/40 bg-primary-bg text-primary-text'
                        : 'border-line bg-surface text-mute hover:bg-subtle hover:text-ink'
                    }`}
                  >
                    {isCopied ? <Check size={14} aria-hidden /> : <Copy size={14} aria-hidden />}
                  </button>

                  <a
                    href={waLink.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => handleManualSendClick(g, hasValidPhone)}
                    className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-3 text-xs font-bold transition-[background-color,filter,transform] duration-150 active:scale-[0.97] ${
                      wa.isSent
                        ? 'border border-line bg-surface text-ink hover:bg-subtle'
                        : 'bg-primary-solid text-white hover:brightness-95'
                    }`}
                  >
                    <Send size={12} aria-hidden />
                    <span>{wa.isSent ? 'Kirim Ulang' : 'Kirim WA'}</span>
                  </a>

                  {onRemoveGuest && (
                    <button
                      type="button"
                      onClick={() => onRemoveGuest(g.id)}
                      title="Keluarkan dari daftar kirim"
                      aria-label={`Keluarkan ${fullName(g)} dari daftar kirim`}
                      className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-mute transition-colors hover:bg-subtle hover:text-ink"
                    >
                      <X size={14} aria-hidden />
                    </button>
                  )}
                </div>
              </div>
            )
          })}
        </div>
      )}

      <WaReturnConfirmBar
        pending={pendingWaConfirm}
        busy={waConfirmBusy}
        onConfirm={(id, name) => void confirmWaSentForGuest(id, name)}
        onDismiss={() => setPendingWaConfirm((prev) => dismissPendingWa(prev))}
      />
    </section>
  )
}

export interface AdminInvitationWaSectionProps {
  onOpenStudio?: () => void
  /** ID tamu yang dikirim dari aksi massal `Daftar Tamu -> Kirim Undangan (N)`. */
  preselectedGuestIds?: readonly string[]
  onClearPreselectedGuests?: () => void
  onRemovePreselectedGuest?: (guestId: string) => void
  onOpenGuestTable?: () => void
}

export default function AdminInvitationWaSection({
  onOpenStudio,
  preselectedGuestIds = [],
  onClearPreselectedGuests,
  onRemovePreselectedGuest,
  onOpenGuestTable,
}: AdminInvitationWaSectionProps) {
  const event = useEvent()
  const eventId = useEventId()
  const guests = useGuests()
  const tables = useTables()
  const toast = useToast()
  const canManageEvent = useCan('manage_event')

  const [flagBusy, setFlagBusy] = useState(false)
  const [printPreset, setPrintPresetState] = useState<QrPrintPreset>(() => getQrPrintPreset())

  const eventVanitySlug = useMemo(() => resolveEventVanitySlug(event), [event])
  const tableNameById = useMemo(() => new Map(tables.map((t) => [t.id, t.name])), [tables])
  const preselectedGuests = useMemo(
    () => resolveWaHandoffGuests(guests, preselectedGuestIds),
    [guests, preselectedGuestIds],
  )
  const sampleGuest = useMemo(
    () => preselectedGuests.find((g) => Boolean(g.inviteToken)) ?? guests.find((g) => Boolean(g.inviteToken)),
    [preselectedGuests, guests],
  )
  const sampleTableName = useMemo(
    () =>
      sampleGuest?.tableId
        ? (tableNameById.get(sampleGuest.tableId) ?? null)
        : null,
    [sampleGuest?.tableId, tableNameById],
  )
  const printPresetOptions = useMemo(
    () => QR_PRINT_PRESETS.map((p) => ({ value: p.id, label: p.label })),
    [],
  )

  useEffect(() => subscribeQrPrintPreset(setPrintPresetState), [])

  if (!event) {
    return (
      <div className="mx-auto max-w-4xl">
        <div className="card p-6 text-center text-sm text-mute">
          Pilih atau buat acara terlebih dahulu di tab <strong className="text-ink">Acara</strong>.
        </div>
      </div>
    )
  }

  const entitlements = resolveEventEntitlements(event)
  const packagePreset = resolveEventPackagePreset(event)
  const invitationActive = entitlements.invitation && Boolean(event.moduleFlags?.invitation)

  if (!entitlements.invitation) {
    return (
      <div className="mx-auto max-w-4xl pb-6">
        <AdminModuleUpgradeCard
          moduleName="Undangan Digital & WhatsApp"
          description="Kirim undangan digital personal dengan nama tamu otomatis, template pesan WhatsApp, pratinjau tautan, RSVP online, dan buku ucapan."
          unlockRequirement="Tersedia di paket Invitation Lite, Signature, Exclusive, Full Suite, atau add-on Digital Invitation."
          currentPreset={packagePreset}
        />
      </div>
    )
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

  const testPrintQr = async () => {
    if (!sampleGuest) return
    const live = resolveLiveEventDisplay({
      eventName: event.name,
      eventDate: event.date,
      invitationConfig: event.invitationConfig,
    })
    await printQrCard({
      inviteToken: sampleGuest.inviteToken,
      eventSlug: eventVanitySlug,
      guestTitle: sampleGuest.title,
      guestName: sampleGuest.name,
      pax:
        sampleGuest.rsvpStatus === 'attending' && sampleGuest.rsvpPax
          ? Math.min(sampleGuest.peopleInvited, sampleGuest.rsvpPax)
          : sampleGuest.peopleInvited,
      tableName: sampleTableName,
      coupleNames: live.coupleNames || event.name,
      eventDate: live.eventDateLabel || undefined,
      venueName: live.venueName || undefined,
      preset: printPreset,
    })
  }

  return (
    <div className="mx-auto w-full max-w-[1440px] space-y-5 pb-6">
      {/* 0. Antrean Kirim Undangan Terpilih (muncul otomatis saat handoff dari Daftar Tamu) */}
      {preselectedGuests.length > 0 && (
        <WaSelectedDispatchCard
          selectedGuests={preselectedGuests}
          tableNameById={tableNameById}
          eventName={event.name}
          eventSlug={eventVanitySlug}
          waInviteTemplate={event.waInviteTemplate}
          invitationActive={invitationActive}
          waBlastQuota={event.waBlastQuota}
          waBlastUsed={event.waBlastUsed}
          onRemoveGuest={onRemovePreselectedGuest}
          onClearSelection={onClearPreselectedGuests}
          onOpenGuestTable={onOpenGuestTable}
        />
      )}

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
                  {entitlements.guestbook ? 'Undangan Digital & Kartu QR' : 'Undangan Digital'}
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
                {entitlements.guestbook ? (
                  <>
                    Halaman undangan tamu personal (<code className="font-mono text-xs">/i/:token</code>),
                    mode Kartu QR cepat (<code className="font-mono text-xs">?qr=1</code>), Ucapan &amp; Doa, serta RSVP online.
                  </>
                ) : (
                  <>
                    Halaman undangan tamu personal (<code className="font-mono text-xs">/i/:token</code>),
                    konfirmasi kehadiran (RSVP online), dan Ucapan &amp; Doa.
                  </>
                )}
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
              {onOpenStudio && (
                <button
                  type="button"
                  onClick={onOpenStudio}
                  className="btn-primary !min-h-[40px] !px-3.5 text-xs font-bold"
                >
                  <Palette size={15} aria-hidden /> Buka NERO Studio
                </button>
              )}
              {sampleGuest ? (
                <a
                  href={buildGuestInvitationUrl({
                    token: sampleGuest.inviteToken,
                    eventSlug: eventVanitySlug,
                    guestName: sampleGuest.name,
                  })}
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

            {entitlements.guestbook && (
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
            )}
          </div>
        )}
      </section>

      {/* 2. Template Pesan WhatsApp + Kuota Blast WA */}
      <WaTemplateCard
        eventId={event.id}
        eventName={event.name}
        eventDate={event.date}
        eventSlug={eventVanitySlug}
        savedTemplate={event.waInviteTemplate}
        invitationConfig={event.invitationConfig}
        invitationTemplate={event.invitationTemplate}
        welcomeBackdropUrls={event.welcomeBackdropUrls}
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
                sessionScope: sampleGuest.sessionScope,
              }
            : null
        }
      />
    </div>
  )
}
