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
  Copy,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  LogOut,
  Pencil,
  Plus,
  RefreshCw,
  Search,
  ShieldCheck,
  ShieldX,
  Trash2,
  UserCog,
  UserPlus,
  Users,
  X,
} from 'lucide-react'
import {
  consoleApi,
  consoleSignIn,
  consoleSignOut,
  createEoAdmin,
  deleteEoAdmin,
  deleteTenant,
  endSupportSessionFromConsole,
  formatConsoleDate,
  formatConsoleDateTime,
  generatePassword,
  listEoAdmins,
  resetEoAdminPassword,
  startSupportMode,
  updateEoAdmin,
  updateTenantDetails,
  useConsoleAuth,
  type ConsoleActivity,
  type ConsoleEoAdmin,
  type ConsoleEvent,
  type ConsoleSupportRow,
  type ConsoleTenant,
  type SupportSessionInfo,
} from '../lib/console'
import { isSupabaseConfigured } from '../lib/supabase'
import { SelectDropdown, useToast } from '../components/ui'
import { RingsIcon } from '../icons'

type ConsoleTab = 'instansi' | 'akun' | 'dukungan'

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
  const [editing, setEditing] = useState<ConsoleTenant | null>(null)
  const [deleting, setDeleting] = useState<ConsoleTenant | null>(null)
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
      // Konsol superadmin mengurus instansi, bukan tamu per acara: yang relevan
      // adalah berapa akun (admin EO + staf) yang dikelola di seluruh instansi.
      users: tenants.reduce((sum, t) => sum + t.total_staff, 0),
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
                { id: 'akun', label: 'Akun Admin EO' },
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
            <StatTile label="Total user/admin" value={totals.users} Icon={Users} />
          </div>

          <section className="card p-5">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-xl font-semibold text-ink">Daftar Instansi</h2>
                <p className="text-sm text-mute">Tambah, ubah, atau hapus instansi beserta seluruh datanya.</p>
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
                  <li
                    key={t.id}
                    className="flex flex-wrap items-center gap-2 rounded-2xl border border-line bg-surface px-2.5 py-2.5 transition-colors hover:border-primary-solid/60"
                  >
                    <button
                      type="button"
                      onClick={() => setSelected(t)}
                      className="flex min-w-0 flex-1 flex-wrap items-center justify-between gap-3 rounded-xl px-1.5 py-1 text-left transition-colors hover:bg-subtle/40"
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
                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        type="button"
                        className="btn-soft !min-h-[38px] !px-3 text-xs"
                        onClick={() => setEditing(t)}
                      >
                        <Pencil size={14} aria-hidden /> Ubah
                      </button>
                      <button
                        type="button"
                        className="btn-danger !min-h-[38px] !px-3 text-xs"
                        onClick={() => setDeleting(t)}
                      >
                        <Trash2 size={14} aria-hidden /> Hapus
                      </button>
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </div>
      ) : tab === 'akun' ? (
        <EoAdminSection tenants={tenants} onChanged={loadTenants} />
      ) : (
        <SupportAndAudit tenants={tenants} />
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

      {editing && (
        <EditTenantModal
          tenant={tenants.find((t) => t.id === editing.id) ?? editing}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null)
            await loadTenants()
            toast('Data instansi diperbarui')
          }}
        />
      )}

      {deleting && (
        <DeleteTenantDialog
          tenant={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={async (result) => {
            setDeleting(null)
            setSelected(null)
            await loadTenants()
            toast(
              result.deleted_accounts > 0
                ? `${result.tenant_name} dihapus permanen beserta ${result.deleted_accounts} akun admin`
                : `${result.tenant_name} dihapus permanen`,
            )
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
  const [events, setEvents] = useState<ConsoleEvent[]>([])
  const [loadingEvents, setLoadingEvents] = useState(true)
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [issued, setIssued] = useState<{ code: string; expiresAt: string } | null>(null)
  const [supportTarget, setSupportTarget] = useState<ConsoleEvent | null>(null)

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

  return (
    <>
      <ConsoleModal title={`Instansi — ${tenant.name}`} onClose={onClose} wide>
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <StatusPill status={tenant.status} />
              <span className="text-xs text-mute">
                {tenant.used_events}/{tenant.max_events} acara · {tenant.total_guests} tamu · {tenant.total_staff} staf ·
                aktif s.d. {formatConsoleDate(tenant.valid_until)}
              </span>
            </div>
          </div>

          {tenant.status === 'suspended' && (
            <p className="flex items-start gap-2 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn-text">
              <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
              Instansi ditangguhkan: admin & staf tidak dapat masuk atau membuat acara. Seluruh data tetap tersimpan dan
              dapat diperbaiki lewat Mode Dukungan.
            </p>
          )}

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
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-ink">{ev.name}</p>
                      <p className="text-xs text-mute">
                        {ev.date ? formatConsoleDate(ev.date) : 'Tanggal belum diisi'} · {ev.guest_count} tamu ·{' '}
                        {ev.arrived_count} hadir · {ev.status === 'aktif' ? 'Aktif' : 'Diarsipkan'}
                      </p>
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

/* ------------------------------- Ubah instansi ------------------------------- */

/**
 * Jendela ringkas "Ubah": nama, kuota acara, dan masa aktif. Status instansi
 * (aktif/ditangguhkan) sengaja tidak ada di sini — permintaan produk hanya
 * meminta Tambah, Ubah, dan Hapus.
 */
function EditTenantModal({
  tenant,
  onClose,
  onSaved,
}: {
  tenant: ConsoleTenant
  onClose: () => void
  onSaved: () => void | Promise<void>
}) {
  const [name, setName] = useState(tenant.name)
  const [maxEvents, setMaxEvents] = useState(tenant.max_events)
  const [validUntil, setValidUntil] = useState(toDateInput(tenant.valid_until))
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const dirty =
    name.trim() !== tenant.name || maxEvents !== tenant.max_events || validUntil !== toDateInput(tenant.valid_until)

  return (
    <ConsoleModal title="Ubah instansi" onClose={onClose} dismissOnBackdrop={false}>
      <form
        className="space-y-4"
        onSubmit={async (e) => {
          e.preventDefault()
          if (busy || !dirty) return
          setBusy(true)
          setError(null)
          const res = await updateTenantDetails({
            tenantId: tenant.id,
            name,
            maxEvents,
            validUntil: validUntil ? new Date(`${validUntil}T23:59:59`).toISOString() : null,
          })
          setBusy(false)
          if (!res.ok) {
            setError(res.message)
            return
          }
          await onSaved()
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
        <p className="text-xs text-mute">
          Kosongkan tanggal untuk instansi tanpa batas masa aktif. Mengubah kuota tidak menghapus acara yang sudah ada.
        </p>
        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
        <div className="flex justify-between gap-2 border-t border-line pt-3.5">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !dirty || !name.trim()}>
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Pencil size={18} aria-hidden />}
            {busy ? 'Menyimpan…' : 'Simpan Perubahan'}
          </button>
        </div>
      </form>
    </ConsoleModal>
  )
}

/* ------------------------------ Hapus instansi ------------------------------ */

/**
 * Hapus permanen instansi.
 * - 0 acara: cukup satu konfirmasi.
 * - 1+ acara: pengguna harus mengetik nama instansi persis, karena tombol
 *   merah akan ikut menghapus acara, tamu, denah, staf, dan akun admin EO.
 * Jumlah akun EO dihitung dari daftar Admin EO agar angkanya jujur.
 */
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
    <ConsoleModal title={`Hapus instansi — ${tenant.name}`} onClose={onClose} dismissOnBackdrop={false}>
      <div className="space-y-4">
        <div className="flex gap-3 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn-text">
          <AlertTriangle size={20} className="mt-0.5 shrink-0" aria-hidden />
          <div className="space-y-1.5">
            <p className="font-semibold">Tindakan ini permanen dan tidak dapat dibatalkan.</p>
            <p>
              {tenant.used_events} acara, {tenant.total_guests} tamu, {tenant.total_staff} staf, seluruh denah, kode
              aktivasi, dan {adminText} milik instansi ini akan dihapus sehingga emailnya tidak tersisa menganggur.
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
              Instansi ini punya {tenant.used_events} acara sehingga konfirmasi nama diperlukan.
            </p>
          </div>
        ) : (
          <p className="text-sm text-mute">
            Instansi ini belum punya acara. Menghapusnya hanya membuang data instansi dan akun adminnya.
          </p>
        )}

        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}

        <div className="flex justify-between gap-2 border-t border-line pt-3.5">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button type="button" className="btn-danger" disabled={busy || !confirmed} onClick={() => void submit()}>
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Trash2 size={18} aria-hidden />}
            {busy ? 'Menghapus…' : 'Hapus Permanen'}
          </button>
        </div>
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

/* ---------------------------- Akun Admin EO ---------------------------- */

/**
 * Manajemen akun Admin EO. Akun Auth tidak punya tabel keanggotaan; instansi
 * dan peran melekat pada klaim `app_metadata` (`tenant_id`, `role`), sesuai
 * `redeem-activation`. Semua aksi akun berjalan lewat Edge Function
 * `console-admin` karena hanya `service_role` yang menyentuh `auth.users`.
 */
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
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [tenantFilter, setTenantFilter] = useState('')
  const [creating, setCreating] = useState(false)
  const [editing, setEditing] = useState<ConsoleEoAdmin | null>(null)
  const [resetting, setResetting] = useState<ConsoleEoAdmin | null>(null)
  const [deleting, setDeleting] = useState<ConsoleEoAdmin | null>(null)

  const load = useCallback(async () => {
    const res = await listEoAdmins()
    setLoading(false)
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
      return a.name.toLowerCase().includes(q) || a.email.toLowerCase().includes(q)
    })
  }, [admins, query, tenantFilter])

  return (
    <div className="mx-auto max-w-5xl space-y-4">
      <section className="card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-semibold text-ink">Akun Admin EO</h2>
            <p className="text-sm text-mute">
              Akun masuk untuk pengelola instansi. Perubahan di sini langsung berlaku pada akun Auth.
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
                className="field !min-h-[42px] !w-52 !pl-9 text-sm"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari nama atau email"
                aria-label="Cari nama atau email Admin EO"
              />
            </div>
            <div className="w-52">
              <SelectDropdown
                compact
                ariaLabel="Saring Admin EO berdasarkan instansi"
                value={tenantFilter}
                onChange={setTenantFilter}
                options={tenantOptions}
              />
            </div>
            <button type="button" className="btn-soft !min-h-[42px] !px-3.5 text-sm" onClick={() => void load()}>
              <RefreshCw size={16} aria-hidden /> Muat Ulang
            </button>
            <button
              type="button"
              className="btn-primary !min-h-[42px] !px-4 text-sm"
              disabled={tenants.length === 0}
              onClick={() => setCreating(true)}
            >
              <UserPlus size={16} aria-hidden /> Tambah Admin EO
            </button>
          </div>
        </div>

        {error && (
          <p role="alert" className="mt-4 rounded-xl bg-warn-bg px-4 py-3 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}
        {truncated && (
          <p className="mt-4 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn-text">
            Daftar pengguna terlalu besar untuk dibaca seluruhnya. Sebagian akun mungkin tidak tampil.
          </p>
        )}

        {loading ? (
          <p className="mt-6 flex items-center gap-2 text-sm text-mute">
            <Loader2 size={16} className="animate-spin" aria-hidden /> Memuat akun Admin EO…
          </p>
        ) : filtered.length === 0 ? (
          <p className="mt-6 rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-mute">
            {admins.length === 0
              ? 'Belum ada akun Admin EO. Tambahkan akun pertama.'
              : 'Tidak ada akun yang cocok dengan pencarian.'}
          </p>
        ) : (
          <ul className="mt-4 space-y-2.5">
            {filtered.map((a) => (
              <li
                key={a.user_id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-bold text-ink">{a.name || 'Tanpa nama'}</p>
                    {a.is_self && <span className="pill bg-subtle text-xs text-mute">Akun Anda</span>}
                  </div>
                  <p className="truncate text-xs text-mute">{a.email}</p>
                  <p className="mt-0.5 text-xs text-mute">
                    {a.tenant_name || 'Instansi tidak dikenal'} · Terakhir masuk {formatConsoleDateTime(a.last_sign_in_at)}
                  </p>
                </div>
                <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                  <button
                    type="button"
                    className="btn-soft !min-h-[38px] !px-3 text-xs"
                    onClick={() => setEditing(a)}
                  >
                    <Pencil size={14} aria-hidden /> Ubah
                  </button>
                  <button
                    type="button"
                    className="btn-soft !min-h-[38px] !px-3 text-xs"
                    onClick={() => setResetting(a)}
                  >
                    <KeyRound size={14} aria-hidden /> Reset Password
                  </button>
                  <button
                    type="button"
                    className="btn-danger !min-h-[38px] !px-3 text-xs"
                    disabled={a.is_self}
                    title={a.is_self ? 'Akun sendiri tidak dapat dihapus' : undefined}
                    onClick={() => setDeleting(a)}
                  >
                    <Trash2 size={14} aria-hidden /> Hapus
                  </button>
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {creating && (
        <CreateEoAdminModal
          tenants={tenants}
          defaultTenantId={tenantFilter || tenants[0]?.id || ''}
          onClose={() => setCreating(false)}
          onSaved={async () => {
            setCreating(false)
            await load()
            await onChanged()
            toast('Akun Admin EO dibuat')
          }}
        />
      )}

      {editing && (
        <EditEoAdminModal
          admin={editing}
          tenants={tenants}
          onClose={() => setEditing(null)}
          onSaved={async () => {
            setEditing(null)
            await load()
            toast('Akun Admin EO diperbarui')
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

      {deleting && (
        <DeleteEoAdminDialog
          admin={deleting}
          onClose={() => setDeleting(null)}
          onDeleted={async () => {
            setDeleting(null)
            await load()
            await onChanged()
            toast('Akun Admin EO dihapus')
          }}
        />
      )}
    </div>
  )
}

/* ------------------------------ Kolom password ------------------------------ */

/** Input kata sandi dengan tampil/sembunyi, generator acak, dan tombol salin. */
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
  const toast = useToast()
  const [visible, setVisible] = useState(false)

  const copy = async () => {
    if (!value) return
    try {
      await navigator.clipboard.writeText(value)
      toast('Kata sandi disalin')
    } catch {
      toast('Peramban menolak akses papan klip. Salin kata sandi secara manual.')
    }
  }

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
        <button
          type="button"
          className="btn-soft !min-h-[42px] !px-3 text-sm"
          disabled={!value}
          onClick={() => void copy()}
        >
          <Copy size={15} aria-hidden /> Salin
        </button>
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
  onSaved: () => void | Promise<void>
}) {
  const [tenantId, setTenantId] = useState(defaultTenantId)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState(() => generatePassword())
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  return (
    <ConsoleModal title="Tambah Admin EO" onClose={onClose} dismissOnBackdrop={false}>
      <form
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
          await onSaved()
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
            options={tenants.map((t) => ({ value: t.id, label: t.name, sub: `${t.total_guests} tamu` }))}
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
        <div className="flex justify-between gap-2 border-t border-line pt-3.5">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button
            type="submit"
            className="btn-primary"
            disabled={busy || !tenantId || !name.trim() || !email.trim() || password.length < 8}
          >
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <UserPlus size={18} aria-hidden />}
            {busy ? 'Menyimpan…' : 'Tambah Admin EO'}
          </button>
        </div>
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
  onSaved: () => void | Promise<void>
}) {
  const [name, setName] = useState(admin.name)
  const [tenantId, setTenantId] = useState(admin.tenant_id)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const dirty = name.trim() !== admin.name || tenantId !== admin.tenant_id

  return (
    <ConsoleModal title="Ubah Admin EO" onClose={onClose} dismissOnBackdrop={false}>
      <form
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
          await onSaved()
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
        <div className="flex justify-between gap-2 border-t border-line pt-3.5">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button type="submit" className="btn-primary" disabled={busy || !dirty || !name.trim()}>
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Pencil size={18} aria-hidden />}
            {busy ? 'Menyimpan…' : 'Simpan Perubahan'}
          </button>
        </div>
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
    <ConsoleModal title="Reset Password" onClose={onClose} dismissOnBackdrop={false}>
      <form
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
        <div className="flex justify-between gap-2 border-t border-line pt-3.5">
          <button type="button" className="btn-soft" onClick={onClose} disabled={busy}>
            Batal
          </button>
          <button type="submit" className="btn-primary" disabled={busy || password.length < 8}>
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <KeyRound size={18} aria-hidden />}
            {busy ? 'Menyimpan…' : 'Simpan Kata Sandi'}
          </button>
        </div>
      </form>
    </ConsoleModal>
  )
}

/* ---------------------------- Hapus Admin EO ---------------------------- */

function DeleteEoAdminDialog({
  admin,
  onClose,
  onDeleted,
}: {
  admin: ConsoleEoAdmin
  onClose: () => void
  onDeleted: () => void | Promise<void>
}) {
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  return (
    <ConsoleModal title="Hapus akun Admin EO" onClose={onClose} dismissOnBackdrop={false}>
      <div className="space-y-4">
        <div className="flex gap-3 rounded-xl bg-warn-bg px-4 py-3 text-sm text-warn-text">
          <AlertTriangle size={20} className="mt-0.5 shrink-0" aria-hidden />
          <div className="space-y-1.5">
            <p className="font-semibold">Akun akan dihapus permanen.</p>
            <p>
              <strong>{admin.name || admin.email}</strong> ({admin.email}) tidak akan bisa masuk lagi. Data instansi{' '}
              <strong>{admin.tenant_name || 'terkait'}</strong> tetap utuh.
            </p>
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
          <button
            type="button"
            className="btn-danger"
            disabled={busy}
            onClick={async () => {
              setBusy(true)
              setError(null)
              const res = await deleteEoAdmin(admin.user_id)
              setBusy(false)
              if (!res.ok) {
                setError(res.message)
                return
              }
              await onDeleted()
            }}
          >
            {busy ? <Loader2 size={18} className="animate-spin" aria-hidden /> : <Trash2 size={18} aria-hidden />}
            {busy ? 'Menghapus…' : 'Hapus Akun'}
          </button>
        </div>
      </div>
    </ConsoleModal>
  )
}

/* --------------------------- Dukungan & jejak audit --------------------------- */

function SupportAndAudit({ tenants }: { tenants: ConsoleTenant[] }) {
  const [sessions, setSessions] = useState<ConsoleSupportRow[]>([])
  const [activity, setActivity] = useState<ConsoleActivity[]>([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [busyId, setBusyId] = useState<string | null>(null)
  const toast = useToast()

  // Peluncur Mode Dukungan tinggal di tab ini (satu rumah dengan riwayat &
  // jejak audit), bukan lagi sebagai tombol di setiap acara pada detail instansi.
  const [supportTenantId, setSupportTenantId] = useState('')
  const [supportEvents, setSupportEvents] = useState<ConsoleEvent[]>([])
  const [supportTarget, setSupportTarget] = useState<ConsoleEvent | null>(null)

  const tenantOptions = useMemo(
    () => tenants.map((t) => ({ value: t.id, label: t.name })),
    [tenants],
  )
  const supportTenant = tenants.find((t) => t.id === supportTenantId) ?? null

  useEffect(() => {
    // Instansi pertama otomatis terpilih supaya daftar acara tidak kosong.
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

      {supportTarget && supportTenant && (
        <SupportReasonModal
          event={supportTarget}
          tenantName={supportTenant.name}
          onClose={() => setSupportTarget(null)}
          onStarted={(info) => {
            // Masuk ke aplikasi pelanggan dengan banner Mode Dukungan.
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
