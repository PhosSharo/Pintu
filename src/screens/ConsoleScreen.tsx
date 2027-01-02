/**
 * Konsol Superadmin — INTERNAL.
 *
 * Layar ini tidak pernah ditautkan dari aplikasi pelanggan maupun staf.
 * Aksesnya dijaga tiga lapis:
 *   1. Sesi konsol (email + kata sandi) memakai klien Supabase terpisah.
 *   2. `console_me` menolak akun yang tidak terdaftar di tabel superadmins.
 *   3. Setiap RPC konsol memeriksa ulang status superadmin di server.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import {
  Activity,
  AlertTriangle,
  Building2,
  Check,
  ChevronDown,
  ChevronUp,
  ClipboardList,
  Clock,
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Link2,
  Loader2,
  LogOut,
  MessageSquareText,
  Pencil,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  ShieldX,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  UserCog,
  UserPlus,
  X,
} from 'lucide-react'
import {
  buildActivationLink,
  consoleApi,
  consoleSignIn,
  consoleSignOut,
  createEoAdmin,
  deleteEoAdmin,
  deleteTenant,
  endSupportSessionFromConsole,
  formatActivationCode,
  formatConsoleDate,
  formatConsoleDateTime,
  generatePassword,
  getTenantLifecycleStatus,
  isTenantExpired,
  listEoAdmins,
  matchesConsoleTenantQuery,
  resetEoAdminPassword,
  startSupportMode,
  updateEoAdmin,
  updateTenantDetails,
  useConsoleAuth,
  type ConsoleActivity,
  type ConsoleCreatedTenant,
  type ConsoleEoAdmin,
  type ConsoleEvent,
  type ConsolePendingActivationCode,
  type ConsoleSupportRow,
  type ConsoleTenant,
  type ConsoleTenantEventCode,
  type ConsoleTenantStatusFilter,
  type SupportSessionInfo,
} from '../lib/console'
import { buildCrewAccessUrl, normalizeEventCode } from '../lib/eventPass'
import {
  ALL_TEMPLATE_IDS,
  DEFAULT_INCLUDED_TEMPLATE_IDS,
  INVITATION_TEMPLATES,
  type InvitationTemplateId,
} from '../features/invitation/schema'
import ConsoleTemplateCatalogAndRequests from '../features/console/ConsoleTemplateCatalogAndRequests'
import ConsoleRetentionSection from '../features/console/ConsoleRetentionSection'
import ConsolePackageControlCenter, {
  ActiveModuleChips,
  CreateEventWithPackageModal,
  EventPackageDrawer,
  PackagePresetPill,
} from '../features/console/ConsolePackageControlCenter'
import {
  PACKAGE_PRESET_META,
  resolveEventEntitlements,
  resolveEventPackagePreset,
  type PackagePreset,
} from '../lib/entitlements'
import { isSupabaseConfigured } from '../lib/supabase'
import { ThemeToggleButton } from '../components/ThemeToggle'
import { SelectDropdown, useToast } from '../components/ui'
import { RingsIcon } from '../icons'

type ConsoleTab = 'instansi' | 'paket' | 'katalog' | 'retensi' | 'akun' | 'dukungan'

async function copyToClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text)
      return true
    }
    const area = document.createElement('textarea')
    area.value = text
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

export default function ConsoleScreen() {
  const { ready, identity } = useConsoleAuth()

  if (!isSupabaseConfigured) {
    return (
      <ConsoleShell title="Konsol Superadmin NERO">
        <p className="card p-6 text-base text-mute">Supabase belum dikonfigurasi pada lingkungan ini.</p>
      </ConsoleShell>
    )
  }

  if (!ready) {
    return (
      <ConsoleShell title="Konsol Superadmin NERO">
        <p className="card flex items-center gap-2 p-6 text-base text-mute">
          <Loader2 size={18} className="animate-spin" aria-hidden /> Memeriksa sesi konsol…
        </p>
      </ConsoleShell>
    )
  }

  if (!identity) return <ConsoleSignIn />

  return <ConsoleWorkspace identity={identity} />
}

/* ---------------------------------- Kerangka --------------------------------- */

function ConsoleShell({
  title,
  subtitle,
  actions,
  children,
}: {
  title: string
  subtitle?: string
  actions?: ReactNode
  children: ReactNode
}) {
  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-canvas">
      <header className="no-print flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))] sm:px-6">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <RingsIcon size={22} />
          </span>
          <div className="min-w-0">
            <h1 className="truncate font-display text-lg font-semibold text-ink sm:text-xl">{title}</h1>
            {subtitle && <p className="truncate text-xs text-mute">{subtitle}</p>}
          </div>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <ThemeToggleButton variant="pill" />
          {actions}
        </div>
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto px-4 py-5 pb-[max(1.5rem,env(safe-area-inset-bottom))] sm:px-6 [overscroll-behavior:contain]">
        {children}
      </main>
    </div>
  )
}

/* ---------------------------------- Masuk ----------------------------------- */

function ConsoleSignIn() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    const res = await consoleSignIn(email, password)
    setBusy(false)
    if (!res.ok) setError(res.message ?? 'Gagal masuk konsol.')
  }

  return (
    <main className="flex min-h-[100dvh] w-full flex-col overflow-y-auto bg-canvas px-4 pb-[max(1.5rem,env(safe-area-inset-bottom))] pt-[max(1rem,env(safe-area-inset-top))] sm:px-6 [overscroll-behavior:contain]">
      <div className="flex w-full shrink-0 justify-end">
        <ThemeToggleButton variant="icon" />
      </div>
      <div className="mx-auto my-auto w-full max-w-md space-y-4 py-4">
        <div className="text-center">
          <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <ShieldCheck size={30} aria-hidden />
          </span>
          <h1 className="font-display text-3xl font-semibold text-ink">Konsol Superadmin NERO</h1>
          <p className="mt-1 text-sm text-mute">Area internal. Hanya untuk pengelola layanan NERO.</p>
        </div>

        <form className="card space-y-4 p-6" onSubmit={submit}>
          <div>
            <label className="label" htmlFor="console-email">
              Email Superadmin
            </label>
            <input
              id="console-email"
              type="email"
              autoComplete="username"
              className="field"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="console-password">
              Kata Sandi
            </label>
            <input
              id="console-password"
              type="password"
              autoComplete="current-password"
              className="field"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {error && (
            <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
              {error}
            </p>
          )}
          <button type="submit" className="btn-primary w-full" disabled={busy}>
            {busy ? <Loader2 size={19} className="animate-spin" aria-hidden /> : <ShieldCheck size={19} aria-hidden />}
            {busy ? 'Memeriksa…' : 'Masuk Konsol'}
          </button>
        </form>

        <p className="text-center text-xs text-mute">
          Sesi konsol terpisah dari aplikasi pelanggan dan staf.
        </p>
      </div>
    </main>
  )
}

/* ----------------------------- Utilitas interaksi ----------------------------- */

/** Tombol salin 1-ketuk dengan umpan balik inline "Tersalin" selama 2 detik. */
function InlineCopyButton({
  value,
  label,
  toastMessage,
  icon = 'copy',
  size = 'xs',
  variant = 'soft',
}: {
  value: string
  label: string
  toastMessage: string
  icon?: 'copy' | 'link'
  size?: 'xs' | 'sm'
  variant?: 'soft' | 'tint'
}) {
  const toast = useToast()
  const [copied, setCopied] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  const handleCopy = async () => {
    const ok = await copyToClipboard(value)
    if (!ok) {
      toast('Peramban menolak papan klip. Salin teks secara manual.')
      return
    }
    setCopied(true)
    toast(toastMessage)
    clearTimeout(timerRef.current)
    timerRef.current = setTimeout(() => setCopied(false), 2000)
  }

  const sizeClass =
    size === 'sm'
      ? 'min-h-[38px] px-3 text-xs'
      : 'min-h-[32px] px-2.5 text-[11px]'

  const variantClass = copied
    ? 'border-primary-solid/40 bg-primary-bg text-primary-text'
    : variant === 'tint'
      ? 'border-primary-solid/25 bg-primary-bg/70 text-primary-text hover:bg-primary-bg'
      : 'border-line bg-surface text-ink hover:bg-subtle'

  const IconComponent = copied ? Check : icon === 'link' ? Link2 : Copy

  return (
    <button
      type="button"
      onClick={() => void handleCopy()}
      className={`inline-flex shrink-0 select-none items-center justify-center gap-1.5 rounded-lg border font-semibold transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.97] ${sizeClass} ${variantClass}`}
    >
      <IconComponent size={size === 'sm' ? 14 : 13} aria-hidden />
      <span>{copied ? 'Tersalin' : label}</span>
    </button>
  )
}

/**
 * Konfirmasi 2-ketuk yang aman tanpa `window.confirm()`.
 * Ketukan pertama membuka pilihan inline "Yakin ...?" + "Batal" yang otomatis
 * kembali tenang setelah 6 detik bila tidak dilanjutkan.
 */
function TwoTapConfirmButton({
  idleLabel,
  confirmLabel,
  busyLabel,
  busy = false,
  disabled = false,
  tone = 'danger',
  size = 'sm',
  icon,
  title,
  onConfirm,
}: {
  idleLabel: string
  confirmLabel: string
  busyLabel?: string
  busy?: boolean
  disabled?: boolean
  tone?: 'danger' | 'warn'
  size?: 'xs' | 'sm'
  icon?: ReactNode
  title?: string
  onConfirm: () => void | Promise<void>
}) {
  const [armed, setArmed] = useState(false)
  const timerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(timerRef.current), [])

  useEffect(() => {
    if (!armed) return
    timerRef.current = setTimeout(() => setArmed(false), 6000)
    return () => clearTimeout(timerRef.current)
  }, [armed])

  const heightClass = size === 'xs' ? '!min-h-[34px] !px-2.5 text-xs' : '!min-h-[38px] !px-3 text-xs'

  if (armed) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1.5">
        <button
          type="button"
          disabled={busy || disabled}
          onClick={async () => {
            clearTimeout(timerRef.current)
            await onConfirm()
            setArmed(false)
          }}
          className={`btn ${heightClass} ${
            tone === 'danger'
              ? 'bg-absent-solid text-white hover:brightness-95'
              : 'bg-warn-text text-white hover:brightness-95'
          }`}
        >
          {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : null}
          <span>{busy ? busyLabel ?? 'Memproses…' : confirmLabel}</span>
        </button>
        <button
          type="button"
          disabled={busy}
          onClick={() => {
            clearTimeout(timerRef.current)
            setArmed(false)
          }}
          className={`btn-soft ${heightClass}`}
        >
          Batal
        </button>
      </span>
    )
  }

  return (
    <button
      type="button"
      disabled={busy || disabled}
      title={title}
      onClick={() => setArmed(true)}
      className={`${tone === 'danger' ? 'btn-absent' : 'btn-danger'} ${heightClass}`}
    >
      {busy ? <Loader2 size={13} className="animate-spin" aria-hidden /> : icon}
      <span>{busy ? busyLabel ?? 'Memproses…' : idleLabel}</span>
    </button>
  )
}

/* -------------------------------- Ruang kerja -------------------------------- */

function ConsoleWorkspace({ identity }: { identity: { id: string; email: string; name: string } }) {
  const [tab, setTab] = useState<ConsoleTab>('instansi')
  const [tenants, setTenants] = useState<ConsoleTenant[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<ConsoleTenant | null>(null)
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<ConsoleTenant | null>(null)
  const [deleting, setDeleting] = useState<ConsoleTenant | null>(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<ConsoleTenantStatusFilter>('semua')
  const [rowBusyKey, setRowBusyKey] = useState<string | null>(null)
  const [pendingTemplateRequests, setPendingTemplateRequests] = useState(0)
  const [expiredRetentionCount, setExpiredRetentionCount] = useState(0)

  const toast = useToast()
  const origin = typeof window !== 'undefined' ? window.location.origin : ''

  const loadPendingRequestCount = useCallback(async () => {
    const res = await consoleApi.listTemplateRequests()
    if (!res.ok) return
    setPendingTemplateRequests(res.data.filter((r) => r.status === 'pending').length)
  }, [])

  const loadExpiredRetentionCount = useCallback(async () => {
    const res = await consoleApi.listRetentionEvents()
    if (!res.ok) return
    const nowMs = Date.now()
    const expired = res.data.filter(
      (ev) => !ev.is_demo && !ev.media_purged_at && ev.expires_at && Date.parse(ev.expires_at) <= nowMs,
    ).length
    setExpiredRetentionCount(expired)
  }, [])

  const loadTenants = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true)
    const res = await consoleApi.listTenants()
    setLoading(false)
    setRefreshing(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setError(null)
    setTenants(res.data)
  }, [])

  // Induk hanya menghitung ulang lencana (tidak memuat ulang seluruh daftar instansi) saat
  // anting permintaan berkembang — mencegah siklus render → fetch → render.
  const handleTemplateRequestsChanged = useCallback((pending: number) => {
    setPendingTemplateRequests((prev) => (prev === pending ? prev : pending))
  }, [])

  const handleExpiredRetentionCountChanged = useCallback((expired: number) => {
    setExpiredRetentionCount((prev) => (prev === expired ? prev : expired))
  }, [])

  useEffect(() => {
    void loadTenants()
    void loadPendingRequestCount()
    void loadExpiredRetentionCount()
  }, [loadTenants, loadPendingRequestCount, loadExpiredRetentionCount])

  const counts = useMemo(() => {
    let aktif = 0
    let belumDipakai = 0
    let nonaktif = 0
    for (const t of tenants) {
      const state = getTenantLifecycleStatus(t)
      if (state === 'aktif') aktif += 1
      else if (state === 'belum_dipakai') belumDipakai += 1
      else nonaktif += 1
    }
    return {
      total: tenants.length,
      aktif,
      belumDipakai,
      nonaktif,
    }
  }, [tenants])

  const filtered = useMemo(() => {
    return tenants.filter((t) => {
      if (statusFilter !== 'semua' && getTenantLifecycleStatus(t) !== statusFilter) {
        return false
      }
      return matchesConsoleTenantQuery(t, query)
    })
  }, [tenants, statusFilter, query])

  const patchTenant = useCallback(
    (tenantId: string, updater: (prev: ConsoleTenant) => ConsoleTenant) => {
      setTenants((prev) => prev.map((t) => (t.id === tenantId ? updater(t) : t)))
    },
    [],
  )

  const handleRegenerateCode = useCallback(
    async (tenant: ConsoleTenant) => {
      const key = `regen:${tenant.id}`
      setRowBusyKey(key)
      setError(null)
      const res = await consoleApi.issueActivationCode(tenant.id, 30)
      setRowBusyKey(null)
      if (!res.ok) {
        setError(res.message)
        return
      }
      const nowIso = new Date().toISOString()
      patchTenant(tenant.id, (prev) => ({
        ...prev,
        pending_codes: 1,
        activation_codes: [
          {
            id: `issued-${tenant.id}-${Date.now()}`,
            code_display: res.data.activation_code,
            expires_at: res.data.code_expires_at,
            label: null,
            created_at: nowIso,
          },
        ],
      }))
      toast(
        res.data.revoked_count > 0
          ? `Kode baru dibuat untuk ${tenant.name}; ${res.data.revoked_count} kode lama dicabut`
          : `Kode baru dibuat untuk ${tenant.name}`,
      )
      void loadTenants()
    },
    [loadTenants, patchTenant, toast],
  )

  const handleQuickDeleteZeroEventTenant = useCallback(
    async (tenant: ConsoleTenant) => {
      const key = `delete:${tenant.id}`
      setRowBusyKey(key)
      setError(null)
      const res = await deleteTenant(tenant.id)
      setRowBusyKey(null)
      if (!res.ok) {
        setError(res.message)
        return
      }
      if (selected?.id === tenant.id) setSelected(null)
      setTenants((prev) => prev.filter((t) => t.id !== tenant.id))
      toast(
        res.data.deleted_accounts > 0
          ? `${res.data.tenant_name || tenant.name} dihapus beserta ${res.data.deleted_accounts} akun admin`
          : `${res.data.tenant_name || tenant.name} dihapus permanen`,
      )
      void loadTenants()
    },
    [loadTenants, selected?.id, toast],
  )

  const filterPills: { id: ConsoleTenantStatusFilter; label: string; count: number }[] = [
    { id: 'semua', label: 'Semua', count: counts.total },
    { id: 'aktif', label: 'Aktif', count: counts.aktif },
    { id: 'belum_dipakai', label: 'Belum Dipakai', count: counts.belumDipakai },
    { id: 'nonaktif', label: 'Nonaktif/Selesai', count: counts.nonaktif },
  ]

  return (
    <ConsoleShell
      title="Konsol Superadmin NERO"
      subtitle={`${identity.name || identity.email} · Superadmin`}
      actions={
        <>
          <nav className="flex items-center gap-1 rounded-2xl bg-subtle p-1" aria-label="Menu konsol">
            {(
              [
                { id: 'instansi', label: 'Instansi', badge: 0 },
                { id: 'paket', label: 'Paket & Modul', badge: 0 },
                { id: 'katalog', label: 'Katalog & Permintaan', badge: pendingTemplateRequests },
                { id: 'retensi', label: 'Retensi & Penyimpanan', badge: expiredRetentionCount },
                { id: 'akun', label: 'Akun Admin EO', badge: 0 },
                { id: 'dukungan', label: 'Dukungan & Jejak', badge: 0 },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                aria-current={tab === item.id ? 'page' : undefined}
                className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-sm font-semibold transition-colors duration-150 ${
                  tab === item.id ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                }`}
              >
                <span>{item.label}</span>
                {item.badge > 0 && (
                  <span className="inline-flex min-w-[20px] items-center justify-center rounded-full bg-warn-bg px-1.5 py-0.5 text-[11px] font-bold tabular-nums leading-none text-warn-text">
                    {item.badge > 99 ? '99+' : item.badge}
                  </span>
                )}
              </button>
            ))}
          </nav>
          <button
            type="button"
            className="btn-soft !min-h-[38px] !px-3.5 text-sm"
            onClick={() => void consoleSignOut()}
          >
            <LogOut size={15} aria-hidden /> Keluar
          </button>
        </>
      }
    >
      {tab === 'instansi' ? (
        <div className="mx-auto max-w-6xl space-y-4">
          {pendingTemplateRequests > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-warn-text/25 bg-warn-bg/75 px-4 py-3 text-xs font-semibold text-warn-text">
              <span>
                Ada <strong className="tabular-nums">{pendingTemplateRequests}</strong> permintaan pembelian tema menunggu persetujuan.
              </span>
              <button
                type="button"
                onClick={() => setTab('katalog')}
                className="inline-flex min-h-[32px] items-center rounded-lg bg-surface px-3 text-xs font-bold text-ink ring-1 ring-line transition-colors hover:bg-subtle"
              >
                Buka Antrean Permintaan
              </button>
            </div>
          )}

          {/* Bilah KPI ringkas satu baris */}
          <div
            className="card grid grid-cols-2 divide-y divide-line overflow-hidden sm:grid-cols-4 sm:divide-x sm:divide-y-0"
            aria-label="Ringkasan instansi"
          >
            <KpiCell
              label="Total Instansi"
              value={counts.total}
              active={statusFilter === 'semua'}
              onClick={() => setStatusFilter('semua')}
            />
            <KpiCell
              label="Aktif"
              value={counts.aktif}
              tone="primary"
              active={statusFilter === 'aktif'}
              onClick={() => setStatusFilter('aktif')}
            />
            <KpiCell
              label="Belum Dipakai"
              value={counts.belumDipakai}
              active={statusFilter === 'belum_dipakai'}
              onClick={() => setStatusFilter('belum_dipakai')}
            />
            <KpiCell
              label="Nonaktif / Selesai"
              value={counts.nonaktif}
              tone={counts.nonaktif > 0 ? 'warn' : 'default'}
              active={statusFilter === 'nonaktif'}
              onClick={() => setStatusFilter('nonaktif')}
            />
          </div>

          <section className="card overflow-hidden">
            {/* Bilah aksi & filter */}
            <div className="space-y-3 border-b border-line p-4 sm:p-5">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="relative min-w-[14rem] flex-1 sm:max-w-sm">
                  <Search
                    size={16}
                    className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
                    aria-hidden
                  />
                  <input
                    type="search"
                    className="field !min-h-[42px] !pl-9 !pr-9 text-sm [&::-webkit-search-cancel-button]:hidden"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Cari instansi, kode lisensi, atau Kode Acara…"
                    aria-label="Cari instansi, kode lisensi, atau Kode Acara"
                  />
                  {query && (
                    <button
                      type="button"
                      onClick={() => setQuery('')}
                      aria-label="Hapus pencarian"
                      className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg bg-subtle text-ink transition-colors hover:bg-line/70"
                    >
                      <X size={14} aria-hidden />
                    </button>
                  )}
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    className="btn-soft !min-h-[42px] !px-3 text-sm"
                    disabled={refreshing}
                    onClick={() => void loadTenants(true)}
                    aria-label="Muat ulang daftar instansi"
                  >
                    <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} aria-hidden />
                    <span className="hidden sm:inline">Muat Ulang</span>
                  </button>
                  <button
                    type="button"
                    className="btn-primary !min-h-[42px] !px-4 text-sm"
                    onClick={() => setCreating(true)}
                  >
                    <Plus size={16} aria-hidden /> Buat Baru
                  </button>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label="Saring status instansi">
                {filterPills.map((pill) => {
                  const active = statusFilter === pill.id
                  return (
                    <button
                      key={pill.id}
                      type="button"
                      aria-pressed={active}
                      onClick={() => setStatusFilter(pill.id)}
                      className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-[transform,background-color,border-color,color] duration-150 active:scale-[0.97] ${
                        active
                          ? 'border-primary-solid bg-primary-solid text-white'
                          : 'border-line bg-surface text-ink hover:bg-subtle'
                      }`}
                    >
                      <span>{pill.label}</span>
                      <span
                        className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
                          active ? 'bg-white/20 text-white' : 'bg-subtle text-mute'
                        }`}
                      >
                        {pill.count}
                      </span>
                    </button>
                  )
                })}
              </div>
            </div>

            {error && (
              <div className="border-b border-line bg-warn-bg/70 px-5 py-3">
                <p role="alert" className="text-sm font-semibold text-warn-text">
                  {error}
                </p>
              </div>
            )}

            {loading ? (
              <div className="space-y-2 p-5" role="status" aria-label="Memuat daftar instansi" aria-busy="true">
                {[0, 1, 2, 3].map((i) => (
                  <div key={i} className="skeleton h-16 rounded-xl border border-line" />
                ))}
              </div>
            ) : filtered.length === 0 ? (
              <div className="px-6 py-12 text-center">
                <p className="text-base font-semibold text-ink">
                  {tenants.length === 0 ? 'Belum ada instansi terdaftar' : 'Tidak ada instansi yang cocok'}
                </p>
                <p className="mt-1 text-sm text-mute">
                  {tenants.length === 0
                    ? 'Buat instansi baru untuk menerbitkan kode aktivasi pertama.'
                    : 'Ubah kata kunci pencarian atau pilih filter status lain.'}
                </p>
                {tenants.length > 0 && (query || statusFilter !== 'semua') && (
                  <button
                    type="button"
                    className="btn-soft mt-4 !min-h-[40px] !px-4 text-sm"
                    onClick={() => {
                      setQuery('')
                      setStatusFilter('semua')
                    }}
                  >
                    Tampilkan Semua
                  </button>
                )}
              </div>
            ) : (
              <>
                {/* Tabel Desktop */}
                <div className="hidden overflow-x-auto md:block">
                  <table className="w-full border-collapse text-left">
                    <thead>
                      <tr className="border-b border-line bg-canvas/75 text-xs font-semibold text-mute">
                        <th className="px-5 py-3">Instansi</th>
                        <th className="px-4 py-3">Lisensi &amp; Kode Acara</th>
                        <th className="px-4 py-3">Kuota &amp; Aktivitas</th>
                        <th className="px-5 py-3 text-right">Aksi</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-line">
                      {filtered.map((t) => {
                        const regenBusy = rowBusyKey === `regen:${t.id}`
                        const deleteBusy = rowBusyKey === `delete:${t.id}`
                        return (
                          <tr key={t.id} className="align-top transition-colors hover:bg-canvas/55">
                            <td className="px-5 py-3.5">
                              <div className="min-w-[11rem] max-w-[17rem]">
                                <div className="flex flex-wrap items-center gap-2">
                                  <button
                                    type="button"
                                    onClick={() => setSelected(t)}
                                    className="truncate text-left text-sm font-bold text-ink underline-offset-2 hover:text-primary-text hover:underline"
                                  >
                                    {t.name}
                                  </button>
                                  <TenantLifecycleBadge tenant={t} />
                                </div>
                                <p className="mt-1 text-xs tabular-nums text-mute">
                                  Aktif s.d. {formatConsoleDate(t.valid_until)}
                                </p>
                              </div>
                            </td>

                            <td className="px-4 py-3.5">
                              <TenantCodesSummary
                                tenant={t}
                                origin={origin}
                                regenBusy={regenBusy}
                                onRegenerate={() => void handleRegenerateCode(t)}
                                onOpenDetail={() => setSelected(t)}
                              />
                            </td>

                            <td className="px-4 py-3.5">
                              <div className="whitespace-nowrap text-xs">
                                <p className="font-semibold tabular-nums text-ink">
                                  {t.used_events}/{t.max_events} acara · {t.total_staff} staf
                                </p>
                                <p className="mt-1 tabular-nums text-mute">
                                  {formatConsoleDateTime(t.last_activity_at)}
                                </p>
                              </div>
                            </td>

                            <td className="px-5 py-3.5 text-right">
                              <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  className="btn-soft !min-h-[34px] !px-2.5 text-xs"
                                  onClick={() => setSelected(t)}
                                >
                                  Detail
                                </button>
                                <button
                                  type="button"
                                  className="btn-soft !min-h-[34px] !px-2.5 text-xs"
                                  onClick={() => setEditing(t)}
                                >
                                  <Pencil size={13} aria-hidden /> Ubah
                                </button>
                                {t.used_events === 0 ? (
                                  <TwoTapConfirmButton
                                    size="xs"
                                    idleLabel="Hapus"
                                    confirmLabel="Yakin Hapus?"
                                    busyLabel="Menghapus…"
                                    busy={deleteBusy}
                                    disabled={rowBusyKey !== null}
                                    icon={<Trash2 size={13} aria-hidden />}
                                    onConfirm={() => handleQuickDeleteZeroEventTenant(t)}
                                  />
                                ) : (
                                  <button
                                    type="button"
                                    className="btn-absent !min-h-[34px] !px-2.5 text-xs"
                                    onClick={() => setDeleting(t)}
                                  >
                                    <Trash2 size={13} aria-hidden /> Hapus
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                      })}
                    </tbody>
                  </table>
                </div>

                {/* Kartu Mobile */}
                <ul className="divide-y divide-line md:hidden">
                  {filtered.map((t) => {
                    const regenBusy = rowBusyKey === `regen:${t.id}`
                    const deleteBusy = rowBusyKey === `delete:${t.id}`
                    return (
                      <li key={t.id} className="space-y-3 p-4">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setSelected(t)}
                                className="truncate text-left text-base font-bold text-ink"
                              >
                                {t.name}
                              </button>
                              <TenantLifecycleBadge tenant={t} />
                            </div>
                            <p className="mt-0.5 text-xs tabular-nums text-mute">
                              {t.used_events}/{t.max_events} acara · {t.total_staff} staf · s.d.{' '}
                              {formatConsoleDate(t.valid_until)}
                            </p>
                          </div>
                        </div>

                        <TenantCodesSummary
                          tenant={t}
                          origin={origin}
                          regenBusy={regenBusy}
                          onRegenerate={() => void handleRegenerateCode(t)}
                          onOpenDetail={() => setSelected(t)}
                        />

                        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line/75 pt-2.5">
                          <span className="text-[11px] tabular-nums text-mute">
                            Aktivitas: {formatConsoleDateTime(t.last_activity_at)}
                          </span>
                          <div className="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              className="btn-soft !min-h-[38px] !px-3 text-xs"
                              onClick={() => setSelected(t)}
                            >
                              Detail
                            </button>
                            <button
                              type="button"
                              className="btn-soft !min-h-[38px] !px-3 text-xs"
                              onClick={() => setEditing(t)}
                            >
                              <Pencil size={13} aria-hidden /> Ubah
                            </button>
                            {t.used_events === 0 ? (
                              <TwoTapConfirmButton
                                size="sm"
                                idleLabel="Hapus"
                                confirmLabel="Yakin Hapus?"
                                busyLabel="Menghapus…"
                                busy={deleteBusy}
                                disabled={rowBusyKey !== null}
                                icon={<Trash2 size={13} aria-hidden />}
                                onConfirm={() => handleQuickDeleteZeroEventTenant(t)}
                              />
                            ) : (
                              <button
                                type="button"
                                className="btn-absent !min-h-[38px] !px-3 text-xs"
                                onClick={() => setDeleting(t)}
                              >
                                <Trash2 size={13} aria-hidden /> Hapus
                              </button>
                            )}
                          </div>
                        </div>
                      </li>
                    )
                  })}
                </ul>
              </>
            )}
          </section>
        </div>
      ) : tab === 'paket' ? (
        <ConsolePackageControlCenter tenants={tenants} onTenantsChanged={() => void loadTenants()} />
      ) : tab === 'katalog' ? (
        <ConsoleTemplateCatalogAndRequests onRequestsChanged={handleTemplateRequestsChanged} />
      ) : tab === 'retensi' ? (
        <ConsoleRetentionSection onExpiredCountChanged={handleExpiredRetentionCountChanged} />
      ) : tab === 'akun' ? (
        <EoAdminSection tenants={tenants} onChanged={() => loadTenants()} />
      ) : (
        <SupportAndAudit tenants={tenants} />
      )}

      {creating && (
        <CreateTenantModal
          origin={origin}
          onClose={() => setCreating(false)}
          onCreated={(created) => {
            const nowIso = new Date().toISOString()
            const nextTenant: ConsoleTenant = {
              id: created.tenant_id,
              name: created.tenant_name,
              status: 'active',
              max_events: created.max_events,
              valid_until: created.valid_until,
              created_at: nowIso,
              used_events: 0,
              total_guests: 0,
              total_staff: 0,
              pending_codes: 1,
              redeemed_codes: 0,
              last_activity_at: null,
              activation_codes: [
                {
                  id: `new-${created.tenant_id}`,
                  code_display: created.activation_code,
                  expires_at: created.code_expires_at,
                  label: null,
                  created_at: nowIso,
                },
              ],
              event_codes: [],
            }
            setTenants((prev) => [nextTenant, ...prev.filter((t) => t.id !== created.tenant_id)])
            toast('Instansi baru dibuat')
            void loadTenants()
          }}
        />
      )}

      {editing && (
        <EditTenantModal
          tenant={tenants.find((t) => t.id === editing.id) ?? editing}
          onClose={() => setEditing(null)}
          onSaved={(patch) => {
            const targetId = editing.id
            setEditing(null)
            patchTenant(targetId, (prev) => ({
              ...prev,
              name: patch.name,
              max_events: patch.max_events,
              valid_until: patch.valid_until,
              status: patch.status,
            }))
            toast('Data instansi diperbarui')
            void loadTenants()
          }}
        />
      )}

      {deleting && (
        <DeleteTenantDialog
          tenant={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={(result) => {
            const targetId = deleting.id
            setDeleting(null)
            setSelected(null)
            setTenants((prev) => prev.filter((t) => t.id !== targetId))
            toast(
              result.deleted_accounts > 0
                ? `${result.tenant_name} dihapus permanen beserta ${result.deleted_accounts} akun admin`
                : `${result.tenant_name} dihapus permanen`,
            )
            void loadTenants()
          }}
        />
      )}

      {selected && (
        <TenantDetailModal
          tenant={tenants.find((t) => t.id === selected.id) ?? selected}
          origin={origin}
          onClose={() => setSelected(null)}
          onEdit={() => {
            const current = tenants.find((t) => t.id === selected.id) ?? selected
            setEditing(current)
          }}
          onPatchTenant={patchTenant}
          onChanged={() => {
            void loadTenants()
          }}
          onToast={toast}
        />
      )}
    </ConsoleShell>
  )
}

/* ----------------------------- KPI & Status ----------------------------- */

function KpiCell({
  label,
  value,
  tone = 'default',
  active = false,
  onClick,
}: {
  label: string
  value: number
  tone?: 'default' | 'primary' | 'warn'
  active?: boolean
  onClick: () => void
}) {
  const valueTone =
    tone === 'primary'
      ? 'text-primary-text'
      : tone === 'warn'
        ? 'text-warn-text'
        : 'text-ink'

  return (
    <button
      type="button"
      onClick={onClick}
      className={`min-w-0 px-4 py-3 text-left transition-colors duration-150 ${
        active ? 'bg-primary-bg/35' : 'bg-surface hover:bg-canvas/70'
      }`}
    >
      <p className="truncate text-xs font-semibold text-mute">{label}</p>
      <p className={`mt-0.5 font-display text-2xl font-semibold leading-tight tabular-nums ${valueTone}`}>
        {value}
      </p>
    </button>
  )
}

function TenantLifecycleBadge({ tenant }: { tenant: ConsoleTenant }) {
  if (tenant.status === 'suspended') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-warn-bg px-2.5 py-0.5 text-[11px] font-bold text-warn-text">
        <ShieldX size={12} aria-hidden /> Nonaktif
      </span>
    )
  }
  if (isTenantExpired(tenant.valid_until)) {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5 text-[11px] font-bold text-mute">
        <Clock size={12} aria-hidden /> Selesai
      </span>
    )
  }
  const lifecycle = getTenantLifecycleStatus(tenant)
  if (lifecycle === 'belum_dipakai') {
    return (
      <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5 text-[11px] font-bold text-ink">
        <KeyRound size={12} className="text-primary-text" aria-hidden /> Belum Dipakai
      </span>
    )
  }
  return (
    <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-bold text-primary-text">
      <Check size={12} aria-hidden /> Aktif
    </span>
  )
}

/* --------------------- Ringkasan Kode Inline di Baris --------------------- */

function TenantCodesSummary({
  tenant,
  origin,
  regenBusy,
  onRegenerate,
  onOpenDetail,
}: {
  tenant: ConsoleTenant
  origin: string
  regenBusy: boolean
  onRegenerate: () => void
  onOpenDetail: () => void
}) {
  const pendingCodes = tenant.activation_codes ?? []
  const primaryPending = pendingCodes[0] ?? null
  const hasLegacyWithoutRows = tenant.pending_codes > 0 && pendingCodes.length === 0
  const eventsWithCode = (tenant.event_codes ?? []).filter((e) => Boolean(e.event_code?.trim()))
  const visibleEvents = eventsWithCode.slice(0, 2)
  const extraEventCount = Math.max(0, eventsWithCode.length - visibleEvents.length)

  return (
    <div className="space-y-2">
      {/* Kode Lisensi (aktivasi vendor -> /?aktivasi=...) */}
      {primaryPending ? (
        primaryPending.code_display?.trim() ? (
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-line bg-canvas px-2.5 py-2">
            <div className="flex min-w-0 flex-1 flex-wrap items-center gap-1.5">
              <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-subtle px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink">
                <KeyRound size={10} aria-hidden /> Lisensi
              </span>
              <code
                className="select-all break-all font-mono text-xs font-bold tracking-[0.12em] text-ink tabular-nums"
                translate="no"
              >
                {formatActivationCode(primaryPending.code_display)}
              </code>
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <InlineCopyButton
                value={formatActivationCode(primaryPending.code_display)}
                label="Salin Kode"
                toastMessage="Kode Lisensi disalin"
              />
              <InlineCopyButton
                value={buildActivationLink(primaryPending.code_display, origin)}
                label="Salin Link"
                toastMessage="Link aktivasi lisensi disalin"
                icon="link"
                variant="tint"
              />
            </div>
          </div>
        ) : (
          <LegacyCodeInlineRow busy={regenBusy} onRegenerate={onRegenerate} />
        )
      ) : hasLegacyWithoutRows ? (
        <LegacyCodeInlineRow busy={regenBusy} onRegenerate={onRegenerate} />
      ) : null}

      {/* Kode Acara (akses kru -> /?acara=...) */}
      {visibleEvents.length > 0 && (
        <div className="space-y-1.5">
          {visibleEvents.map((ev) => (
            <EventCodeInlineChip key={ev.id} event={ev} origin={origin} />
          ))}
          {extraEventCount > 0 && (
            <button
              type="button"
              onClick={onOpenDetail}
              className="text-xs font-semibold text-primary-text underline-offset-2 hover:underline"
            >
              +{extraEventCount} Kode Acara lainnya
            </button>
          )}
        </div>
      )}

      {/* Jika sudah aktif tetapi belum ada kode pending maupun acara */}
      {!primaryPending && !hasLegacyWithoutRows && visibleEvents.length === 0 && (
        <div className="flex flex-wrap items-center gap-2 text-xs text-mute">
          <span>
            {(tenant.redeemed_codes ?? 0) > 0
              ? 'Lisensi sudah aktif · belum ada acara'
              : 'Belum ada kode lisensi aktif'}
          </span>
          <button
            type="button"
            disabled={regenBusy}
            onClick={onRegenerate}
            className="inline-flex min-h-[28px] items-center gap-1 rounded-lg border border-line bg-surface px-2.5 text-[11px] font-semibold text-ink transition-colors hover:bg-subtle disabled:opacity-45"
          >
            {regenBusy ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <KeyRound size={12} aria-hidden />}
            Buat Lisensi
          </button>
        </div>
      )}
    </div>
  )
}

function LegacyCodeInlineRow({
  busy,
  onRegenerate,
}: {
  busy: boolean
  onRegenerate: () => void
}) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-line bg-canvas px-2.5 py-2">
      <div className="min-w-0">
        <p className="text-xs font-semibold text-ink">Kode lama (tidak tersimpan)</p>
        <p className="text-[11px] text-mute">Buat ulang bila perlu melihat atau menyalin kode.</p>
      </div>
      <button
        type="button"
        disabled={busy}
        onClick={onRegenerate}
        className="inline-flex min-h-[32px] shrink-0 items-center gap-1.5 rounded-lg border border-primary-solid/30 bg-primary-bg/75 px-2.5 text-[11px] font-semibold text-primary-text transition-[transform,background-color] duration-150 hover:bg-primary-bg active:scale-[0.97] disabled:opacity-45"
      >
        {busy ? <Loader2 size={12} className="animate-spin" aria-hidden /> : <RefreshCw size={12} aria-hidden />}
        <span>Buat Ulang Kode</span>
      </button>
    </div>
  )
}

function EventCodeInlineChip({
  event,
  origin,
}: {
  event: ConsoleTenantEventCode
  origin: string
}) {
  const code = normalizeEventCode(event.event_code ?? '')
  if (!code) return null
  const crewLink = buildCrewAccessUrl(code, origin)
  const preset = resolveEventPackagePreset({
    package_preset: event.package_preset,
    entitlements: event.entitlements,
  })

  return (
    <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-primary-solid/25 bg-surface px-2.5 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-1.5">
          <PackagePresetPill preset={preset} size="xs" />
          <code
            className="select-all font-mono text-xs font-bold tracking-[0.12em] text-ink tabular-nums"
            translate="no"
          >
            {code}
          </code>
          <span className="truncate text-[11px] text-mute" title={event.name}>
            · {event.name}
          </span>
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        <InlineCopyButton value={code} label="Salin Kode" toastMessage={`Kode Acara ${code} disalin`} />
        {crewLink && (
          <InlineCopyButton
            value={crewLink}
            label="Salin Link"
            toastMessage={`Link acara ${code} disalin`}
            icon="link"
            variant="tint"
          />
        )}
      </div>
    </div>
  )
}

/* ---------------------------- Buat instansi baru ---------------------------- */

function CreateTenantModal({
  origin,
  onClose,
  onCreated,
}: {
  origin: string
  onClose: () => void
  onCreated: (created: ConsoleCreatedTenant) => void
}) {
  const [name, setName] = useState('')
  const [maxEvents, setMaxEvents] = useState(1)
  const [validDays, setValidDays] = useState(365)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [created, setCreated] = useState<{
    tenantName: string
    activationCode: string
    codeExpiresAt: string
  } | null>(null)

  if (created) {
    return (
      <ConsoleModal
        title="Instansi berhasil dibuat"
        onClose={onClose}
        footer={
          <div className="flex justify-end">
            <button type="button" className="btn-primary" onClick={onClose}>
              <Check size={18} aria-hidden /> Selesai
            </button>
          </div>
        }
      >
        <div className="space-y-4">
          <div className="rounded-xl bg-primary-bg px-4 py-3 text-sm text-primary-text">
            Instansi <strong>{created.tenantName}</strong> siap digunakan. Kode lisensi berikut tersimpan dan tetap
            dapat dilihat serta disalin ulang kapan saja dari daftar instansi.
          </div>
          <ActivationCodeCard
            code={created.activationCode}
            expiresAt={created.codeExpiresAt}
            label="Lisensi"
            origin={origin}
          />
        </div>
      </ConsoleModal>
    )
  }

  return (
    <ConsoleModal
      title="Buat instansi baru"
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex justify-between gap-2">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button type="submit" form="create-tenant-form" className="btn-primary" disabled={busy || !name.trim()}>
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Plus size={18} aria-hidden />}
            {busy ? 'Membuat…' : 'Buat Instansi'}
          </button>
        </div>
      }
    >
      <form
        id="create-tenant-form"
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          setBusy(true)
          setError(null)
          const res = await consoleApi.createTenant({ name, maxEvents, validDays })
          setBusy(false)
          if (!res.ok) {
            setError(res.message)
            return
          }
          setCreated({
            tenantName: res.data.tenant_name,
            activationCode: res.data.activation_code,
            codeExpiresAt: res.data.code_expires_at,
          })
          onCreated(res.data)
        }}
      >
        <div>
          <label className="label" htmlFor="ct-name">
            Nama Instansi
          </label>
          <input
            id="ct-name"
            className="field"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Contoh: EO Cahaya Abadi"
            maxLength={120}
            required
          />
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div>
            <label className="label" htmlFor="ct-events">
              Kuota Acara
            </label>
            <input
              id="ct-events"
              type="number"
              inputMode="numeric"
              min={1}
              max={999}
              className="field tabular-nums"
              value={maxEvents}
              onChange={(e) => setMaxEvents(Math.max(1, Number.parseInt(e.target.value, 10) || 1))}
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="ct-days">
              Masa Aktif (hari)
            </label>
            <input
              id="ct-days"
              type="number"
              inputMode="numeric"
              min={1}
              max={3650}
              className="field tabular-nums"
              value={validDays}
              onChange={(e) => setValidDays(Math.max(1, Number.parseInt(e.target.value, 10) || 1))}
              required
            />
          </div>
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
      </form>
    </ConsoleModal>
  )
}

/* ------------------------------ Kartu kode ------------------------------ */

function PendingActivationCodeRow({
  entry,
  origin,
  onRegenerate,
  issueBusy,
}: {
  entry: ConsolePendingActivationCode
  origin: string
  onRegenerate: () => void
  issueBusy: boolean
}) {
  const hasDisplay = Boolean(entry.code_display?.trim())
  const grouped = hasDisplay ? formatActivationCode(entry.code_display!) : ''

  return (
    <div className="rounded-xl border border-line bg-canvas px-3.5 py-3">
      {hasDisplay ? (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-subtle px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink">
                <KeyRound size={10} aria-hidden /> Lisensi
              </span>
              <code
                className="select-all break-all font-mono text-sm font-bold tracking-[0.12em] text-ink tabular-nums"
                translate="no"
              >
                {grouped}
              </code>
            </div>
            <p className="mt-1 text-xs text-mute">
              {entry.label?.trim() ? `${entry.label.trim()} · ` : ''}
              Berlaku sampai {formatConsoleDateTime(entry.expires_at)} · sekali pakai
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            <InlineCopyButton
              size="sm"
              value={grouped}
              label="Salin Kode"
              toastMessage="Kode Lisensi disalin"
            />
            <InlineCopyButton
              size="sm"
              value={buildActivationLink(grouped, origin)}
              label="Salin Link"
              toastMessage="Link aktivasi lisensi disalin"
              icon="link"
              variant="tint"
            />
          </div>
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-ink">Kode lama (tidak tersimpan)</p>
            <p className="mt-0.5 text-xs text-mute">
              Hash di server tetap valid — buat ulang kode bila pelanggan membutuhkan kode yang dapat disalin.
              {entry.expires_at ? ` Berlaku sampai ${formatConsoleDateTime(entry.expires_at)}.` : ''}
            </p>
          </div>
          <button
            type="button"
            className="btn-tint !min-h-[38px] shrink-0 !px-3 text-xs"
            disabled={issueBusy}
            onClick={onRegenerate}
          >
            {issueBusy ? <Loader2 size={14} className="animate-spin" aria-hidden /> : <RefreshCw size={14} aria-hidden />}
            Buat Ulang Kode
          </button>
        </div>
      )}
    </div>
  )
}

function ActivationCodeCard({
  code,
  expiresAt,
  label,
  origin,
}: {
  code: string
  expiresAt: string
  label: string
  origin: string
}) {
  const grouped = formatActivationCode(code)

  return (
    <div className="rounded-2xl border border-line bg-canvas p-4">
      <div className="flex items-center gap-2">
        <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-line bg-subtle px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-ink">
          <KeyRound size={10} aria-hidden /> {label}
        </span>
        <span className="text-xs text-mute">Aktivasi akun admin vendor</span>
      </div>
      <div className="mt-2 flex flex-wrap items-center justify-between gap-3">
        <code
          className="select-all break-all font-mono text-base font-bold tracking-[0.14em] text-ink tabular-nums sm:text-lg"
          translate="no"
        >
          {grouped}
        </code>
        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
          <InlineCopyButton
            size="sm"
            value={grouped}
            label="Salin Kode"
            toastMessage="Kode Lisensi disalin"
          />
          <InlineCopyButton
            size="sm"
            value={buildActivationLink(grouped, origin)}
            label="Salin Link"
            toastMessage="Link aktivasi lisensi disalin"
            icon="link"
            variant="tint"
          />
        </div>
      </div>
      <p className="mt-2 text-xs text-mute">Berlaku sampai {formatConsoleDateTime(expiresAt)} · sekali pakai.</p>
    </div>
  )
}

/* ------------------------------ Detail instansi ------------------------------ */

function TenantDetailModal({
  tenant,
  origin,
  onClose,
  onEdit,
  onPatchTenant,
  onChanged,
  onToast,
}: {
  tenant: ConsoleTenant
  origin: string
  onClose: () => void
  onEdit: () => void
  onPatchTenant: (tenantId: string, updater: (prev: ConsoleTenant) => ConsoleTenant) => void
  onChanged: () => void | Promise<void>
  onToast: (message: string) => void
}) {
  const [events, setEvents] = useState<ConsoleEvent[]>([])
  const [loadingEvents, setLoadingEvents] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [issued, setIssued] = useState<{ code: string; expiresAt: string } | null>(null)
  const [packageDrawerEvent, setPackageDrawerEvent] = useState<ConsoleEvent | null>(null)
  const [createEventOpen, setCreateEventOpen] = useState(false)
  const [eventPackageFilter, setEventPackageFilter] = useState<'semua' | PackagePreset>('semua')

  const loadEvents = useCallback(async () => {
    const res = await consoleApi.listEvents(tenant.id)
    setLoadingEvents(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setEvents(res.data)
  }, [tenant.id])

  useEffect(() => {
    void loadEvents()
  }, [loadEvents])

  const handleIssueCode = async () => {
    setBusy('issue')
    setError(null)
    const res = await consoleApi.issueActivationCode(tenant.id, 30)
    setBusy(null)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setIssued({ code: res.data.activation_code, expiresAt: res.data.code_expires_at })
    const nowIso = new Date().toISOString()
    onPatchTenant(tenant.id, (prev) => ({
      ...prev,
      pending_codes: 1,
      activation_codes: [
        {
          id: `issued-${tenant.id}-${Date.now()}`,
          code_display: res.data.activation_code,
          expires_at: res.data.code_expires_at,
          label: null,
          created_at: nowIso,
        },
      ],
    }))
    onToast(
      res.data.revoked_count > 0
        ? `Kode baru dibuat; ${res.data.revoked_count} kode lama dicabut`
        : 'Kode aktivasi baru dibuat',
    )
    void onChanged()
  }

  const handleRevokeCodes = async () => {
    setBusy('revoke')
    setError(null)
    const res = await consoleApi.revokeActivationCodes(tenant.id)
    setBusy(null)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setIssued(null)
    onPatchTenant(tenant.id, (prev) => ({
      ...prev,
      pending_codes: 0,
      activation_codes: [],
    }))
    onToast(`${res.data} kode aktivasi dicabut`)
    void onChanged()
  }

  const handleToggleStatus = async (nextStatus: 'active' | 'suspended') => {
    setBusy('status')
    setError(null)
    const res = await consoleApi.setTenantStatus(tenant.id, nextStatus)
    setBusy(null)
    if (!res.ok) {
      setError(res.message)
      return
    }
    onPatchTenant(tenant.id, (prev) => ({
      ...prev,
      status: nextStatus,
    }))
    onToast(nextStatus === 'suspended' ? `${tenant.name} dinonaktifkan` : `${tenant.name} diaktifkan kembali`)
    void onChanged()
  }

  const pendingCodes = tenant.activation_codes ?? []

  return (
    <ConsoleModal title={tenant.name} onClose={onClose} wide>
      <div className="space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <TenantLifecycleBadge tenant={tenant} />
            <span className="text-xs tabular-nums text-mute">
              {tenant.used_events}/{tenant.max_events} acara · {tenant.total_staff} staf/admin · aktif s.d.{' '}
              {formatConsoleDate(tenant.valid_until)}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              className="btn-soft !min-h-[38px] !px-3 text-xs"
              disabled={busy !== null}
              onClick={onEdit}
            >
              <Pencil size={13} aria-hidden /> Ubah Detail
            </button>
            {tenant.status === 'active' ? (
              <TwoTapConfirmButton
                tone="warn"
                idleLabel="Nonaktifkan"
                confirmLabel="Yakin Nonaktifkan?"
                busyLabel="Memproses…"
                busy={busy === 'status'}
                disabled={busy !== null}
                icon={<ShieldX size={13} aria-hidden />}
                onConfirm={() => handleToggleStatus('suspended')}
              />
            ) : (
              <button
                type="button"
                className="btn-tint !min-h-[38px] !px-3 text-xs"
                disabled={busy !== null}
                onClick={() => void handleToggleStatus('active')}
              >
                {busy === 'status' ? (
                  <Loader2 size={13} className="animate-spin" aria-hidden />
                ) : (
                  <ShieldCheck size={13} aria-hidden />
                )}
                Aktifkan Kembali
              </button>
            )}
          </div>
        </div>

        {tenant.status === 'suspended' && (
          <p className="flex items-start gap-2 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn-text">
            <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
            Instansi nonaktif: admin &amp; staf tidak dapat masuk atau membuat acara. Seluruh data tetap tersimpan dan
            dapat dibuka lewat Mode Dukungan.
          </p>
        )}

        <section className="rounded-2xl border border-line p-4">
          <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-ink">
            <KeyRound size={18} className="text-primary-text" aria-hidden /> Kode Lisensi Vendor
          </h3>
          <p className="mt-0.5 text-xs text-mute">
            {tenant.pending_codes > 0
              ? `${tenant.pending_codes} kode belum dipakai. Membuat ulang kode akan mencabut kode lama.`
              : 'Tidak ada kode lisensi aktif. Buat kode baru bila pelanggan perlu mengaktifkan akun admin.'}
          </p>

          {pendingCodes.length > 0 ? (
            <ul className="mt-3 space-y-2">
              {pendingCodes.map((c) => (
                <li key={c.id}>
                  <PendingActivationCodeRow
                    entry={c}
                    origin={origin}
                    issueBusy={busy === 'issue'}
                    onRegenerate={() => void handleIssueCode()}
                  />
                </li>
              ))}
            </ul>
          ) : tenant.pending_codes > 0 ? (
            <div className="mt-3">
              <LegacyCodeInlineRow busy={busy === 'issue'} onRegenerate={() => void handleIssueCode()} />
            </div>
          ) : null}

          {issued &&
            !pendingCodes.some(
              (c) =>
                formatActivationCode(c.code_display ?? '') === formatActivationCode(issued.code),
            ) && (
              <div className="mt-3">
                <ActivationCodeCard
                  code={issued.code}
                  expiresAt={issued.expiresAt}
                  label="Lisensi Baru"
                  origin={origin}
                />
              </div>
            )}

          <div className="mt-3 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className="btn-soft !min-h-[38px] !px-3.5 text-xs"
              disabled={busy !== null}
              onClick={() => void handleIssueCode()}
            >
              {busy === 'issue' ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : (
                <RefreshCw size={14} aria-hidden />
              )}
              {tenant.pending_codes > 0 ? 'Buat Ulang Lisensi' : 'Buat Kode Lisensi'}
            </button>
            {tenant.pending_codes > 0 && (
              <TwoTapConfirmButton
                tone="warn"
                idleLabel="Cabut Kode"
                confirmLabel="Yakin Cabut?"
                busyLabel="Mencabut…"
                busy={busy === 'revoke'}
                disabled={busy !== null}
                icon={<X size={14} aria-hidden />}
                onConfirm={handleRevokeCodes}
              />
            )}
          </div>
        </section>

        <TenantInvitationPlanSection
          tenant={tenant}
          onUpdated={(patch) => {
            onPatchTenant(tenant.id, (prev) => ({
              ...prev,
              ...patch,
            }))
            onToast(`Paket undangan & kuota media "${tenant.name}" disimpan`)
            void loadEvents()
            void onChanged()
          }}
        />

        <section className="rounded-2xl border border-line p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-ink">
              <ClipboardList size={18} className="text-primary-text" aria-hidden /> Daftar Acara &amp; Paket Modul
            </h3>
            <button
              type="button"
              onClick={() => setCreateEventOpen(true)}
              className="btn-tint !min-h-[34px] !px-3 text-xs font-bold"
            >
              <Plus size={14} aria-hidden /> Buat Acara
            </button>
          </div>
          {events.length > 1 && (
            <div className="mt-2.5 flex flex-wrap items-center gap-1" role="group" aria-label="Saring paket acara">
              {(
                [
                  { id: 'semua', label: 'Semua' },
                  { id: 'invitation_lite', label: 'Lite' },
                  { id: 'invitation_signature', label: 'Signature' },
                  { id: 'invitation_exclusive', label: 'Exclusive' },
                  { id: 'guestbook_only', label: 'Guestbook' },
                  { id: 'full_suite', label: 'Full Suite' },
                  { id: 'custom', label: 'Custom' },
                ] as const
              ).map((pill) => {
                const active = eventPackageFilter === pill.id
                return (
                  <button
                    key={pill.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setEventPackageFilter(pill.id)}
                    className={`rounded-full border px-2.5 py-0.5 text-[11px] font-semibold transition-colors ${
                      active
                        ? 'border-primary-solid bg-primary-solid text-white'
                        : 'border-line bg-canvas text-mute hover:text-ink'
                    }`}
                  >
                    {pill.label}
                  </button>
                )
              })}
            </div>
          )}
          {loadingEvents ? (
            <p className="mt-3 flex items-center gap-2 text-sm text-mute">
              <Loader2 size={15} className="animate-spin" aria-hidden /> Memuat acara…
            </p>
          ) : events.length === 0 ? (
            <p className="mt-3 text-sm text-mute">Instansi ini belum memiliki acara.</p>
          ) : (
            <ul className="mt-3 space-y-2.5">
              {events
                .filter((ev) => {
                  if (eventPackageFilter === 'semua') return true
                  const p = resolveEventPackagePreset({
                    package_preset: ev.package_preset,
                    entitlements: ev.entitlements,
                  })
                  return p === eventPackageFilter
                })
                .map((ev) => {
                const eventCode = normalizeEventCode(ev.event_code ?? '')
                const crewUrl = eventCode ? buildCrewAccessUrl(eventCode, origin) : ''
                const evEntitlements = resolveEventEntitlements({
                  package_preset: ev.package_preset,
                  entitlements: ev.entitlements,
                })
                const evPreset = resolveEventPackagePreset({
                  package_preset: ev.package_preset,
                  entitlements: evEntitlements,
                })
                return (
                  <li key={ev.id} className="rounded-xl border border-line bg-canvas px-3.5 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-sm font-bold text-ink">{ev.name}</p>
                          <PackagePresetPill preset={evPreset} size="xs" />
                          <span
                            className={`inline-flex rounded-full px-2 py-0.5 text-[11px] font-bold ${
                              ev.status === 'aktif'
                                ? 'bg-primary-bg text-primary-text'
                                : 'bg-subtle text-mute'
                            }`}
                          >
                            {ev.status === 'aktif' ? 'Aktif' : 'Selesai'}
                          </span>
                        </div>
                        <div className="mt-1.5 flex flex-wrap items-center gap-2">
                          <ActiveModuleChips entitlements={evEntitlements} compact />
                          <span className="text-xs tabular-nums text-mute">
                            {ev.date ? formatConsoleDate(ev.date) : 'Tanggal belum diisi'} · {ev.guest_count} tamu ·{' '}
                            {ev.arrived_count} hadir
                          </span>
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => setPackageDrawerEvent({ ...ev, tenant_name: tenant.name })}
                        className="btn-tint !min-h-[34px] shrink-0 !px-3 text-xs font-bold"
                      >
                        <SlidersHorizontal size={13} aria-hidden />
                        <span>Atur Paket</span>
                      </button>
                    </div>
                    {eventCode ? (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-primary-solid/25 bg-surface px-3 py-2">
                        <div className="flex min-w-0 items-center gap-2">
                          <span className="inline-flex shrink-0 items-center rounded-md bg-primary-bg px-1.5 py-0.5 text-[10px] font-bold uppercase tracking-wider text-primary-text">
                            Acara
                          </span>
                          <code
                            className="select-all font-mono text-sm font-bold tracking-[0.14em] text-ink tabular-nums"
                            translate="no"
                          >
                            {eventCode}
                          </code>
                        </div>
                        <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                          <InlineCopyButton
                            size="sm"
                            value={eventCode}
                            label="Salin Kode"
                            toastMessage={`Kode Acara ${eventCode} disalin`}
                          />
                          {crewUrl && (
                            <InlineCopyButton
                              size="sm"
                              value={crewUrl}
                              label="Salin Link"
                              toastMessage={`Link acara ${eventCode} disalin`}
                              icon="link"
                              variant="tint"
                            />
                          )}
                        </div>
                      </div>
                    ) : (
                      <p className="mt-2 text-xs text-mute">Kode Acara belum tersedia.</p>
                    )}
                    <EventWaBlastQuotaControl
                      event={ev}
                      onUpdated={(nextQuota, nextUsed) => {
                        setEvents((prev) =>
                          prev.map((item) =>
                            item.id === ev.id
                              ? { ...item, wa_blast_quota: nextQuota, wa_blast_used: nextUsed }
                              : item,
                          ),
                        )
                        onToast(`Kuota Blast WA "${ev.name}" diatur ke ${nextQuota} tamu`)
                        void onChanged()
                      }}
                    />
                    <EventInvitationPlanControl
                      event={ev}
                      tenant={tenant}
                      onUpdated={(updated) => {
                        setEvents((prev) =>
                          prev.map((item) =>
                            item.id === ev.id ? { ...item, ...updated } : item,
                          ),
                        )
                        onToast(`Paket undangan & kuota media "${ev.name}" diperbarui`)
                        void onChanged()
                      }}
                    />
                  </li>
                )
              })}
            </ul>
          )}
        </section>

        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}

        <div className="flex justify-end border-t border-line pt-3.5">
          <button type="button" className="btn-soft" onClick={onClose}>
            Tutup
          </button>
        </div>
      </div>

      {packageDrawerEvent && (
        <EventPackageDrawer
          event={packageDrawerEvent}
          onClose={() => setPackageDrawerEvent(null)}
          onSaved={(updated) => {
            setEvents((prev) =>
              prev.map((item) =>
                item.id === updated.event_id
                  ? {
                      ...item,
                      package_preset: updated.package_preset,
                      entitlements: updated.entitlements,
                      module_flags: updated.module_flags,
                      retention_days: updated.retention_days,
                      expires_at: updated.expires_at,
                      expires_at_manual: updated.expires_at_manual,
                      updated_at: updated.updated_at,
                    }
                  : item,
              ),
            )
            setPackageDrawerEvent(null)
            onToast(`Paket "${PACKAGE_PRESET_META[updated.package_preset].label}" disimpan`)
            void onChanged()
          }}
        />
      )}

      {createEventOpen && (
        <CreateEventWithPackageModal
          tenants={[tenant]}
          defaultTenantId={tenant.id}
          onClose={() => setCreateEventOpen(false)}
          onCreated={(created) => {
            setEvents((prev) => [created, ...prev])
            setCreateEventOpen(false)
            onToast(`Acara "${created.name}" berhasil dibuat`)
            void onChanged()
          }}
        />
      )}
    </ConsoleModal>
  )
}

/* ------------------------------- Kuota Blast WA ------------------------------- */

const WA_BLAST_QUOTA_PRESETS = [0, 50, 100] as const

function EventWaBlastQuotaControl({
  event,
  onUpdated,
}: {
  event: ConsoleEvent
  onUpdated: (quota: number, used: number) => void
}) {
  const savedQuota = Math.max(0, Number(event.wa_blast_quota ?? 0) || 0)
  const used = Math.max(0, Number(event.wa_blast_used ?? 0) || 0)
  const [draft, setDraft] = useState(String(savedQuota))
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    setDraft(String(savedQuota))
  }, [savedQuota])

  const parsed = Math.max(0, Math.min(100000, Number.parseInt(draft, 10) || 0))
  const dirty = parsed !== savedQuota

  const saveQuota = async () => {
    if (saving || !dirty) return
    setSaving(true)
    setErr(null)
    const res = await consoleApi.setEventWaBlastQuota(event.id, parsed)
    setSaving(false)
    if (!res.ok) {
      setErr(res.message)
      return
    }
    onUpdated(res.data.wa_blast_quota, res.data.wa_blast_used)
  }

  return (
    <div className="mt-2.5 rounded-lg border border-line bg-surface px-3 py-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <MessageSquareText size={13} className="shrink-0 text-primary-text" aria-hidden />
          <span>Kuota Blast WA</span>
        </div>
        <span className="rounded-full bg-subtle px-2 py-0.5 text-[11px] font-bold tabular-nums text-mute">
          {savedQuota > 0 ? `Terpakai ${used} / ${savedQuota} tamu` : 'Manual saja (0)'}
        </span>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {WA_BLAST_QUOTA_PRESETS.map((preset) => {
          const active = parsed === preset
          return (
            <button
              key={preset}
              type="button"
              disabled={saving}
              onClick={() => setDraft(String(preset))}
              className={`min-h-[32px] rounded-lg border px-2.5 text-xs font-bold tabular-nums transition-colors ${
                active
                  ? 'border-primary-solid bg-primary-bg text-primary-text'
                  : 'border-line bg-canvas text-ink hover:bg-subtle'
              }`}
            >
              {preset === 0 ? '0 (Manual)' : `${preset} tamu`}
            </button>
          )
        })}
        <input
          type="number"
          inputMode="numeric"
          min={0}
          max={100000}
          aria-label={`Kuota Blast WA untuk ${event.name}`}
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          disabled={saving}
          className="h-8 w-24 rounded-lg border border-line bg-canvas px-2.5 text-xs font-bold tabular-nums text-ink"
          placeholder="Kustom"
        />
        <button
          type="button"
          className="btn-tint ml-auto !min-h-[32px] !px-3 text-xs"
          disabled={saving || !dirty}
          onClick={() => void saveQuota()}
        >
          {saving ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Check size={13} aria-hidden />}
          {saving ? 'Menyimpan…' : 'Simpan'}
        </button>
      </div>
      {err && <p className="mt-1.5 text-xs font-semibold text-warn-text">{err}</p>}
    </div>
  )
}

/* --------------------- Undangan Digital & Kuota Media --------------------- */

type ConsoleVideoMode = 'none' | 'embed' | 'embed_and_upload'

const VIDEO_MODE_OPTIONS: readonly { id: ConsoleVideoMode; label: string }[] = [
  { id: 'none', label: 'Nonaktif' },
  { id: 'embed', label: 'Embed YouTube/Vimeo' },
  { id: 'embed_and_upload', label: 'Embed + Unggah Langsung' },
]

function videoModeLabel(mode: ConsoleVideoMode): string {
  return VIDEO_MODE_OPTIONS.find((o) => o.id === mode)?.label ?? 'Embed YouTube/Vimeo'
}

function normalizeTemplateArray(raw: string[] | null | undefined): InvitationTemplateId[] {
  const valid = (raw ?? []).filter((id): id is InvitationTemplateId =>
    ALL_TEMPLATE_IDS.includes(id as InvitationTemplateId),
  )
  return valid.length > 0
    ? Array.from(new Set(valid)).sort()
    : [...DEFAULT_INCLUDED_TEMPLATE_IDS].sort()
}

function sameTemplateArrays(a: readonly string[], b: readonly string[]): boolean {
  const sa = Array.from(new Set(a)).sort()
  const sb = Array.from(new Set(b)).sort()
  return sa.length === sb.length && sa.every((v, i) => v === sb[i])
}

function TenantInvitationPlanSection({
  tenant,
  onUpdated,
}: {
  tenant: ConsoleTenant
  onUpdated: (patch: {
    allowed_invitation_templates: string[]
    max_invitation_photos: number
    max_album_photos: number
    invitation_video_mode: ConsoleVideoMode
  }) => void
}) {
  const savedTemplates = useMemo(
    () => normalizeTemplateArray(tenant.allowed_invitation_templates),
    [tenant.allowed_invitation_templates],
  )
  const savedMaxInv = Math.max(0, Math.min(100, Number(tenant.max_invitation_photos ?? 8)))
  const savedMaxAlb = Math.max(0, Math.min(5000, Number(tenant.max_album_photos ?? 150)))
  const savedVideo: ConsoleVideoMode =
    tenant.invitation_video_mode === 'none' ||
    tenant.invitation_video_mode === 'embed_and_upload'
      ? tenant.invitation_video_mode
      : 'embed'

  const [templates, setTemplates] = useState<InvitationTemplateId[]>(savedTemplates)
  const [maxInv, setMaxInv] = useState<number>(savedMaxInv)
  const [maxAlb, setMaxAlb] = useState<number>(savedMaxAlb)
  const [videoMode, setVideoMode] = useState<ConsoleVideoMode>(savedVideo)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  useEffect(() => {
    setTemplates(savedTemplates)
    setMaxInv(savedMaxInv)
    setMaxAlb(savedMaxAlb)
    setVideoMode(savedVideo)
  }, [tenant.id, savedTemplates, savedMaxInv, savedMaxAlb, savedVideo])

  const dirty =
    !sameTemplateArrays(templates, savedTemplates) ||
    maxInv !== savedMaxInv ||
    maxAlb !== savedMaxAlb ||
    videoMode !== savedVideo

  const toggleTemplate = (id: InvitationTemplateId) => {
    setTemplates((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev
        return prev.filter((item) => item !== id)
      }
      return [...prev, id]
    })
  }

  const savePlan = async () => {
    if (saving || !dirty || templates.length === 0) return
    setSaving(true)
    setErr(null)
    const res = await consoleApi.setTenantInvitationPlan({
      tenantId: tenant.id,
      allowedTemplates: templates,
      maxInvitationPhotos: maxInv,
      maxAlbumPhotos: maxAlb,
      videoMode,
    })
    setSaving(false)
    if (!res.ok) {
      setErr(res.message)
      return
    }
    onUpdated({
      allowed_invitation_templates: res.data.allowed_invitation_templates,
      max_invitation_photos: res.data.max_invitation_photos,
      max_album_photos: res.data.max_album_photos,
      invitation_video_mode: res.data.invitation_video_mode,
    })
  }

  return (
    <section className="rounded-2xl border border-line p-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-ink">
            <Sparkles size={18} className="text-primary-text" aria-hidden />
            Akses Tema Undangan &amp; Kuota Media (Bawaan Instansi)
          </h3>
          <p className="mt-0.5 text-xs text-mute">
            Diwarisi otomatis oleh seluruh acara instansi ini kecuali ada override per acara di bawah.
          </p>
        </div>
      </div>

      {/* Checklist Tema Undangan */}
      <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-3">
        {INVITATION_TEMPLATES.map((tpl) => {
          const checked = templates.includes(tpl.id)
          return (
            <label
              key={tpl.id}
              className={`flex cursor-pointer items-start gap-2.5 rounded-xl border px-3 py-2.5 text-xs ${
                checked
                  ? 'border-primary-solid/55 bg-primary-bg/30 text-ink'
                  : 'border-line bg-canvas text-mute'
              }`}
            >
              <input
                type="checkbox"
                checked={checked}
                disabled={saving || (checked && templates.length <= 1)}
                onChange={() => toggleTemplate(tpl.id)}
                className="mt-0.5 h-4 w-4 shrink-0 accent-[#4E8A6E]"
              />
              <span className="min-w-0">
                <span className="flex flex-wrap items-center gap-1.5 font-bold text-ink">
                  {tpl.name}
                  <span className="inline-flex items-center rounded-full bg-subtle px-1.5 py-0.5 text-[10px] font-semibold text-mute">
                    {tpl.craftTag}
                  </span>
                </span>
                <span className="mt-0.5 block text-[11px] text-mute">{tpl.tagline}</span>
              </span>
            </label>
          )
        })}
      </div>

      {/* Kuota Foto & Mode Video */}
      <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-3">
        <div>
          <label className="mb-1 block text-xs font-semibold text-ink" htmlFor={`tn-max-inv-${tenant.id}`}>
            Maks. Foto Undangan
          </label>
          <input
            id={`tn-max-inv-${tenant.id}`}
            type="number"
            inputMode="numeric"
            min={0}
            max={100}
            disabled={saving}
            value={maxInv}
            onChange={(e) =>
              setMaxInv(Math.max(0, Math.min(100, Number.parseInt(e.target.value, 10) || 0)))
            }
            className="field !min-h-[40px] text-xs font-bold tabular-nums"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-ink" htmlFor={`tn-max-alb-${tenant.id}`}>
            Maks. Foto Album
          </label>
          <input
            id={`tn-max-alb-${tenant.id}`}
            type="number"
            inputMode="numeric"
            min={0}
            max={5000}
            disabled={saving}
            value={maxAlb}
            onChange={(e) =>
              setMaxAlb(Math.max(0, Math.min(5000, Number.parseInt(e.target.value, 10) || 0)))
            }
            className="field !min-h-[40px] text-xs font-bold tabular-nums"
          />
        </div>
        <div>
          <label className="mb-1 block text-xs font-semibold text-ink" htmlFor={`tn-video-mode-${tenant.id}`}>
            Mode Video
          </label>
          <select
            id={`tn-video-mode-${tenant.id}`}
            disabled={saving}
            value={videoMode}
            onChange={(e) => setVideoMode(e.target.value as ConsoleVideoMode)}
            className="field !min-h-[40px] text-xs font-semibold"
          >
            {VIDEO_MODE_OPTIONS.map((opt) => (
              <option key={opt.id} value={opt.id}>
                {opt.label}
              </option>
            ))}
          </select>
        </div>
      </div>

      {err && <p className="mt-2 text-xs font-semibold text-warn-text">{err}</p>}

      <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] text-mute">
          Bawaan aktif: {savedTemplates.length} template · {savedMaxInv} foto undangan · {savedMaxAlb} foto album · {videoModeLabel(savedVideo)}
        </span>
        <button
          type="button"
          className="btn-primary !min-h-[36px] !px-3.5 text-xs"
          disabled={saving || !dirty}
          onClick={() => void savePlan()}
        >
          {saving ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Check size={13} aria-hidden />}
          <span>{saving ? 'Menyimpan…' : 'Simpan Akses Instansi'}</span>
        </button>
      </div>
    </section>
  )
}

function EventInvitationPlanControl({
  event,
  tenant,
  onUpdated,
}: {
  event: ConsoleEvent
  tenant: ConsoleTenant
  onUpdated: (patch: Partial<ConsoleEvent>) => void
}) {
  const [open, setOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [err, setErr] = useState<string | null>(null)

  const hasOverride =
    event.allowed_invitation_templates !== null &&
    event.allowed_invitation_templates !== undefined
      ? true
      : event.max_invitation_photos != null ||
        event.max_album_photos != null ||
        event.invitation_video_mode != null

  const effectiveTemplates = useMemo(
    () =>
      normalizeTemplateArray(
        event.effective_allowed_invitation_templates ??
          event.allowed_invitation_templates ??
          tenant.allowed_invitation_templates,
      ),
    [
      event.effective_allowed_invitation_templates,
      event.allowed_invitation_templates,
      tenant.allowed_invitation_templates,
    ],
  )
  const effectiveMaxInv = Math.max(
    0,
    Math.min(
      100,
      Number(
        event.effective_max_invitation_photos ??
          event.max_invitation_photos ??
          tenant.max_invitation_photos ??
          8,
      ),
    ),
  )
  const effectiveMaxAlb = Math.max(
    0,
    Math.min(
      5000,
      Number(
        event.effective_max_album_photos ??
          event.max_album_photos ??
          tenant.max_album_photos ??
          150,
      ),
    ),
  )
  const rawEffectiveVideo =
    event.effective_invitation_video_mode ??
    event.invitation_video_mode ??
    tenant.invitation_video_mode
  const effectiveVideo: ConsoleVideoMode =
    rawEffectiveVideo === 'none' || rawEffectiveVideo === 'embed_and_upload'
      ? rawEffectiveVideo
      : 'embed'

  const [templates, setTemplates] = useState<InvitationTemplateId[]>(effectiveTemplates)
  const [maxInv, setMaxInv] = useState(effectiveMaxInv)
  const [maxAlb, setMaxAlb] = useState(effectiveMaxAlb)
  const [videoMode, setVideoMode] = useState<ConsoleVideoMode>(effectiveVideo)

  useEffect(() => {
    setTemplates(effectiveTemplates)
    setMaxInv(effectiveMaxInv)
    setMaxAlb(effectiveMaxAlb)
    setVideoMode(effectiveVideo)
  }, [event.id, effectiveTemplates, effectiveMaxInv, effectiveMaxAlb, effectiveVideo])

  const dirty =
    !sameTemplateArrays(templates, effectiveTemplates) ||
    maxInv !== effectiveMaxInv ||
    maxAlb !== effectiveMaxAlb ||
    videoMode !== effectiveVideo

  const toggleTemplate = (id: InvitationTemplateId) => {
    setTemplates((prev) => {
      if (prev.includes(id)) {
        if (prev.length <= 1) return prev
        return prev.filter((item) => item !== id)
      }
      return [...prev, id]
    })
  }

  const saveOverride = async () => {
    if (saving || templates.length === 0) return
    setSaving(true)
    setErr(null)
    const res = await consoleApi.setEventInvitationPlan({
      eventId: event.id,
      allowedTemplates: templates,
      maxInvitationPhotos: maxInv,
      maxAlbumPhotos: maxAlb,
      videoMode,
    })
    setSaving(false)
    if (!res.ok) {
      setErr(res.message)
      return
    }
    onUpdated({
      allowed_invitation_templates: res.data.allowed_invitation_templates,
      max_invitation_photos: res.data.max_invitation_photos,
      max_album_photos: res.data.max_album_photos,
      invitation_video_mode: res.data.invitation_video_mode,
      effective_allowed_invitation_templates: res.data.effective_allowed_invitation_templates,
      effective_max_invitation_photos: res.data.effective_max_invitation_photos,
      effective_max_album_photos: res.data.effective_max_album_photos,
      effective_invitation_video_mode: res.data.effective_invitation_video_mode,
    })
  }

  const resetToTenant = async () => {
    if (saving) return
    setSaving(true)
    setErr(null)
    const res = await consoleApi.setEventInvitationPlan({
      eventId: event.id,
      allowedTemplates: null,
      maxInvitationPhotos: null,
      maxAlbumPhotos: null,
      videoMode: null,
    })
    setSaving(false)
    if (!res.ok) {
      setErr(res.message)
      return
    }
    onUpdated({
      allowed_invitation_templates: null,
      max_invitation_photos: null,
      max_album_photos: null,
      invitation_video_mode: null,
      effective_allowed_invitation_templates: res.data.effective_allowed_invitation_templates,
      effective_max_invitation_photos: res.data.effective_max_invitation_photos,
      effective_max_album_photos: res.data.effective_max_album_photos,
      effective_invitation_video_mode: res.data.effective_invitation_video_mode,
    })
  }

  return (
    <div className="mt-2.5 rounded-lg border border-line bg-surface px-3 py-2.5">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => setOpen((v) => !v)}
        className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
      >
        <span className="flex items-center gap-1.5 text-xs font-semibold text-ink">
          <Sparkles size={13} className="shrink-0 text-primary-text" aria-hidden />
          <span>Undangan Digital &amp; Kuota Media</span>
          <span
            className={`rounded-full px-2 py-0.5 text-[10px] font-bold ${
              hasOverride ? 'bg-vip-bg text-vip-text' : 'bg-subtle text-mute'
            }`}
          >
            {hasOverride ? 'Override Acara' : 'Ikuti Instansi'}
          </span>
        </span>
        <span className="inline-flex items-center gap-1.5 text-[11px] font-semibold tabular-nums text-mute">
          <span>
            {effectiveTemplates.length} tema · {effectiveMaxInv} foto · {effectiveMaxAlb} album · {videoModeLabel(effectiveVideo)}
          </span>
          {open ? <ChevronUp size={14} aria-hidden /> : <ChevronDown size={14} aria-hidden />}
        </span>
      </button>

      {open && (
        <div className="mt-3 space-y-3 border-t border-line pt-3">
          {hasOverride && (
            <div className="flex justify-end">
              <button
                type="button"
                disabled={saving}
                onClick={() => void resetToTenant()}
                className="inline-flex min-h-[30px] items-center gap-1 rounded-lg border border-line bg-canvas px-2.5 text-[11px] font-semibold text-mute hover:text-ink"
              >
                <RotateCcw size={11} aria-hidden /> Ikuti Bawaan Instansi
              </button>
            </div>
          )}

          <div className="flex flex-wrap gap-2">
            {INVITATION_TEMPLATES.map((tpl) => {
              const checked = templates.includes(tpl.id)
              return (
                <label
                  key={tpl.id}
                  className={`inline-flex cursor-pointer items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs font-semibold ${
                    checked
                      ? 'border-primary-solid/55 bg-primary-bg/30 text-ink'
                      : 'border-line bg-canvas text-mute'
                  }`}
                >
                  <input
                    type="checkbox"
                    checked={checked}
                    disabled={saving || (checked && templates.length <= 1)}
                    onChange={() => toggleTemplate(tpl.id)}
                    className="h-3.5 w-3.5 accent-[#4E8A6E]"
                  />
                  <span>{tpl.name}</span>
                  <span className="text-[10px] opacity-80">({tpl.craftTag})</span>
                </label>
              )
            })}
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-mute">
                Maks. Foto Undangan
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={100}
                disabled={saving}
                value={maxInv}
                onChange={(e) =>
                  setMaxInv(Math.max(0, Math.min(100, Number.parseInt(e.target.value, 10) || 0)))
                }
                className="h-8 w-full rounded-lg border border-line bg-canvas px-2.5 text-xs font-bold tabular-nums text-ink"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-mute">
                Maks. Foto Album
              </label>
              <input
                type="number"
                inputMode="numeric"
                min={0}
                max={5000}
                disabled={saving}
                value={maxAlb}
                onChange={(e) =>
                  setMaxAlb(Math.max(0, Math.min(5000, Number.parseInt(e.target.value, 10) || 0)))
                }
                className="h-8 w-full rounded-lg border border-line bg-canvas px-2.5 text-xs font-bold tabular-nums text-ink"
              />
            </div>
            <div>
              <label className="mb-1 block text-[11px] font-semibold text-mute">Mode Video</label>
              <select
                disabled={saving}
                value={videoMode}
                onChange={(e) => setVideoMode(e.target.value as ConsoleVideoMode)}
                className="h-8 w-full rounded-lg border border-line bg-canvas px-2.5 text-xs font-semibold text-ink"
              >
                {VIDEO_MODE_OPTIONS.map((opt) => (
                  <option key={opt.id} value={opt.id}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {err && <p className="text-xs font-semibold text-warn-text">{err}</p>}

          <div className="flex justify-end">
            <button
              type="button"
              className="btn-tint !min-h-[34px] !px-3 text-xs"
              disabled={saving || (!dirty && hasOverride)}
              onClick={() => void saveOverride()}
            >
              {saving ? <Loader2 size={13} className="animate-spin" aria-hidden /> : <Check size={13} aria-hidden />}
              <span>{saving ? 'Menyimpan…' : 'Simpan Override Acara'}</span>
            </button>
          </div>
        </div>
      )}
    </div>
  )
}

/* ------------------------------- Ubah instansi ------------------------------- */

function EditTenantModal({
  tenant,
  onClose,
  onSaved,
}: {
  tenant: ConsoleTenant
  onClose: () => void
  onSaved: (patch: {
    name: string
    max_events: number
    valid_until: string | null
    status: 'active' | 'suspended'
  }) => void
}) {
  const [name, setName] = useState(tenant.name)
  const [maxEvents, setMaxEvents] = useState(tenant.max_events)
  const [validUntil, setValidUntil] = useState(toDateInput(tenant.valid_until))
  const [status, setStatus] = useState<'active' | 'suspended'>(tenant.status)
  const [activeEventCount, setActiveEventCount] = useState<number | null>(null)
  const [initialWaQuota, setInitialWaQuota] = useState<string>('')
  const [waQuotaDraft, setWaQuotaDraft] = useState<string>('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let alive = true
    void consoleApi.listEvents(tenant.id).then((res) => {
      if (!alive || !res.ok) return
      const activeEvents = res.data.filter((ev) => ev.status === 'aktif')
      setActiveEventCount(activeEvents.length)
      if (activeEvents.length > 0) {
        const quotas = Array.from(new Set(activeEvents.map((ev) => Math.max(0, Number(ev.wa_blast_quota ?? 0) || 0))))
        if (quotas.length === 1) {
          const val = String(quotas[0])
          setInitialWaQuota(val)
          setWaQuotaDraft(val)
        }
      }
    })
    return () => {
      alive = false
    }
  }, [tenant.id])

  const detailsChanged =
    name.trim() !== tenant.name ||
    maxEvents !== tenant.max_events ||
    validUntil !== toDateInput(tenant.valid_until)
  const statusChanged = status !== tenant.status
  const waQuotaValid = waQuotaDraft.trim() !== '' && Number.isFinite(Number.parseInt(waQuotaDraft, 10))
  const waQuotaValue = waQuotaValid ? Math.max(0, Math.min(100000, Number.parseInt(waQuotaDraft, 10))) : 0
  const waQuotaChanged =
    (activeEventCount ?? 0) > 0 && waQuotaValid && waQuotaDraft.trim() !== initialWaQuota.trim()
  const dirty = detailsChanged || statusChanged || waQuotaChanged

  return (
    <ConsoleModal
      title="Ubah instansi"
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex justify-between gap-2">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button
            type="submit"
            form="edit-tenant-form"
            className="btn-primary"
            disabled={busy || !dirty || !name.trim()}
          >
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Pencil size={18} aria-hidden />}
            {busy ? 'Menyimpan…' : 'Simpan Perubahan'}
          </button>
        </div>
      }
    >
      <form
        id="edit-tenant-form"
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy || !dirty) return
          setBusy(true)
          setError(null)
          let nextName = name.trim()
          let nextMaxEvents = maxEvents
          let nextValidUntil: string | null = validUntil
            ? new Date(`${validUntil}T23:59:59`).toISOString()
            : null
          if (detailsChanged) {
            const res = await updateTenantDetails({
              tenantId: tenant.id,
              name,
              maxEvents,
              validUntil: nextValidUntil,
            })
            if (!res.ok) {
              setBusy(false)
              setError(res.message)
              return
            }
            nextName = res.data.name
            nextMaxEvents = res.data.max_events
            nextValidUntil = res.data.valid_until
          }
          if (statusChanged) {
            const statusRes = await consoleApi.setTenantStatus(tenant.id, status)
            if (!statusRes.ok) {
              setBusy(false)
              setError(statusRes.message)
              return
            }
          }
          if (waQuotaChanged) {
            const quotaRes = await consoleApi.setTenantWaBlastQuota(tenant.id, waQuotaValue)
            if (!quotaRes.ok) {
              setBusy(false)
              setError(quotaRes.message)
              return
            }
          }
          setBusy(false)
          onSaved({
            name: nextName,
            max_events: nextMaxEvents,
            valid_until: nextValidUntil,
            status,
          })
        }}
      >
        <div>
          <label className="label" htmlFor="et-name">
            Nama Instansi
          </label>
          <input
            id="et-name"
            className="field"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={120}
            required
          />
        </div>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="label" htmlFor="et-events">
              Kuota Acara
            </label>
            <input
              id="et-events"
              type="number"
              inputMode="numeric"
              min={0}
              max={999}
              className="field tabular-nums"
              value={maxEvents}
              onChange={(e) => setMaxEvents(Math.max(0, Number.parseInt(e.target.value, 10) || 0))}
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="et-valid">
              Aktif Sampai
            </label>
            <input
              id="et-valid"
              type="date"
              className="field"
              value={validUntil}
              onChange={(e) => setValidUntil(e.target.value)}
            />
          </div>
        </div>

        <div>
          <span className="label">Status Akses Instansi</span>
          <div className="grid grid-cols-2 gap-2" role="group" aria-label="Status akses instansi">
            {(
              [
                { id: 'active' as const, label: 'Aktif' },
                { id: 'suspended' as const, label: 'Nonaktif (Ditangguhkan)' },
              ] as const
            ).map((opt) => {
              const active = status === opt.id
              return (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setStatus(opt.id)}
                  className={`min-h-[42px] rounded-xl border px-3 text-xs font-bold transition-[background-color,border-color,color] duration-150 ${
                    active
                      ? opt.id === 'active'
                        ? 'border-primary-solid bg-primary-bg text-primary-text'
                        : 'border-warn-text/40 bg-warn-bg text-warn-text'
                      : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  {opt.label}
                </button>
              )
            })}
          </div>
        </div>

        <div className="rounded-xl border border-line bg-canvas p-3.5">
          <div className="flex items-center justify-between gap-2">
            <label className="label !mb-0 flex items-center gap-1.5" htmlFor="et-wa-quota">
              <MessageSquareText size={14} className="text-primary-text" aria-hidden />
              Kuota Blast WA
            </label>
            {activeEventCount !== null && (
              <span className="text-[11px] font-semibold tabular-nums text-mute">
                {activeEventCount} acara aktif
              </span>
            )}
          </div>
          {activeEventCount === 0 ? (
            <p className="mt-1.5 text-xs text-mute">
              Instansi belum memiliki acara aktif. Kuota Blast WA dapat diatur per acara di Detail Instansi setelah
              acara dibuat.
            </p>
          ) : (
            <>
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                {WA_BLAST_QUOTA_PRESETS.map((preset) => {
                  const active = waQuotaDraft.trim() === String(preset)
                  return (
                    <button
                      key={preset}
                      type="button"
                      disabled={busy || activeEventCount === null}
                      onClick={() => setWaQuotaDraft(String(preset))}
                      className={`min-h-[36px] rounded-lg border px-2.5 text-xs font-bold tabular-nums transition-colors ${
                        active
                          ? 'border-primary-solid bg-primary-bg text-primary-text'
                          : 'border-line bg-surface text-ink hover:bg-subtle'
                      }`}
                    >
                      {preset === 0 ? '0 (Manual)' : `${preset} tamu`}
                    </button>
                  )
                })}
                <input
                  id="et-wa-quota"
                  type="number"
                  inputMode="numeric"
                  min={0}
                  max={100000}
                  disabled={busy || activeEventCount === null}
                  value={waQuotaDraft}
                  onChange={(e) => setWaQuotaDraft(e.target.value)}
                  placeholder="Kustom"
                  className="h-9 w-28 rounded-lg border border-line bg-surface px-3 text-xs font-bold tabular-nums text-ink"
                />
              </div>
              <p className="mt-1.5 text-[11px] text-mute">
                Diterapkan ke seluruh acara aktif instansi ini (atau atur satuan di Detail Instansi).
              </p>
            </>
          )}
        </div>

        <p className="text-xs text-mute">
          Kosongkan tanggal untuk instansi tanpa batas masa aktif. Mengubah kuota tidak menghapus acara yang sudah ada.
        </p>
        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
      </form>
    </ConsoleModal>
  )
}

/* ------------------------------ Hapus instansi ------------------------------ */

function DeleteTenantDialog({
  tenant,
  onClose,
  onDeleted,
}: {
  tenant: ConsoleTenant
  onClose: () => void
  onDeleted: (result: { tenant_name: string; deleted_accounts: number }) => void | Promise<void>
}) {
  const [typed, setTyped] = useState('')
  const [adminCount, setAdminCount] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const hasEvents = tenant.used_events > 0
  const confirmed = !hasEvents || typed.trim() === tenant.name
  const adminText = adminCount === null ? 'seluruh akun Admin EO' : `${adminCount} akun Admin EO`

  useEffect(() => {
    let alive = true
    void listEoAdmins(tenant.id).then((res) => {
      if (alive && res.ok) setAdminCount(res.data.admins.length)
    })
    return () => {
      alive = false
    }
  }, [tenant.id])

  const submit = async () => {
    if (busy || !confirmed) return
    setBusy(true)
    setError(null)
    const res = await deleteTenant(tenant.id)
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    await onDeleted({ tenant_name: res.data.tenant_name || tenant.name, deleted_accounts: res.data.deleted_accounts })
  }

  return (
    <ConsoleModal
      title={`Hapus instansi — ${tenant.name}`}
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex justify-between gap-2">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button type="button" className="btn-absent" disabled={busy || !confirmed} onClick={() => void submit()}>
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Trash2 size={18} aria-hidden />}
            {busy ? 'Menghapus…' : 'Hapus Permanen'}
          </button>
        </div>
      }
    >
      <div className="space-y-4">
        <div className="flex gap-3 rounded-xl bg-absent-bg px-4 py-3 text-sm text-absent-text">
          <AlertTriangle size={20} className="mt-0.5 shrink-0" aria-hidden />
          <div className="space-y-1.5">
            <p className="font-semibold">Tindakan ini permanen dan tidak dapat dibatalkan.</p>
            <p>
              {tenant.used_events} acara, {tenant.total_guests} tamu, {tenant.total_staff} staf, seluruh denah, kode
              aktivasi, dan {adminText} milik instansi ini akan dihapus permanen.
            </p>
          </div>
        </div>

        {hasEvents ? (
          <div>
            <label className="label" htmlFor="dt-confirm">
              Ketik nama instansi <span className="font-bold">{tenant.name}</span> untuk melanjutkan
            </label>
            <input
              id="dt-confirm"
              className="field"
              value={typed}
              onChange={(e) => setTyped(e.target.value)}
              autoComplete="off"
              placeholder={tenant.name}
              aria-describedby="dt-hint"
            />
            <p id="dt-hint" className="mt-1 text-xs text-mute">
              Instansi ini memiliki {tenant.used_events} acara sehingga konfirmasi nama diperlukan.
            </p>
          </div>
        ) : null}

        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
      </div>
    </ConsoleModal>
  )
}

/* --------------------------- Alasan Mode Dukungan --------------------------- */

function SupportReasonModal({
  event,
  tenantName,
  onClose,
  onStarted,
}: {
  event: ConsoleEvent
  tenantName: string
  onClose: () => void
  onStarted: (info: SupportSessionInfo) => void
}) {
  const [reason, setReason] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  return (
    <ConsoleModal
      title="Masuk Mode Dukungan"
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex justify-between gap-2">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button
            type="submit"
            form="support-reason-form"
            className="btn-primary"
            disabled={busy || reason.trim().length < 3}
          >
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <UserCog size={18} aria-hidden />}
            {busy ? 'Menyiapkan…' : 'Masuk Mode Dukungan'}
          </button>
        </div>
      }
    >
      <form
        id="support-reason-form"
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          if (reason.trim().length < 3) {
            setError('Alasan dukungan wajib diisi (minimal 3 karakter).')
            return
          }
          setBusy(true)
          setError(null)
          const res = await startSupportMode(event.id, reason)
          setBusy(false)
          if (!res.ok) {
            setError(res.message)
            return
          }
          onStarted(res.data)
        }}
      >
        <div className="rounded-xl bg-subtle px-4 py-3 text-sm text-ink">
          Anda akan membuka acara <strong>{event.name}</strong> milik instansi <strong>{tenantName}</strong> sebagai
          Mode Dukungan. Setiap tindakan tercatat di jejak audit pelanggan bersama alasan yang Anda tulis.
        </div>
        <div>
          <label className="label" htmlFor="support-reason">
            Alasan Dukungan
          </label>
          <textarea
            id="support-reason"
            className="field min-h-[88px]"
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            maxLength={200}
            placeholder="Contoh: Bantu perbaiki denah meja"
            required
          />
          <p className="mt-1 text-xs tabular-nums text-mute">{reason.trim().length}/200 karakter.</p>
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
      </form>
    </ConsoleModal>
  )
}

/* ---------------------------- Akun Admin EO ---------------------------- */

function EoAdminSection({
  tenants,
  onChanged,
}: {
  tenants: ConsoleTenant[]
  onChanged: () => Promise<void>
}) {
  const toast = useToast()
  const [admins, setAdmins] = useState<ConsoleEoAdmin[]>([])
  const [truncated, setTruncated] = useState(false)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [tenantFilter, setTenantFilter] = useState('')
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<ConsoleEoAdmin | null>(null)
  const [resetting, setResetting] = useState<ConsoleEoAdmin | null>(null)
  const [deletingId, setDeletingId] = useState<string | null>(null)

  const load = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true)
    const res = await listEoAdmins()
    setLoading(false)
    setRefreshing(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setError(null)
    setAdmins(res.data.admins)
    setTruncated(res.data.truncated)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  const tenantOptions = useMemo(
    () => [
      { value: '', label: 'Semua instansi' },
      ...tenants.map((t) => ({ value: t.id, label: t.name })),
    ],
    [tenants],
  )

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return admins.filter((a) => {
      if (tenantFilter && a.tenant_id !== tenantFilter) return false
      if (!q) return true
      return (
        a.name.toLowerCase().includes(q) ||
        a.email.toLowerCase().includes(q) ||
        a.tenant_name.toLowerCase().includes(q)
      )
    })
  }, [admins, query, tenantFilter])

  const handleDeleteAdmin = async (admin: ConsoleEoAdmin) => {
    setDeletingId(admin.user_id)
    setError(null)
    const res = await deleteEoAdmin(admin.user_id)
    setDeletingId(null)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setAdmins((prev) => prev.filter((a) => a.user_id !== admin.user_id))
    toast(`Akun ${admin.name || admin.email} dihapus`)
    void load()
    void onChanged()
  }

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <section className="card overflow-hidden">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line p-4 sm:p-5">
          <div>
            <h2 className="font-display text-xl font-semibold text-ink">Akun Admin EO</h2>
            <p className="text-xs text-mute">
              Akun masuk pengelola instansi. Perubahan langsung berlaku pada akun Auth.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <div className="relative">
              <Search
                size={16}
                className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-mute"
                aria-hidden
              />
              <input
                type="search"
                className="field !min-h-[40px] !w-52 !pl-9 text-sm"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari nama, email, instansi…"
                aria-label="Cari nama, email, atau instansi Admin EO"
              />
            </div>
            <div className="w-48">
              <SelectDropdown
                compact
                ariaLabel="Saring Admin EO berdasarkan instansi"
                value={tenantFilter}
                onChange={setTenantFilter}
                options={tenantOptions}
              />
            </div>
            <button
              type="button"
              className="btn-soft !min-h-[40px] !px-3 text-sm"
              disabled={refreshing}
              onClick={() => void load(true)}
              aria-label="Muat ulang akun Admin EO"
            >
              <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} aria-hidden />
            </button>
            <button
              type="button"
              className="btn-primary !min-h-[40px] !px-4 text-sm"
              disabled={tenants.length === 0}
              onClick={() => setCreating(true)}
            >
              <UserPlus size={16} aria-hidden /> Buat Baru
            </button>
          </div>
        </div>

        {error && (
          <p role="alert" className="mx-5 mt-4 rounded-xl bg-warn-bg px-4 py-3 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
        {truncated && (
          <p className="mx-5 mt-4 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn-text">
            Daftar pengguna terlalu besar untuk dibaca seluruhnya. Sebagian akun mungkin tidak tampil.
          </p>
        )}

        {loading ? (
          <p className="flex items-center gap-2 p-6 text-sm text-mute">
            <Loader2 size={16} className="animate-spin" aria-hidden /> Memuat akun Admin EO…
          </p>
        ) : filtered.length === 0 ? (
          <p className="px-6 py-10 text-center text-sm text-mute">
            {admins.length === 0
              ? 'Belum ada akun Admin EO. Tambahkan akun pertama.'
              : 'Tidak ada akun yang cocok dengan pencarian.'}
          </p>
        ) : (
          <>
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-canvas/75 text-xs font-semibold text-mute">
                    <th className="px-5 py-3">Nama &amp; Email</th>
                    <th className="px-4 py-3">Instansi</th>
                    <th className="px-4 py-3">Terakhir Masuk</th>
                    <th className="px-5 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filtered.map((a) => (
                    <tr key={a.user_id} className="transition-colors hover:bg-canvas/55">
                      <td className="px-5 py-3.5">
                        <div className="flex items-center gap-2">
                          <span className="text-sm font-bold text-ink">{a.name || 'Tanpa nama'}</span>
                          {a.is_self && <span className="pill bg-subtle !py-0.5 text-[11px] text-mute">Akun Anda</span>}
                        </div>
                        <p className="text-xs text-mute">{a.email}</p>
                      </td>
                      <td className="px-4 py-3.5 text-sm text-ink">
                        {a.tenant_name || 'Instansi tidak dikenal'}
                      </td>
                      <td className="px-4 py-3.5 text-xs tabular-nums text-mute">
                        {formatConsoleDateTime(a.last_sign_in_at)}
                      </td>
                      <td className="px-5 py-3.5 text-right">
                        <div className="inline-flex flex-wrap items-center justify-end gap-1.5">
                          <button
                            type="button"
                            className="btn-soft !min-h-[34px] !px-2.5 text-xs"
                            onClick={() => setEditing(a)}
                          >
                            <Pencil size={13} aria-hidden /> Ubah
                          </button>
                          <button
                            type="button"
                            className="btn-soft !min-h-[34px] !px-2.5 text-xs"
                            onClick={() => setResetting(a)}
                          >
                            <KeyRound size={13} aria-hidden /> Reset Sandi
                          </button>
                          <TwoTapConfirmButton
                            size="xs"
                            idleLabel="Hapus"
                            confirmLabel="Yakin Hapus?"
                            busyLabel="Menghapus…"
                            busy={deletingId === a.user_id}
                            disabled={a.is_self || deletingId !== null}
                            title={a.is_self ? 'Akun sendiri tidak dapat dihapus' : undefined}
                            icon={<Trash2 size={13} aria-hidden />}
                            onConfirm={() => handleDeleteAdmin(a)}
                          />
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <ul className="divide-y divide-line md:hidden">
              {filtered.map((a) => (
                <li key={a.user_id} className="space-y-2.5 p-4">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="truncate text-sm font-bold text-ink">{a.name || 'Tanpa nama'}</p>
                      {a.is_self && <span className="pill bg-subtle !py-0.5 text-[11px] text-mute">Akun Anda</span>}
                    </div>
                    <p className="truncate text-xs text-mute">{a.email}</p>
                    <p className="mt-0.5 text-xs tabular-nums text-mute">
                      {a.tenant_name || 'Instansi tidak dikenal'} · {formatConsoleDateTime(a.last_sign_in_at)}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5">
                    <button
                      type="button"
                      className="btn-soft !min-h-[38px] !px-3 text-xs"
                      onClick={() => setEditing(a)}
                    >
                      <Pencil size={13} aria-hidden /> Ubah
                    </button>
                    <button
                      type="button"
                      className="btn-soft !min-h-[38px] !px-3 text-xs"
                      onClick={() => setResetting(a)}
                    >
                      <KeyRound size={13} aria-hidden /> Reset Sandi
                    </button>
                    <TwoTapConfirmButton
                      size="sm"
                      idleLabel="Hapus"
                      confirmLabel="Yakin Hapus?"
                      busyLabel="Menghapus…"
                      busy={deletingId === a.user_id}
                      disabled={a.is_self || deletingId !== null}
                      title={a.is_self ? 'Akun sendiri tidak dapat dihapus' : undefined}
                      icon={<Trash2 size={13} aria-hidden />}
                      onConfirm={() => handleDeleteAdmin(a)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {creating && (
        <CreateEoAdminModal
          tenants={tenants}
          defaultTenantId={tenantFilter || tenants[0]?.id || ''}
          onClose={() => setCreating(false)}
          onSaved={(createdAdmin) => {
            setCreating(false)
            setAdmins((prev) => [createdAdmin, ...prev.filter((a) => a.user_id !== createdAdmin.user_id)])
            toast('Akun Admin EO dibuat')
            void load()
            void onChanged()
          }}
        />
      )}

      {editing && (
        <EditEoAdminModal
          admin={editing}
          tenants={tenants}
          onClose={() => setEditing(null)}
          onSaved={(updatedAdmin) => {
            setEditing(null)
            setAdmins((prev) => prev.map((a) => (a.user_id === updatedAdmin.user_id ? updatedAdmin : a)))
            toast('Akun Admin EO diperbarui')
            void load()
          }}
        />
      )}

      {resetting && (
        <ResetPasswordModal
          admin={resetting}
          onClose={() => setResetting(null)}
          onSaved={() => {
            setResetting(null)
            toast('Kata sandi Admin EO diatur ulang')
          }}
        />
      )}
    </div>
  )
}

/* ------------------------------ Kolom password ------------------------------ */

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete = 'new-password',
}: {
  id: string
  label: string
  value: string
  onChange: (next: string) => void
  autoComplete?: string
}) {
  const [visible, setVisible] = useState(false)

  return (
    <div>
      <label className="label" htmlFor={id}>
        {label}
      </label>
      <div className="flex flex-wrap items-center gap-1.5">
        <div className="relative min-w-0 flex-1">
          <input
            id={id}
            type={visible ? 'text' : 'password'}
            className="field !pr-12 font-mono"
            value={value}
            onChange={(e) => onChange(e.target.value)}
            autoComplete={autoComplete}
            minLength={8}
            required
          />
          <button
            type="button"
            className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-lg text-mute transition-colors hover:bg-subtle hover:text-ink"
            onClick={() => setVisible((v) => !v)}
            aria-label={visible ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
          >
            {visible ? <EyeOff size={17} aria-hidden /> : <Eye size={17} aria-hidden />}
          </button>
        </div>
        <button
          type="button"
          className="btn-soft !min-h-[42px] !px-3 text-sm"
          onClick={() => {
            onChange(generatePassword())
            setVisible(true)
          }}
        >
          <RefreshCw size={15} aria-hidden /> Acak
        </button>
        {value && (
          <InlineCopyButton
            size="sm"
            value={value}
            label="Salin"
            toastMessage="Kata sandi disalin"
          />
        )}
      </div>
      <p className="mt-1 text-xs text-mute">Minimal 8 karakter. Serahkan kata sandi ini kepada admin pemilik akun.</p>
    </div>
  )
}

/* --------------------------- Tambah Admin EO --------------------------- */

function CreateEoAdminModal({
  tenants,
  defaultTenantId,
  onClose,
  onSaved,
}: {
  tenants: ConsoleTenant[]
  defaultTenantId: string
  onClose: () => void
  onSaved: (admin: ConsoleEoAdmin) => void
}) {
  const [tenantId, setTenantId] = useState(defaultTenantId)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState(() => generatePassword())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  return (
    <ConsoleModal
      title="Tambah Admin EO"
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex justify-between gap-2">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button
            type="submit"
            form="create-eo-admin-form"
            className="btn-primary"
            disabled={busy || !tenantId || !name.trim() || !email.trim() || password.length < 8}
          >
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <UserPlus size={18} aria-hidden />}
            {busy ? 'Menyimpan…' : 'Tambah Admin EO'}
          </button>
        </div>
      }
    >
      <form
        id="create-eo-admin-form"
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          setBusy(true)
          setError(null)
          const res = await createEoAdmin({ tenantId, name, email, password })
          setBusy(false)
          if (!res.ok) {
            setError(res.message)
            return
          }
          onSaved(res.data.admin)
        }}
      >
        <div>
          <p className="label" id="ce-tenant-label">
            Instansi
          </p>
          <SelectDropdown
            ariaLabel="Pilih instansi Admin EO"
            value={tenantId}
            onChange={setTenantId}
            placeholder="Pilih instansi…"
            leadingIcon={<Building2 size={16} aria-hidden />}
            options={tenants.map((t) => ({ value: t.id, label: t.name, sub: `${t.total_staff} staf` }))}
          />
        </div>
        <div>
          <label className="label" htmlFor="ce-name">
            Nama
          </label>
          <input
            id="ce-name"
            className="field"
            value={name}
            onChange={(e) => setName(e.target.value)}
            placeholder="Contoh: Sari Wulandari"
            maxLength={80}
            autoComplete="off"
            required
          />
        </div>
        <div>
          <label className="label" htmlFor="ce-email">
            Email
          </label>
          <input
            id="ce-email"
            type="email"
            className="field"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            placeholder="admin@eocontoh.com"
            autoComplete="off"
            required
          />
        </div>
        <PasswordField id="ce-password" label="Kata Sandi" value={password} onChange={setPassword} />

        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
      </form>
    </ConsoleModal>
  )
}

/* ---------------------------- Ubah Admin EO ---------------------------- */

function EditEoAdminModal({
  admin,
  tenants,
  onClose,
  onSaved,
}: {
  admin: ConsoleEoAdmin
  tenants: ConsoleTenant[]
  onClose: () => void
  onSaved: (admin: ConsoleEoAdmin) => void
}) {
  const [name, setName] = useState(admin.name)
  const [tenantId, setTenantId] = useState(admin.tenant_id)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const dirty = name.trim() !== admin.name || tenantId !== admin.tenant_id

  return (
    <ConsoleModal
      title="Ubah Admin EO"
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex justify-between gap-2">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button
            type="submit"
            form="edit-eo-admin-form"
            className="btn-primary"
            disabled={busy || !dirty || !name.trim()}
          >
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Pencil size={18} aria-hidden />}
            {busy ? 'Menyimpan…' : 'Simpan Perubahan'}
          </button>
        </div>
      }
    >
      <form
        id="edit-eo-admin-form"
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy || !dirty) return
          setBusy(true)
          setError(null)
          const res = await updateEoAdmin({ userId: admin.user_id, tenantId, name })
          setBusy(false)
          if (!res.ok) {
            setError(res.message)
            return
          }
          onSaved(res.data.admin)
        }}
      >
        <div className="rounded-xl bg-subtle px-4 py-3 text-sm text-ink">
          <p className="font-semibold">{admin.email}</p>
          <p className="text-xs text-mute">Terakhir masuk {formatConsoleDateTime(admin.last_sign_in_at)}</p>
        </div>
        <div>
          <label className="label" htmlFor="ee-name">
            Nama
          </label>
          <input
            id="ee-name"
            className="field"
            value={name}
            onChange={(e) => setName(e.target.value)}
            maxLength={80}
            required
          />
        </div>
        <div>
          <p className="label" id="ee-tenant-label">
            Instansi
          </p>
          <SelectDropdown
            ariaLabel="Pilih instansi Admin EO"
            value={tenantId}
            onChange={setTenantId}
            placeholder="Pilih instansi…"
            leadingIcon={<Building2 size={16} aria-hidden />}
            options={tenants.map((t) => ({ value: t.id, label: t.name }))}
          />
          <p className="mt-1 text-xs text-mute">
            Memindahkan admin ke instansi lain langsung mengubah cakupan data yang boleh dibukanya.
          </p>
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
      </form>
    </ConsoleModal>
  )
}

/* ---------------------------- Reset Password ---------------------------- */

function ResetPasswordModal({
  admin,
  onClose,
  onSaved,
}: {
  admin: ConsoleEoAdmin
  onClose: () => void
  onSaved: (password: string) => void
}) {
  const toast = useToast()
  const [password, setPassword] = useState(() => generatePassword())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  return (
    <ConsoleModal
      title="Reset Kata Sandi"
      onClose={onClose}
      dismissOnBackdrop={false}
      footer={
        <div className="flex justify-between gap-2">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button
            type="submit"
            form="reset-eo-password-form"
            className="btn-primary"
            disabled={busy || password.length < 8}
          >
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <KeyRound size={18} aria-hidden />}
            {busy ? 'Menyimpan…' : 'Simpan Kata Sandi'}
          </button>
        </div>
      }
    >
      <form
        id="reset-eo-password-form"
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy) return
          setBusy(true)
          setError(null)
          const res = await resetEoAdminPassword(admin.user_id, password)
          setBusy(false)
          if (!res.ok) {
            setError(res.message)
            return
          }
          toast('Kata sandi baru disimpan. Salin sebelum menutup jendela ini.')
          onSaved(password)
        }}
      >
        <div className="rounded-xl bg-subtle px-4 py-3 text-sm text-ink">
          <p className="font-semibold">{admin.name || admin.email}</p>
          <p className="text-xs text-mute">{admin.email}</p>
        </div>
        <PasswordField id="rp-password" label="Kata Sandi Baru" value={password} onChange={setPassword} />
        <p className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-xs text-warn-text">
          Kata sandi lama langsung tidak berlaku. Kata sandi baru tidak dapat dilihat lagi setelah jendela ini ditutup.
        </p>
        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
      </form>
    </ConsoleModal>
  )
}

/* --------------------------- Dukungan & jejak audit --------------------------- */

function SupportAndAudit({ tenants }: { tenants: ConsoleTenant[] }) {
  const [sessions, setSessions] = useState<ConsoleSupportRow[]>([])
  const [activity, setActivity] = useState<ConsoleActivity[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const toast = useToast()

  const [supportTenantId, setSupportTenantId] = useState('')
  const [supportEvents, setSupportEvents] = useState<ConsoleEvent[]>([])
  const [supportTarget, setSupportTarget] = useState<ConsoleEvent | null>(null)

  const tenantOptions = useMemo(
    () => tenants.map((t) => ({ value: t.id, label: t.name })),
    [tenants],
  )
  const supportTenant = tenants.find((t) => t.id === supportTenantId) ?? null

  useEffect(() => {
    if (!supportTenantId && tenants.length > 0) setSupportTenantId(tenants[0].id)
  }, [tenants, supportTenantId])

  useEffect(() => {
    if (!supportTenantId) {
      setSupportEvents([])
      return
    }
    let cancelled = false
    void consoleApi.listEvents(supportTenantId).then((res) => {
      if (cancelled) return
      setSupportEvents(res.ok ? res.data.filter((e) => e.status === 'aktif') : [])
    })
    return () => {
      cancelled = true
    }
  }, [supportTenantId])

  const load = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true)
    const [sessionRes, activityRes] = await Promise.all([
      consoleApi.listSupportSessions(),
      consoleApi.listRecentActivity(),
    ])
    setLoading(false)
    setRefreshing(false)
    if (!sessionRes.ok) {
      setError(sessionRes.message)
      return
    }
    if (!activityRes.ok) {
      setError(activityRes.message)
      return
    }
    setError(null)
    setSessions(sessionRes.data)
    setActivity(activityRes.data)
  }, [])

  useEffect(() => {
    void load()
  }, [load])

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-ink">Riwayat Mode Dukungan</h2>
          <p className="text-sm text-mute">Masuk, mutasi, dan keluar dicatat dengan aktor superadmin serta alasannya.</p>
        </div>
        <button
          type="button"
          className="btn-soft !min-h-[40px] !px-3.5 text-sm"
          disabled={refreshing}
          onClick={() => void load(true)}
        >
          <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} aria-hidden /> Muat Ulang
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-warn-bg px-4 py-3 text-sm font-semibold text-warn-text">
          {error}
        </p>
      )}

      {tenants.length > 0 && (
        <section className="card space-y-3 p-5">
          <div>
            <h3 className="font-display text-lg font-semibold text-ink">Masuk Mode Dukungan</h3>
            <p className="text-sm text-mute">
              Pilih instansi lalu acara yang ingin dibuka sebagai superadmin. Setiap tindakan tercatat di jejak audit
              pelanggan.
            </p>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="min-w-[12rem] flex-1">
              <span className="label">Instansi</span>
              <SelectDropdown
                ariaLabel="Pilih instansi untuk Mode Dukungan"
                value={supportTenantId}
                onChange={(next) => setSupportTenantId(next)}
                options={tenantOptions}
              />
            </div>
            <div className="min-w-[12rem] flex-1">
              <span className="label">Acara</span>
              <SelectDropdown
                ariaLabel="Pilih acara untuk Mode Dukungan"
                value=""
                placeholder={
                  !supportTenantId
                    ? 'Pilih instansi dulu'
                    : supportEvents.length === 0
                      ? 'Belum ada acara aktif'
                      : 'Pilih acara…'
                }
                onChange={(next) => {
                  const ev = supportEvents.find((e) => e.id === next)
                  if (ev) setSupportTarget(ev)
                }}
                options={supportEvents.map((e) => ({ value: e.id, label: e.name }))}
              />
            </div>
          </div>
        </section>
      )}

      <section className="card overflow-hidden">
        {loading ? (
          <p className="flex items-center gap-2 p-6 text-sm text-mute">
            <Loader2 size={16} className="animate-spin" aria-hidden /> Memuat riwayat…
          </p>
        ) : sessions.length === 0 ? (
          <p className="p-6 text-sm text-mute">Belum ada sesi Mode Dukungan.</p>
        ) : (
          <ul className="divide-y divide-line">
            {sessions.map((s) => {
              const open = s.ended_at === null
              return (
                <li key={s.id} className="flex flex-wrap items-start justify-between gap-3 px-5 py-3.5">
                  <div className="min-w-0">
                    <p className="text-sm font-semibold text-ink">
                      {s.tenant_name} · {s.event_name}
                    </p>
                    <p className="mt-0.5 text-xs text-mute">
                      {s.reason} · {s.superadmin_email}
                    </p>
                    <p className="mt-0.5 flex items-center gap-1 text-xs tabular-nums text-mute">
                      <Clock size={12} aria-hidden />
                      {formatConsoleDateTime(s.started_at)} — {open ? 'masih berlangsung' : formatConsoleDateTime(s.ended_at)}
                    </p>
                  </div>
                  {open ? (
                    <TwoTapConfirmButton
                      tone="warn"
                      idleLabel="Akhiri Sesi"
                      confirmLabel="Yakin Akhiri?"
                      busyLabel="Mengakhiri…"
                      busy={busyId === s.id}
                      disabled={busyId !== null}
                      icon={<X size={13} aria-hidden />}
                      onConfirm={async () => {
                        setBusyId(s.id)
                        const res = await endSupportSessionFromConsole(s.id)
                        setBusyId(null)
                        if (res.ok) {
                          const endedIso = new Date().toISOString()
                          setSessions((prev) =>
                            prev.map((row) => (row.id === s.id ? { ...row, ended_at: endedIso } : row)),
                          )
                          toast('Sesi dukungan diakhiri')
                          void load()
                        } else {
                          toast(res.message)
                        }
                      }}
                    />
                  ) : (
                    <span className="pill bg-subtle text-xs text-ink">Selesai</span>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>

      <section className="card overflow-hidden">
        <div className="flex items-center gap-2 border-b border-line px-5 py-3.5">
          <Activity size={18} className="text-primary-text" aria-hidden />
          <h3 className="font-display text-lg font-semibold text-ink">Jejak Aksi Konsol</h3>
        </div>
        {loading ? null : activity.length === 0 ? (
          <p className="p-6 text-sm text-mute">Belum ada aksi konsol yang tercatat.</p>
        ) : (
          <ul className="divide-y divide-line">
            {activity.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3">
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-ink">{a.summary}</p>
                  <p className="text-xs text-mute">
                    {a.actor_email || 'Superadmin'}
                    {a.tenant_name ? ` · ${a.tenant_name}` : ''}
                  </p>
                </div>
                <span className="text-xs tabular-nums text-mute">{formatConsoleDateTime(a.created_at)}</span>
              </li>
            ))}
          </ul>
        )}
      </section>

      {supportTarget && supportTenant && (
        <SupportReasonModal
          event={supportTarget}
          tenantName={supportTenant.name}
          onClose={() => setSupportTarget(null)}
          onStarted={(info) => {
            toast(`Mode Dukungan dimulai untuk ${info.eventName}`)
            setSupportTarget(null)
            location.hash = '/'
            window.location.reload()
          }}
        />
      )}
    </div>
  )
}

/* ---------------------------------- Utilitas --------------------------------- */

function ConsoleModal({
  title,
  onClose,
  children,
  footer,
  wide = false,
  dismissOnBackdrop = true,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  /** Footer tetap/lengket di bawah modal agar tombol aksi utama selalu terjangkau di tablet. */
  footer?: ReactNode
  wide?: boolean
  dismissOnBackdrop?: boolean
}) {
  const ref = useRef<HTMLDivElement>(null)
  const closeRef = useRef(onClose)
  closeRef.current = onClose

  useEffect(() => {
    const opener = document.activeElement as HTMLElement | null
    const root = ref.current
    if (root && !root.contains(document.activeElement)) root.focus()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') closeRef.current()
    }
    window.addEventListener('keydown', onKey)
    return () => {
      window.removeEventListener('keydown', onKey)
      opener?.focus?.()
    }
  }, [])

  return (
    <div
      className="animate-fade fixed inset-0 z-50 flex items-center justify-center bg-[var(--scrim-backdrop)] p-3 sm:p-4 [overscroll-behavior:contain]"
      onMouseDown={(e) => dismissOnBackdrop && e.target === e.currentTarget && onClose()}
    >
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`animate-pop card flex max-h-[90dvh] w-full flex-col overflow-hidden outline-none ${wide ? 'max-w-3xl' : 'max-w-lg'}`}
      >
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line px-5 py-3.5">
          <h2 className="truncate font-display text-xl font-semibold text-ink">{title}</h2>
          <button
            type="button"
            className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-mute transition-colors hover:bg-subtle hover:text-ink"
            onClick={onClose}
            aria-label="Tutup"
          >
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 [overscroll-behavior:contain]">{children}</div>
        {footer && (
          <div className="shrink-0 border-t border-line bg-surface px-5 py-3.5">
            {footer}
          </div>
        )}
      </div>
    </div>
  )
}

/** ISO timestamp -> nilai input tanggal lokal (YYYY-MM-DD). */
function toDateInput(iso: string | null): string {
  if (!iso) return ''
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}
