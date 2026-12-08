import { useEffect, useState } from 'react'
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
} from 'lucide-react'
import {
  DEFAULT_EVENT_ID,
  DEFAULT_WEDDING_NAME,
  addStaffMember,
  changeAdminPin,
  removeStaffMember,
  resetStaffPin,
  resolveGuestChangeRequest,
  useAuditLogs,
  useChangeRequests,
  useStaff,
  useWedding,
  type StaffMember,
  type StaffRole,
} from '../data/repository'
import {
  getLockoutState,
  loginAdminWithPin,
  logoutAdmin,
  roleLabel,
  unlockTabletRoleChange,
  useAdminAuthed,
  useTabletRole,
} from '../lib/auth'
import { formatTime } from '../lib/guests'
import PinPad from '../components/PinPad'
import RundownScreen from './RundownScreen'
import Settings from './Settings'
import { ConfirmDialog, FullScreenProvider, Modal, ToastProvider, useFullScreen, useToast } from '../components/ui'

type AdminTab = 'staf' | 'rundown' | 'permintaan' | 'log' | 'pengaturan'

export default function AdminScreen() {
  return (
    <ToastProvider>
      <FullScreenProvider>
        <AdminScreenInner />
      </FullScreenProvider>
    </ToastProvider>
  )
}

function AdminScreenInner() {
  const { isFullScreen } = useFullScreen()
  const authed = useAdminAuthed()
  const wedding = useWedding()
  const [pin, setPin] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [lockSeconds, setLockSeconds] = useState(0)
  const [tab, setTab] = useState<AdminTab>('staf')
  const requests = useChangeRequests()
  const pendingReqCount = requests.filter((r) => r.status === 'menunggu').length

  useEffect(() => {
    const tick = () => {
      const st = getLockoutState()
      setLockSeconds(st.lockedUntil > Date.now() ? Math.ceil((st.lockedUntil - Date.now()) / 1000) : 0)
    }
    tick()
    const id = window.setInterval(tick, 500)
    return () => window.clearInterval(id)
  }, [error])

  const exitAdminRoute = () => {
    if (location.pathname.replace(/\/+$/, '') === '/admin') {
      history.pushState(null, '', '/#/pintu')
      window.dispatchEvent(new PopStateEvent('popstate'))
    } else {
      location.hash = '/pintu'
    }
  }

  if (!authed) {
    return (
      <main className="flex h-dvh items-center justify-center overflow-y-auto bg-canvas p-6 [overscroll-behavior:contain]">
        <div className="card w-full max-w-md space-y-5 p-6">
          <div className="flex items-center justify-between">
            <button type="button" onClick={exitAdminRoute} className="btn-soft !min-h-[44px] !px-3.5 text-sm">
              <ArrowLeft size={18} aria-hidden /> Kembali ke Aplikasi
            </button>
            <span className="inline-flex items-center gap-1.5 rounded-full bg-subtle px-3 py-1 text-xs font-bold text-ink">
              <ShieldCheck size={15} aria-hidden /> Ruang Admin EO
            </span>
          </div>

          <div className="text-center">
            <h1 className="font-display text-3xl font-semibold text-ink">Masuk Admin EO</h1>
            <p className="mt-1 text-sm text-mute">
              {wedding?.name ?? DEFAULT_WEDDING_NAME} · Masukkan PIN Admin EO (4–6 angka)
            </p>
          </div>

          <PinPad
            pin={pin}
            onChange={(v) => {
              setPin(v)
              setError(null)
            }}
            onSubmit={() => {
              const res = loginAdminWithPin({
                pin,
                adminPinHash: wedding?.adminPinHash,
                eventId: wedding?.eventId ?? DEFAULT_EVENT_ID,
              })
              if (!res.ok) {
                setError(res.message)
                setPin('')
              } else {
                setPin('')
              }
            }}
            disabled={lockSeconds > 0}
            submitLabel={lockSeconds > 0 ? `Terkunci (${lockSeconds} dtk)` : 'Buka Panel Admin EO'}
            error={lockSeconds > 0 ? `Terkunci sementara. Tunggu ${lockSeconds} detik.` : error}
          />
        </div>
      </main>
    )
  }

  return (
    <div className="flex h-dvh flex-col bg-canvas">
      {!isFullScreen && (
      <header className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-5 py-3">
        <div className="flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <ShieldCheck size={24} aria-hidden />
          </span>
          <div>
            <h1 className="font-display text-xl font-semibold text-ink">Panel Admin EO</h1>
            <p className="text-xs text-mute">{wedding?.name ?? DEFAULT_WEDDING_NAME}</p>
          </div>
        </div>

        <nav className="flex items-center gap-1 rounded-2xl bg-subtle p-1" aria-label="Menu Admin EO">
          {(
            [
              { id: 'staf', label: 'Staf & PIN', badge: 0 },
              { id: 'rundown', label: 'Rundown', badge: 0 },
              { id: 'permintaan', label: 'Permintaan', badge: pendingReqCount },
              { id: 'log', label: 'Catatan Aktivitas', badge: 0 },
              { id: 'pengaturan', label: 'Acara & Cadangan', badge: 0 },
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
              {item.badge > 0 && (
                <span className="rounded-full bg-primary-solid px-2 py-0.5 text-xs font-extrabold tabular-nums text-white">
                  {item.badge}
                </span>
              )}
            </button>
          ))}
        </nav>

        <div className="flex items-center gap-2">
          <button type="button" onClick={exitAdminRoute} className="btn-soft !min-h-[44px] !px-4 text-sm">
            <ArrowLeft size={17} aria-hidden /> Layar Petugas
          </button>
          <button
            type="button"
            onClick={() => {
              logoutAdmin()
              exitAdminRoute()
            }}
            className="btn-soft !min-h-[44px] !px-4 text-sm"
          >
            <LogOut size={17} aria-hidden /> Keluar Admin
          </button>
        </div>
      </header>
      )}

      <main
        className={`min-h-0 flex-1 ${isFullScreen ? 'p-3' : 'p-5'} [overscroll-behavior:contain] ${
          tab === 'rundown' ? 'overflow-hidden' : 'overflow-y-auto'
        }`}
      >
        {tab === 'staf' && <StaffManagementPanel />}
        {tab === 'rundown' && <RundownScreen />}
        {tab === 'permintaan' && <AdminRequestsPanel />}
        {tab === 'log' && <AuditLogPanel />}
        {tab === 'pengaturan' && <Settings />}
      </main>
    </div>
  )
}

function StaffManagementPanel() {
  const wedding = useWedding()
  const staff = useStaff()
  const tabletRole = useTabletRole()
  const toast = useToast()

  const [name, setName] = useState('')
  const [role, setRole] = useState<StaffRole>('registrasi')
  const [pin, setPin] = useState('')
  const [formErr, setFormErr] = useState<string | null>(null)

  const [resetTarget, setResetTarget] = useState<StaffMember | null>(null)
  const [resetPinVal, setResetPinVal] = useState('')
  const [resetErr, setResetErr] = useState<string | null>(null)

  const [deleting, setDeleting] = useState<StaffMember | null>(null)
  const [newAdminPin, setNewAdminPin] = useState('')
  const [adminPinErr, setAdminPinErr] = useState<string | null>(null)
  const [tabletConfirmPin, setTabletConfirmPin] = useState('')

  const handleAddStaff = async (e: React.FormEvent) => {
    e.preventDefault()
    setFormErr(null)
    try {
      await addStaffMember({ name, role, pin })
      toast(`Staf "${name.trim()}" ditambahkan`)
      setName('')
      setPin('')
    } catch (err) {
      setFormErr(err instanceof Error ? err.message : 'Gagal menambah staf.')
    }
  }

  return (
    <div className="mx-auto max-w-5xl space-y-5">
      <div className="grid grid-cols-1 gap-4 lg:grid-cols-[1.05fr_1.35fr]">
        {/* Form Tambah Staf */}
        <section className="card space-y-4 p-6">
          <div className="flex items-center gap-2.5">
            <UserCog size={22} className="text-primary-text" aria-hidden />
            <h2 className="font-display text-2xl font-semibold">Tambah Staf Acara</h2>
          </div>
          <p className="text-sm text-mute">
            Setiap staf memiliki PIN unik (4–6 angka). Saat masuk di tablet, staf cukup memasukkan PIN tanpa mengetik nama.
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
                {(['registrasi', 'usher'] as const).map((r) => (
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

            <button type="submit" className="btn-primary w-full" disabled={!name.trim() || pin.length < 4}>
              <Plus size={20} aria-hidden /> Simpan Staf Baru
            </button>
          </form>
        </section>

        {/* Daftar Staf Aktif */}
        <section className="card flex flex-col gap-3 p-6">
          <div className="flex items-center justify-between">
            <h2 className="font-display text-2xl font-semibold">Daftar Staf ({staff.length})</h2>
          </div>

          <div className="space-y-2.5">
            {staff.map((s) => (
              <div
                key={s.id}
                className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-line bg-surface px-4 py-3"
              >
                <div className="min-w-0">
                  <p className="truncate text-base font-bold text-ink">{s.name}</p>
                  <span
                    className={`mt-1 inline-flex rounded-full px-2.5 py-0.5 text-xs font-bold ${
                      s.role === 'usher' ? 'bg-primary-bg text-primary-text' : 'bg-subtle text-ink'
                    }`}
                  >
                    {roleLabel(s.role)}
                  </span>
                </div>

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => {
                      setResetTarget(s)
                      setResetPinVal('')
                      setResetErr(null)
                    }}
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
                    <Trash2 size={16} aria-hidden /> Hapus
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      </div>

      {/* Keamanan Admin & Kunci Peran Tablet */}
      <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
        <section className="card space-y-3 p-6">
          <h3 className="font-display text-xl font-semibold">Ubah PIN Admin EO</h3>
          <p className="text-sm text-mute">
            PIN Admin dipakai untuk mengakses halaman <code className="rounded bg-subtle px-1.5 py-0.5 font-semibold text-ink">/admin</code> dan membuka kunci peran tablet.
          </p>
          <form
            onSubmit={async (e) => {
              e.preventDefault()
              setAdminPinErr(null)
              try {
                await changeAdminPin(newAdminPin)
                setNewAdminPin('')
                toast('PIN Admin EO berhasil diperbarui')
              } catch (err) {
                setAdminPinErr(err instanceof Error ? err.message : 'Gagal mengubah PIN Admin.')
              }
            }}
            className="flex flex-wrap items-start gap-2"
          >
            <input
              type="password"
              inputMode="numeric"
              autoComplete="new-password"
              maxLength={6}
              value={newAdminPin}
              onChange={(e) => setNewAdminPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
              placeholder="PIN Admin baru (4–6 angka)…"
              aria-label="PIN Admin baru"
              className="field flex-1 font-bold tracking-widest"
            />
            <button type="submit" className="btn-primary shrink-0" disabled={newAdminPin.length < 4}>
              <Check size={18} aria-hidden /> Ubah PIN
            </button>
          </form>
          {adminPinErr && <p className="text-sm font-semibold text-warn-text">{adminPinErr}</p>}
        </section>

        <section className="card space-y-3 p-6">
          <h3 className="font-display text-xl font-semibold">Peran Tablet Ini</h3>
          <p className="text-sm text-mute">
            Status saat ini:{' '}
            <strong className="text-ink">
              {tabletRole ? `Terkunci sebagai ${roleLabel(tabletRole)}` : 'Belum dikunci (menampilkan 2 pilihan peran)'}
            </strong>
          </p>
          {tabletRole && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                const res = unlockTabletRoleChange({
                  adminPin: tabletConfirmPin,
                  adminPinHash: wedding?.adminPinHash,
                  eventId: wedding?.eventId ?? DEFAULT_EVENT_ID,
                  nextRole: null,
                })
                if (!res.ok) {
                  toast(res.message)
                } else {
                  setTabletConfirmPin('')
                  toast('Kunci peran tablet dilepas')
                }
              }}
              className="flex flex-wrap gap-2"
            >
              <input
                type="password"
                inputMode="numeric"
                autoComplete="off"
                maxLength={6}
                value={tabletConfirmPin}
                onChange={(e) => setTabletConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Konfirmasi PIN Admin…"
                aria-label="Konfirmasi PIN Admin untuk lepas peran tablet"
                className="field flex-1"
              />
              <button type="submit" className="btn-soft shrink-0" disabled={tabletConfirmPin.length < 4}>
                Lepas Kunci Peran
              </button>
            </form>
          )}
        </section>
      </div>

      {resetTarget && (
        <Modal title={`Reset PIN — ${resetTarget.name}`} onClose={() => setResetTarget(null)} dismissOnBackdrop={false}>
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault()
              setResetErr(null)
              try {
                await resetStaffPin(resetTarget.id, resetPinVal)
                toast(`PIN ${resetTarget.name} diperbarui`)
                setResetTarget(null)
              } catch (err) {
                setResetErr(err instanceof Error ? err.message : 'Gagal mereset PIN.')
              }
            }}
          >
            <div>
              <label className="label" htmlFor="rst-pin">
                PIN Baru (4–6 angka)
              </label>
              <input
                id="rst-pin"
                type="password"
                inputMode="numeric"
                autoComplete="new-password"
                maxLength={6}
                autoFocus
                value={resetPinVal}
                onChange={(e) => setResetPinVal(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Masukkan 4–6 angka baru…"
                className="field text-lg font-bold tracking-widest"
              />
            </div>
            {resetErr && <p className="rounded-xl bg-warn-bg px-3 py-2 text-sm font-semibold text-warn-text">{resetErr}</p>}
            <div className="flex justify-end gap-3">
              <button type="button" className="btn-soft" onClick={() => setResetTarget(null)}>
                Batal
              </button>
              <button type="submit" className="btn-primary" disabled={resetPinVal.length < 4}>
                Simpan PIN Baru
              </button>
            </div>
          </form>
        </Modal>
      )}

      {deleting && (
        <ConfirmDialog
          title="Hapus staf?"
          confirmLabel="Ya, Hapus Staf"
          message={`Staf "${deleting.name}" (${roleLabel(deleting.role)}) tidak akan bisa masuk lagi menggunakan PIN-nya.`}
          onClose={() => setDeleting(null)}
          onConfirm={async () => {
            await removeStaffMember(deleting.id)
            toast(`Staf ${deleting.name} dihapus`)
          }}
        />
      )}
    </div>
  )
}

function AdminRequestsPanel() {
  const requests = useChangeRequests()

  return (
    <div className="mx-auto max-w-4xl">
      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div>
            <h2 className="font-display text-2xl font-semibold">Permintaan Perubahan Usher</h2>
            <p className="text-sm text-mute">
              Setujui atau tolak dalam satu ketukan. Pengaju, pemberi keputusan, dan waktu tercatat otomatis.
            </p>
          </div>
          <span className="rounded-full bg-subtle px-3 py-1 text-xs font-bold tabular-nums text-ink">
            {requests.filter((r) => r.status === 'menunggu').length} menunggu
          </span>
        </div>

        {requests.length === 0 ? (
          <p className="px-6 py-10 text-center text-base text-mute">Belum ada pengajuan perubahan dari Usher.</p>
        ) : (
          <ul className="divide-y divide-line">
            {requests.map((r) => {
              const details: string[] = []
              if (r.requestedAttendance) {
                details.push(
                  r.requestedAttendance === 'hadir'
                    ? `Status: Hadir (${r.requestedArrivedCount ?? r.requestedPeopleInvited ?? 1} orang)`
                    : r.requestedAttendance === 'tidak_hadir'
                      ? 'Status: Tidak Hadir'
                      : 'Status: Belum Hadir',
                )
              }
              if (r.requestedPeopleInvited !== undefined) details.push(`Jumlah: ${r.requestedPeopleInvited} orang`)
              if (r.requestedTier) details.push(`Kategori: ${r.requestedTier}`)

              return (
                <li key={r.id} className="flex flex-wrap items-center justify-between gap-3 px-6 py-4">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base font-bold text-ink">{r.guestName}</span>
                      <span
                        className={`rounded-full px-2.5 py-0.5 text-xs font-bold ${
                          r.status === 'menunggu'
                            ? 'bg-warn-bg text-warn-text'
                            : r.status === 'disetujui'
                              ? 'bg-primary-bg text-primary-text'
                              : 'bg-subtle text-mute'
                        }`}
                      >
                        {r.status === 'menunggu' ? 'Menunggu' : r.status === 'disetujui' ? 'Disetujui' : 'Ditolak'}
                      </span>
                    </div>
                    <p className="mt-1 text-sm font-semibold text-ink">{details.join(' · ') || 'Perubahan catatan'}</p>
                    {r.note && <p className="mt-0.5 text-xs text-mute">Catatan: {r.note}</p>}
                    <p className="mt-1 text-xs text-mute tabular-nums">
                      Diajukan oleh <strong className="text-ink">{r.requesterName}</strong> pukul {formatTime(r.requestedAt)}
                      {r.approverName && r.resolvedAt && (
                        <>
                          {' '}
                          · Diputuskan oleh <strong className="text-ink">{r.approverName}</strong> pukul {formatTime(r.resolvedAt)}
                        </>
                      )}
                    </p>
                  </div>

                  {r.status === 'menunggu' && (
                    <div className="flex shrink-0 items-center gap-2">
                      <button
                        type="button"
                        onClick={() => void resolveGuestChangeRequest(r.id, 'disetujui')}
                        className="btn-primary !min-h-[44px] !px-4 text-sm"
                      >
                        <Check size={17} aria-hidden /> Setujui
                      </button>
                      <button
                        type="button"
                        onClick={() => void resolveGuestChangeRequest(r.id, 'ditolak')}
                        className="btn-soft !min-h-[44px] !px-4 text-sm"
                      >
                        Tolak
                      </button>
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

function AuditLogPanel() {
  const logs = useAuditLogs(200)
  return (
    <div className="mx-auto max-w-4xl">
      <section className="card overflow-hidden">
        <div className="flex items-center justify-between border-b border-line px-6 py-4">
          <div>
            <h2 className="font-display text-2xl font-semibold">Catatan Perubahan</h2>
            <p className="text-sm text-mute">Merekam siapa yang melakukan setiap perubahan data di tablet ini.</p>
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
                    Oleh <strong className="text-ink">{l.actorName}</strong> (
                    {l.actorRole === 'admin' ? 'Admin EO' : roleLabel(l.actorRole)})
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
