/**
 * View 1 NERO Studio: Katalog Tema (Viding-Style Browsing & Request-to-Buy Gallery)
 * + Modal Permintaan Pembelian Hybrid (Log ke Konsol Superadmin + Konfirmasi 1-Ketuk WhatsApp).
 *
 * Bebas label tier "Basic" / "Premium": memakai penanda estetika kerajinan
 * (`Editorial`, `Obsidian Sinematik`, `Adat Palembang 2.5D`) serta harga transparan per tema.
 */
import { useEffect, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Eye,
  Loader2,
  MessageCircle,
  ShoppingBag,
  Sparkles,
  X,
} from 'lucide-react'
import {
  buildTemplatePurchaseWaUrl,
  formatIdrPrice,
  getTemplateMeta,
  INVITATION_TEMPLATES,
  resolveTemplateAccess,
  TEMPLATE_SHOWCASE_MEDIA,
  type InvitationTemplateCatalogEntry,
  type InvitationTemplateId,
  type InvitationTemplateMeta,
  type InvitationTemplateRequest,
  type ResolvedTemplateAccess,
} from './schema'

/* --------------------------- Live Cover Thumbnail --------------------------- */

function TemplatePosterPreview({
  tpl,
  coupleTitle,
  dateLabel,
  isActive,
  access,
}: {
  tpl: InvitationTemplateMeta
  coupleTitle: string
  dateLabel: string
  isActive: boolean
  access: ResolvedTemplateAccess
}) {
  const media = TEMPLATE_SHOWCASE_MEDIA[tpl.id]
  const isRoyal = tpl.id === 'keraton-noir-25d'
  const isPalembang = tpl.id === 'palembang-papercut'
  const cleanTitle = coupleTitle.trim() || 'Adinda & Raka'

  const statusPill = isActive ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-primary-solid px-2.5 py-1 text-[10.5px] font-bold text-white shadow-soft">
      <Check size={11} aria-hidden />
      <span>Aktif</span>
    </span>
  ) : access.status === 'pending' ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2.5 py-1 text-[10.5px] font-bold text-warn-text shadow-soft">
      <Clock size={11} aria-hidden />
      <span>Menunggu Persetujuan</span>
    </span>
  ) : access.status === 'owned' ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-1 text-[10.5px] font-bold text-primary-text shadow-soft">
      <Check size={11} aria-hidden />
      <span>Dimiliki</span>
    </span>
  ) : null

  if (isPalembang) {
    return (
      <div
        className="relative aspect-[3/4] w-full overflow-hidden"
        style={{ backgroundColor: '#3A1316' }}
      >
        <img
          src={media.thumbnail}
          alt={tpl.name}
          loading="lazy"
          className="absolute inset-0 h-full w-full object-cover object-[50%_34%] transition-transform duration-500 [transition-timing-function:var(--ease-out)] group-hover:scale-[1.035]"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-0"
          style={{
            background:
              'linear-gradient(180deg, rgb(44 13 16 / 0.56) 0%, rgb(44 13 16 / 0.12) 38%, rgb(48 15 18 / 0.9) 84%, #F2EBD9 100%)',
          }}
        />
        <img
          src="/templates/palembang-papercut/02-top-arch.webp"
          alt=""
          loading="lazy"
          className="pointer-events-none absolute -left-[4%] -top-1.5 z-10 w-[108%] max-w-none object-contain"
        />
        <img
          src="/templates/palembang-papercut/05-bottom-limas.webp"
          alt=""
          loading="lazy"
          className="pointer-events-none absolute -left-[2%] bottom-0 z-10 w-[104%] max-w-none object-contain"
        />
        <div
          aria-hidden
          className="pointer-events-none absolute inset-2.5 z-10 border"
          style={{ borderColor: 'rgb(229 198 130 / 0.42)' }}
        />

        {statusPill && (
          <div className="absolute right-3 top-3 z-20">{statusPill}</div>
        )}

        <div className="absolute inset-x-4 bottom-[23%] z-20 text-center text-[#FAF3E6]">
          <p
            className="text-[8.5px] font-bold uppercase tracking-[0.26em]"
            style={{ color: '#E5C682' }}
          >
            The Wedding of
          </p>
          <p
            className="mt-1 line-clamp-2 text-2xl leading-[1.06]"
            style={{
              fontFamily: "'Playfair Display', 'Cormorant Garamond', Georgia, serif",
              fontWeight: 600,
            }}
          >
            {cleanTitle}
          </p>
          {dateLabel && (
            <p className="mt-1.5 truncate text-[10px] font-medium tracking-[0.12em] text-[#FAF3E6]/85">
              {dateLabel}
            </p>
          )}
        </div>
      </div>
    )
  }

  return (
    <div
      className="relative aspect-[3/4] w-full overflow-hidden"
      style={{ backgroundColor: tpl.swatches.canvas }}
    >
      <img
        src={media.thumbnail}
        alt={tpl.name}
        loading="lazy"
        className="h-full w-full object-cover object-[50%_36%] transition-transform duration-500 [transition-timing-function:var(--ease-out)] group-hover:scale-[1.035]"
      />
      <div
        aria-hidden
        className="absolute inset-0"
        style={{
          background: isRoyal
            ? 'linear-gradient(180deg, rgb(9 11 10 / 0.58) 0%, rgb(9 11 10 / 0.14) 40%, rgb(9 11 10 / 0.94) 100%)'
            : 'linear-gradient(180deg, rgb(20 18 16 / 0.42) 0%, rgb(20 18 16 / 0.08) 42%, rgb(15 14 12 / 0.88) 100%)',
        }}
      />
      {isRoyal && (
        <div
          aria-hidden
          className="pointer-events-none absolute inset-3 border"
          style={{ borderColor: 'rgb(216 183 121 / 0.45)' }}
        />
      )}

      {statusPill && (
        <div className="absolute right-3 top-3 z-10">{statusPill}</div>
      )}

      <div className="absolute inset-x-4 bottom-4 z-10 text-left text-[#F8F5F0]">
        <p
          className="text-[9px] font-bold uppercase tracking-[0.24em]"
          style={{ color: isRoyal ? '#D8B779' : '#E6D6B8' }}
        >
          {isRoyal ? 'Keraton Royal' : 'The Wedding Issue'}
        </p>
        <p
          className="mt-1 line-clamp-2 text-2xl leading-[1.06]"
          style={{
            fontFamily: "'Bodoni Moda', 'Cormorant Garamond', Georgia, serif",
          }}
        >
          {cleanTitle}
        </p>
        {dateLabel && (
          <p className="mt-1.5 truncate text-[10.5px] font-medium tracking-[0.1em] text-white/80">
            {dateLabel}
          </p>
        )}
      </div>
    </div>
  )
}

/* ----------------------------- Katalog View ----------------------------- */

export interface TemplateCatalogViewProps {
  activeTemplateId: InvitationTemplateId
  allowedTemplates: readonly InvitationTemplateId[]
  catalog: Record<InvitationTemplateId, InvitationTemplateCatalogEntry>
  requests: readonly InvitationTemplateRequest[]
  coupleTitle: string
  dateLabel: string
  canEdit: boolean
  onUseTemplate: (id: InvitationTemplateId) => void
  onPreviewTemplate: (id: InvitationTemplateId) => void
  onRequestPurchase: (id: InvitationTemplateId) => void
}

export function TemplateCatalogView({
  activeTemplateId,
  allowedTemplates,
  catalog,
  requests,
  coupleTitle,
  dateLabel,
  canEdit,
  onUseTemplate,
  onPreviewTemplate,
  onRequestPurchase,
}: TemplateCatalogViewProps) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto px-4 py-6 sm:px-6 lg:px-8 [overscroll-behavior:contain]">
      <div className="mx-auto max-w-6xl space-y-6 pb-8">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="max-w-2xl">
            <h2 className="font-display text-2xl font-semibold text-ink sm:text-[28px]">
              Katalog Tema Undangan
            </h2>
            <p className="mt-1 text-sm text-mute">
              Pilih gaya editorial yang paling sesuai dengan nuansa pernikahan. Seluruh tema
              berbayar tetap dapat dicoba secara langsung di pratinjau kanvas sebelum diajukan.
            </p>
          </div>
          <span className="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1.5 text-xs font-semibold text-mute">
            <Sparkles size={13} className="text-primary-text" aria-hidden />
            <span>{INVITATION_TEMPLATES.length} tema terkurasi</span>
          </span>
        </div>

        <div className="grid grid-cols-1 gap-6 md:grid-cols-2 lg:grid-cols-3">
          {INVITATION_TEMPLATES.map((tpl) => {
            const access = resolveTemplateAccess({
              templateId: tpl.id,
              allowedTemplates,
              catalog,
              requests,
            })
            const isActive = activeTemplateId === tpl.id
            const isPending = access.status === 'pending'
            const isRejectedPrev =
              !access.unlocked && access.latestRequest?.status === 'rejected'

            return (
              <article
                key={tpl.id}
                className={`group flex flex-col overflow-hidden rounded-2xl border bg-surface shadow-soft transition-[border-color] duration-150 ${
                  isActive
                    ? 'border-primary-solid ring-2 ring-primary-solid/25'
                    : 'border-line hover:border-[var(--border-hover)]'
                }`}
              >
                <button
                  type="button"
                  onClick={() =>
                    access.unlocked ? onUseTemplate(tpl.id) : onPreviewTemplate(tpl.id)
                  }
                  aria-label={`Lihat pratinjau tema ${tpl.name}`}
                  className="block w-full text-left"
                >
                  <TemplatePosterPreview
                    tpl={tpl}
                    coupleTitle={coupleTitle}
                    dateLabel={dateLabel}
                    isActive={isActive}
                    access={access}
                  />
                </button>

                <div className="flex flex-1 flex-col p-4 sm:p-5">
                  <div className="flex flex-wrap items-center gap-1.5">
                    {tpl.craftTags.map((tag) => (
                      <span
                        key={tag}
                        className="inline-flex items-center rounded-full bg-subtle px-2.5 py-0.5 text-[11px] font-semibold text-ink"
                      >
                        {tag}
                      </span>
                    ))}
                  </div>

                  <h3 className="mt-2.5 font-display text-lg font-semibold leading-snug text-ink">
                    {tpl.name}
                  </h3>
                  <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-mute">
                    {tpl.tagline}
                  </p>

                  {/* Footer Harga & Aksi */}
                  <div className="mt-auto space-y-3 pt-4">
                    <div className="flex items-center justify-between gap-2 border-t border-line pt-3.5">
                      {access.unlocked ? (
                        <div className="flex items-center gap-2">
                          <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold text-primary-text">
                            <Check size={12} aria-hidden />
                            <span>
                              {isActive
                                ? 'Aktif'
                                : access.status === 'included'
                                  ? 'Termasuk'
                                  : 'Dimiliki'}
                            </span>
                          </span>
                          {isActive && (
                            <span className="text-[11px] font-medium text-mute">
                              {access.status === 'included' ? 'Termasuk' : 'Dimiliki'}
                            </span>
                          )}
                        </div>
                      ) : (
                        <div className="min-w-0">
                          <p className="font-display text-lg font-semibold tabular-nums leading-none text-ink">
                            {formatIdrPrice(access.priceIdr)}
                          </p>
                          <p className="mt-1 text-[11px] font-medium text-mute">
                            {isPending
                              ? 'Menunggu persetujuan NERO'
                              : isRejectedPrev
                                ? 'Pengajuan sebelumnya ditolak'
                                : 'Sekali bayar untuk acara ini'}
                          </p>
                        </div>
                      )}
                    </div>

                    {access.unlocked ? (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => onPreviewTemplate(tpl.id)}
                          className="btn-soft !min-h-[42px] !px-3 text-xs font-bold"
                        >
                          <Eye size={14} aria-hidden />
                          <span>Pratinjau</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => onUseTemplate(tpl.id)}
                          className="btn-primary !min-h-[42px] !px-3 text-xs font-bold"
                        >
                          <span>{isActive ? 'Buka Editor' : 'Gunakan Tema'}</span>
                        </button>
                      </div>
                    ) : (
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => onPreviewTemplate(tpl.id)}
                          className="btn-soft !min-h-[42px] !px-3 text-xs font-bold"
                        >
                          <Eye size={14} aria-hidden />
                          <span>Coba Pratinjau</span>
                        </button>
                        <button
                          type="button"
                          disabled={!canEdit}
                          onClick={() => onRequestPurchase(tpl.id)}
                          className={`!min-h-[42px] !px-3 text-xs font-bold ${
                            isPending ? 'btn-tint' : 'btn-primary'
                          }`}
                        >
                          {isPending ? (
                            <>
                              <MessageCircle size={14} aria-hidden />
                              <span>Konfirmasi WA</span>
                            </>
                          ) : (
                            <>
                              <ShoppingBag size={14} aria-hidden />
                              <span>Ajukan Pembelian</span>
                            </>
                          )}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </article>
            )
          })}
        </div>
      </div>
    </div>
  )
}

/* ---------------------- Modal Permintaan Pembelian Hybrid ---------------------- */

export interface TemplatePurchaseModalProps {
  open: boolean
  templateId: InvitationTemplateId | null
  eventName: string
  catalog: Record<InvitationTemplateId, InvitationTemplateCatalogEntry>
  existingPendingRequest: InvitationTemplateRequest | null
  whatsappNumber: string
  submitting: boolean
  onClose: () => void
  onSubmit: (
    templateId: InvitationTemplateId,
    note: string,
  ) => Promise<{ ok: boolean; request?: InvitationTemplateRequest; message?: string }>
  onNotify: (msg: string) => void
}

export function TemplatePurchaseModal({
  open,
  templateId,
  eventName,
  catalog,
  existingPendingRequest,
  whatsappNumber,
  submitting,
  onClose,
  onSubmit,
  onNotify,
}: TemplatePurchaseModalProps) {
  const [note, setNote] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [submittedRequest, setSubmittedRequest] = useState<InvitationTemplateRequest | null>(null)
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (!open) return
    setError(null)
    setCopied(false)
    if (existingPendingRequest && existingPendingRequest.status === 'pending') {
      setSubmittedRequest(existingPendingRequest)
      setNote(existingPendingRequest.requesterNote ?? '')
    } else {
      setSubmittedRequest(null)
      setNote('')
    }
  }, [open, templateId, existingPendingRequest])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !submitting) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, submitting, onClose])

  if (!open || !templateId) return null

  const meta = getTemplateMeta(templateId)
  const catalogEntry = catalog[templateId]
  const priceIdr = submittedRequest?.requestedPriceIdr ?? catalogEntry?.priceIdr ?? meta.defaultPriceIdr
  const priceText = formatIdrPrice(priceIdr)
  const media = TEMPLATE_SHOWCASE_MEDIA[templateId]

  const activeNote = submittedRequest ? submittedRequest.requesterNote ?? note : note
  const waUrl = buildTemplatePurchaseWaUrl({
    whatsappNumber,
    eventName,
    templateName: meta.name,
    priceIdr,
    note: activeNote,
  })

  const handleConfirmSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (submitting) return
    setError(null)
    const res = await onSubmit(templateId, note)
    if (!res.ok) {
      setError(res.message ?? 'Gagal mengirim permintaan pembelian tema.')
      return
    }
    if (res.request) setSubmittedRequest(res.request)
  }

  const handleCopySummary = async () => {
    const lines = [
      `Pembelian Tema Undangan NERO`,
      `Acara: ${eventName}`,
      `Tema: ${meta.name}`,
      `Harga: ${priceText}`,
      activeNote.trim() ? `Catatan: ${activeNote.trim()}` : '',
    ]
      .filter(Boolean)
      .join('\n')
    try {
      await navigator.clipboard.writeText(lines)
      setCopied(true)
      onNotify('Rincian permintaan disalin ke papan klip')
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      onNotify('Gagal menyalin rincian secara otomatis')
    }
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="purchase-modal-title"
      className="fixed inset-0 z-[85] flex items-center justify-center p-4"
    >
      <div
        className="animate-fade absolute inset-0 bg-[var(--scrim-backdrop)]"
        onClick={() => !submitting && onClose()}
        aria-hidden
      />

      <div className="animate-pop relative z-10 w-full max-w-md overflow-hidden rounded-2xl border border-line bg-surface shadow-soft">
        <div className="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id="purchase-modal-title" className="font-display text-xl font-semibold text-ink">
              {submittedRequest ? 'Permintaan Pembelian Tercatat' : 'Ajukan Pembelian Tema'}
            </h2>
            <p className="mt-0.5 text-xs text-mute">
              {submittedRequest
                ? 'Lanjutkan konfirmasi WhatsApp agar aktivasi lebih cepat.'
                : 'Permintaan akan langsung masuk ke antrean Konsol NERO.'}
            </p>
          </div>
          <button
            type="button"
            disabled={submitting}
            onClick={onClose}
            aria-label="Tutup dialog pembelian tema"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-mute transition-colors hover:bg-subtle hover:text-ink"
          >
            <X size={16} aria-hidden />
          </button>
        </div>

        <div className="space-y-4 p-5">
          {/* Ringkasan Tema + Acara + Harga */}
          <div className="flex items-center gap-3.5 rounded-2xl border border-line bg-canvas p-3.5">
            <img
              src={media.thumbnail}
              alt={meta.name}
              className="h-16 w-12 shrink-0 rounded-xl object-cover ring-1 ring-line"
            />
            <div className="min-w-0 flex-1">
              <p className="truncate font-display text-base font-semibold text-ink">{meta.name}</p>
              <p className="truncate text-xs text-mute">{meta.craftTag}</p>
              <p className="mt-1 truncate text-xs font-semibold text-ink">{eventName}</p>
            </div>
            <div className="shrink-0 text-right">
              <p className="font-display text-lg font-semibold tabular-nums text-primary-text">
                {priceText}
              </p>
              <p className="text-[10.5px] font-medium text-mute">Per acara</p>
            </div>
          </div>

          {submittedRequest ? (
            <div className="space-y-4">
              <div className="flex items-start gap-2.5 rounded-2xl border border-primary-solid/30 bg-primary-bg/55 px-3.5 py-3 text-xs text-primary-text">
                <CheckCircle2 size={17} className="mt-0.5 shrink-0" aria-hidden />
                <div className="space-y-0.5">
                  <p className="font-bold">Permintaan berstatus Menunggu Persetujuan</p>
                  <p className="leading-relaxed opacity-90">
                    Tim NERO dapat langsung menyetujui dan membuka tema ini begitu pembayaran dikonfirmasi.
                  </p>
                </div>
              </div>

              {activeNote.trim() && (
                <div className="rounded-xl border border-line bg-canvas px-3.5 py-2.5 text-xs">
                  <span className="font-semibold text-mute">Catatan Anda: </span>
                  <span className="text-ink">{activeNote.trim()}</span>
                </div>
              )}

              <div className="space-y-2">
                {waUrl ? (
                  <a
                    href={waUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="btn-primary !min-h-[46px] w-full text-sm font-bold"
                  >
                    <MessageCircle size={17} aria-hidden />
                    <span>Konfirmasi via WhatsApp</span>
                  </a>
                ) : (
                  <div className="space-y-2">
                    <p className="rounded-xl bg-subtle px-3.5 py-2.5 text-xs leading-relaxed text-mute">
                      Nomor WhatsApp konfirmasi belum diatur. Tim NERO telah menerima permintaan Anda di Konsol dan akan segera memprosesnya.
                    </p>
                    <button
                      type="button"
                      onClick={() => void handleCopySummary()}
                      className="btn-soft !min-h-[44px] w-full text-xs font-bold"
                    >
                      {copied ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
                      <span>{copied ? 'Rincian Tersalin' : 'Salin Rincian Permintaan'}</span>
                    </button>
                  </div>
                )}

                <button
                  type="button"
                  onClick={onClose}
                  className="btn-soft !min-h-[42px] w-full text-xs font-bold"
                >
                  Kembali ke NERO Studio
                </button>
              </div>
            </div>
          ) : (
            <form onSubmit={handleConfirmSubmit} className="space-y-4">
              <div>
                <label className="label text-xs" htmlFor="tpl-purchase-note">
                  Catatan Tambahan (opsional)
                </label>
                <textarea
                  id="tpl-purchase-note"
                  rows={3}
                  maxLength={400}
                  disabled={submitting}
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="Contoh: Mohon diaktifkan sebelum hari Jumat, atau sekalian tambah kuota foto galeri."
                  className="field min-h-[84px] resize-y py-2.5 text-sm"
                />
              </div>

              {error && (
                <p
                  role="alert"
                  className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-text"
                >
                  {error}
                </p>
              )}

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={submitting}
                  onClick={onClose}
                  className="btn-soft !min-h-[44px] !px-4 text-xs font-bold"
                >
                  Batal
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="btn-primary !min-h-[44px] flex-1 !px-4 text-xs font-bold sm:flex-none"
                >
                  {submitting ? (
                    <Loader2 size={15} className="animate-spin" aria-hidden />
                  ) : (
                    <ShoppingBag size={15} aria-hidden />
                  )}
                  <span>{submitting ? 'Mengirim…' : 'Kirim Permintaan Pembelian'}</span>
                </button>
              </div>
            </form>
          )}
        </div>
      </div>
    </div>
  )
}
