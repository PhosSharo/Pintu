/**
 * Seksi Konsol Superadmin NERO: "Retensi & Penyimpanan"
 *
 * 1. Kartu Kebijakan Global:
 *    - `Default Siklus Retensi (hari)` (preset 90 / 120 / 180 / 365 + input kustom 7..3650)
 *    - `Peringatan Sebelum Hapus (hari)` (default 15, 1..90)
 *    - Catatan kejelasan: perubahan default berlaku untuk acara baru / dihitung ulang
 *      kecuali acara memiliki pengaturan manual (`expires_at_manual`).
 * 2. Tabel Retensi Acara:
 *    - Tab filter: `Lewat Masa Aktif`, `Segera Berakhir`, `Semua`, `Demo`
 *    - Menampilkan nama acara, tanggal acara, siklus retensi aktif, `expires_at`, dan saklar `is_demo`
 * 3. Aksi Per-Acara:
 *    - `Cek Ukuran` (Dry Run): panggil `purge-event-media` (`dry_run: true`) -> tampilkan jumlah berkas + MB
 *    - `Perpanjang / Ubah`: preset cepat `+30`, `+90`, `+120`, `+365 hari` atau pemilih tanggal kustom (`expires_at_manual = true`)
 *    - `Hapus Media`: modal berkonfirmasi (wajib ketik slug acara atau jumlah berkas dry-run) -> `dry_run: false`
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  AlertTriangle,
  Archive,
  CalendarClock,
  Check,
  Clock,
  HardDrive,
  Info,
  Loader2,
  RefreshCw,
  RotateCcw,
  Search,
  Shield,
  Trash2,
  X,
} from 'lucide-react'
import {
  consoleApi,
  formatConsoleDate,
  formatConsoleDateTime,
  purgeEventMediaDryRun,
  purgeEventMediaExecute,
  type ConsolePurgeDryRunResult,
  type ConsoleRetentionEvent,
} from '../../lib/console'
import {
  clampRetentionDays,
  clampWarningDays,
  classifyRetentionBucket,
  computeExtendedExpiresAt,
  DEFAULT_RETENTION_DAYS,
  DEFAULT_WARNING_DAYS,
  evaluatePurgeEligibility,
  EXTEND_RETENTION_PRESETS,
  formatRetentionDateId,
  formatStorageBytes,
  matchesRetentionTab,
  MAX_RETENTION_DAYS,
  MAX_WARNING_DAYS,
  MIN_RETENTION_DAYS,
  MIN_WARNING_DAYS,
  RETENTION_POLICY_PRESETS,
  validatePurgeConfirmation,
  type RetentionLifecycleBucket,
  type RetentionTabFilter,
} from '../../lib/mediaRetention'
import { Modal, useToast } from '../../components/ui'

function toDateInputValue(iso: string | null | undefined): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const yyyy = d.getFullYear()
  const mm = String(d.getMonth() + 1).padStart(2, '0')
  const dd = String(d.getDate()).padStart(2, '0')
  return `${yyyy}-${mm}-${dd}`
}

function dateInputToEndOfDayIso(ymd: string): string | null {
  const clean = ymd.trim()
  if (!/^\d{4}-\d{2}-\d{2}$/.test(clean)) return null
  const d = new Date(`${clean}T23:59:59.000Z`)
  return Number.isNaN(d.getTime()) ? null : d.toISOString()
}

function toRetentionLike(ev: ConsoleRetentionEvent) {
  return {
    id: ev.id,
    name: ev.name,
    slug: ev.slug,
    portalSlug: ev.portal_slug,
    date: ev.date,
    status: ev.status,
    retentionDays: ev.retention_days,
    expiresAt: ev.expires_at,
    expiresAtManual: ev.expires_at_manual,
    isDemo: ev.is_demo,
    mediaPurgedAt: ev.media_purged_at,
    createdAt: ev.created_at,
  }
}

export default function ConsoleRetentionSection({
  onExpiredCountChanged,
}: {
  onExpiredCountChanged?: (expiredCount: number) => void
}) {
  const toast = useToast()

  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // State Kebijakan Global
  const [savedDefaultDays, setSavedDefaultDays] = useState(DEFAULT_RETENTION_DAYS)
  const [savedWarningDays, setSavedWarningDays] = useState(DEFAULT_WARNING_DAYS)
  const [policyUpdatedAt, setPolicyUpdatedAt] = useState<string | null>(null)
  const [draftDefaultDays, setDraftDefaultDays] = useState(String(DEFAULT_RETENTION_DAYS))
  const [draftWarningDays, setDraftWarningDays] = useState(String(DEFAULT_WARNING_DAYS))
  const [recalculateExisting, setRecalculateExisting] = useState(false)
  const [savingPolicy, setSavingPolicy] = useState(false)

  // State Daftar Acara
  const [events, setEvents] = useState<ConsoleRetentionEvent[]>([])
  const [tabFilter, setTabFilter] = useState<RetentionTabFilter>('expired')
  const [query, setQuery] = useState('')
  const [demoBusyId, setDemoBusyId] = useState<string | null>(null)

  // Hasil Cek Ukuran (Dry Run) per event_id
  const [dryRunByEventId, setDryRunByEventId] = useState<Record<string, ConsolePurgeDryRunResult>>({})
  const [dryRunBusyId, setDryRunBusyId] = useState<string | null>(null)

  // Modal Perpanjang / Ubah Masa Aktif & Modal Hapus Media
  const [extendingEvent, setExtendingEvent] = useState<ConsoleRetentionEvent | null>(null)
  const [purgingEvent, setPurgingEvent] = useState<ConsoleRetentionEvent | null>(null)

  const onExpiredCountChangedRef = useRef(onExpiredCountChanged)
  useEffect(() => {
    onExpiredCountChangedRef.current = onExpiredCountChanged
  }, [onExpiredCountChanged])

  const aliveRef = useRef(true)
  const seqRef = useRef(0)
  const loadedOnceRef = useRef(false)

  useEffect(() => {
    aliveRef.current = true
    return () => {
      aliveRef.current = false
    }
  }, [])

  const loadAll = useCallback(async (silent = false) => {
    const showSkeleton = !silent && !loadedOnceRef.current
    if (showSkeleton) setLoading(true)
    else if (!silent) setRefreshing(true)
    setError(null)

    const seq = ++seqRef.current
    const [policyRes, eventsRes] = await Promise.all([
      consoleApi.getRetentionPolicy(),
      consoleApi.listRetentionEvents(),
    ])

    if (!aliveRef.current || seq !== seqRef.current) return
    loadedOnceRef.current = true
    setLoading(false)
    setRefreshing(false)

    let warningDays = DEFAULT_WARNING_DAYS
    if (!policyRes.ok) {
      setError(policyRes.message)
    } else {
      const defDays = clampRetentionDays(policyRes.data.default_retention_days)
      warningDays = clampWarningDays(policyRes.data.retention_warning_days)
      setSavedDefaultDays(defDays)
      setSavedWarningDays(warningDays)
      setDraftDefaultDays(String(defDays))
      setDraftWarningDays(String(warningDays))
      setPolicyUpdatedAt(policyRes.data.updated_at ?? null)
    }

    if (!eventsRes.ok) {
      setError((prev) => prev ?? eventsRes.message)
    } else {
      const list = eventsRes.data ?? []
      setEvents(list)
      const expiredCount = list.filter(
        (ev) => classifyRetentionBucket(toRetentionLike(ev), warningDays) === 'expired',
      ).length
      onExpiredCountChangedRef.current?.(expiredCount)
    }
  }, [])

  useEffect(() => {
    void loadAll(false)
  }, [loadAll])

  // Validasi input kebijakan global
  const parsedDefaultDays = Number(draftDefaultDays)
  const parsedWarningDays = Number(draftWarningDays)
  const defaultDaysValid =
    Number.isInteger(parsedDefaultDays) &&
    parsedDefaultDays >= MIN_RETENTION_DAYS &&
    parsedDefaultDays <= MAX_RETENTION_DAYS
  const warningDaysValid =
    Number.isInteger(parsedWarningDays) &&
    parsedWarningDays >= MIN_WARNING_DAYS &&
    parsedWarningDays <= MAX_WARNING_DAYS
  const policyDirty =
    parsedDefaultDays !== savedDefaultDays ||
    parsedWarningDays !== savedWarningDays ||
    recalculateExisting

  const handleSavePolicy = async (e: React.FormEvent) => {
    e.preventDefault()
    if (savingPolicy || !defaultDaysValid || !warningDaysValid) return

    setSavingPolicy(true)
    const res = await consoleApi.updateRetentionPolicy({
      defaultRetentionDays: parsedDefaultDays,
      retentionWarningDays: parsedWarningDays,
      recalculateExisting,
    })
    setSavingPolicy(false)

    if (!res.ok) {
      toast(res.message)
      return
    }

    const recalc = res.data.recalculated_events ?? 0
    setRecalculateExisting(false)
    toast(
      recalc > 0
        ? `Kebijakan retensi disimpan (${res.data.default_retention_days} hari; ${recalc} acara dihitung ulang)`
        : `Kebijakan retensi disimpan (${res.data.default_retention_days} hari, peringatan ${res.data.retention_warning_days} hari)`,
    )
    await loadAll(true)
  }

  const tabCounts = useMemo(() => {
    const now = new Date()
    let expired = 0
    let expiringSoon = 0
    let demo = 0
    for (const ev of events) {
      const bucket = classifyRetentionBucket(toRetentionLike(ev), savedWarningDays, now)
      if (bucket === 'expired') expired += 1
      else if (bucket === 'expiring_soon') expiringSoon += 1
      else if (bucket === 'demo') demo += 1
    }
    return {
      expired,
      expiring_soon: expiringSoon,
      all: events.length,
      demo,
    }
  }, [events, savedWarningDays])

  const filteredEvents = useMemo(() => {
    const now = new Date()
    const q = query.trim().toLowerCase()
    return events.filter((ev) => {
      if (!matchesRetentionTab(toRetentionLike(ev), tabFilter, savedWarningDays, now)) {
        return false
      }
      if (!q) return true
      return (
        ev.name.toLowerCase().includes(q) ||
        ev.tenant_name.toLowerCase().includes(q) ||
        (ev.slug ?? '').toLowerCase().includes(q)
      )
    })
  }, [events, tabFilter, savedWarningDays, query])

  const handleToggleDemo = async (ev: ConsoleRetentionEvent) => {
    if (demoBusyId) return
    const nextDemo = !ev.is_demo
    setDemoBusyId(ev.id)
    const res = await consoleApi.updateEventRetention({
      eventId: ev.id,
      isDemo: nextDemo,
    })
    setDemoBusyId(null)
    if (!res.ok) {
      toast(res.message)
      return
    }
    toast(
      nextDemo
        ? `"${ev.name}" ditandai sebagai Acara Demo (dilindungi dari penghapusan)`
        : `Status Demo pada "${ev.name}" dinonaktifkan`,
    )
    await loadAll(true)
  }

  const handleDryRun = async (ev: ConsoleRetentionEvent): Promise<ConsolePurgeDryRunResult | null> => {
    const eligibility = evaluatePurgeEligibility({ isDemo: ev.is_demo })
    if (!eligibility.allowed) {
      toast(eligibility.message ?? 'Acara demo dilindungi.')
      return null
    }
    setDryRunBusyId(ev.id)
    const res = await purgeEventMediaDryRun(ev.id)
    setDryRunBusyId(null)
    if (!res.ok) {
      toast(res.message)
      return null
    }
    setDryRunByEventId((prev) => ({ ...prev, [ev.id]: res.data }))
    toast(
      res.data.object_count > 0
        ? `Cek ukuran selesai: ${res.data.object_count} berkas (${formatStorageBytes(res.data.total_bytes)})`
        : `Cek ukuran selesai: tidak ada berkas media tersimpan untuk "${ev.name}"`,
    )
    return res.data
  }

  const filterTabs: { id: RetentionTabFilter; label: string; count: number }[] = [
    { id: 'expired', label: 'Lewat Masa Aktif', count: tabCounts.expired },
    { id: 'expiring_soon', label: 'Segera Berakhir', count: tabCounts.expiring_soon },
    { id: 'all', label: 'Semua', count: tabCounts.all },
    { id: 'demo', label: 'Demo', count: tabCounts.demo },
  ]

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

      {/* ==================== 1. KARTU KEBIJAKAN GLOBAL ==================== */}
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4 sm:p-5">
          <div className="flex min-w-0 items-center gap-3">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
              <HardDrive size={19} aria-hidden />
            </span>
            <div className="min-w-0">
              <h2 className="font-display text-xl font-semibold text-ink">
                Kebijakan Retensi Media Global
              </h2>
              <p className="mt-0.5 text-xs text-mute">
                Atur durasi standar penyimpanan foto &amp; video setelah tanggal acara serta jendela peringatan ekspor.
              </p>
            </div>
          </div>

          {policyUpdatedAt && (
            <span className="text-xs tabular-nums text-mute">
              Diperbarui {formatConsoleDateTime(policyUpdatedAt)}
            </span>
          )}
        </div>

        <form onSubmit={handleSavePolicy} className="space-y-4 p-4 sm:p-5">
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            {/* Default Siklus Retensi (hari) */}
            <div className="space-y-2.5 rounded-2xl border border-line bg-canvas/60 p-4">
              <label
                htmlFor="retention-default-days"
                className="block text-sm font-bold text-ink"
              >
                Default Siklus Retensi (hari)
              </label>

              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Preset siklus retensi">
                {RETENTION_POLICY_PRESETS.map((days) => {
                  const selected = parsedDefaultDays === days
                  return (
                    <button
                      key={days}
                      type="button"
                      onClick={() => setDraftDefaultDays(String(days))}
                      aria-pressed={selected}
                      className={`inline-flex min-h-[34px] items-center rounded-full border px-3 text-xs font-bold tabular-nums transition-colors ${
                        selected
                          ? 'border-primary-solid bg-primary-solid text-white'
                          : 'border-line bg-surface text-ink hover:bg-subtle'
                      }`}
                    >
                      {days} hari
                    </button>
                  )
                })}
              </div>

              <div className="flex items-center gap-2">
                <input
                  id="retention-default-days"
                  type="number"
                  min={MIN_RETENTION_DAYS}
                  max={MAX_RETENTION_DAYS}
                  step={1}
                  value={draftDefaultDays}
                  onChange={(e) => setDraftDefaultDays(e.target.value)}
                  className="field !min-h-[42px] w-36 text-sm font-semibold tabular-nums"
                />
                <span className="text-xs text-mute">
                  hari pasca-tanggal acara ({MIN_RETENTION_DAYS}–{MAX_RETENTION_DAYS.toLocaleString('id-ID')} hari)
                </span>
              </div>
              {!defaultDaysValid && (
                <p className="text-xs font-semibold text-absent-text">
                  Masukkan angka bulat antara {MIN_RETENTION_DAYS} hingga {MAX_RETENTION_DAYS.toLocaleString('id-ID')} hari.
                </p>
              )}
            </div>

            {/* Peringatan Sebelum Hapus (hari) */}
            <div className="space-y-2.5 rounded-2xl border border-line bg-canvas/60 p-4">
              <label
                htmlFor="retention-warning-days"
                className="block text-sm font-bold text-ink"
              >
                Peringatan Sebelum Hapus (hari)
              </label>
              <p className="text-xs text-mute">
                Menampilkan banner pengingat unduh album &amp; ekspor daftar tamu di Panel Admin &amp; Portal Pengantin.
              </p>
              <div className="flex items-center gap-2">
                <input
                  id="retention-warning-days"
                  type="number"
                  min={MIN_WARNING_DAYS}
                  max={MAX_WARNING_DAYS}
                  step={1}
                  value={draftWarningDays}
                  onChange={(e) => setDraftWarningDays(e.target.value)}
                  className="field !min-h-[42px] w-36 text-sm font-semibold tabular-nums"
                />
                <span className="text-xs text-mute">
                  hari sebelum berakhir ({MIN_WARNING_DAYS}–{MAX_WARNING_DAYS} hari)
                </span>
              </div>
              {!warningDaysValid && (
                <p className="text-xs font-semibold text-absent-text">
                  Masukkan angka bulat antara {MIN_WARNING_DAYS} hingga {MAX_WARNING_DAYS} hari.
                </p>
              )}
            </div>
          </div>

          <div className="flex items-start gap-2.5 rounded-xl border border-line bg-subtle/60 px-3.5 py-2.5 text-xs text-mute">
            <Info size={15} className="mt-0.5 shrink-0 text-primary-text" aria-hidden />
            <p className="leading-relaxed">
              Perubahan <strong className="text-ink">Default Siklus Retensi</strong> berlaku untuk acara baru dan acara yang tanggalnya dihitung ulang, kecuali acara yang memiliki pengaturan masa aktif manual (<code className="font-mono text-[11px]">override</code>).
            </p>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <label className="inline-flex cursor-pointer items-center gap-2 text-xs font-semibold text-ink">
              <input
                type="checkbox"
                checked={recalculateExisting}
                onChange={(e) => setRecalculateExisting(e.target.checked)}
                className="h-4 w-4 rounded border-line accent-primary-solid"
              />
              <span>Hitung ulang tanggal kedaluwarsa acara aktif yang tidak memiliki override manual</span>
            </label>

            <button
              type="submit"
              disabled={savingPolicy || !defaultDaysValid || !warningDaysValid || !policyDirty}
              className="btn-primary !min-h-[40px] !px-4 text-xs font-bold"
            >
              {savingPolicy ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : (
                <Check size={14} aria-hidden />
              )}
              <span>{savingPolicy ? 'Menyimpan…' : 'Simpan Kebijakan'}</span>
            </button>
          </div>
        </form>
      </section>

      {/* ==================== 2. TABEL RETENSI ACARA ==================== */}
      <section className="card overflow-hidden">
        <div className="space-y-3 border-b border-line p-4 sm:p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-semibold text-ink">
                Retensi &amp; Penghapusan Media Acara
              </h2>
              <p className="mt-0.5 text-xs text-mute">
                Periksa ukuran penyimpanan (Dry Run), perpanjang masa aktif, atau bersihkan media Cloudflare R2 &amp; Supabase Storage secara aman.
              </p>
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

          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Filter retensi acara">
              {filterTabs.map((pill) => {
                const active = tabFilter === pill.id
                return (
                  <button
                    key={pill.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setTabFilter(pill.id)}
                    className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors ${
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

            <div className="relative min-w-[14rem] flex-1 sm:max-w-xs">
              <Search
                size={15}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute"
                aria-hidden
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari acara, instansi, atau slug…"
                aria-label="Cari acara, instansi, atau slug"
                className="field !min-h-[38px] !pl-9 !pr-8 text-xs [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-1.5 top-1/2 flex h-6 w-6 -translate-y-1/2 items-center justify-center rounded-md bg-subtle text-ink hover:bg-line/70"
                >
                  <X size={13} aria-hidden />
                </button>
              )}
            </div>
          </div>
        </div>

        {loading ? (
          <div className="space-y-2 p-5" role="status" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="skeleton h-16 rounded-xl border border-line" />
            ))}
          </div>
        ) : filteredEvents.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-sm font-semibold text-ink">
              {tabFilter === 'expired'
                ? 'Tidak ada acara yang melewati masa aktif'
                : tabFilter === 'expiring_soon'
                  ? `Tidak ada acara yang berakhir dalam ${savedWarningDays} hari ke depan`
                  : tabFilter === 'demo'
                    ? 'Belum ada acara yang ditandai sebagai Demo'
                    : 'Tidak ada acara yang cocok'}
            </p>
            <p className="mt-1 text-xs text-mute">
              {query
                ? 'Ubah kata kunci pencarian atau pilih tab filter lain.'
                : 'Pilih tab "Semua" untuk meninjau masa aktif seluruh acara.'}
            </p>
          </div>
        ) : (
          <>
            {/* Tabel Desktop */}
            <div className="hidden overflow-x-auto lg:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-canvas/75 text-xs font-semibold text-mute">
                    <th className="px-5 py-3">Acara &amp; Instansi</th>
                    <th className="px-4 py-3">Tanggal Acara</th>
                    <th className="px-4 py-3">Siklus Aktif</th>
                    <th className="px-4 py-3">Berakhir Pada</th>
                    <th className="px-4 py-3">Demo</th>
                    <th className="px-5 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filteredEvents.map((ev) => {
                    const bucket = classifyRetentionBucket(toRetentionLike(ev), savedWarningDays)
                    const dryRun = dryRunByEventId[ev.id]
                    const dryBusy = dryRunBusyId === ev.id
                    const demoBusy = demoBusyId === ev.id
                    return (
                      <tr key={ev.id} className="align-top transition-colors hover:bg-canvas/55">
                        <td className="px-5 py-3.5">
                          <div className="min-w-[13rem] max-w-[20rem] space-y-1">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-bold text-ink">{ev.name}</span>
                              <RetentionStatusBadge bucket={bucket} />
                            </div>
                            <p className="text-xs text-mute">
                              {ev.tenant_name}
                              {ev.slug ? ` · ${ev.slug}` : ''}
                            </p>
                            {ev.media_purged_at ? (
                              <p className="text-[11px] tabular-nums text-mute">
                                Media dihapus {formatConsoleDateTime(ev.media_purged_at)}
                              </p>
                            ) : (
                              <p className="text-[11px] tabular-nums text-mute">
                                {ev.album_photo_count} foto album · {ev.welcome_backdrop_count} latar TV
                              </p>
                            )}
                            {dryRun && <DryRunSummaryChip result={dryRun} />}
                          </div>
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5 text-xs tabular-nums text-ink">
                          {ev.date ? formatConsoleDate(ev.date) : 'Belum diisi'}
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5 text-xs">
                          <span className="font-semibold tabular-nums text-ink">
                            {ev.effective_retention_days} hari
                          </span>
                          <span className="mt-0.5 block text-[11px] text-mute">
                            {ev.expires_at_manual
                              ? 'Override manual'
                              : ev.retention_days !== null
                                ? 'Khusus acara'
                                : 'Bawaan global'}
                          </span>
                        </td>

                        <td className="whitespace-nowrap px-4 py-3.5 text-xs">
                          <div className="flex items-center gap-1.5">
                            <span className="font-semibold tabular-nums text-ink">
                              {ev.expires_at ? formatConsoleDate(ev.expires_at) : '—'}
                            </span>
                            {ev.expires_at_manual && (
                              <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] font-bold text-mute">
                                Manual
                              </span>
                            )}
                          </div>
                        </td>

                        <td className="px-4 py-3.5">
                          <DemoSwitch
                            checked={ev.is_demo}
                            disabled={demoBusy || demoBusyId !== null}
                            eventName={ev.name}
                            onToggle={() => void handleToggleDemo(ev)}
                          />
                        </td>

                        <td className="px-5 py-3.5 text-right">
                          <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                            <button
                              type="button"
                              disabled={ev.is_demo || dryBusy}
                              title={
                                ev.is_demo
                                  ? 'Acara demo dilindungi dari pemindaian & penghapusan'
                                  : 'Hitung ukuran berkas media di R2 & Supabase Storage'
                              }
                              onClick={() => void handleDryRun(ev)}
                              className="btn-soft !min-h-[34px] !px-2.5 text-xs"
                            >
                              {dryBusy ? (
                                <Loader2 size={13} className="animate-spin" aria-hidden />
                              ) : (
                                <HardDrive size={13} aria-hidden />
                              )}
                              <span>{dryBusy ? 'Memeriksa…' : 'Cek Ukuran'}</span>
                            </button>

                            <button
                              type="button"
                              onClick={() => setExtendingEvent(ev)}
                              className="btn-soft !min-h-[34px] !px-2.5 text-xs"
                            >
                              <CalendarClock size={13} aria-hidden />
                              <span>Perpanjang</span>
                            </button>

                            <button
                              type="button"
                              disabled={ev.is_demo}
                              title={
                                ev.is_demo
                                  ? 'Acara demo dilindungi permanen dan tidak dapat dihapus medianya'
                                  : 'Hapus media acara di R2 & Supabase Storage lalu arsipkan'
                              }
                              onClick={() => setPurgingEvent(ev)}
                              className="btn-absent !min-h-[34px] !px-2.5 text-xs disabled:opacity-45"
                            >
                              <Trash2 size={13} aria-hidden />
                              <span>Hapus Media</span>
                            </button>
                          </div>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Kartu Mobile / Tablet */}
            <ul className="divide-y divide-line lg:hidden">
              {filteredEvents.map((ev) => {
                const bucket = classifyRetentionBucket(toRetentionLike(ev), savedWarningDays)
                const dryRun = dryRunByEventId[ev.id]
                const dryBusy = dryRunBusyId === ev.id
                const demoBusy = demoBusyId === ev.id
                return (
                  <li key={ev.id} className="space-y-3 p-4">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0 space-y-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="text-sm font-bold text-ink">{ev.name}</span>
                          <RetentionStatusBadge bucket={bucket} />
                        </div>
                        <p className="text-xs text-mute">
                          {ev.tenant_name}
                          {ev.slug ? ` · ${ev.slug}` : ''}
                        </p>
                      </div>
                      <DemoSwitch
                        checked={ev.is_demo}
                        disabled={demoBusy || demoBusyId !== null}
                        eventName={ev.name}
                        onToggle={() => void handleToggleDemo(ev)}
                      />
                    </div>

                    <div className="grid grid-cols-2 gap-2 rounded-xl bg-canvas p-2.5 text-xs">
                      <div>
                        <span className="block text-[11px] text-mute">Tanggal Acara</span>
                        <span className="font-semibold tabular-nums text-ink">
                          {ev.date ? formatConsoleDate(ev.date) : 'Belum diisi'}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] text-mute">Berakhir Pada</span>
                        <span className="font-semibold tabular-nums text-ink">
                          {ev.expires_at ? formatConsoleDate(ev.expires_at) : '—'}
                          {ev.expires_at_manual ? ' (Manual)' : ''}
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] text-mute">Siklus Retensi</span>
                        <span className="font-semibold tabular-nums text-ink">
                          {ev.effective_retention_days} hari
                        </span>
                      </div>
                      <div>
                        <span className="block text-[11px] text-mute">Media DB</span>
                        <span className="font-semibold tabular-nums text-ink">
                          {ev.album_photo_count} album · {ev.welcome_backdrop_count} TV
                        </span>
                      </div>
                    </div>

                    {dryRun && <DryRunSummaryChip result={dryRun} />}

                    <div className="flex flex-wrap items-center gap-1.5">
                      <button
                        type="button"
                        disabled={ev.is_demo || dryBusy}
                        onClick={() => void handleDryRun(ev)}
                        className="btn-soft !min-h-[38px] !px-3 text-xs"
                      >
                        {dryBusy ? (
                          <Loader2 size={13} className="animate-spin" aria-hidden />
                        ) : (
                          <HardDrive size={13} aria-hidden />
                        )}
                        <span>{dryBusy ? 'Memeriksa…' : 'Cek Ukuran'}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => setExtendingEvent(ev)}
                        className="btn-soft !min-h-[38px] !px-3 text-xs"
                      >
                        <CalendarClock size={13} aria-hidden />
                        <span>Perpanjang / Ubah</span>
                      </button>
                      <button
                        type="button"
                        disabled={ev.is_demo}
                        onClick={() => setPurgingEvent(ev)}
                        className="btn-absent !min-h-[38px] !px-3 text-xs disabled:opacity-45"
                      >
                        <Trash2 size={13} aria-hidden />
                        <span>Hapus Media</span>
                      </button>
                    </div>
                  </li>
                )
              })}
            </ul>
          </>
        )}
      </section>

      {/* Modal Perpanjang / Ubah Masa Aktif */}
      {extendingEvent && (
        <ExtendRetentionModal
          event={extendingEvent}
          onClose={() => setExtendingEvent(null)}
          onSaved={async (msg) => {
            setExtendingEvent(null)
            toast(msg)
            await loadAll(true)
          }}
        />
      )}

      {/* Modal Konfirmasi Hapus Media */}
      {purgingEvent && (
        <PurgeEventMediaModal
          event={purgingEvent}
          initialDryRun={dryRunByEventId[purgingEvent.id] ?? null}
          onDryRunUpdated={(res) => {
            setDryRunByEventId((prev) => ({ ...prev, [purgingEvent.id]: res }))
          }}
          onClose={() => setPurgingEvent(null)}
          onPurged={async (summaryMessage) => {
            setPurgingEvent(null)
            toast(summaryMessage)
            await loadAll(true)
          }}
        />
      )}
    </div>
  )
}

/* ----------------------------- Sub-Komponen ----------------------------- */

function RetentionStatusBadge({ bucket }: { bucket: RetentionLifecycleBucket }) {
  switch (bucket) {
    case 'demo':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2 py-0.5 text-[10.5px] font-bold text-primary-text">
          <Shield size={10} aria-hidden />
          <span>Demo</span>
        </span>
      )
    case 'purged':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2 py-0.5 text-[10.5px] font-bold text-mute">
          <Archive size={10} aria-hidden />
          <span>Media Dihapus</span>
        </span>
      )
    case 'expired':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-absent-bg px-2 py-0.5 text-[10.5px] font-bold text-absent-text">
          <AlertTriangle size={10} aria-hidden />
          <span>Lewat Masa Aktif</span>
        </span>
      )
    case 'expiring_soon':
      return (
        <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2 py-0.5 text-[10.5px] font-bold text-warn-text">
          <Clock size={10} aria-hidden />
          <span>Segera Berakhir</span>
        </span>
      )
    default:
      return (
        <span className="inline-flex items-center rounded-full bg-primary-bg/70 px-2 py-0.5 text-[10.5px] font-bold text-primary-text">
          Aktif
        </span>
      )
  }
}

function DemoSwitch({
  checked,
  disabled,
  eventName,
  onToggle,
}: {
  checked: boolean
  disabled: boolean
  eventName: string
  onToggle: () => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={`Tandai ${eventName} sebagai Acara Demo`}
      disabled={disabled}
      onClick={onToggle}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border transition-colors ${
        checked
          ? 'border-primary-solid bg-primary-solid'
          : 'border-line bg-subtle hover:bg-line/70'
      } disabled:opacity-50`}
    >
      <span
        aria-hidden
        className={`inline-block h-4 w-4 rounded-full bg-white shadow-sm transition-transform ${
          checked ? 'translate-x-5' : 'translate-x-1'
        }`}
      />
    </button>
  )
}

function DryRunSummaryChip({ result }: { result: ConsolePurgeDryRunResult }) {
  return (
    <div className="mt-1.5 inline-flex flex-wrap items-center gap-x-2 gap-y-0.5 rounded-xl border border-line bg-canvas px-2.5 py-1 text-[11px] text-ink">
      <strong className="tabular-nums">
        {result.object_count} berkas · {formatStorageBytes(result.total_bytes)}
      </strong>
      <span className="text-mute tabular-nums">
        (R2: {result.r2_object_count}
        {result.legacy_supabase_count > 0 ? ` · Supabase: ${result.legacy_supabase_count}` : ''})
      </span>
    </div>
  )
}

/* --------------------- Modal Perpanjang / Ubah Masa Aktif --------------------- */

function ExtendRetentionModal({
  event,
  onClose,
  onSaved,
}: {
  event: ConsoleRetentionEvent
  onClose: () => void
  onSaved: (message: string) => Promise<void>
}) {
  const [customDate, setCustomDate] = useState(() => toDateInputValue(event.expires_at))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const handlePreset = async (days: number) => {
    if (busy) return
    setBusy(true)
    setError(null)
    const res = await consoleApi.updateEventRetention({
      eventId: event.id,
      extendDays: days,
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    await onSaved(
      `Masa aktif "${event.name}" diperpanjang +${days} hari hingga ${formatRetentionDateId(res.data.expires_at)}`,
    )
  }

  const handleCustomDateSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    const iso = dateInputToEndOfDayIso(customDate)
    if (!iso) {
      setError('Pilih tanggal kedaluwarsa yang valid.')
      return
    }
    setBusy(true)
    setError(null)
    const res = await consoleApi.updateEventRetention({
      eventId: event.id,
      expiresAt: iso,
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    await onSaved(
      `Masa aktif "${event.name}" diubah manual ke ${formatRetentionDateId(res.data.expires_at)}`,
    )
  }

  const handleResetAuto = async () => {
    if (busy) return
    setBusy(true)
    setError(null)
    const res = await consoleApi.updateEventRetention({
      eventId: event.id,
      resetAuto: true,
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    await onSaved(
      `Masa aktif "${event.name}" dikembalikan ke perhitungan otomatis (${formatRetentionDateId(res.data.expires_at)})`,
    )
  }

  return (
    <Modal onClose={onClose} title="Perpanjang / Ubah Masa Aktif">
      <div className="space-y-4">
        <div className="rounded-xl border border-line bg-canvas p-3 text-xs">
          <p className="font-bold text-ink">{event.name}</p>
          <p className="mt-0.5 text-mute">
            {event.tenant_name} · Berakhir saat ini:{' '}
            <strong className="tabular-nums text-ink">
              {event.expires_at ? formatRetentionDateId(event.expires_at) : 'Belum diatur'}
            </strong>
            {event.expires_at_manual ? ' (Manual)' : ''}
          </p>
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-absent-bg px-3 py-2 text-xs font-semibold text-absent-text">
            {error}
          </p>
        )}

        <div className="space-y-2">
          <p className="text-xs font-bold text-ink">Perpanjang Cepat (menandai override manual)</p>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
            {EXTEND_RETENTION_PRESETS.map((days) => {
              const previewIso = computeExtendedExpiresAt(event.expires_at, days)
              return (
                <button
                  key={days}
                  type="button"
                  disabled={busy}
                  onClick={() => void handlePreset(days)}
                  className="flex flex-col items-center justify-center rounded-xl border border-line bg-surface px-3 py-2.5 text-center transition-colors hover:border-primary-solid hover:bg-primary-bg/40 disabled:opacity-50"
                >
                  <span className="text-sm font-bold tabular-nums text-ink">+{days} hari</span>
                  <span className="mt-0.5 text-[10.5px] tabular-nums text-mute">
                    s.d. {formatConsoleDate(previewIso)}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        <form onSubmit={handleCustomDateSubmit} className="space-y-2.5 border-t border-line pt-3.5">
          <label htmlFor="custom-expires-date" className="block text-xs font-bold text-ink">
            Atau Pilih Tanggal Berakhir Kustom
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="custom-expires-date"
              type="date"
              value={customDate}
              onChange={(e) => setCustomDate(e.target.value)}
              disabled={busy}
              className="field !min-h-[42px] flex-1 text-sm tabular-nums"
              required
            />
            <button
              type="submit"
              disabled={busy || !customDate}
              className="btn-primary !min-h-[42px] !px-4 text-xs font-bold"
            >
              {busy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <Check size={14} aria-hidden />}
              <span>Simpan Tanggal</span>
            </button>
          </div>
          <p className="text-[11px] text-mute">
            Mengatur tanggal secara manual mengunci <code className="font-mono">expires_at_manual = true</code> sehingga perubahan tanggal acara tidak menimpanya.
          </p>
        </form>

        {event.expires_at_manual && (
          <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
            <span className="text-xs text-mute">Ingin kembali mengikuti tanggal acara?</span>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleResetAuto()}
              className="btn-soft !min-h-[36px] !px-3 text-xs font-bold"
            >
              <RotateCcw size={13} aria-hidden />
              <span>Hitung Otomatis</span>
            </button>
          </div>
        )}
      </div>
    </Modal>
  )
}

/* --------------------- Modal Konfirmasi Hapus Media --------------------- */

function PurgeEventMediaModal({
  event,
  initialDryRun,
  onDryRunUpdated,
  onClose,
  onPurged,
}: {
  event: ConsoleRetentionEvent
  initialDryRun: ConsolePurgeDryRunResult | null
  onDryRunUpdated: (res: ConsolePurgeDryRunResult) => void
  onClose: () => void
  onPurged: (summaryMessage: string) => Promise<void>
}) {
  const [dryRun, setDryRun] = useState<ConsolePurgeDryRunResult | null>(initialDryRun)
  const [checking, setChecking] = useState(!initialDryRun)
  const [purging, setPurging] = useState(false)
  const [confirmInput, setConfirmInput] = useState('')
  const [error, setError] = useState<string | null>(null)

  const onDryRunUpdatedRef = useRef(onDryRunUpdated)
  useEffect(() => {
    onDryRunUpdatedRef.current = onDryRunUpdated
  }, [onDryRunUpdated])

  const runDryCheck = useCallback(async () => {
    setChecking(true)
    setError(null)
    const res = await purgeEventMediaDryRun(event.id)
    setChecking(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setDryRun(res.data)
    onDryRunUpdatedRef.current(res.data)
  }, [event.id])

  useEffect(() => {
    if (!initialDryRun) {
      void runDryCheck()
    }
  }, [initialDryRun, runDryCheck])

  const canConfirm =
    !checking &&
    !purging &&
    dryRun !== null &&
    validatePurgeConfirmation({
      typed: confirmInput,
      eventSlug: event.slug,
      dryRunObjectCount: dryRun.object_count,
    })

  const handleConfirmPurge = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canConfirm) return

    setPurging(true)
    setError(null)
    const res = await purgeEventMediaExecute(event.id)
    setPurging(false)

    if (!res.ok) {
      setError(res.message)
      return
    }

    const r = res.data
    const summary =
      r.failed_keys.length > 0
        ? `Media "${event.name}" dihapus (${r.deleted_total_count} berkas, ${formatStorageBytes(r.reclaimed_bytes)}; ${r.failed_keys.length} gagal) & acara diarsipkan`
        : `Media "${event.name}" dihapus permanen (${r.deleted_total_count} berkas · ${formatStorageBytes(r.reclaimed_bytes)}) & acara diarsipkan`

    await onPurged(summary)
  }

  return (
    <Modal onClose={onClose} title="Hapus Media Acara Permanen">
      <form onSubmit={handleConfirmPurge} className="space-y-4">
        <div className="flex items-start gap-2.5 rounded-xl border border-absent-text/30 bg-absent-bg/80 p-3 text-xs text-absent-text">
          <AlertTriangle size={16} className="mt-0.5 shrink-0" aria-hidden />
          <div className="space-y-1">
            <p className="font-bold">Tindakan ini permanen dan tidak dapat dibatalkan.</p>
            <p className="leading-relaxed opacity-95">
              Seluruh berkas foto, video, dan audio untuk <strong>{event.name}</strong> di Cloudflare R2 dan Supabase Storage akan dihapus, referensi media dibersihkan agar tidak muncul gambar rusak, lalu acara diarsipkan. Data teks &amp; daftar tamu tetap aman.
            </p>
          </div>
        </div>

        {/* Ringkasan Dry Run */}
        <div className="space-y-2 rounded-xl border border-line bg-canvas p-3.5 text-xs">
          <div className="flex items-center justify-between gap-2">
            <span className="font-bold text-ink">Hasil Pemeriksaan Penyimpanan (Dry Run)</span>
            <button
              type="button"
              disabled={checking || purging}
              onClick={() => void runDryCheck()}
              className="inline-flex items-center gap-1 text-[11px] font-bold text-primary-text hover:underline disabled:opacity-50"
            >
              <RefreshCw size={11} className={checking ? 'animate-spin' : ''} aria-hidden />
              <span>Periksa Ulang</span>
            </button>
          </div>

          {checking ? (
            <div className="flex items-center gap-2 py-2 text-mute">
              <Loader2 size={14} className="animate-spin" aria-hidden />
              <span>Memindai objek Cloudflare R2 &amp; legacy Supabase Storage…</span>
            </div>
          ) : dryRun ? (
            <div className="space-y-2">
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                <div className="rounded-lg bg-surface p-2 ring-1 ring-line">
                  <span className="block text-[10.5px] text-mute">Total Berkas</span>
                  <span className="text-base font-bold tabular-nums text-ink">
                    {dryRun.object_count}
                  </span>
                </div>
                <div className="rounded-lg bg-surface p-2 ring-1 ring-line">
                  <span className="block text-[10.5px] text-mute">Ruang Dibebaskan</span>
                  <span className="text-base font-bold tabular-nums text-ink">
                    {formatStorageBytes(dryRun.total_bytes)}
                  </span>
                </div>
                <div className="col-span-2 rounded-lg bg-surface p-2 ring-1 ring-line sm:col-span-1">
                  <span className="block text-[10.5px] text-mute">Rincian Sumber</span>
                  <span className="text-xs font-semibold tabular-nums text-ink">
                    R2: {dryRun.r2_object_count} · Legacy: {dryRun.legacy_supabase_count}
                  </span>
                </div>
              </div>

              {!dryRun.r2_configured && (
                <p className="text-[11px] text-warn-text">
                  Catatan: Variabel lingkungan R2 (`MEDIA_S3_*`) belum aktif pada fungsi server; hanya legacy Supabase Storage yang dipindai.
                </p>
              )}

              {dryRun.sample_keys.length > 0 && (
                <details className="rounded-lg bg-surface px-2.5 py-2 ring-1 ring-line">
                  <summary className="cursor-pointer text-[11px] font-semibold text-mute">
                    Lihat contoh key yang akan dihapus ({dryRun.sample_keys.length})
                  </summary>
                  <ul className="mt-1.5 max-h-32 space-y-0.5 overflow-y-auto font-mono text-[10.5px] text-ink">
                    {dryRun.sample_keys.map((key) => (
                      <li key={key} className="truncate">
                        {key}
                      </li>
                    ))}
                  </ul>
                </details>
              )}
            </div>
          ) : (
            <p className="text-mute">Hasil pemeriksaan belum tersedia.</p>
          )}
        </div>

        {error && (
          <p role="alert" className="rounded-xl bg-absent-bg px-3 py-2 text-xs font-semibold text-absent-text">
            {error}
          </p>
        )}

        {/* Input Konfirmasi */}
        <div className="space-y-1.5">
          <label htmlFor="purge-confirm-input" className="block text-xs font-bold text-ink">
            Konfirmasi Penghapusan
          </label>
          <p className="text-xs text-mute">
            {event.slug ? (
              <>
                Ketik slug acara <code className="rounded bg-subtle px-1.5 py-0.5 font-mono text-ink">{event.slug}</code> atau jumlah berkas{' '}
                <code className="rounded bg-subtle px-1.5 py-0.5 font-mono tabular-nums text-ink">
                  {dryRun ? dryRun.object_count : '…'}
                </code>{' '}
                untuk melanjutkan.
              </>
            ) : (
              <>
                Ketik jumlah berkas{' '}
                <code className="rounded bg-subtle px-1.5 py-0.5 font-mono tabular-nums text-ink">
                  {dryRun ? dryRun.object_count : '…'}
                </code>{' '}
                untuk melanjutkan.
              </>
            )}
          </p>
          <input
            id="purge-confirm-input"
            type="text"
            autoComplete="off"
            value={confirmInput}
            onChange={(e) => setConfirmInput(e.target.value)}
            disabled={checking || purging || !dryRun}
            placeholder={event.slug ? `Ketik "${event.slug}" atau "${dryRun?.object_count ?? ''}"` : `Ketik "${dryRun?.object_count ?? ''}"`}
            className="field !min-h-[42px] text-sm"
          />
        </div>

        <div className="flex items-center justify-end gap-2 border-t border-line pt-3">
          <button
            type="button"
            disabled={purging}
            onClick={onClose}
            className="btn-soft !min-h-[40px] !px-4 text-xs font-bold"
          >
            Batal
          </button>
          <button
            type="submit"
            disabled={!canConfirm}
            className="btn !min-h-[40px] !px-4 bg-absent-solid text-xs font-bold text-white hover:brightness-95 disabled:opacity-45"
          >
            {purging ? (
              <Loader2 size={14} className="animate-spin" aria-hidden />
            ) : (
              <Trash2 size={14} aria-hidden />
            )}
            <span>{purging ? 'Menghapus Media…' : 'Hapus Media Permanen'}</span>
          </button>
        </div>
      </form>
    </Modal>
  )
}
