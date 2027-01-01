/**
 * Kartu Panel Admin: Akses Portal Pengantin (`https://{slug}.neromoments.com/` & `/bride/:slug`).
 *
 * Memungkinkan Admin WO untuk:
 * 1. Mengatur `Slug Portal` unik dan menyalin tautan Portal Pengantin 1-ketuk.
 * 2. Membuat, memperbarui, mereset kata sandi, atau mengaktifkan/menonaktifkan
 *    Akun Login Pengantin (Email atau Nomor HP + Kata Sandi).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Copy,
  ExternalLink,
  Eye,
  EyeOff,
  HeartHandshake,
  KeyRound,
  Link2,
  Loader2,
  Power,
} from 'lucide-react'
import { updateEvent, useEvent, useEventId } from '../../data/repository'
import {
  fetchEventCoupleAccount,
  manageCoupleAccount,
} from '../../data/couplePortal'
import type { CoupleAccountSummary } from '../../data/types'
import {
  buildCouplePortalUrls,
  isValidPortalSlug,
  normalizePortalSlug,
} from '../../lib/coupleRouting'
import { formatIndonesianPhoneDisplay } from '../../lib/adminIdentity'
import { useCan } from '../../lib/permissions'
import { useToast } from '../../components/ui'

async function copyLinkText(value: string): Promise<boolean> {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(value)
      return true
    }
    const area = document.createElement('textarea')
    area.value = value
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

export default function AdminCoupleAccessCard() {
  const event = useEvent()
  const eventId = useEventId()
  const canManageEvent = useCan('manage_event')
  const toast = useToast()

  // Slug Portal
  const [slugDraft, setSlugDraft] = useState('')
  const [slugBusy, setSlugBusy] = useState(false)
  const [copiedKind, setCopiedKind] = useState<'fallback' | 'subdomain' | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  // Akun Pengantin
  const [account, setAccount] = useState<CoupleAccountSummary | null>(null)
  const [accountLoading, setAccountLoading] = useState(true)
  const [identifier, setIdentifier] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [accountBusy, setAccountBusy] = useState(false)
  const [toggleBusy, setToggleBusy] = useState(false)
  const [accountErr, setAccountErr] = useState<string | null>(null)

  useEffect(() => () => clearTimeout(copyTimerRef.current), [])

  useEffect(() => {
    setSlugDraft(event?.portalSlug ?? '')
  }, [event?.id, event?.portalSlug])

  useEffect(() => {
    if (!eventId) {
      setAccount(null)
      setAccountLoading(false)
      return
    }
    let cancelled = false
    setAccountLoading(true)
    setAccountErr(null)
    void fetchEventCoupleAccount(eventId).then((res) => {
      if (cancelled) return
      setAccountLoading(false)
      if (res.ok) {
        setAccount(res.data)
        if (res.data) {
          setIdentifier(
            res.data.contactEmail ||
              (res.data.phone ? `0${res.data.phone.slice(2)}` : ''),
          )
        } else {
          setIdentifier('')
        }
        setPassword('')
      }
    })
    return () => {
      cancelled = true
    }
  }, [eventId])

  const normalizedSlug = useMemo(() => normalizePortalSlug(slugDraft), [slugDraft])
  const slugValid = isValidPortalSlug(normalizedSlug)
  const slugDirty = normalizedSlug !== (event?.portalSlug ?? '')
  const savedUrls = useMemo(
    () => buildCouplePortalUrls(event?.portalSlug),
    [event?.portalSlug],
  )
  const previewUrls = useMemo(
    () => buildCouplePortalUrls(normalizedSlug || event?.portalSlug),
    [normalizedSlug, event?.portalSlug],
  )

  if (!event || !eventId) return null

  const handleSaveSlug = async () => {
    if (!canManageEvent || slugBusy || !slugValid || !slugDirty) return
    setSlugBusy(true)
    const res = await updateEvent(eventId, { portalSlug: normalizedSlug })
    setSlugBusy(false)
    if (!res.ok) {
      toast(
        res.code === 'DUPLICATE'
          ? 'Slug portal ini sudah dipakai acara lain. Pilih nama lain.'
          : res.message,
      )
      return
    }
    setSlugDraft(normalizedSlug)
    toast('Slug Portal Pengantin disimpan')
  }

  const handleCopy = async (kind: 'fallback' | 'subdomain', url: string) => {
    const ok = await copyLinkText(url)
    if (!ok) {
      toast('Peramban menolak papan klip. Salin tautan secara manual.')
      return
    }
    setCopiedKind(kind)
    clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedKind(null), 2000)
    toast('Link Portal Pengantin disalin')
  }

  const handleSaveCoupleAccount = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canManageEvent || accountBusy) return
    setAccountErr(null)

    const trimmedId = identifier.trim()
    if (!trimmedId) {
      setAccountErr('Masukkan email atau nomor HP pengantin.')
      return
    }
    if (!account && password.length < 6) {
      setAccountErr('Kata sandi wajib diisi (minimal 6 karakter).')
      return
    }
    if (account && password && password.length < 6) {
      setAccountErr('Kata sandi baru minimal 6 karakter.')
      return
    }

    setAccountBusy(true)
    const res = await manageCoupleAccount({
      action: 'upsert',
      eventId,
      identifier: trimmedId,
      ...(password ? { password } : {}),
      displayName: event.invitationConfig.coupleNames || event.name,
    })
    setAccountBusy(false)

    if (!res.ok) {
      setAccountErr(res.message)
      return
    }

    const wasNew = !account
    setAccount(res.data)
    setPassword('')
    toast(
      wasNew
        ? 'Akun Login Pengantin berhasil dibuat'
        : password
          ? 'Akun & kata sandi pengantin diperbarui'
          : 'Akun Login Pengantin diperbarui',
    )
  }

  const handleToggleActive = async () => {
    if (!canManageEvent || !account || toggleBusy) return
    const nextActive = !account.active
    setToggleBusy(true)
    setAccountErr(null)
    const res = await manageCoupleAccount({
      action: 'set_active',
      eventId,
      active: nextActive,
    })
    setToggleBusy(false)
    if (!res.ok) {
      setAccountErr(res.message)
      return
    }
    setAccount(res.data)
    toast(
      nextActive
        ? 'Akses Portal Pengantin diaktifkan'
        : 'Akses Portal Pengantin dinonaktifkan sementara',
    )
  }

  const currentAccountLabel = account
    ? account.contactEmail || formatIndonesianPhoneDisplay(account.phone) || 'Terdaftar'
    : null

  return (
    <section className="card min-w-0 space-y-5 p-5 sm:p-6">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          <span className="mt-0.5 flex h-11 w-11 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <HeartHandshake size={21} aria-hidden />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-2xl font-semibold text-ink">
                Akses Portal Pengantin
              </h2>
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  accountLoading
                    ? 'bg-subtle text-mute'
                    : account?.active
                      ? 'bg-primary-bg text-primary-text'
                      : account
                        ? 'bg-warn-bg text-warn-text'
                        : 'bg-subtle text-mute'
                }`}
              >
                {accountLoading
                  ? 'Memeriksa…'
                  : account?.active
                    ? 'Akun Aktif'
                    : account
                      ? 'Dijeda'
                      : 'Belum Diatur'}
              </span>
            </div>
            <p className="mt-1 text-sm text-mute">
              Berikan ruang khusus bagi pengantin untuk mengisi daftar tamu, mengajukan merge ke WO, membalas ucapan, dan mengunggah foto mempelai tanpa akses ke Panel Admin atau Layar Petugas.
            </p>
          </div>
        </div>
      </div>

      {/* 1. Konfigurasi Slug Portal & Salin Link */}
      <div className="space-y-3 rounded-2xl border border-line bg-canvas p-4">
        <div className="flex flex-wrap items-end gap-2.5">
          <div className="min-w-[14rem] flex-1">
            <label className="label" htmlFor="couple-portal-slug">
              Slug Portal Pengantin
            </label>
            <input
              id="couple-portal-slug"
              type="text"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              value={slugDraft}
              onChange={(e) => setSlugDraft(e.target.value)}
              placeholder="zhaky-paul"
              disabled={!canManageEvent || slugBusy}
              className="field !min-h-[46px] font-mono text-sm"
            />
          </div>
          {canManageEvent && (
            <button
              type="button"
              disabled={!slugValid || !slugDirty || slugBusy}
              onClick={() => void handleSaveSlug()}
              className="btn-primary !min-h-[46px] !px-4 text-sm"
            >
              {slugBusy ? (
                <Loader2 size={16} className="animate-spin" aria-hidden />
              ) : (
                <Check size={16} aria-hidden />
              )}
              <span>Simpan Slug</span>
            </button>
          )}
        </div>

        {slugDraft.trim() && !slugValid && (
          <p className="text-xs font-semibold text-warn-text">
            Gunakan huruf kecil, angka, dan tanda hubung (minimal 2 karakter; hindari kata tercadang seperti www, admin, app, api).
          </p>
        )}

        {previewUrls && (
          <div className="space-y-2.5 border-t border-line/80 pt-3">
            <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
              <div className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
                <p className="text-[11px] font-semibold text-mute">Tautan Kanonis Subdomain</p>
                <p className="mt-0.5 truncate font-mono text-xs font-semibold text-primary-text">
                  {previewUrls.subdomainUrl}
                </p>
              </div>
              <div className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
                <p className="text-[11px] font-semibold text-mute">Tautan Pratinjau Lokal</p>
                <p className="mt-0.5 truncate font-mono text-xs font-semibold text-ink">
                  {previewUrls.fallbackUrl}
                </p>
              </div>
            </div>

            {savedUrls && (
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => void handleCopy('subdomain', savedUrls.canonicalUrl)}
                  className={`!min-h-[40px] !px-3.5 text-xs font-bold ${
                    copiedKind === 'subdomain' ? 'btn-tint' : 'btn-primary'
                  }`}
                >
                  {copiedKind === 'subdomain' ? (
                    <Check size={14} aria-hidden />
                  ) : (
                    <Copy size={14} aria-hidden />
                  )}
                  <span>
                    {copiedKind === 'subdomain' ? 'Link Disalin' : 'Salin Link Portal Pengantin'}
                  </span>
                </button>

                {savedUrls.fallbackUrl !== savedUrls.canonicalUrl && (
                  <button
                    type="button"
                    onClick={() => void handleCopy('fallback', savedUrls.fallbackUrl)}
                    className={`!min-h-[40px] !px-3 text-xs font-bold ${
                      copiedKind === 'fallback' ? 'btn-tint' : 'btn-soft'
                    }`}
                  >
                    <Link2 size={14} aria-hidden />
                    <span>
                      {copiedKind === 'fallback' ? 'Disalin' : 'Salin Link Pratinjau'}
                    </span>
                  </button>
                )}

                <a
                  href={`/bride/${savedUrls.slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-soft !min-h-[40px] !px-3 text-xs font-bold"
                >
                  <span>Buka Portal</span>
                  <ExternalLink size={13} aria-hidden />
                </a>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. Akun Login Pengantin */}
      <form onSubmit={handleSaveCoupleAccount} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-ink">Akun Login Pengantin</h3>
            <p className="text-xs text-mute">
              {currentAccountLabel
                ? `Identitas masuk aktif: ${currentAccountLabel}`
                : 'Buat 1 akun login (Email atau Nomor HP + Kata Sandi) untuk diserahkan kepada pengantin.'}
            </p>
          </div>

          {account && canManageEvent && (
            <button
              type="button"
              disabled={toggleBusy}
              onClick={() => void handleToggleActive()}
              className={`!min-h-[38px] !px-3 text-xs font-bold ${
                account.active ? 'btn-soft text-mute hover:text-ink' : 'btn-tint'
              }`}
            >
              {toggleBusy ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : (
                <Power size={14} aria-hidden />
              )}
              <span>{account.active ? 'Nonaktifkan Akses' : 'Aktifkan Kembali'}</span>
            </button>
          )}
        </div>

        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          <div>
            <label className="label" htmlFor="couple-account-identifier">
              Email atau Nomor HP Pengantin
            </label>
            <input
              id="couple-account-identifier"
              type="text"
              autoComplete="off"
              autoCapitalize="none"
              spellCheck={false}
              value={identifier}
              onChange={(e) => {
                setIdentifier(e.target.value)
                if (accountErr) setAccountErr(null)
              }}
              placeholder="pengantin@email.com atau 081234567890"
              disabled={!canManageEvent || accountBusy}
              className="field !min-h-[46px] text-sm"
            />
          </div>

          <div>
            <label className="label" htmlFor="couple-account-password">
              {account ? 'Kata Sandi Baru (opsional untuk reset)' : 'Kata Sandi Login'}
            </label>
            <div className="relative">
              <input
                id="couple-account-password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  if (accountErr) setAccountErr(null)
                }}
                placeholder={account ? 'Kosongkan jika tidak diubah' : 'Minimal 6 karakter'}
                disabled={!canManageEvent || accountBusy}
                className="field !min-h-[46px] !pr-11 text-sm"
              />
              <button
                type="button"
                onClick={() => setShowPassword((v) => !v)}
                aria-label={showPassword ? 'Sembunyikan kata sandi' : 'Tampilkan kata sandi'}
                className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl text-mute hover:bg-subtle hover:text-ink"
              >
                {showPassword ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
              </button>
            </div>
          </div>
        </div>

        {accountErr && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-text">
            {accountErr}
          </p>
        )}

        {canManageEvent && (
          <div className="flex flex-wrap items-center gap-2.5">
            <button
              type="submit"
              disabled={accountBusy || !identifier.trim() || (!account && password.length < 6)}
              className="btn-primary !min-h-[44px] !px-5 text-sm"
            >
              {accountBusy ? (
                <Loader2 size={16} className="animate-spin" aria-hidden />
              ) : (
                <KeyRound size={16} aria-hidden />
              )}
              <span>
                {accountBusy
                  ? 'Menyimpan…'
                  : account
                    ? password
                      ? 'Perbarui Akun & Reset Sandi'
                      : 'Simpan Perubahan Akun'
                    : 'Buat Akun Pengantin'}
              </span>
            </button>
          </div>
        )}
      </form>
    </section>
  )
}
