/**
 * Konsol Developer / Superadmin (Milestone 3) — INTERNAL.
 *
 * Layar ini tidak pernah ditautkan dari aplikasi pelanggan maupun staf.
 * Aksesnya dijaga tiga lapis:
 *   1. Sesi konsol (email + kata sandi) memakai klien Supabase terpisah.
 *   2. `console_me` menolak akun yang tidak terdaftar di tabel superadmins.
 *   3. Setiap RPC konsol memeriksa ulang status superadmin di server.
 */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import {
  Activity,
  AlertTriangle,
  ArrowRightLeft,
  Building2,
  Check,
  ClipboardCopy,
  ClipboardList,
  Clock,
  KeyRound,
  Loader2,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldX,
  UserCog,
  Users,
  X,
} from 'lucide-react'
import {
  MODULE_LABELS,
  consoleApi,
  consoleSignIn,
  consoleSignOut,
  endSupportSessionFromConsole,
  formatConsoleDate,
  formatConsoleDateTime,
  normalizeModuleFlags,
  startSupportMode,
  useConsoleAuth,
  type ConsoleActivity,
  type ConsoleEvent,
  type ConsoleSupportRow,
  type ConsoleTenant,
  type ModuleFlags,
  type SupportSessionInfo,
} from '../lib/console'
import { isSupabaseConfigured } from '../lib/supabase'
import { useToast } from '../components/ui'
import { RingsIcon } from '../icons'

type ConsoleTab = 'instansi' | 'dukungan'

export default function ConsoleScreen() {
  const { ready, identity } = useConsoleAuth()

  if (!isSupabaseConfigured) {
    return (
      <ConsoleShell title="Konsol Developer">
        <p className="card p-6 text-base text-mute">Supabase belum dikonfigurasi pada lingkungan ini.</p>
      </ConsoleShell>
    )
  }

  if (!ready) {
    return (
      <ConsoleShell title="Konsol Developer">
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
    <div className="flex h-dvh flex-col bg-canvas">
      <header className="no-print flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-5 pb-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <RingsIcon size={24} />
          </span>
          <div className="min-w-0">
            <h1 className="truncate font-display text-xl font-semibold text-ink">{title}</h1>
            {subtitle && <p className="truncate text-xs text-mute">{subtitle}</p>}
          </div>
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </header>
      <main className="min-h-0 flex-1 overflow-y-auto p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] [overscroll-behavior:contain]">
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
    <main className="flex min-h-dvh items-center justify-center overflow-y-auto bg-canvas p-6">
      <div className="w-full max-w-md space-y-4">
        <div className="text-center">
          <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <ShieldCheck size={30} aria-hidden />
          </span>
          <h1 className="font-display text-3xl font-semibold text-ink">Konsol Developer</h1>
          <p className="mt-1 text-sm text-mute">Area internal. Hanya untuk superadmin layanan.</p>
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

/* -------------------------------- Ruang kerja -------------------------------- */

function ConsoleWorkspace({ identity }: { identity: { id: string; email: string; name: string } }) {
  const [tab, setTab] = useState<ConsoleTab>('instansi')
  const [tenants, setTenants] = useState<ConsoleTenant[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<ConsoleTenant | null>(null)
  const [creating, setCreating] = useState(false)
  const [query, setQuery] = useState('')

  const toast = useToast()

  const loadTenants = useCallback(async () => {
    const res = await consoleApi.listTenants()
    setLoading(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setError(null)
    setTenants(res.data)
  }, [])

  useEffect(() => {
    void loadTenants()
  }, [loadTenants])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    if (!q) return tenants
    return tenants.filter((t) => t.name.toLowerCase().includes(q))
  }, [tenants, query])

  const totals = useMemo(
    () => ({
      tenants: tenants.length,
      active: tenants.filter((t) => t.status === 'active').length,
      suspended: tenants.filter((t) => t.status === 'suspended').length,
      guests: tenants.reduce((sum, t) => sum + t.total_guests, 0),
    }),
    [tenants],
  )

  return (
    <ConsoleShell
      title="Konsol Developer"
      subtitle={`${identity.name || identity.email} · Superadmin`}
      actions={
        <>
          <nav className="flex items-center gap-1 rounded-2xl bg-subtle p-1" aria-label="Menu konsol">
            {(
              [
                { id: 'instansi', label: 'Instansi' },
                { id: 'dukungan', label: 'Dukungan & Jejak' },
              ] as const
            ).map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                aria-current={tab === item.id ? 'page' : undefined}
                className={`inline-flex min-h-[40px] items-center gap-1.5 rounded-xl px-3.5 text-sm font-semibold transition-colors ${
                  tab === item.id ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
                }`}
              >
                {item.label}
              </button>
            ))}
          </nav>
          <button type="button" className="btn-soft !min-h-[40px] !px-3.5 text-sm" onClick={() => void consoleSignOut()}>
            <LogOut size={16} aria-hidden /> Keluar
          </button>
        </>
      }
    >
      {tab === 'instansi' ? (
        <div className="mx-auto max-w-6xl space-y-4">
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <StatTile label="Total instansi" value={totals.tenants} Icon={Building2} />
            <StatTile label="Aktif" value={totals.active} Icon={ShieldCheck} />
            <StatTile label="Ditangguhkan" value={totals.suspended} Icon={ShieldX} tone="warn" />
            <StatTile label="Total tamu" value={totals.guests} Icon={Users} />
          </div>

          <section className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-semibold text-ink">Daftar Instansi</h2>
                <p className="text-sm text-mute">Kuota, masa aktif, pemakaian, dan aktivitas terakhir setiap pelanggan.</p>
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
                    className="field !min-h-[42px] !w-56 !pl-9 text-sm"
                    value={query}
                    onChange={(e) => setQuery(e.target.value)}
                    placeholder="Cari nama instansi"
                    aria-label="Cari nama instansi"
                  />
                </div>
                <button
                  type="button"
                  className="btn-soft !min-h-[42px] !px-3.5 text-sm"
                  onClick={() => void loadTenants()}
                >
                  <RefreshCw size={16} aria-hidden /> Muat Ulang
                </button>
                <button type="button" className="btn-primary !min-h-[42px] !px-4 text-sm" onClick={() => setCreating(true)}>
                  <Plus size={17} aria-hidden /> Instansi Baru
                </button>
              </div>
            </div>

            {error && (
              <p role="alert" className="mt-4 rounded-xl bg-warn-bg px-4 py-3 text-sm font-semibold text-warn-text">
                {error}
              </p>
            )}

            {loading ? (
              <p className="mt-6 flex items-center gap-2 text-sm text-mute">
                <Loader2 size={16} className="animate-spin" aria-hidden /> Memuat instansi…
              </p>
            ) : filtered.length === 0 ? (
              <p className="mt-6 rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-mute">
                Belum ada instansi yang cocok. Buat instansi baru untuk memulai.
              </p>
            ) : (
              <ul className="mt-4 space-y-2.5">
                {filtered.map((t) => (
                  <li key={t.id}>
                    <button
                      type="button"
                      onClick={() => setSelected(t)}
                      className="flex w-full flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3 text-left transition-colors hover:border-primary-solid hover:bg-subtle/40"
                    >
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <p className="truncate text-base font-bold text-ink">{t.name}</p>
                          <StatusPill status={t.status} />
                        </div>
                        <p className="mt-0.5 text-xs text-mute">
                          Kuota {t.used_events}/{t.max_events} acara · {t.total_guests} tamu · {t.total_staff} staf ·{' '}
                          aktif s.d. {formatConsoleDate(t.valid_until)}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-3 text-right">
                        <div>
                          <p className="text-[11px] font-semibold uppercase tracking-wide text-mute">Aktivitas terakhir</p>
                          <p className="text-xs font-bold text-ink">{formatConsoleDateTime(t.last_activity_at)}</p>
                        </div>
                        {t.pending_codes > 0 && (
                          <span className="pill bg-primary-bg text-primary-text">
                            <KeyRound size={14} aria-hidden /> {t.pending_codes} kode
                          </span>
                        )}
                        <ArrowRightLeft size={18} className="text-mute" aria-hidden />
                      </div>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : (
        <SupportAndAudit />
      )}

      {creating && (
        <CreateTenantModal
          onClose={() => setCreating(false)}
          onCreated={async () => {
            setCreating(false)
            await loadTenants()
            toast('Instansi baru dibuat')
          }}
        />
      )}

      {selected && (
        <TenantDetailModal
          tenant={tenants.find((t) => t.id === selected.id) ?? selected}
          onClose={() => setSelected(null)}
          onChanged={async () => {
            await loadTenants()
          }}
          onToast={toast}
        />
      )}
    </ConsoleShell>
  )
}

/* ---------------------------------- Bagian ---------------------------------- */

function StatTile({
  label,
  value,
  Icon,
  tone,
}: {
  label: string
  value: number
  Icon: React.ComponentType<{ size?: number }>
  tone?: 'warn'
}) {
  return (
    <div className={`card flex items-center gap-3 p-4 ${tone === 'warn' ? 'border-warn-text/30' : ''}`}>
      <span
        className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
          tone === 'warn' ? 'bg-warn-bg text-warn-text' : 'bg-primary-bg text-primary-text'
        }`}
      >
        <Icon size={20} />
      </span>
      <div className="min-w-0">
        <p className="text-xs font-semibold text-mute">{label}</p>
        <p className="font-display text-2xl font-semibold tabular-nums text-ink">{value}</p>
      </div>
    </div>
  )
}

function StatusPill({ status }: { status: 'active' | 'suspended' }) {
  return status === 'active' ? (
    <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-xs font-bold text-primary-text">
      <Check size={13} aria-hidden /> Aktif
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 rounded-full bg-warn-bg px-2.5 py-0.5 text-xs font-bold text-warn-text">
      <ShieldX size={13} aria-hidden /> Ditangguhkan
    </span>
  )
}

/* ---------------------------- Buat instansi baru ---------------------------- */

function CreateTenantModal({ onClose, onCreated }: { onClose: () => void; onCreated: () => Promise<void> }) {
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
      <ConsoleModal title="Instansi berhasil dibuat" onClose={onClose}>
        <div className="space-y-4">
          <div className="rounded-xl bg-primary-bg px-4 py-3 text-sm text-primary-text">
            Instansi <strong>{created.tenantName}</strong> sudah aktif. Serahkan kode berikut kepada pelanggan —
            <strong> kode hanya ditampilkan sekali</strong> dan tidak dapat dilihat lagi setelah jendela ini ditutup.
          </div>
          <ActivationCodeCard
            code={created.activationCode}
            expiresAt={created.codeExpiresAt}
            label="Kode Aktivasi"
          />
          <div className="flex justify-end">
            <button type="button" className="btn-primary" onClick={onClose}>
              <Check size={18} aria-hidden /> Selesai
            </button>
          </div>
        </div>
      </ConsoleModal>
    )
  }

  return (
    <ConsoleModal title="Buat instansi baru" onClose={onClose} dismissOnBackdrop={false}>
      <form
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
          await onCreated()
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
        <div className="flex justify-between gap-2 border-t border-line pt-3.5">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !name.trim()}>
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Plus size={18} aria-hidden />}
            {busy ? 'Membuat…' : 'Buat Instansi'}
          </button>
        </div>
      </form>
    </ConsoleModal>
  )
}

/* ------------------------------ Kartu kode ------------------------------ */

function ActivationCodeCard({ code, expiresAt, label }: { code: string; expiresAt: string; label: string }) {
  const toast = useToast()
  const [copied, setCopied] = useState(false)
  const grouped = code.match(/.{1,4}/g)?.join('-') ?? code

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(grouped)
      setCopied(true)
      toast('Kode aktivasi disalin')
      window.setTimeout(() => setCopied(false), 2000)
    } catch {
      toast('Peramban menolak akses papan klip. Salin kode secara manual.')
    }
  }

  return (
    <div className="rounded-2xl border border-line bg-canvas p-4">
      <p className="text-xs font-semibold uppercase tracking-wide text-mute">{label}</p>
      <div className="mt-1.5 flex flex-wrap items-center justify-between gap-3">
        <code className="select-all break-all font-mono text-lg font-bold tracking-[0.12em] text-ink">{grouped}</code>
        <button type="button" className="btn-soft !min-h-[40px] !px-3.5 text-sm" onClick={() => void copy()}>
          {copied ? <Check size={16} aria-hidden /> : <ClipboardCopy size={16} aria-hidden />}
          {copied ? 'Tersalin' : 'Salin'}
        </button>
      </div>
      <p className="mt-1.5 text-xs text-mute">Berlaku sampai {formatConsoleDateTime(expiresAt)} · sekali pakai.</p>
    </div>
  )
}

/* ------------------------------ Detail instansi ------------------------------ */

function TenantDetailModal({
  tenant,
  onClose,
  onChanged,
  onToast,
}: {
  tenant: ConsoleTenant
  onClose: () => void
  onChanged: () => Promise<void>
  onToast: (message: string) => void
}) {
  const [maxEvents, setMaxEvents] = useState(tenant.max_events)
  const [validUntil, setValidUntil] = useState(toDateInput(tenant.valid_until))
  const [events, setEvents] = useState<ConsoleEvent[]>([])
  const [loadingEvents, setLoadingEvents] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [issued, setIssued] = useState<{ code: string; expiresAt: string } | null>(null)
  const [supportTarget, setSupportTarget] = useState<ConsoleEvent | null>(null)

  // Setelah aksi apa pun, data instansi terbaru dari server ikut diterapkan ke
  // formulir (mis. tombol aktif/nonaktif yang sama) tanpa menutup jendela.
  const tenantKey = `${tenant.status}:${tenant.max_events}:${tenant.valid_until ?? ''}:${tenant.pending_codes}`
  useEffect(() => {
    setMaxEvents(tenant.max_events)
    setValidUntil(toDateInput(tenant.valid_until))
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tenantKey])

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

  const run = async (key: string, work: () => Promise<{ ok: boolean; message?: string }>, success: string) => {
    setBusy(key)
    setError(null)
    const res = await work()
    setBusy(null)
    if (!res.ok) {
      setError(res.message ?? 'Aksi tidak dapat diselesaikan.')
      return
    }
    onToast(success)
    await onChanged()
  }

  const toggleFlag = async (event: ConsoleEvent, key: keyof ModuleFlags) => {
    const next = { ...normalizeModuleFlags(event.module_flags), [key]: !event.module_flags?.[key] }
    setEvents((prev) => prev.map((e) => (e.id === event.id ? { ...e, module_flags: next } : e)))
    const res = await consoleApi.setModuleFlags(event.id, next)
    if (!res.ok) {
      setEvents((prev) => prev.map((e) => (e.id === event.id ? event : e)))
      setError(res.message)
      return
    }
    onToast(`Modul acara ${event.name} diperbarui`)
  }

  return (
    <>
      <ConsoleModal title={`Instansi — ${tenant.name}`} onClose={onClose} wide>
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <StatusPill status={tenant.status} />
              <span className="text-xs text-mute">
                {tenant.used_events}/{tenant.max_events} acara · {tenant.total_guests} tamu · {tenant.total_staff} staf
              </span>
            </div>
            <button
              type="button"
              className={tenant.status === 'active' ? 'btn-danger !min-h-[40px] !px-3.5 text-sm' : 'btn-primary !min-h-[40px] !px-3.5 text-sm'}
              disabled={busy !== null}
              onClick={() =>
                void run(
                  'status',
                  () => consoleApi.setTenantStatus(tenant.id, tenant.status === 'active' ? 'suspended' : 'active'),
                  tenant.status === 'active' ? 'Instansi ditangguhkan' : 'Instansi diaktifkan kembali',
                )
              }
            >
              {tenant.status === 'active' ? <ShieldX size={16} aria-hidden /> : <ShieldCheck size={16} aria-hidden />}
              {tenant.status === 'active' ? 'Tangguhkan' : 'Aktifkan Kembali'}
            </button>
          </div>

          {tenant.status === 'suspended' && (
            <p className="flex items-start gap-2 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn-text">
              <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
              Instansi ditangguhkan: admin & staf tidak dapat masuk atau membuat acara. Seluruh data tetap tersimpan dan
              dapat diperbaiki lewat Mode Dukungan.
            </p>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="label" htmlFor="td-max-events">
                Kuota Acara
              </label>
              <input
                id="td-max-events"
                type="number"
                inputMode="numeric"
                min={0}
                max={999}
                className="field tabular-nums"
                value={maxEvents}
                onChange={(e) => setMaxEvents(Math.max(0, Number.parseInt(e.target.value, 10) || 0))}
              />
            </div>
            <div>
              <label className="label" htmlFor="td-valid-until">
                Aktif Sampai
              </label>
              <input
                id="td-valid-until"
                type="date"
                className="field"
                value={validUntil}
                onChange={(e) => setValidUntil(e.target.value)}
              />
            </div>
          </div>
          <div className="flex flex-wrap justify-end gap-2">
            <button
              type="button"
              className="btn-primary !min-h-[42px] !px-4 text-sm"
              disabled={busy !== null}
              onClick={() =>
                void run(
                  'quota',
                  () =>
                    consoleApi.updateTenant(
                      tenant.id,
                      maxEvents,
                      validUntil ? new Date(`${validUntil}T23:59:59`).toISOString() : null,
                    ),
                  'Kuota & masa aktif disimpan',
                )
              }
            >
              {busy === 'quota' ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <Pencil size={16} aria-hidden />}
              Simpan Kuota & Masa Aktif
            </button>
          </div>

          <section className="rounded-2xl border border-line p-4">
            <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-ink">
              <KeyRound size={18} className="text-primary-text" aria-hidden /> Kode Aktivasi
            </h3>
            <p className="mt-0.5 text-xs text-mute">
              {tenant.pending_codes > 0
                ? `${tenant.pending_codes} kode belum terpakai. Menerbitkan kode baru akan mencabut kode lama.`
                : 'Tidak ada kode aktif. Terbitkan kode baru bila pelanggan perlu mengaktifkan akun admin.'}
            </p>

            {issued && (
              <div className="mt-3">
                <ActivationCodeCard code={issued.code} expiresAt={issued.expiresAt} label="Kode Aktivasi Baru" />
              </div>
            )}

            <div className="mt-3 flex flex-wrap gap-2">
              <button
                type="button"
                className="btn-soft !min-h-[42px] !px-3.5 text-sm"
                disabled={busy !== null}
                onClick={async () => {
                  setBusy('issue')
                  setError(null)
                  const res = await consoleApi.issueActivationCode(tenant.id, 30)
                  setBusy(null)
                  if (!res.ok) {
                    setError(res.message)
                    return
                  }
                  setIssued({ code: res.data.activation_code, expiresAt: res.data.code_expires_at })
                  onToast(
                    res.data.revoked_count > 0
                      ? `Kode baru diterbitkan; ${res.data.revoked_count} kode lama dicabut`
                      : 'Kode aktivasi baru diterbitkan',
                  )
                  await onChanged()
                }}
              >
                {busy === 'issue' ? <Loader2 size={16} className="animate-spin" aria-hidden /> : <KeyRound size={16} aria-hidden />}
                Terbitkan Kode Baru
              </button>
              <button
                type="button"
                className="btn-danger !min-h-[42px] !px-3.5 text-sm"
                disabled={busy !== null || tenant.pending_codes === 0}
                onClick={async () => {
                  setBusy('revoke')
                  setError(null)
                  const res = await consoleApi.revokeActivationCodes(tenant.id)
                  setBusy(null)
                  if (!res.ok) {
                    setError(res.message)
                    return
                  }
                  setIssued(null)
                  onToast(`${res.data} kode aktivasi dicabut`)
                  await onChanged()
                }}
              >
                <X size={16} aria-hidden /> Cabut Kode Belum Terpakai
              </button>
            </div>
          </section>

          <section className="rounded-2xl border border-line p-4">
            <h3 className="flex items-center gap-2 font-display text-lg font-semibold text-ink">
              <ClipboardList size={18} className="text-primary-text" aria-hidden /> Acara & Modul
            </h3>
            {loadingEvents ? (
              <p className="mt-3 flex items-center gap-2 text-sm text-mute">
                <Loader2 size={15} className="animate-spin" aria-hidden /> Memuat acara…
              </p>
            ) : events.length === 0 ? (
              <p className="mt-3 text-sm text-mute">Instansi ini belum memiliki acara.</p>
            ) : (
              <ul className="mt-3 space-y-2.5">
                {events.map((ev) => (
                  <li key={ev.id} className="rounded-xl border border-line bg-canvas px-3.5 py-3">
                    <div className="flex flex-wrap items-start justify-between gap-2">
                      <div className="min-w-0">
                        <p className="truncate text-sm font-bold text-ink">{ev.name}</p>
                        <p className="text-xs text-mute">
                          {ev.date ? formatConsoleDate(ev.date) : 'Tanggal belum diisi'} · {ev.guest_count} tamu ·{' '}
                          {ev.arrived_count} hadir · {ev.status === 'aktif' ? 'Aktif' : 'Diarsipkan'}
                        </p>
                      </div>
                      <button
                        type="button"
                        className="btn-soft !min-h-[38px] !px-3 text-xs"
                        onClick={() => setSupportTarget(ev)}
                      >
                        <UserCog size={15} aria-hidden /> Mode Dukungan
                      </button>
                    </div>

                    <div className="mt-2.5 flex flex-wrap gap-1.5" role="group" aria-label={`Modul acara ${ev.name}`}>
                      {MODULE_LABELS.map((mod) => {
                        const active = Boolean(normalizeModuleFlags(ev.module_flags)[mod.key])
                        return (
                          <button
                            key={mod.key}
                            type="button"
                            aria-pressed={active}
                            title={mod.hint}
                            onClick={() => void toggleFlag(ev, mod.key)}
                            className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 text-xs font-bold transition-colors ${
                              active
                                ? 'border-primary-solid bg-primary-bg text-primary-text'
                                : 'border-line bg-surface text-mute hover:text-ink'
                            }`}
                          >
                            {active ? <Check size={13} aria-hidden /> : <X size={13} aria-hidden />}
                            {mod.label}
                          </button>
                        )
                      })}
                    </div>
                  </li>
                ))}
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
      </ConsoleModal>

      {supportTarget && (
        <SupportReasonModal
          event={supportTarget}
          tenantName={tenant.name}
          onClose={() => setSupportTarget(null)}
          onStarted={(info) => {
            // Masuk ke aplikasi pelanggan dengan banner Mode Dukungan.
            onToast(`Mode Dukungan dimulai untuk ${info.eventName}`)
            onClose()
            location.hash = '/'
            window.location.reload()
          }}
        />
      )}
    </>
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
    <ConsoleModal title="Masuk Mode Dukungan" onClose={onClose} dismissOnBackdrop={false}>
      <form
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
          <p className="mt-1 text-xs text-mute">{reason.trim().length}/200 karakter.</p>
        </div>
        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
        <div className="flex justify-between gap-2 border-t border-line pt-3.5">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button type="submit" className="btn-primary" disabled={busy || reason.trim().length < 3}>
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <UserCog size={18} aria-hidden />}
            {busy ? 'Menyiapkan…' : 'Masuk Mode Dukungan'}
          </button>
        </div>
      </form>
    </ConsoleModal>
  )
}

/* --------------------------- Dukungan & jejak audit --------------------------- */

function SupportAndAudit() {
  const [sessions, setSessions] = useState<ConsoleSupportRow[]>([])
  const [activity, setActivity] = useState<ConsoleActivity[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const toast = useToast()

  const load = useCallback(async () => {
    const [sessionRes, activityRes] = await Promise.all([
      consoleApi.listSupportSessions(),
      consoleApi.listRecentActivity(),
    ])
    setLoading(false)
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
    <div className="mx-auto max-w-5xl space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-xl font-semibold text-ink">Riwayat Mode Dukungan</h2>
          <p className="text-sm text-mute">Masuk, mutasi, dan keluar dicatat dengan aktor superadmin serta alasannya.</p>
        </div>
        <button type="button" className="btn-soft !min-h-[42px] !px-3.5 text-sm" onClick={() => void load()}>
          <RefreshCw size={16} aria-hidden /> Muat Ulang
        </button>
      </div>

      {error && (
        <p role="alert" className="rounded-xl bg-warn-bg px-4 py-3 text-sm font-semibold text-warn-text">
          {error}
        </p>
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
                    <button
                      type="button"
                      className="btn-danger !min-h-[38px] !px-3 text-xs"
                      disabled={busyId === s.id}
                      onClick={async () => {
                        setBusyId(s.id)
                        const res = await endSupportSessionFromConsole(s.id)
                        setBusyId(null)
                        toast(res.ok ? 'Sesi dukungan diakhiri' : res.message)
                        await load()
                      }}
                    >
                      {busyId === s.id ? (
                        <Loader2 size={14} className="animate-spin" aria-hidden />
                      ) : (
                        <X size={14} aria-hidden />
                      )}
                      Akhiri Sesi
                    </button>
                  ) : (
                    <span className="pill bg-subtle text-ink">Selesai</span>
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
    </div>
  )
}

/* ---------------------------------- Utilitas --------------------------------- */

function ConsoleModal({
  title,
  onClose,
  children,
  wide = false,
  dismissOnBackdrop = true,
}: {
  title: string
  onClose: () => void
  children: ReactNode
  wide?: boolean
  dismissOnBackdrop?: boolean
}) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])

  return (
    <div
      className="animate-fade fixed inset-0 z-50 flex items-center justify-center bg-ink/40 p-4 [overscroll-behavior:contain]"
      onMouseDown={(e) => dismissOnBackdrop && e.target === e.currentTarget && onClose()}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className={`animate-pop card flex max-h-[90dvh] w-full flex-col ${wide ? 'max-w-3xl' : 'max-w-lg'}`}
      >
        <div className="flex shrink-0 items-center justify-between gap-4 border-b border-line px-5 py-3.5">
          <h2 className="font-display text-xl font-semibold text-ink">{title}</h2>
          <button
            type="button"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-surface text-mute transition-colors hover:bg-subtle hover:text-ink"
            onClick={onClose}
            aria-label="Tutup"
          >
            <X size={18} aria-hidden />
          </button>
        </div>
        <div className="min-h-0 overflow-y-auto px-5 py-4 [overscroll-behavior:contain]">{children}</div>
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
