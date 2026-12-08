import { useState } from 'react'
import { getSupabase } from '../lib/supabase'
import {
  ArrowLeft,
  Check,
  Clock,
  KeyRound,
  LogOut,
  Plus,
  ShieldCheck,
  Trash2,
  UserCog,
  Users,
  X,
} from 'lucide-react'
import {
  addStaffMember,
  removeStaffMember,
  resetStaffPin,
  updateStaffMember,
  useAuditLogs,
  useEvent,
  useEventId,
  useStaff,
  type StaffMember,
} from '../data/repository'
import { useAuth, roleLabel, signOut } from '../lib/session'
import { useAdminEvents } from '../lib/adminEvents'
import { useQueryClient } from '@tanstack/react-query'
import { useEventRealtime } from '../data/realtime'
import { formatTime } from '../lib/guests'
import PinPad from '../components/PinPad'
import RundownScreen from './RundownScreen'
import { AdminConsole } from '../components/OnboardingFlow'
import Settings from './Settings'
import { ConfirmDialog, Modal, useToast } from '../components/ui'
import { RingsIcon } from '../icons'

type AdminTab = 'staf' | 'rundown' | 'log' | 'pengaturan' | 'acara'

/**
 * Panel admin acara. Hanya dapat dibuka oleh sesi `customer_admin`; tablet staf
 * yang dipasangkan tidak pernah melihat layar ini.
 */
export default function AdminScreen() {
  const { session, claims, ready } = useAuth()
  const event = useEvent()
  const [tab, setTab] = useState<AdminTab>('staf')
  // Menentukan acara yang sedang dibuka admin untuk SELURUH tab panel.
  useAdminEvents()

  // Panel admin juga berlangganan Realtime agar daftar staf, rundown, dan
  // kategori langsung mencerminkan perubahan dari perangkat lain.
  const eventId = useEventId()
  const queryClient = useQueryClient()
  useEventRealtime(eventId, queryClient)

  if (!ready) {
    return (
      <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
        <p className="text-base text-mute">Memeriksa sesi admin…</p>
      </main>
    )
  }

  if (!session || claims.role !== 'customer_admin') {
    return <AdminSignIn />
  }

  return (
    <div className="flex h-dvh flex-col bg-canvas">
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <ShieldCheck size={24} aria-hidden />
          </span>
          <div>
            <h1 className="font-display text-xl font-semibold text-ink">Panel Admin</h1>
            <p className="text-xs text-mute">{event?.name ?? 'Memuat acara…'}</p>
          </div>
        </div>

        <nav className="flex items-center gap-1 rounded-2xl bg-subtle p-1" aria-label="Menu admin">
          {(
            [
              { id: 'staf', label: 'Staf & PIN' },
              { id: 'rundown', label: 'Rundown' },
              { id: 'log', label: 'Catatan Aktivitas' },
              { id: 'pengaturan', label: 'Acara & Perangkat' },
              { id: 'acara', label: 'Kelola Acara' },
            ] as const
          ).map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setTab(item.id)}
              aria-current={tab === item.id ? 'page' : undefined}
              className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-sm font-semibold transition-colors ${
                tab === item.id ? 'bg-surface text-primary-text shadow-soft' : 'text-mute hover:text-ink'
              }`}
            >
              {item.label}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <a href="#/pintu" className="btn-soft !min-h-[44px] !px-4 text-sm">
            <ArrowLeft size={17} aria-hidden /> Layar Petugas
          </a>
          <button
            type="button"
            onClick={() => void signOut()}
            className="btn-soft !min-h-[44px] !px-4 text-sm"
          >
            <LogOut size={17} aria-hidden /> Keluar
          </button>
        </div>
      </header>

      <main
        className={`min-h-0 flex-1 p-5 [overscroll-behavior:contain] ${
          tab === 'rundown' ? 'overflow-hidden' : 'overflow-y-auto'
        }`}
      >
        {tab === 'staf' && <StaffManagementPanel />}
        {tab === 'rundown' && <RundownScreen />}
        {tab === 'log' && <AuditLogPanel />}
        {tab === 'pengaturan' && <Settings />}
        {tab === 'acara' && (
          <div className="mx-auto max-w-4xl">
            <AdminConsole embedded />
          </div>
        )}
      </main>
    </div>
  )
}

/** Layar masuk admin memakai Supabase Auth (email + kata sandi). */
function AdminSignIn() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const submit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError(null)
    const supabase = getSupabase()
    const { error: authError } = await supabase.auth.signInWithPassword({ email: email.trim(), password })
    setBusy(false)
    if (authError) {
      setError(
        authError.message.toLowerCase().includes('invalid')
          ? 'Email atau kata sandi salah.'
          : authError.message,
      )
    }
  }

  return (
    <main className="flex min-h-dvh items-center justify-center overflow-y-auto bg-canvas p-6">
      <div className="card w-full max-w-md space-y-5 p-7">
        <div className="flex items-center justify-between">
          <a href="#/pintu" className="btn-soft !min-h-[44px] !px-3.5 text-sm">
            <ArrowLeft size={18} aria-hidden /> Kembali
          </a>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-3 py-1 text-xs font-bold text-ink">
            <ShieldCheck size={15} aria-hidden /> Ruang Admin
          </span>
        </div>

        <div className="text-center">
          <span className="mx-auto mb-3 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <RingsIcon size={30} />
          </span>
          <h1 className="font-display text-3xl font-semibold text-ink">Masuk Admin</h1>
          <p className="mt-1 text-sm text-mute">Gunakan email dan kata sandi akun acara Anda.</p>
        </div>

        <form className="space-y-4" onSubmit={submit}>
          <div>
            <label className="label" htmlFor="admin-email">
              Email
            </label>
            <input
              id="admin-email"
              type="email"
              autoComplete="username"
              className="field"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="nama@layanan.id"
              required
            />
          </div>
          <div>
            <label className="label" htmlFor="admin-pass">
              Kata sandi
            </label>
            <input
              id="admin-pass"
              type="password"
              autoComplete="current-password"
              className="field"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
            />
          </div>
          {error && (
            <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2 text-sm font-semibold text-warn-text">
              {error}
            </p>
          )}
          <button type="submit" className="btn-primary min-h-[52px] w-full !text-base" disabled={busy}>
            <ShieldCheck size={20} aria-hidden /> {busy ? 'Memeriksa…' : 'Masuk sebagai Admin'}
          </button>
        </form>

        <p className="text-center text-xs text-mute">
          Belum punya akun? Gunakan kode aktivasi dari penyedia layanan.
        </p>
      </div>
    </main>
  )
}

/* ------------------------------- Staf & PIN ------------------------------- */

function StaffManagementPanel() {
  const eventId = useEventId()
  const staff = useStaff()
  const toast = useToast()

  const [name, setName] = useState('')
  const [role, setRole] = useState<'registration' | 'usher'>('registration')
  const [pin, setPin] = useState('')
  const [formErr, setFormErr] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  const [resetTarget, setResetTarget] = useState<StaffMember | null>(null)
  const [deleting, setDeleting] = useState<StaffMember | null>(null)

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!eventId || busy) return
    setFormErr(null)
    setBusy(true)
    const res = await addStaffMember({ eventId, name, role, pin })
    setBusy(false)
    if (!res.ok) {
      setFormErr(res.message)
      return
    }
    toast(`Staf "${name.trim()}" ditambahkan`)
    setName('')
    setPin('')
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.05fr_1.35fr]">
        <section className="card space-y-4 p-6">
          <div className="flex items-center gap-2.5">
            <UserCog size={22} className="text-primary-text" aria-hidden />
            <h2 className="font-display text-2xl font-semibold">Tambah Staf Acara</h2>
          </div>
          <p className="text-sm text-mute">
            Setiap staf memiliki PIN unik (4–6 angka). Saat masuk di tablet, staf cukup memasukkan PIN tanpa mengetik
            nama. PIN disimpan sebagai hash di server.
          </p>

          <form onSubmit={handleAddStaff} className="space-y-4">
            <div>
              <label className="label" htmlFor="st-name">
                Nama Staf
              </label>
              <input
                id="st-name"
                name="nama-staf"
                autoComplete="off"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Nadia (Registrasi Pagi)…"
                className="field"
                required
              />
            </div>

            <div>
              <span className="label">Peran Staf</span>
              <div className="grid grid-cols-2 gap-2" role="group" aria-label="Pilih peran staf">
                {(['registration', 'usher'] as const).map((r) => (
                  <button
                    key={r}
                    type="button"
                    aria-pressed={role === r}
                    onClick={() => setRole(r)}
                    className={`min-h-[48px] rounded-xl border px-4 text-sm font-bold transition-colors ${
                      role === r
                        ? 'border-primary-solid bg-primary-solid text-white'
                        : 'border-line bg-surface text-ink hover:bg-subtle'
                    }`}
                  >
                    {roleLabel(r)}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="label" htmlFor="st-pin">
                PIN Unik (4–6 angka)
              </label>
              <input
                id="st-pin"
                name="pin-staf"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Contoh: 4821…"
                className="field font-bold tracking-widest"
                required
              />
            </div>

            {formErr && (
              <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
                {formErr}
              </p>
            )}

            <button type="submit" className="btn-primary w-full" disabled={!name.trim() || pin.length < 4 || busy}>
              <Plus size={20} aria-hidden /> {busy ? 'Menyimpan…' : 'Simpan Staf Baru'}
            </button>
          </form>
        </section>

        <section className="card flex flex-col gap-3 p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl font-semibold">Daftar Staf ({staff.length})</h2>
          </div>

          <div className="space-y-2.5">
            {staff.map((s) => (
              <div key={s.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3">
                <div className="min-w-0">
                  <p className="truncate text-base font-bold text-ink">{s.name}</p>
                  <div className="mt-1 flex items-center gap-1.5">
                    <span
                      className={`inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${
                        s.role === 'usher' ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-ink'
                      }`}
                    >
                      {roleLabel(s.role)}
                    </span>
                    {!s.active && (
                      <span className="inline-flex rounded-full bg-warn-bg px-2 py-0.5 text-xs font-bold text-warn-text">
                        Nonaktif
                      </span>
                    )}
                  </div>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => void updateStaffMember(s.id, { active: !s.active })}
                    className="btn-soft !min-h-[44px] !px-3.5 text-sm"
                  >
                    {s.active ? <X size={15} aria-hidden /> : <Check size={15} aria-hidden />}
                    {s.active ? ' Nonaktifkan' : ' Aktifkan'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setResetTarget(s)}
                    className="btn-soft !min-h-[44px] !px-3.5 text-sm"
                  >
                    <KeyRound size={16} aria-hidden /> Reset PIN
                  </button>
                  <button
                    type="button"
                    onClick={() => setDeleting(s)}
                    aria-label={`Hapus ${s.name}`}
                    className="btn-danger !min-h-[44px] !px-3.5 text-sm"
                  >
                    <Trash2 size={16} aria-hidden />
                  </button>
                </div>
              </div>
            ))}
            {staff.length === 0 && (
              <p className="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-mute">
                Belum ada staf. Tambahkan Meja Registrasi dan Usher agar tablet dapat dipakai di pintu.
              </p>
            )}
          </div>
        </section>
      </div>

      <section className="card space-y-2 p-6">
        <div className="flex items-center gap-2.5">
          <Users size={20} className="text-primary-text" aria-hidden />
          <h3 className="font-display text-xl font-semibold">Tangga Peran</h3>
        </div>
        <p className="text-sm text-mute">
          <strong className="text-ink">Meja Registrasi</strong> dapat menambah tamu, mencatat kehadiran, menandai tidak
          hadir, dan mengelola rundown. <strong className="text-ink">Usher</strong> mencakup semua itu ditambah Denah,
          penempatan kursi, dan pelacakan duduk. Perubahan konfigurasi acara dan staf hanya untuk admin.
        </p>
      </section>

      {resetTarget && (
        <ResetPinModal
          staff={resetTarget}
          onClose={() => setResetTarget(null)}
          onSaved={() => {
            setResetTarget(null)
            toast(`PIN ${resetTarget.name} diperbarui`)
          }}
        />
      )}

      {deleting && (
        <ConfirmDialog
          title="Hapus staf?"
          confirmLabel="Ya, Hapus Staf"
          message={`Staf "${deleting.name}" (${roleLabel(deleting.role)}) tidak akan bisa masuk lagi menggunakan PIN-nya.`}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            const res = await removeStaffMember(deleting.id)
            toast(res.ok ? `Staf ${deleting.name} dihapus` : res.message)
          }}
        />
      )}
    </div>
  )
}

function ResetPinModal({
  staff,
  onClose,
  onSaved,
}: {
  staff: StaffMember
  onClose: () => void
  onSaved: () => void
}) {
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  return (
    <Modal title={`Reset PIN — ${staff.name}`} onClose={onClose} dismissOnBackdrop={false}>
      <div className="space-y-4">
        <p className="text-sm text-mute">
          Masukkan PIN baru 4–6 angka. PIN lama langsung tidak berlaku di seluruh tablet.
        </p>
        <PinPad
          pin={pin}
          onChange={(v) => {
            setPin(v)
            setError(null)
          }}
          onSubmit={async () => {
            if (busy) return
            setBusy(true)
            const res = await resetStaffPin(staff.id, pin)
            setBusy(false)
            if (!res.ok) {
              setError(res.message)
              return
            }
            onSaved()
          }}
          submitLabel={busy ? 'Menyimpan…' : 'Simpan PIN Baru'}
          error={error}
        />
        <div className="flex justify-end">
          <button type="button" className="btn-soft" onClick={onClose}>
            Batal
          </button>
        </div>
      </div>
    </Modal>
  )
}

/* ------------------------------ Log aktivitas ------------------------------ */

function AuditLogPanel() {
  const logs = useAuditLogs()
  return (
    <div className="mx-auto max-w-4xl">
      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div>
            <h2 className="font-display text-2xl font-semibold">Catatan Aktivitas</h2>
            <p className="text-sm text-mute">
              Siapa mengubah apa dan kapan. Pelaku diambil dari sesi server, bukan dari ketikan klien.
            </p>
          </div>
          <span className="rounded-full bg-subtle px-3 py-1 text-xs font-bold tabular-nums text-ink">
            {logs.length} entri terbaru
          </span>
        </div>

        {logs.length === 0 ? (
          <p className="px-6 py-10 text-center text-base text-mute">Belum ada aktivitas yang tercatat.</p>
        ) : (
          <ul className="divide-y divide-line">
            {logs.map((l) => (
              <li key={l.id} className="flex flex-wrap items-center justify-between gap-3 px-6 py-3.5">
                <div className="min-w-0 flex-1">
                  <p className="text-sm font-semibold text-ink">{l.summary}</p>
                  <p className="mt-0.5 text-xs text-mute">
                    Oleh <strong className="text-ink">{l.actorName || 'Sistem'}</strong>
                    {l.actorRole === 'registration' || l.actorRole === 'usher' || l.actorRole === 'customer_admin'
        ? ` (${roleLabel(l.actorRole)})`
        : ''}
                  </p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 text-xs font-semibold tabular-nums text-mute">
                  <Clock size={13} aria-hidden />
                  {formatTime(l.createdAt)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}
