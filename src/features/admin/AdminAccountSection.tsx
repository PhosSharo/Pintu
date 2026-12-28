/**
 * Seksi 5 Panel Admin: Akun & Tampilan
 * - Tema tampilan NERO (2 opsi: Terang | Gelap)
 * - Akun Admin & Login Nomor HP (WhatsApp)
 * - Informasi Layanan & Perangkat Tablet
 */
import { useEffect, useState } from 'react'
import { Check, KeyRound, Palette, Phone, Smartphone } from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { useEvent } from '../../data/repository'
import { usePairedDevice } from '../../data/device'
import { useCan } from '../../lib/permissions'
import { fetchTenantInfo } from '../../lib/session'
import { switchEventSession } from '../../lib/eventPass'
import { getMyAdminProfile, updateMyAdminPhone, type AdminProfileInfo } from '../../lib/onboarding'
import { formatIndonesianPhoneDisplay } from '../../lib/adminIdentity'
import { formatDate } from '../../lib/format'
import { ThemeSegmentedControl } from '../../components/ThemeToggle'
import { ConfirmDialog, useToast } from '../../components/ui'

function useTenantInfo() {
  const [info, setInfo] = useState<Awaited<ReturnType<typeof fetchTenantInfo>>>(null)
  const canManageEvent = useCan('manage_event')
  useEffect(() => {
    if (!canManageEvent) return
    void fetchTenantInfo().then(setInfo)
  }, [canManageEvent])
  return info
}

function AdminPhoneLoginCard() {
  const toast = useToast()
  const [profile, setProfile] = useState<AdminProfileInfo | null>(null)
  const [loading, setLoading] = useState(true)
  const [phoneInput, setPhoneInput] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let cancelled = false
    void getMyAdminProfile().then((res) => {
      if (cancelled) return
      setProfile(res)
      setPhoneInput(res?.phone ? formatIndonesianPhoneDisplay(res.phone) : '')
      setLoading(false)
    })
    return () => {
      cancelled = true
    }
  }, [])

  if (loading) {
    return (
      <section className="card space-y-3 p-5 sm:p-6" aria-busy="true">
        <div className="skeleton h-7 w-56 rounded-lg" />
        <div className="skeleton h-12 w-full rounded-xl" />
      </section>
    )
  }

  if (!profile) return null

  const savedDisplay = profile.phone ? formatIndonesianPhoneDisplay(profile.phone) : ''
  const dirty = phoneInput.trim() !== savedDisplay

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault()
    if (saving) return
    setSaving(true)
    setError(null)
    const res = await updateMyAdminPhone(phoneInput)
    setSaving(false)
    if (!res.ok) {
      setError(res.message ?? 'Gagal menyimpan nomor HP.')
      return
    }
    if (res.profile) {
      setProfile(res.profile)
      setPhoneInput(res.profile.phone ? formatIndonesianPhoneDisplay(res.profile.phone) : '')
    }
    toast(res.profile?.phone ? 'Nomor HP login disimpan' : 'Nomor HP login dihapus')
  }

  return (
    <section className="card min-w-0 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <Phone size={20} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="font-display text-2xl font-semibold text-ink">Akun Admin &amp; Login Nomor HP</h2>
            <p className="mt-1 text-sm text-mute">
              Tambahkan nomor HP (WhatsApp) agar Anda dapat masuk menggunakan Email atau Nomor HP dengan kata sandi yang sama.
            </p>
          </div>
        </div>
        {savedDisplay && (
          <span className="inline-flex items-center rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-primary-text">
            {savedDisplay}
          </span>
        )}
      </div>

      {profile.isShadowPinSession ? (
        <p className="mt-4 rounded-xl bg-subtle px-4 py-3 text-sm text-mute">
          Anda sedang masuk lewat sesi PIN Admin. Keluar lalu masuk dengan email atau nomor HP Anda untuk menambahkan atau mengubah nomor HP akun.
        </p>
      ) : (
        <form className="mt-4 space-y-3" onSubmit={(e) => void handleSave(e)}>
          {profile.email && (
            <p className="text-xs text-mute">
              Email terdaftar: <strong className="text-ink">{profile.email}</strong>
            </p>
          )}
          <div className="flex flex-wrap items-end gap-2.5">
            <div className="min-w-[14rem] flex-1">
              <label className="label" htmlFor="admin-login-phone">
                Nomor HP (WhatsApp)
              </label>
              <input
                id="admin-login-phone"
                type="tel"
                inputMode="tel"
                autoComplete="tel"
                className="field tabular-nums"
                value={phoneInput}
                onChange={(e) => {
                  setPhoneInput(e.target.value)
                  if (error) setError(null)
                }}
                placeholder="081234567890 atau +6281234567890"
                disabled={saving}
              />
            </div>
            <button
              type="submit"
              disabled={saving || !dirty}
              className="btn-primary !min-h-[52px] shrink-0"
            >
              <Check size={18} aria-hidden /> {saving ? 'Menyimpan…' : 'Simpan Nomor HP'}
            </button>
          </div>
          {error && (
            <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-sm font-semibold text-warn-text">
              {error}
            </p>
          )}
        </form>
      )}
    </section>
  )
}

export default function AdminAccountSection() {
  const queryClient = useQueryClient()
  const event = useEvent()
  const paired = usePairedDevice()
  const canManageEvent = useCan('manage_event')
  const tenantInfo = useTenantInfo()
  const [unpairOpen, setUnpairOpen] = useState(false)

  return (
    <div className="mx-auto max-w-4xl space-y-4 pb-6">
      {/* 1. Tema Tampilan (Terang | Gelap) */}
      <section className="card min-w-0 p-5 sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex min-w-0 flex-1 items-start gap-3">
            <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
              <Palette size={20} aria-hidden />
            </span>
            <div className="min-w-0 flex-1">
              <h2 className="font-display text-2xl font-semibold text-ink">Tema Tampilan</h2>
              <p className="mt-1 text-sm text-mute">
                Pilih tema <strong className="text-ink">Terang</strong> atau <strong className="text-ink">Gelap</strong> untuk perangkat ini. Mode gelap mengurangi silau layar tablet saat resepsi malam.
              </p>
            </div>
          </div>
          <ThemeSegmentedControl className="shrink-0" />
        </div>
      </section>

      {/* 2. Akun Admin & Login Nomor HP */}
      {canManageEvent && <AdminPhoneLoginCard />}

      {/* 3. Info Layanan & Pasangan Perangkat */}
      <section className="card min-w-0 space-y-4 p-5 sm:p-6">
        <div className="flex items-start gap-3">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-subtle text-ink">
            <Smartphone size={20} aria-hidden />
          </span>
          <div className="min-w-0">
            <h2 className="font-display text-2xl font-semibold text-ink">Layanan &amp; Perangkat</h2>
            <p className="mt-1 text-sm text-mute">
              Status paket instansi dan hubungan tablet ini dengan acara aktif.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          {tenantInfo && (
            <dl className="grid grid-cols-2 gap-3 rounded-2xl border border-line bg-canvas px-4 py-3.5 text-sm">
              <div>
                <dt className="text-xs font-semibold text-mute">Layanan</dt>
                <dd className="mt-0.5 font-bold text-ink">{tenantInfo.name}</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-mute">Masa aktif</dt>
                <dd className="mt-0.5 font-bold text-ink">
                  {tenantInfo.validUntil ? formatDate(tenantInfo.validUntil.slice(0, 10)) : 'Tanpa batas'}
                </dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-mute">Kuota acara</dt>
                <dd className="mt-0.5 font-bold tabular-nums text-ink">{tenantInfo.maxEvents} acara</dd>
              </div>
              <div>
                <dt className="text-xs font-semibold text-mute">Status akun</dt>
                <dd
                  className={`mt-0.5 font-bold ${
                    tenantInfo.status === 'active' ? 'text-primary-text' : 'text-absent-text'
                  }`}
                >
                  {tenantInfo.status === 'active' ? 'Aktif' : 'Ditangguhkan'}
                </dd>
              </div>
            </dl>
          )}

          <div className="flex flex-col justify-between gap-3 rounded-2xl border border-line bg-canvas px-4 py-3.5">
            <div className="min-w-0">
              <p className="text-xs font-semibold text-mute">Perangkat terhubung</p>
              <p className="mt-0.5 truncate text-base font-bold text-ink">
                {paired?.eventName ?? event?.name ?? 'Belum terpasang'}
              </p>
              {(paired?.eventId ?? event?.id) && (
                <p className="mt-0.5 truncate font-mono text-[11px] text-mute">
                  {paired?.eventId ?? event?.id}
                </p>
              )}
            </div>
            <div>
              <button
                type="button"
                className="btn-soft !min-h-[42px] !px-3.5 text-xs font-bold"
                onClick={() => setUnpairOpen(true)}
              >
                <KeyRound size={15} aria-hidden /> Lepas perangkat ini
              </button>
            </div>
          </div>
        </div>
      </section>

      {unpairOpen && (
        <ConfirmDialog
          title="Lepas perangkat ini?"
          confirmLabel="Ya, Lepas Perangkat"
          message="Tablet ini akan kembali ke layar Kode Acara dan tidak lagi terhubung otomatis ke acara ini."
          onClose={() => setUnpairOpen(false)}
          onConfirm={() => void switchEventSession(queryClient)}
        />
      )}
    </div>
  )
}
