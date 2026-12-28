/**
 * Seksi Konsol Superadmin NERO:
 * 1. Antrean Permintaan Pembelian Tema (Setujui & Buka Akses per-acara / seluruh instansi, atau Tolak)
 * 2. Katalog & Harga Tema + Nomor WhatsApp Konfirmasi Pembelian NERO
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  CheckCircle2,
  Clock,
  Loader2,
  MessageCircle,
  Palette,
  RefreshCw,
  ShoppingBag,
  XCircle,
} from 'lucide-react'
import {
  consoleApi,
  formatConsoleDate,
  formatConsoleDateTime,
  type ConsoleTemplateCatalogRow,
  type ConsoleTemplatePurchaseRequest,
} from '../../lib/console'
import {
  DEFAULT_TEMPLATE_CATALOG,
  formatIdrPrice,
  getTemplateMeta,
  INVITATION_TEMPLATES,
  normalizeWhatsappNumber,
  type InvitationTemplateId,
} from '../invitation/schema'
import { useToast } from '../../components/ui'

type RequestFilter = 'pending' | 'all' | 'approved' | 'rejected'

interface CatalogDraft {
  priceIdr: number
  isDefaultIncluded: boolean
}

export default function ConsoleTemplateCatalogAndRequests({
  onRequestsChanged,
}: {
  onRequestsChanged?: (pendingCount: number) => void
}) {
  const toast = useToast()

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // State Antrean Permintaan
  const [requests, setRequests] = useState<ConsoleTemplatePurchaseRequest[]>([])
  const [filter, setFilter] = useState<RequestFilter>('pending')
  const [scopeByReqId, setScopeByReqId] = useState<Record<string, 'event' | 'tenant'>>({})
  const [reviewingId, setReviewingId] = useState<string | null>(null)

  // State Katalog & Harga Tema
  const [savedCatalog, setSavedCatalog] = useState<Record<InvitationTemplateId, CatalogDraft>>(() => ({
    'ivory-editorial': {
      priceIdr: DEFAULT_TEMPLATE_CATALOG['ivory-editorial'].priceIdr,
      isDefaultIncluded: DEFAULT_TEMPLATE_CATALOG['ivory-editorial'].isDefaultIncluded,
    },
    'keraton-noir-25d': {
      priceIdr: DEFAULT_TEMPLATE_CATALOG['keraton-noir-25d'].priceIdr,
      isDefaultIncluded: DEFAULT_TEMPLATE_CATALOG['keraton-noir-25d'].isDefaultIncluded,
    },
    'palembang-papercut': {
      priceIdr: DEFAULT_TEMPLATE_CATALOG['palembang-papercut'].priceIdr,
      isDefaultIncluded: DEFAULT_TEMPLATE_CATALOG['palembang-papercut'].isDefaultIncluded,
    },
  }))
  const [draftCatalog, setDraftCatalog] = useState<Record<InvitationTemplateId, CatalogDraft>>(
    () => ({ ...savedCatalog }),
  )
  const [savingTplId, setSavingTplId] = useState<InvitationTemplateId | null>(null)

  // State Nomor WhatsApp Platform NERO
  const [savedWa, setSavedWa] = useState('')
  const [waDraft, setWaDraft] = useState('')
  const [savingWa, setSavingWa] = useState(false)

  // `onRequestsChanged` boleh berganti tiap render induk (mis. saat induk menghitung ulang
  // lencana); disimpan di ref agar TIDAK pernah memicu ulang `loadAll` dan siklus muat data.
  const onRequestsChangedRef = useRef(onRequestsChanged)
  useEffect(() => {
    onRequestsChangedRef.current = onRequestsChanged
  }, [onRequestsChanged])

  // Penjaga unmount + anti-bentrok agar respons lama tidak menimpa data baru.
  const aliveRef = useRef(true)
  const requestSeqRef = useRef(0)
  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  // true setelah muat pertama selesai: muat berikutnya selalu pakai `refreshing`, bukan skeleton.
  const loadedOnceRef = useRef(false)

  const loadAll = useCallback(async (silent = false) => {
    // Muat awal menampilkan kerangka; penyegaran latar (after `Simpan`/`Setujui`/`Muat Ulang`)
    // memakai `refreshing` supaya daftar TIDAK berkedip menjadi skeleton.
    const showSkeleton = !silent && !loadedOnceRef.current
    if (showSkeleton) setLoading(true)
    else if (!silent) setRefreshing(true)
    setError(null)

    const seq = ++requestSeqRef.current
    const [catRes, reqRes] = await Promise.all([
      consoleApi.getTemplateCatalog(),
      consoleApi.listTemplateRequests(),
    ])

    if (!aliveRef.current || seq !== requestSeqRef.current) return

    loadedOnceRef.current = true
    setLoading(false)
    setRefreshing(false)

    if (!catRes.ok) {
      setError(catRes.message)
    } else {
      const nextMap: Record<InvitationTemplateId, CatalogDraft> = {
        'ivory-editorial': { priceIdr: 0, isDefaultIncluded: true },
        'keraton-noir-25d': { priceIdr: 0, isDefaultIncluded: true },
        'palembang-papercut': { priceIdr: 250000, isDefaultIncluded: false },
      }
      for (const row of catRes.data.templates ?? []) {
        const id = row.template_id as InvitationTemplateId
        if (id in nextMap) {
          nextMap[id] = {
            priceIdr: Math.max(0, Math.round(Number(row.price_idr) || 0)),
            isDefaultIncluded: Boolean(row.is_default_included),
          }
        }
      }
      setSavedCatalog(nextMap)
      setDraftCatalog(nextMap)
      const wa = (catRes.data.purchase_whatsapp_number ?? '').trim()
      setSavedWa(wa)
      setWaDraft(wa)
    }

    if (!reqRes.ok) {
      setError((prev) => prev ?? reqRes.message)
    } else {
      setRequests(reqRes.data)
      const pending = reqRes.data.filter((r) => r.status === 'pending').length
      onRequestsChangedRef.current?.(pending)
    }
  }, [])

  // Muat sekali saat komponen hidup; tidak pernah bergantung pada callback induk.
  useEffect(() => {
    void loadAll(false)
  }, [loadAll])

  const counts = useMemo(() => {
    let pending = 0
    let approved = 0
    let rejected = 0
    for (const r of requests) {
      if (r.status === 'pending') pending += 1
      else if (r.status === 'approved') approved += 1
      else rejected += 1
    }
    return { all: requests.length, pending, approved, rejected }
  }, [requests])

  const filteredRequests = useMemo(() => {
    if (filter === 'all') return requests
    return requests.filter((r) => r.status === filter)
  }, [requests, filter])

  const handleReview = async (
    req: ConsoleTemplatePurchaseRequest,
    decision: 'approved' | 'rejected',
  ) => {
    if (reviewingId) return
    const scope = scopeByReqId[req.id] ?? 'event'
    setReviewingId(req.id)
    const res = await consoleApi.reviewTemplateRequest({
      requestId: req.id,
      decision,
      scope,
    })
    setReviewingId(null)
    if (!res.ok) {
      toast(res.message)
      return
    }
    const meta = getTemplateMeta(req.template_id)
    toast(
      decision === 'approved'
        ? `Tema "${meta.name}" dibuka untuk ${scope === 'tenant' ? `seluruh instansi ${req.tenant_name}` : req.event_name}`
        : `Permintaan tema "${meta.name}" untuk ${req.event_name} ditolak`,
    )
    await loadAll(true)
  }

  const handleSaveCatalogRow = async (templateId: InvitationTemplateId) => {
    if (savingTplId) return
    const draft = draftCatalog[templateId]
    setSavingTplId(templateId)
    const res = await consoleApi.updateTemplateCatalog({
      templateId,
      priceIdr: draft.priceIdr,
      isDefaultIncluded: draft.isDefaultIncluded,
    })
    setSavingTplId(null)
    if (!res.ok) {
      toast(res.message)
      return
    }
    const row: ConsoleTemplateCatalogRow = res.data
    const nextItem: CatalogDraft = {
      priceIdr: Math.max(0, Math.round(Number(row.price_idr) || 0)),
      isDefaultIncluded: Boolean(row.is_default_included),
    }
    setSavedCatalog((prev) => ({ ...prev, [templateId]: nextItem }))
    setDraftCatalog((prev) => ({ ...prev, [templateId]: nextItem }))
    toast(`Katalog "${getTemplateMeta(templateId).name}" diperbarui`)
  }

  const handleSaveWhatsapp = async (e: React.FormEvent) => {
    e.preventDefault()
    if (savingWa) return
    setSavingWa(true)
    const res = await consoleApi.updatePlatformWhatsapp(waDraft)
    setSavingWa(false)
    if (!res.ok) {
      toast(res.message)
      return
    }
    const clean = res.data.purchase_whatsapp_number ?? ''
    setSavedWa(clean)
    setWaDraft(clean)
    toast(
      clean
        ? 'Nomor WhatsApp konfirmasi pembelian disimpan'
        : 'Nomor WhatsApp konfirmasi pembelian dikosongkan',
    )
  }

  const normalizedWaPreview = normalizeWhatsappNumber(waDraft)
  const waDirty = waDraft.trim() !== savedWa.trim()

  return (
    <div className="mx-auto max-w-6xl space-y-5">
      {error && (
        <div
          role="alert"
          className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-warn-bg/75 px-4 py-3 text-sm font-semibold text-warn-text"
        >
          <span>{error}</span>
          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadAll(true)}
            className="inline-flex min-h-[34px] shrink-0 items-center gap-1.5 rounded-lg bg-surface px-3 text-xs font-bold text-ink ring-1 ring-line"
          >
            <RefreshCw size={13} className={refreshing ? 'animate-spin' : ''} aria-hidden />
            <span>Coba Lagi</span>
          </button>
        </div>
      )}

      {/* ==================== 1. ANTREAN PERMINTAAN PEMBELIAN TEMA ==================== */}
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4 sm:p-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
              <ShoppingBag size={19} aria-hidden />
            </span>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="font-display text-xl font-semibold text-ink">
                  Permintaan Pembelian Tema
                </h2>
                {counts.pending > 0 && (
                  <span className="inline-flex items-center rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-bold tabular-nums text-warn-text">
                    {counts.pending} menunggu
                  </span>
                )}
              </div>
              <p className="mt-0.5 text-xs text-mute">
                Setujui permintaan dari Admin EO atau Pengantin untuk membuka akses tema dalam 1 klik.
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={refreshing}
            onClick={() => void loadAll(true)}
            className="btn-soft !min-h-[38px] !px-3 text-xs font-bold"
          >
            <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden />
            <span>Muat Ulang</span>
          </button>
        </div>

        {/* Filter Status */}
        <div className="flex flex-wrap items-center gap-1.5 border-b border-line bg-canvas/60 px-4 py-2.5 sm:px-5">
          {(
            [
              { id: 'pending', label: 'Menunggu', count: counts.pending },
              { id: 'all', label: 'Semua', count: counts.all },
              { id: 'approved', label: 'Disetujui', count: counts.approved },
              { id: 'rejected', label: 'Ditolak', count: counts.rejected },
            ] as const
          ).map((pill) => {
            const active = filter === pill.id
            return (
              <button
                key={pill.id}
                type="button"
                aria-pressed={active}
                onClick={() => setFilter(pill.id)}
                className={`inline-flex min-h-[32px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-[background-color,border-color,color] duration-150 ${
                  active
                    ? 'border-primary-solid bg-primary-solid text-white'
                    : 'border-line bg-surface text-ink hover:bg-subtle'
                }`}
              >
                <span>{pill.label}</span>
                <span
                  className={`rounded-full px-1.5 py-0.5 text-[10.5px] tabular-nums ${
                    active ? 'bg-white/20 text-white' : 'bg-subtle text-mute'
                  }`}
                >
                  {pill.count}
                </span>
              </button>
            )
          })}
        </div>

        {loading ? (
          <div className="space-y-2 p-5" role="status" aria-busy="true">
            {[0, 1, 2].map((i) => (
              <div key={i} className="skeleton h-16 rounded-xl border border-line" />
            ))}
          </div>
        ) : filteredRequests.length === 0 ? (
          <div className="px-6 py-10 text-center">
            <p className="text-sm font-semibold text-ink">
              {filter === 'pending'
                ? 'Tidak ada permintaan pembelian yang menunggu persetujuan'
                : 'Belum ada riwayat permintaan pembelian tema'}
            </p>
            <p className="mt-1 text-xs text-mute">
              Pengajuan dari tab Studio Undangan Admin EO maupun Portal Pengantin akan muncul otomatis di sini.
            </p>
          </div>
        ) : (
          <ul className="divide-y divide-line">
            {filteredRequests.map((req) => {
              const meta = getTemplateMeta(req.template_id)
              const busy = reviewingId === req.id
              const scope = scopeByReqId[req.id] ?? 'event'
              return (
                <li key={req.id} className="p-4 sm:px-5">
                  <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                    <div className="min-w-0 flex-1 space-y-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="text-sm font-bold text-ink">{req.tenant_name}</span>
                        <span className="text-xs text-mute">/</span>
                        <span className="text-sm font-semibold text-ink">{req.event_name}</span>
                        {req.event_date && (
                          <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-medium tabular-nums text-mute">
                            {formatConsoleDate(req.event_date)}
                          </span>
                        )}
                        <span
                          className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-bold ${
                            req.status === 'approved'
                              ? 'bg-primary-bg text-primary-text'
                              : req.status === 'rejected'
                                ? 'bg-absent-bg text-absent-text'
                                : 'bg-warn-bg text-warn-text'
                          }`}
                        >
                          {req.status === 'approved' ? (
                            <CheckCircle2 size={11} aria-hidden />
                          ) : req.status === 'rejected' ? (
                            <XCircle size={11} aria-hidden />
                          ) : (
                            <Clock size={11} aria-hidden />
                          )}
                          <span>
                            {req.status === 'approved'
                              ? 'Disetujui'
                              : req.status === 'rejected'
                                ? 'Ditolak'
                                : 'Menunggu'}
                          </span>
                        </span>
                      </div>

                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-mute">
                        <span>
                          Tema: <strong className="text-ink">{meta.name}</strong> ({meta.craftTag})
                        </span>
                        <span className="font-bold tabular-nums text-ink">
                          {formatIdrPrice(req.requested_price_idr)}
                        </span>
                        <span>
                          Pengaju:{' '}
                          <strong className="text-ink">
                            {req.requester_role === 'couple' ? 'Pengantin' : 'Admin EO'}
                          </strong>
                        </span>
                        <span className="tabular-nums">{formatConsoleDateTime(req.created_at)}</span>
                      </div>

                      {req.requester_note && (
                        <p className="rounded-xl bg-canvas px-3 py-1.5 text-xs text-ink">
                          <span className="font-semibold text-mute">Catatan: </span>
                          {req.requester_note}
                        </p>
                      )}
                    </div>

                    {req.status === 'pending' && (
                      <div className="flex flex-wrap items-center gap-2">
                        <select
                          aria-label={`Cakupan persetujuan untuk ${req.event_name}`}
                          disabled={busy}
                          value={scope}
                          onChange={(e) =>
                            setScopeByReqId((prev) => ({
                              ...prev,
                              [req.id]: e.target.value === 'tenant' ? 'tenant' : 'event',
                            }))
                          }
                          className="h-9 rounded-xl border border-line bg-canvas px-2.5 text-xs font-semibold text-ink"
                        >
                          <option value="event">Khusus Acara Ini</option>
                          <option value="tenant">Seluruh Instansi</option>
                        </select>

                        <button
                          type="button"
                          disabled={busy || reviewingId !== null}
                          onClick={() => void handleReview(req, 'approved')}
                          className="btn-primary !min-h-[36px] !px-3.5 text-xs font-bold"
                        >
                          {busy ? (
                            <Loader2 size={13} className="animate-spin" aria-hidden />
                          ) : (
                            <Check size={13} aria-hidden />
                          )}
                          <span>Setujui &amp; Buka Akses</span>
                        </button>

                        <button
                          type="button"
                          disabled={busy || reviewingId !== null}
                          onClick={() => void handleReview(req, 'rejected')}
                          className="btn-absent !min-h-[36px] !px-3 text-xs font-bold"
                        >
                          Tolak
                        </button>
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>

      {/* ==================== 2. KATALOG & HARGA TEMA + NOMOR WHATSAPP NERO ==================== */}
      <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.45fr)_minmax(0,0.85fr)]">
        <section className="card overflow-hidden">
          <div className="border-b border-line p-4 sm:p-5">
            <div className="flex items-center gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-bg text-primary-text">
                <Palette size={17} aria-hidden />
              </span>
              <div>
                <h2 className="font-display text-xl font-semibold text-ink">
                  Katalog &amp; Harga Tema
                </h2>
                <p className="text-xs text-mute">
                  Atur harga dan status bawaan setiap tema undangan secara langsung.
                </p>
              </div>
            </div>
          </div>

          <div className="divide-y divide-line">
            {INVITATION_TEMPLATES.map((tpl) => {
              const draft = draftCatalog[tpl.id]
              const saved = savedCatalog[tpl.id]
              const dirty =
                draft.priceIdr !== saved.priceIdr ||
                draft.isDefaultIncluded !== saved.isDefaultIncluded
              const busy = savingTplId === tpl.id

              return (
                <div key={tpl.id} className="flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between sm:px-5">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/15"
                        style={{ backgroundColor: tpl.defaultAccent }}
                        aria-hidden
                      />
                      <p className="text-sm font-bold text-ink">{tpl.name}</p>
                      <span className="rounded-full bg-subtle px-2 py-0.5 text-[10.5px] font-semibold text-mute">
                        {tpl.craftTag}
                      </span>
                    </div>
                    <p className="mt-1 text-xs text-mute">{tpl.tagline}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2.5">
                    <div className="w-36">
                      <label
                        htmlFor={`cat-price-${tpl.id}`}
                        className="mb-1 block text-[10.5px] font-semibold text-mute"
                      >
                        Harga (Rp)
                      </label>
                      <input
                        id={`cat-price-${tpl.id}`}
                        type="number"
                        inputMode="numeric"
                        min={0}
                        max={100000000}
                        step={10000}
                        disabled={busy}
                        value={draft.priceIdr}
                        onChange={(e) => {
                          const val = Math.max(
                            0,
                            Math.min(100000000, Number.parseInt(e.target.value, 10) || 0),
                          )
                          setDraftCatalog((prev) => ({
                            ...prev,
                            [tpl.id]: { ...prev[tpl.id], priceIdr: val },
                          }))
                        }}
                        className="field !min-h-[38px] !px-3 text-xs font-bold tabular-nums"
                      />
                    </div>

                    <div className="pt-4">
                      <button
                        type="button"
                        role="switch"
                        aria-checked={draft.isDefaultIncluded}
                        disabled={busy}
                        onClick={() =>
                          setDraftCatalog((prev) => ({
                            ...prev,
                            [tpl.id]: {
                              ...prev[tpl.id],
                              isDefaultIncluded: !prev[tpl.id].isDefaultIncluded,
                            },
                          }))
                        }
                        className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl border px-3 text-xs font-bold transition-[background-color,border-color,color] duration-150 ${
                          draft.isDefaultIncluded
                            ? 'border-primary-solid bg-primary-bg text-primary-text'
                            : 'border-line bg-canvas text-mute'
                        }`}
                      >
                        <span
                          aria-hidden
                          className={`h-2.5 w-2.5 rounded-full ${
                            draft.isDefaultIncluded
                              ? 'bg-primary-solid'
                              : 'bg-[var(--switch-off)]'
                          }`}
                        />
                        <span>Termasuk Bawaan</span>
                      </button>
                    </div>

                    <div className="pt-4">
                      <button
                        type="button"
                        disabled={busy || !dirty}
                        onClick={() => void handleSaveCatalogRow(tpl.id)}
                        className="btn-primary !min-h-[38px] !px-3.5 text-xs font-bold"
                      >
                        {busy ? (
                          <Loader2 size={13} className="animate-spin" aria-hidden />
                        ) : (
                          <Check size={13} aria-hidden />
                        )}
                        <span>Simpan</span>
                      </button>
                    </div>
                  </div>
                </div>
              )
            })}
          </div>
        </section>

        {/* Pengaturan Nomor WhatsApp Konfirmasi Pembelian NERO */}
        <section className="card flex flex-col justify-between p-4 sm:p-5">
          <form onSubmit={handleSaveWhatsapp} className="space-y-4">
            <div className="flex items-start gap-2.5">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-bg text-primary-text">
                <MessageCircle size={17} aria-hidden />
              </span>
              <div>
                <h2 className="font-display text-lg font-semibold text-ink">
                  WhatsApp Konfirmasi Pembelian
                </h2>
                <p className="mt-0.5 text-xs leading-relaxed text-mute">
                  Dipakai tombol 1-ketuk <strong className="text-ink">Konfirmasi via WhatsApp</strong>{' '}
                  setelah Admin EO atau Pengantin mengajukan pembelian tema di Studio.
                </p>
              </div>
            </div>

            <div>
              <label className="label text-xs" htmlFor="console-platform-wa">
                Nomor WhatsApp NERO
              </label>
              <input
                id="console-platform-wa"
                type="tel"
                inputMode="tel"
                disabled={savingWa}
                value={waDraft}
                onChange={(e) => setWaDraft(e.target.value)}
                placeholder="Contoh: 081234567890 atau 6281234567890"
                className="field !min-h-[42px] font-mono text-sm"
              />
              <p className="mt-1.5 text-[11px] text-mute">
                {normalizedWaPreview
                  ? `Tautan aktif: https://wa.me/${normalizedWaPreview}`
                  : 'Kosongkan bila hanya ingin memakai persetujuan internal Konsol tanpa pintasan WhatsApp.'}
              </p>
            </div>

            <button
              type="submit"
              disabled={savingWa || !waDirty}
              className="btn-primary !min-h-[42px] w-full text-xs font-bold"
            >
              {savingWa ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : (
                <Check size={14} aria-hidden />
              )}
              <span>{savingWa ? 'Menyimpan…' : 'Simpan Nomor WhatsApp'}</span>
            </button>
          </form>
        </section>
      </div>
    </div>
  )
}
