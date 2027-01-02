/**
 * Kartu Panel Admin: Akses Pengantin (`https://{slug}.neromoments.com/` & `/bride/:slug`).
 *
 * Memungkinkan Admin WO untuk:
 * 1. Mengatur `Slug Portal` unik dan menyalin tautan Portal Pengantin 1-ketuk.
 * 2. Memasukkan / memperbarui Nomor WhatsApp pengantin, membuat akses pengantin
 *    dengan PIN 6 digit otomatis, atau mereset PIN tanpa menduplikasi user Auth.
 * 3. Menyalin pesan WhatsApp berbahasa Indonesia yang sopan (1-ketuk) berisi
 *    tautan portal `https://{slug}.neromoments.com`, Nomor HP, dan PIN (tampil 1x).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  Check,
  Copy,
  ExternalLink,
  HeartHandshake,
  KeyRound,
  Link2,
  Loader2,
  MessageCircle,
  Phone,
  Power,
  RotateCcw,
  ShieldCheck,
  X,
} from 'lucide-react'
import { useQueryClient } from '@tanstack/react-query'
import { updateEvent, useEvent, useEventId } from '../../data/repository'
import { eventSnapshotKey } from '../../data/hooks'
import {
  fetchEventCoupleAccount,
  manageCoupleAccount,
  provisionCoupleAccess,
} from '../../data/couplePortal'
import type { CoupleAccountSummary } from '../../data/types'
import {
  buildCouplePortalUrls,
  isValidPortalSlug,
  normalizePortalSlug,
} from '../../lib/coupleRouting'
import {
  buildCoupleWhatsappShareMessage,
  buildCoupleWhatsappUrl,
  formatIndonesianPhoneDisplay,
  normalizeIndonesianPhone,
} from '../../lib/phone'
import { useCan } from '../../lib/permissions'
import { useToast } from '../../components/ui'

async function copyText(value: string): Promise<boolean> {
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

interface RevealedCredentials {
  phone: string
  pin: string
  mode: 'created' | 'reset'
}

export default function AdminCoupleAccessCard() {
  const event = useEvent()
  const eventId = useEventId()
  const canManageEvent = useCan('manage_event')
  const queryClient = useQueryClient()
  const toast = useToast()

  // Slug Portal
  const [slugDraft, setSlugDraft] = useState('')
  const [slugBusy, setSlugBusy] = useState(false)
  const [copiedKind, setCopiedKind] = useState<'fallback' | 'subdomain' | 'wa' | 'pin' | null>(null)
  const copyTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  // Akses Pengantin (Nomor HP + PIN)
  const [account, setAccount] = useState<CoupleAccountSummary | null>(null)
  const [accountLoading, setAccountLoading] = useState(true)
  const [phoneInput, setPhoneInput] = useState('')
  const [provisionBusy, setProvisionBusy] = useState<'save' | 'reset' | null>(null)
  const [resetConfirmArmed, setResetConfirmArmed] = useState(false)
  const [toggleBusy, setToggleBusy] = useState(false)
  const [accessErr, setAccessErr] = useState<string | null>(null)
  const [revealed, setRevealed] = useState<RevealedCredentials | null>(null)

  useEffect(() => () => clearTimeout(copyTimerRef.current), [])

  useEffect(() => {
    setSlugDraft(event?.portalSlug ?? event?.slug ?? '')
  }, [event?.id, event?.portalSlug, event?.slug])

  useEffect(() => {
    setRevealed(null)
    setResetConfirmArmed(false)
    setAccessErr(null)

    if (!eventId) {
      setAccount(null)
      setPhoneInput('')
      setAccountLoading(false)
      return
    }
    let cancelled = false
    setAccountLoading(true)
    void fetchEventCoupleAccount(eventId).then((res) => {
      if (cancelled) return
      setAccountLoading(false)
      const acc = res.ok ? res.data : null
      setAccount(acc)
      const savedPhone = event?.couplePhone || acc?.phone || null
      setPhoneInput(savedPhone ? formatIndonesianPhoneDisplay(savedPhone) : '')
    })
    return () => {
      cancelled = true
    }
  }, [eventId, event?.couplePhone])

  useEffect(() => {
    if (!resetConfirmArmed) return
    const t = setTimeout(() => setResetConfirmArmed(false), 6000)
    return () => clearTimeout(t)
  }, [resetConfirmArmed])

  const normalizedSlug = useMemo(() => normalizePortalSlug(slugDraft), [slugDraft])
  const slugValid = isValidPortalSlug(normalizedSlug)
  const slugDirty = normalizedSlug !== (event?.portalSlug ?? '')
  const effectiveSlug = event?.portalSlug || event?.slug || normalizedSlug
  const savedUrls = useMemo(
    () => buildCouplePortalUrls(event?.portalSlug || event?.slug),
    [event?.portalSlug, event?.slug],
  )
  const previewUrls = useMemo(
    () => buildCouplePortalUrls(normalizedSlug || effectiveSlug),
    [normalizedSlug, effectiveSlug],
  )

  const normalizedInputPhone = useMemo(() => normalizeIndonesianPhone(phoneInput), [phoneInput])

  if (!event || !eventId) return null

  const savedNormalizedPhone = normalizeIndonesianPhone(event.couplePhone || account?.phone)
  const isProvisioned = Boolean(event.coupleUserId || account)
  const isActive = account ? account.active : Boolean(event.coupleUserId)
  const phoneChanged = Boolean(normalizedInputPhone && normalizedInputPhone !== savedNormalizedPhone)
  const displayEventTitle = event.invitationConfig.coupleNames || event.name
  const sharePortalUrl = savedUrls?.subdomainUrl ?? previewUrls?.subdomainUrl ?? ''

  const flashCopied = (kind: 'fallback' | 'subdomain' | 'wa' | 'pin', toastMsg: string) => {
    setCopiedKind(kind)
    clearTimeout(copyTimerRef.current)
    copyTimerRef.current = setTimeout(() => setCopiedKind(null), 2200)
    toast(toastMsg)
  }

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

  const handleCopyLink = async (kind: 'fallback' | 'subdomain', url: string) => {
    const ok = await copyText(url)
    if (!ok) {
      toast('Peramban menolak papan klip. Salin tautan secara manual.')
      return
    }
    flashCopied(kind, 'Link Portal Pengantin disalin')
  }

  const refreshAccountAndSnapshot = async () => {
    const accRes = await fetchEventCoupleAccount(eventId)
    if (accRes.ok) {
      setAccount(accRes.data)
    }
    await queryClient.invalidateQueries({ queryKey: eventSnapshotKey(eventId) })
  }

  const handleProvisionOrSavePhone = async (e: React.FormEvent) => {
    e.preventDefault()
    if (!canManageEvent || provisionBusy) return
    setAccessErr(null)

    if (!normalizedInputPhone) {
      setAccessErr('Masukkan nomor HP / WhatsApp Indonesia yang valid (10–15 digit, contoh: 0812-3456-7890).')
      return
    }

    setProvisionBusy('save')
    const res = await provisionCoupleAccess({
      eventId,
      couplePhone: normalizedInputPhone,
      resetPin: false,
    })
    setProvisionBusy(null)

    if (!res.ok) {
      setAccessErr(res.message)
      return
    }

    setPhoneInput(formatIndonesianPhoneDisplay(res.data.phone))
    if (res.data.pin) {
      setRevealed({
        phone: res.data.phone,
        pin: res.data.pin,
        mode: res.data.created ? 'created' : 'reset',
      })
      toast('Akses Pengantin dibuat — salin pesan WhatsApp sekarang')
    } else {
      toast('Nomor WhatsApp pengantin diperbarui')
    }

    await refreshAccountAndSnapshot()
  }

  const handleResetPin = async () => {
    if (!canManageEvent || provisionBusy) return
    setAccessErr(null)

    const targetPhone = normalizedInputPhone ?? savedNormalizedPhone
    if (!targetPhone) {
      setAccessErr('Masukkan nomor WhatsApp pengantin terlebih dahulu sebelum mereset PIN.')
      return
    }

    if (!resetConfirmArmed) {
      setResetConfirmArmed(true)
      return
    }

    setResetConfirmArmed(false)
    setProvisionBusy('reset')
    const res = await provisionCoupleAccess({
      eventId,
      couplePhone: targetPhone,
      resetPin: true,
    })
    setProvisionBusy(null)

    if (!res.ok) {
      setAccessErr(res.message)
      return
    }

    setPhoneInput(formatIndonesianPhoneDisplay(res.data.phone))
    if (res.data.pin) {
      setRevealed({
        phone: res.data.phone,
        pin: res.data.pin,
        mode: 'reset',
      })
    }
    toast('PIN baru berhasil dibuat — bagikan ke pengantin')
    await refreshAccountAndSnapshot()
  }

  const handleToggleActive = async () => {
    if (!canManageEvent || !isProvisioned || toggleBusy) return
    const nextActive = !isActive
    setToggleBusy(true)
    setAccessErr(null)

    if (savedNormalizedPhone) {
      const res = await provisionCoupleAccess({
        eventId,
        couplePhone: savedNormalizedPhone,
        resetPin: false,
        active: nextActive,
      })
      setToggleBusy(false)
      if (!res.ok) {
        setAccessErr(res.message)
        return
      }
    } else {
      const res = await manageCoupleAccount({
        action: 'set_active',
        eventId,
        active: nextActive,
      })
      setToggleBusy(false)
      if (!res.ok) {
        setAccessErr(res.message)
        return
      }
    }

    toast(
      nextActive
        ? 'Akses Portal Pengantin diaktifkan kembali'
        : 'Akses Portal Pengantin dijeda sementara',
    )
    await refreshAccountAndSnapshot()
  }

  const handleCopyWhatsappMessage = async () => {
    if (!revealed) return
    const msg = buildCoupleWhatsappShareMessage({
      eventName: displayEventTitle,
      portalUrl: sharePortalUrl || `https://${effectiveSlug || 'acara'}.neromoments.com/`,
      phone: revealed.phone,
      pin: revealed.pin,
    })
    const ok = await copyText(msg)
    if (!ok) {
      toast('Peramban menolak papan klip. Salin PIN secara manual.')
      return
    }
    flashCopied('wa', 'Pesan WhatsApp akses pengantin disalin')
  }

  const handleCopyPinOnly = async () => {
    if (!revealed) return
    const ok = await copyText(revealed.pin)
    if (!ok) {
      toast('Peramban menolak papan klip.')
      return
    }
    flashCopied('pin', 'PIN disalin ke papan klip')
  }

  const waShareHref = revealed
    ? buildCoupleWhatsappUrl({
        eventName: displayEventTitle,
        portalUrl: sharePortalUrl || `https://${effectiveSlug || 'acara'}.neromoments.com/`,
        phone: revealed.phone,
        pin: revealed.pin,
      })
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
                Akses Pengantin
              </h2>
              <span
                className={`inline-flex items-center rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  accountLoading
                    ? 'bg-subtle text-mute'
                    : isProvisioned && isActive
                      ? 'bg-primary-bg text-primary-text'
                      : isProvisioned
                        ? 'bg-warn-bg text-warn-text'
                        : 'bg-subtle text-mute'
                }`}
              >
                {accountLoading
                  ? 'Memeriksa…'
                  : isProvisioned && isActive
                    ? 'Aktif'
                    : isProvisioned
                      ? 'Dijeda'
                      : 'Belum Dibuat'}
              </span>
            </div>
            <p className="mt-1 text-sm text-mute">
              Berikan akses masuk praktis memakai Nomor WhatsApp dan PIN 6 digit agar pengantin dapat mengelola daftar tamu, membalas ucapan, melihat galeri, serta Studio Undangan.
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
              placeholder="budi-siti"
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
                  onClick={() => void handleCopyLink('subdomain', savedUrls.canonicalUrl)}
                  className={`!min-h-[40px] !px-3.5 text-xs font-bold ${
                    copiedKind === 'subdomain' ? 'btn-tint' : 'btn-soft'
                  }`}
                >
                  {copiedKind === 'subdomain' ? (
                    <Check size={14} aria-hidden />
                  ) : (
                    <Copy size={14} aria-hidden />
                  )}
                  <span>
                    {copiedKind === 'subdomain' ? 'Link Disalin' : 'Salin Link Portal'}
                  </span>
                </button>

                {savedUrls.fallbackUrl !== savedUrls.canonicalUrl && (
                  <button
                    type="button"
                    onClick={() => void handleCopyLink('fallback', savedUrls.fallbackUrl)}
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

      {/* 2. Nomor WhatsApp & Provisioning PIN Pengantin */}
      <form onSubmit={handleProvisionOrSavePhone} className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-bold text-ink">Masuk dengan Nomor HP &amp; PIN</h3>
            <p className="text-xs text-mute">
              {savedNormalizedPhone
                ? `Nomor WhatsApp terdaftar: ${formatIndonesianPhoneDisplay(savedNormalizedPhone)} (${savedNormalizedPhone})`
                : 'Masukkan nomor WhatsApp pengantin lalu klik Buat Akses Pengantin untuk menghasilkan PIN 6 digit otomatis.'}
            </p>
          </div>

          {isProvisioned && canManageEvent && (
            <button
              type="button"
              disabled={toggleBusy || provisionBusy !== null}
              onClick={() => void handleToggleActive()}
              className={`!min-h-[38px] !px-3 text-xs font-bold ${
                isActive ? 'btn-soft text-mute hover:text-ink' : 'btn-tint'
              }`}
            >
              {toggleBusy ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : (
                <Power size={14} aria-hidden />
              )}
              <span>{isActive ? 'Nonaktifkan Akses' : 'Aktifkan Kembali'}</span>
            </button>
          )}
        </div>

        <div className="space-y-1.5">
          <label className="label" htmlFor="couple-whatsapp-phone">
            Nomor WhatsApp Pengantin
          </label>
          <div className="relative max-w-md">
            <Phone
              size={16}
              className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
              aria-hidden
            />
            <input
              id="couple-whatsapp-phone"
              type="tel"
              inputMode="tel"
              autoComplete="tel"
              value={phoneInput}
              onChange={(e) => {
                setPhoneInput(e.target.value)
                if (accessErr) setAccessErr(null)
              }}
              placeholder="0812-3456-7890 atau +62 812 3456 7890"
              disabled={!canManageEvent || provisionBusy !== null}
              className="field !min-h-[46px] !pl-10 text-sm tabular-nums"
            />
          </div>
          {phoneInput.trim() && (
            <p
              className={`text-xs ${
                normalizedInputPhone ? 'text-mute tabular-nums' : 'font-semibold text-warn-text'
              }`}
            >
              {normalizedInputPhone
                ? `Format tersimpan: +${normalizedInputPhone}`
                : 'Format nomor Indonesia belum valid (10–15 digit, diawali 08 atau 62).'}
            </p>
          )}
        </div>

        {accessErr && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-text">
            {accessErr}
          </p>
        )}

        {canManageEvent && (
          <div className="flex flex-wrap items-center gap-2.5">
            {!isProvisioned ? (
              <button
                type="submit"
                disabled={provisionBusy !== null || !normalizedInputPhone}
                className="btn-primary !min-h-[44px] !px-5 text-sm"
              >
                {provisionBusy === 'save' ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden />
                ) : (
                  <KeyRound size={16} aria-hidden />
                )}
                <span>{provisionBusy === 'save' ? 'Membuat Akses…' : 'Buat Akses Pengantin'}</span>
              </button>
            ) : (
              <>
                <button
                  type="submit"
                  disabled={provisionBusy !== null || !normalizedInputPhone || !phoneChanged}
                  className="btn-primary !min-h-[44px] !px-4 text-sm"
                >
                  {provisionBusy === 'save' ? (
                    <Loader2 size={16} className="animate-spin" aria-hidden />
                  ) : (
                    <Check size={16} aria-hidden />
                  )}
                  <span>{provisionBusy === 'save' ? 'Menyimpan…' : 'Simpan Nomor'}</span>
                </button>

                <button
                  type="button"
                  disabled={provisionBusy !== null || !(normalizedInputPhone ?? savedNormalizedPhone)}
                  onClick={() => void handleResetPin()}
                  className={`!min-h-[44px] !px-4 text-sm font-bold ${
                    resetConfirmArmed
                      ? 'btn bg-warn-text text-white hover:brightness-95'
                      : 'btn-soft'
                  }`}
                >
                  {provisionBusy === 'reset' ? (
                    <Loader2 size={16} className="animate-spin" aria-hidden />
                  ) : (
                    <RotateCcw size={15} aria-hidden />
                  )}
                  <span>
                    {provisionBusy === 'reset'
                      ? 'Mereset PIN…'
                      : resetConfirmArmed
                        ? 'Konfirmasi Reset PIN'
                        : 'Reset PIN'}
                  </span>
                </button>

                {resetConfirmArmed && (
                  <button
                    type="button"
                    onClick={() => setResetConfirmArmed(false)}
                    className="btn-soft !min-h-[44px] !px-3 text-xs"
                  >
                    Batal
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </form>

      {/* 3. Kartu PIN Tampil Sekali + Salin Pesan WhatsApp 1-Ketuk */}
      {revealed && (
        <div
          role="status"
          aria-live="polite"
          className="animate-pop space-y-3.5 rounded-2xl border border-primary-solid/35 bg-primary-bg/55 p-4 sm:p-5"
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-2.5">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-primary-text shadow-soft">
                <ShieldCheck size={18} aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-ink">
                  {revealed.mode === 'created'
                    ? 'Akses Pengantin Siap Dibagikan'
                    : 'PIN Baru Berhasil Dibuat'}
                </p>
                <p className="mt-0.5 text-xs text-mute">
                  PIN ini hanya ditampilkan sekali dan tidak disimpan dalam bentuk teks biasa di server. Salin pesan WhatsApp sekarang sebelum menutup kartu ini.
                </p>
              </div>
            </div>

            <button
              type="button"
              onClick={() => setRevealed(null)}
              aria-label="Tutup tampilan PIN"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-mute transition-colors hover:bg-surface hover:text-ink"
            >
              <X size={15} aria-hidden />
            </button>
          </div>

          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
            <div className="rounded-xl border border-line bg-surface px-3.5 py-2.5">
              <p className="text-[11px] font-semibold text-mute">Nomor HP Masuk</p>
              <p className="mt-0.5 text-base font-bold tabular-nums text-ink">
                {formatIndonesianPhoneDisplay(revealed.phone) || revealed.phone}
              </p>
            </div>
            <div className="flex items-center justify-between gap-2 rounded-xl border border-line bg-surface px-3.5 py-2.5">
              <div>
                <p className="text-[11px] font-semibold text-mute">PIN 6 Digit (Sekali Tampil)</p>
                <p className="mt-0.5 font-mono text-2xl font-bold tracking-[0.22em] tabular-nums text-primary-text">
                  {revealed.pin}
                </p>
              </div>
              <button
                type="button"
                onClick={() => void handleCopyPinOnly()}
                className="btn-soft !min-h-[34px] !px-2.5 text-xs"
              >
                {copiedKind === 'pin' ? <Check size={13} aria-hidden /> : <Copy size={13} aria-hidden />}
                <span>{copiedKind === 'pin' ? 'Disalin' : 'Salin PIN'}</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleCopyWhatsappMessage()}
              className={`!min-h-[42px] !px-4 text-xs font-bold ${
                copiedKind === 'wa' ? 'btn-tint' : 'btn-primary'
              }`}
            >
              {copiedKind === 'wa' ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
              <span>
                {copiedKind === 'wa' ? 'Pesan WhatsApp Disalin' : 'Salin Pesan WhatsApp'}
              </span>
            </button>

            {waShareHref && (
              <a
                href={waShareHref}
                target="_blank"
                rel="noopener noreferrer"
                className="btn-soft !min-h-[42px] !px-3.5 text-xs font-bold"
              >
                <MessageCircle size={15} aria-hidden />
                <span>Kirim via WhatsApp</span>
                <ExternalLink size={12} aria-hidden />
              </a>
            )}
          </div>
        </div>
      )}
    </section>
  )
}
