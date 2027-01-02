/**
 * Superadmin Console — "Paket & Modul" Control Center.
 *
 * Menyediakan:
 * - `PackagePresetPill` & `ActiveModuleChips`: penanda visual paket & modul aktif per acara.
 * - `PackageEntitlementsEditor`: 1-Click Preset Cards, 3 Visual Module Cards dengan saklar
 *   master & kontrol turunan, deteksi `Custom` live, sinkronisasi retensi 120/365 hari,
 *   serta bilah pratinjau "Aktif untuk Pengantin: ...".
 * - `EventPackageDrawer`: laci / modal edit Paket & Modul untuk acara yang sudah ada.
 * - `CreateEventWithPackageModal`: modal buat acara baru sekaligus memilih preset / add-on.
 * - `ConsolePackageControlCenter`: daftar lintas-instansi semua acara dengan quick-filter
 *   paket & modul.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  Camera,
  Check,
  Gift,
  LayoutGrid,
  Loader2,
  Mail,
  Monitor,
  Package,
  Plus,
  QrCode,
  RefreshCw,
  Search,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react'
import {
  BUILT_IN_PACKAGE_PRESETS,
  PACKAGE_PRESET_META,
  THEME_TIER_LABELS,
  THEME_TIERS,
  detectMatchingPreset,
  formatCoupleActivePreview,
  getActiveModuleChips,
  getPresetEntitlements,
  getSuggestedRetentionDays,
  resolveEventEntitlements,
  resolveEventPackagePreset,
  summarizeEntitlements,
  type ActiveModuleChip,
  type BuiltInPackagePreset,
  type EventEntitlements,
  type PackagePreset,
  type ThemeTier,
} from '../../lib/entitlements'
import {
  consoleApi,
  formatConsoleDate,
  type ConsoleEvent,
  type ConsoleTenant,
  type ConsoleUpdatedEventEntitlements,
} from '../../lib/console'
import { useToast } from '../../components/ui'

/* ----------------------------- Visual Badges ----------------------------- */

const PACKAGE_PILL_STYLES: Readonly<Record<PackagePreset, string>> = {
  invitation_lite:
    'border-slate-300/80 bg-slate-100 text-slate-700 dark:border-slate-600/60 dark:bg-slate-800/80 dark:text-slate-200',
  invitation_signature:
    'border-sky-300/80 bg-sky-50 text-sky-800 dark:border-sky-500/40 dark:bg-sky-950/60 dark:text-sky-200',
  invitation_exclusive:
    'border-amber-300/90 bg-amber-50 text-amber-900 dark:border-amber-500/45 dark:bg-amber-950/60 dark:text-amber-200',
  guestbook_only:
    'border-violet-300/80 bg-violet-50 text-violet-800 dark:border-violet-500/45 dark:bg-violet-950/60 dark:text-violet-200',
  full_suite:
    'border-primary-solid/40 bg-primary-bg text-primary-text',
  custom:
    'border-rose-300/80 bg-rose-50 text-rose-800 dark:border-rose-500/45 dark:bg-rose-950/60 dark:text-rose-200',
}

export function PackagePresetPill({
  preset,
  size = 'sm',
}: {
  preset: PackagePreset
  size?: 'xs' | 'sm'
}) {
  const meta = PACKAGE_PRESET_META[preset]
  const sizeClass =
    size === 'xs'
      ? 'px-2 py-0.5 text-[10px]'
      : 'px-2.5 py-0.5 text-[11px]'
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1 rounded-full border font-bold leading-tight ${sizeClass} ${PACKAGE_PILL_STYLES[preset]}`}
    >
      <Package size={size === 'xs' ? 10 : 11} aria-hidden />
      <span>{meta.pillLabel}</span>
    </span>
  )
}

const MODULE_CHIP_STYLES: Readonly<Record<ActiveModuleChip, string>> = {
  Undangan: 'bg-subtle text-ink border-line',
  Guestbook: 'bg-subtle text-ink border-line',
  Album: 'bg-subtle text-ink border-line',
}

export function ActiveModuleChips({
  entitlements,
  compact = false,
}: {
  entitlements: EventEntitlements
  compact?: boolean
}) {
  const chips = getActiveModuleChips(entitlements)
  if (chips.length === 0) {
    return (
      <span className="inline-flex items-center rounded-md border border-dashed border-line px-1.5 py-0.5 text-[10px] font-semibold text-mute">
        Tanpa modul
      </span>
    )
  }
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      {chips.map((chip) => (
        <span
          key={chip}
          className={`inline-flex items-center rounded-md border font-semibold ${
            compact ? 'px-1.5 py-0.5 text-[10px]' : 'px-2 py-0.5 text-[10.5px]'
          } ${MODULE_CHIP_STYLES[chip]}`}
        >
          {chip}
        </span>
      ))}
    </span>
  )
}

/* ----------------------------- Switch Helper ----------------------------- */

function ToggleSwitch({
  checked,
  disabled,
  ariaLabel,
  onChange,
}: {
  checked: boolean
  disabled?: boolean
  ariaLabel: string
  onChange: (next: boolean) => void
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={ariaLabel}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border px-0.5 transition-[background-color,border-color] duration-150 disabled:opacity-45 ${
        checked
          ? 'border-primary-solid bg-primary-solid'
          : 'border-line bg-[var(--switch-off)]'
      }`}
    >
      <span
        aria-hidden
        className={`h-5 w-5 rounded-full bg-white shadow-soft transition-transform duration-150 ${
          checked ? 'translate-x-4' : 'translate-x-0'
        }`}
      />
    </button>
  )
}

/* ----------------------- Reusable Entitlements Editor ----------------------- */

export interface PackageEntitlementsEditorProps {
  value: EventEntitlements
  syncRetention: boolean
  expiresAtManual?: boolean
  disabled?: boolean
  onChange: (next: EventEntitlements, detectedPreset: PackagePreset) => void
  onSyncRetentionChange: (next: boolean) => void
}

export function PackageEntitlementsEditor({
  value,
  syncRetention,
  expiresAtManual = false,
  disabled = false,
  onChange,
  onSyncRetentionChange,
}: PackageEntitlementsEditorProps) {
  const detectedPreset = useMemo(() => detectMatchingPreset(value), [value])
  const suggestedDays = useMemo(
    () => getSuggestedRetentionDays(detectedPreset, value),
    [detectedPreset, value],
  )
  const previewLine = useMemo(() => formatCoupleActivePreview(value), [value])

  const [assetMode, setAssetMode] = useState<'75' | 'unlimited' | 'custom'>(() => {
    if (value.max_assets === null) return 'unlimited'
    if (value.max_assets === 75) return '75'
    return 'custom'
  })
  const [customAssetInput, setCustomAssetInput] = useState<string>(() =>
    value.max_assets !== null ? String(value.max_assets) : '120',
  )

  // Sinkronkan mode pilihan batas aset saat preset dipilih
  useEffect(() => {
    if (value.max_assets === null) {
      setAssetMode('unlimited')
    } else if (value.max_assets === 75) {
      setAssetMode('75')
    } else if (value.invitation) {
      setAssetMode('custom')
      setCustomAssetInput(String(value.max_assets))
    }
  }, [value.max_assets, value.invitation])

  const emit = (next: EventEntitlements) => {
    onChange(next, detectMatchingPreset(next))
  }

  const applyPreset = (presetId: BuiltInPackagePreset) => {
    if (disabled) return
    const next = getPresetEntitlements(presetId)
    emit(next)
  }

  const toggleInvitation = (enabled: boolean) => {
    if (!enabled) {
      emit({
        ...value,
        invitation: false,
        theme_tier: 'standard',
        max_assets: 0,
        digital_gift: false,
      })
      return
    }
    emit({
      ...value,
      invitation: true,
      theme_tier: value.theme_tier || 'standard',
      max_assets: value.max_assets === 0 ? 75 : value.max_assets,
    })
  }

  const toggleGuestbook = (enabled: boolean) => {
    if (!enabled) {
      emit({
        ...value,
        guestbook: false,
        seating: false,
        welcome_screen: false,
      })
      return
    }
    emit({
      ...value,
      guestbook: true,
      seating: true,
      welcome_screen: true,
    })
  }

  const handleSelectAssetPreset = (mode: '75' | 'unlimited' | 'custom') => {
    setAssetMode(mode)
    if (mode === '75') {
      emit({ ...value, max_assets: 75 })
    } else if (mode === 'unlimited') {
      emit({ ...value, max_assets: null })
    } else {
      const parsed = Math.max(1, Math.min(10000, Number.parseInt(customAssetInput, 10) || 120))
      setCustomAssetInput(String(parsed))
      emit({ ...value, max_assets: parsed })
    }
  }

  return (
    <div className="space-y-5">
      {/* 1. 1-Click Preset Cards */}
      <section className="space-y-2.5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h3 className="text-xs font-bold uppercase tracking-wider text-mute">
              1. Pilih Preset Paket (1-Klik)
            </h3>
            <p className="mt-0.5 text-xs text-mute">
              Ketuk preset untuk mengisi seluruh modul &amp; batas di bawah secara instan.
            </p>
          </div>
          <div className="flex items-center gap-1.5">
            <span className="text-[11px] font-semibold text-mute">Status Paket:</span>
            <PackagePresetPill preset={detectedPreset} />
          </div>
        </div>

        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
          {BUILT_IN_PACKAGE_PRESETS.map((presetId) => {
            const meta = PACKAGE_PRESET_META[presetId]
            const active = detectedPreset === presetId
            return (
              <button
                key={presetId}
                type="button"
                disabled={disabled}
                aria-pressed={active}
                onClick={() => applyPreset(presetId)}
                className={`group flex flex-col justify-between rounded-2xl border p-3.5 text-left transition-[border-color,background-color,transform] duration-150 active:scale-[0.985] disabled:opacity-50 ${
                  active
                    ? 'border-primary-solid bg-primary-bg/35 ring-2 ring-primary-solid/20'
                    : 'border-line bg-canvas hover:border-[var(--border-hover)] hover:bg-subtle/60'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-sm font-bold text-ink">{meta.label}</span>
                  <span
                    className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full ${
                      active
                        ? 'bg-primary-solid text-white'
                        : 'border border-line bg-surface text-transparent'
                    }`}
                  >
                    <Check size={12} aria-hidden />
                  </span>
                </div>
                <p className="mt-1.5 text-[11.5px] leading-snug text-mute">{meta.subtitle}</p>
              </button>
            )
          })}
        </div>
      </section>

      {/* 2. 3 Visual Module Cards */}
      <section className="space-y-3">
        <div>
          <h3 className="text-xs font-bold uppercase tracking-wider text-mute">
            2. Pengaturan Modul &amp; Add-on Granular
          </h3>
          <p className="mt-0.5 text-xs text-mute">
            Ubah saklar apa pun untuk membuat kombinasi kustom; lencana paket otomatis mendeteksi{' '}
            <strong className="text-ink">Custom</strong> atau kembali ke preset yang cocok.
          </p>
        </div>

        {/* Card A: Digital Invitation */}
        <div
          className={`rounded-2xl border p-4 transition-colors ${
            value.invitation
              ? 'border-primary-solid/35 bg-surface'
              : 'border-line bg-canvas/70'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span
                className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  value.invitation
                    ? 'bg-primary-bg text-primary-text'
                    : 'bg-subtle text-mute'
                }`}
              >
                <Mail size={18} aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-ink">Digital Invitation</p>
                <p className="mt-0.5 text-xs text-mute">
                  Studio Undangan, Portal Pengantin, Video, Musik Kustom, Split Invitation, RSVP, Ucapan, Peta &amp; Countdown selalu termasuk.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={value.invitation}
              disabled={disabled}
              ariaLabel="Aktifkan modul Digital Invitation"
              onChange={toggleInvitation}
            />
          </div>

          {value.invitation && (
            <div className="mt-4 space-y-3.5 border-t border-line pt-3.5">
              {/* Theme Tier Segmented Control */}
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-bold text-ink">Tier Tema Undangan</p>
                  <p className="text-[11px] text-mute">
                    Standard (Ivory) · Signature (+Keraton Royal) · Exclusive (+Palembang 2.5D)
                  </p>
                </div>
                <div
                  role="radiogroup"
                  aria-label="Tier tema undangan"
                  className="inline-flex shrink-0 rounded-xl border border-line bg-canvas p-1"
                >
                  {THEME_TIERS.map((tier: ThemeTier) => {
                    const active = value.theme_tier === tier
                    return (
                      <button
                        key={tier}
                        type="button"
                        role="radio"
                        aria-checked={active}
                        disabled={disabled}
                        onClick={() => emit({ ...value, theme_tier: tier })}
                        className={`min-h-[34px] rounded-lg px-3 text-xs font-bold transition-[background-color,color] duration-150 ${
                          active
                            ? 'bg-primary-solid text-white shadow-soft'
                            : 'text-mute hover:text-ink'
                        }`}
                      >
                        {THEME_TIER_LABELS[tier]}
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Asset Limit Selector */}
              <div className="flex flex-col gap-1.5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-xs font-bold text-ink">Batas Aset Media Undangan</p>
                  <p className="text-[11px] text-mute">
                    Berlaku untuk foto galeri, sampul, kisah, profil, video &amp; audio undangan.
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <div
                    role="radiogroup"
                    aria-label="Batas aset undangan"
                    className="inline-flex rounded-xl border border-line bg-canvas p-1"
                  >
                    {(
                      [
                        { id: '75', label: '75 Aset' },
                        { id: 'unlimited', label: 'Unlimited' },
                        { id: 'custom', label: 'Kustom' },
                      ] as const
                    ).map((opt) => {
                      const active = assetMode === opt.id
                      return (
                        <button
                          key={opt.id}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={disabled}
                          onClick={() => handleSelectAssetPreset(opt.id)}
                          className={`min-h-[34px] rounded-lg px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
                            active
                              ? 'bg-surface text-primary-text shadow-soft'
                              : 'text-mute hover:text-ink'
                          }`}
                        >
                          {opt.label}
                        </button>
                      )
                    })}
                  </div>
                  {assetMode === 'custom' && (
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={10000}
                      disabled={disabled}
                      aria-label="Jumlah maksimal aset kustom"
                      value={customAssetInput}
                      onChange={(e) => {
                        setCustomAssetInput(e.target.value)
                        const parsed = Number.parseInt(e.target.value, 10)
                        if (Number.isFinite(parsed) && parsed >= 0) {
                          emit({ ...value, max_assets: Math.min(10000, parsed) })
                        }
                      }}
                      className="h-9 w-24 rounded-xl border border-line bg-canvas px-2.5 text-xs font-bold tabular-nums text-ink"
                    />
                  )}
                </div>
              </div>

              {/* Add-on: Digital Gift */}
              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Gift size={16} className="shrink-0 text-primary-text" aria-hidden />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-ink">Add-on: Digital Gift (Amplop &amp; QRIS)</p>
                    <p className="text-[11px] text-mute">
                      Rekening bank salin 1-ketuk, QRIS, dan alamat kirim kado fisik di undangan.
                    </p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={value.digital_gift}
                  disabled={disabled}
                  ariaLabel="Aktifkan add-on Digital Gift"
                  onChange={(next) => emit({ ...value, digital_gift: next })}
                />
              </div>
            </div>
          )}
        </div>

        {/* Card B: Digital Guestbook */}
        <div
          className={`rounded-2xl border p-4 transition-colors ${
            value.guestbook
              ? 'border-primary-solid/35 bg-surface'
              : 'border-line bg-canvas/70'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span
                className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  value.guestbook
                    ? 'bg-primary-bg text-primary-text'
                    : 'bg-subtle text-mute'
                }`}
              >
                <QrCode size={18} aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-ink">Digital Guestbook (Buku Tamu Hari-H)</p>
                <p className="mt-0.5 text-xs text-mute">
                  QR Check-in, Meja Regis, PIN Kru/Usher, Walk-in &amp; Ekspor Kehadiran selalu termasuk saat aktif.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={value.guestbook}
              disabled={disabled}
              ariaLabel="Aktifkan modul Digital Guestbook"
              onChange={toggleGuestbook}
            />
          </div>

          {value.guestbook && (
            <div className="mt-3.5 grid grid-cols-1 gap-2.5 border-t border-line pt-3.5 sm:grid-cols-2">
              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <LayoutGrid size={15} className="shrink-0 text-primary-text" aria-hidden />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-ink">Interactive Seating</p>
                    <p className="text-[11px] text-mute">Denah, Meja &amp; penempatan kursi</p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={value.seating}
                  disabled={disabled}
                  ariaLabel="Aktifkan Interactive Seating"
                  onChange={(next) => emit({ ...value, seating: next })}
                />
              </div>

              <div className="flex items-center justify-between gap-3 rounded-xl border border-line bg-canvas px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Monitor size={15} className="shrink-0 text-primary-text" aria-hidden />
                  <div className="min-w-0">
                    <p className="text-xs font-bold text-ink">Layar Sapa / Welcome Screen</p>
                    <p className="text-[11px] text-mute">Sapaan TV 16:9 VIP saat check-in</p>
                  </div>
                </div>
                <ToggleSwitch
                  checked={value.welcome_screen}
                  disabled={disabled}
                  ariaLabel="Aktifkan Layar Sapa / Welcome Screen"
                  onChange={(next) => emit({ ...value, welcome_screen: next })}
                />
              </div>
            </div>
          )}
        </div>

        {/* Card C: Live Wedding Album */}
        <div
          className={`rounded-2xl border p-4 transition-colors ${
            value.album
              ? 'border-primary-solid/35 bg-surface'
              : 'border-line bg-canvas/70'
          }`}
        >
          <div className="flex items-start justify-between gap-3">
            <div className="flex min-w-0 items-start gap-3">
              <span
                className={`mt-0.5 flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                  value.album
                    ? 'bg-primary-bg text-primary-text'
                    : 'bg-subtle text-mute'
                }`}
              >
                <Camera size={18} aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-ink">Live Wedding Album</p>
                <p className="mt-0.5 text-xs text-mute">
                  Unggah foto tamu via QR, galeri publik, moderasi foto, unduh ZIP, &amp; Dinding Polaroid Proyektor.
                </p>
              </div>
            </div>
            <ToggleSwitch
              checked={value.album}
              disabled={disabled}
              ariaLabel="Aktifkan modul Live Wedding Album"
              onChange={(next) => emit({ ...value, album: next })}
            />
          </div>
        </div>
      </section>

      {/* 3. Retention Sync & Live Couple Preview Bar */}
      <section className="space-y-3 rounded-2xl border border-line bg-canvas p-4">
        <label className="flex cursor-pointer items-start gap-2.5 text-xs">
          <input
            type="checkbox"
            checked={syncRetention}
            disabled={disabled || expiresAtManual}
            onChange={(e) => onSyncRetentionChange(e.target.checked)}
            className="mt-0.5 h-4 w-4 shrink-0 accent-[#4E8A6E]"
          />
          <span className="min-w-0">
            <span className="font-bold text-ink">
              Sesuaikan masa aktif retensi otomatis ({suggestedDays} hari)
            </span>
            <span className="mt-0.5 block text-[11px] text-mute">
              {expiresAtManual
                ? 'Acara ini memakai tanggal kedaluwarsa manual; batas retensi tidak akan ditimpa.'
                : 'Otomatis memperbarui siklus retensi (120 / 365 hari) & menghitung ulang tanggal kedaluwarsa acara.'}
            </span>
          </span>
        </label>

        <div className="rounded-xl border border-primary-solid/25 bg-primary-bg/35 px-3.5 py-2.5">
          <p className="flex items-start gap-2 text-xs leading-relaxed text-ink">
            <Sparkles size={14} className="mt-0.5 shrink-0 text-primary-text" aria-hidden />
            <span>
              <strong className="font-bold text-primary-text">Aktif untuk Pengantin: </strong>
              <span>{previewLine}</span>
            </span>
          </p>
        </div>
      </section>
    </div>
  )
}

/* --------------------- Slide-over Drawer / Modal: Edit Paket --------------------- */

export interface EventPackageDrawerProps {
  event: ConsoleEvent
  onClose: () => void
  onSaved: (updated: ConsoleUpdatedEventEntitlements) => void
}

export function EventPackageDrawer({
  event,
  onClose,
  onSaved,
}: EventPackageDrawerProps) {
  const initialEntitlements = useMemo(
    () =>
      resolveEventEntitlements({
        package_preset: event.package_preset,
        entitlements: event.entitlements,
      }),
    [event.package_preset, event.entitlements],
  )
  const [draft, setDraft] = useState<EventEntitlements>(initialEntitlements)
  const [syncRetention, setSyncRetention] = useState<boolean>(!event.expires_at_manual)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    setDraft(initialEntitlements)
    setSyncRetention(!event.expires_at_manual)
    setError(null)
  }, [event.id, initialEntitlements, event.expires_at_manual])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose, saving])

  const detectedPreset = useMemo(() => detectMatchingPreset(draft), [draft])

  const handleSave = async () => {
    if (saving) return
    setSaving(true)
    setError(null)
    const res = await consoleApi.updateEventEntitlements({
      eventId: event.id,
      packagePreset: detectedPreset,
      entitlements: draft,
      syncRetention,
    })
    setSaving(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    onSaved(res.data)
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="pkg-drawer-title"
      className="fixed inset-0 z-[75] flex justify-end"
    >
      <div
        className="animate-fade absolute inset-0 bg-[var(--scrim-backdrop)]"
        onClick={() => !saving && onClose()}
        aria-hidden
      />
      <div className="relative z-10 flex h-full w-full max-w-2xl flex-col border-l border-line bg-surface shadow-soft">
        <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <p className="text-[11px] font-bold uppercase tracking-wider text-primary-text">
                Paket &amp; Modul Acara
              </p>
              <PackagePresetPill preset={detectedPreset} size="xs" />
            </div>
            <h2 id="pkg-drawer-title" className="mt-0.5 truncate font-display text-xl font-semibold text-ink">
              {event.name}
            </h2>
            <p className="mt-0.5 truncate text-xs text-mute">
              {event.tenant_name ? `${event.tenant_name} · ` : ''}
              {event.date ? formatConsoleDate(event.date) : 'Tanggal belum diisi'}
              {event.expires_at ? ` · Retensi s.d. ${formatConsoleDate(event.expires_at)}` : ''}
            </p>
          </div>
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Tutup panel paket"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-mute hover:bg-subtle hover:text-ink"
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 [overscroll-behavior:contain]">
          <PackageEntitlementsEditor
            value={draft}
            syncRetention={syncRetention}
            expiresAtManual={Boolean(event.expires_at_manual)}
            disabled={saving}
            onChange={(next) => setDraft(next)}
            onSyncRetentionChange={setSyncRetention}
          />
          {error && (
            <p role="alert" className="mt-4 rounded-xl bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-text">
              {error}
            </p>
          )}
        </div>

        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3.5 pb-[max(0.875rem,env(safe-area-inset-bottom))]">
          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            className="btn-soft !min-h-[44px] !px-4 text-sm"
          >
            Batal
          </button>
          <button
            type="button"
            disabled={saving}
            onClick={() => void handleSave()}
            className="btn-primary !min-h-[44px] !px-5 text-sm font-bold"
          >
            {saving ? (
              <Loader2 size={16} className="animate-spin" aria-hidden />
            ) : (
              <Check size={16} aria-hidden />
            )}
            <span>{saving ? 'Menyimpan…' : 'Simpan Paket'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}

/* --------------------- Modal: Buat Acara Baru + Paket & Modul --------------------- */

export interface CreateEventWithPackageModalProps {
  tenants: readonly ConsoleTenant[]
  defaultTenantId?: string
  onClose: () => void
  onCreated: (created: ConsoleEvent) => void
}

export function CreateEventWithPackageModal({
  tenants,
  defaultTenantId,
  onClose,
  onCreated,
}: CreateEventWithPackageModalProps) {
  const activeTenants = useMemo(
    () => tenants.filter((t) => t.status === 'active'),
    [tenants],
  )
  const [tenantId, setTenantId] = useState(
    () => defaultTenantId || activeTenants[0]?.id || tenants[0]?.id || '',
  )
  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [type, setType] = useState<'pernikahan' | 'acara_umum'>('pernikahan')
  const [entitlements, setEntitlements] = useState<EventEntitlements>(() =>
    getPresetEntitlements('invitation_signature'),
  )
  const [syncRetention, setSyncRetention] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const detectedPreset = useMemo(() => detectMatchingPreset(entitlements), [entitlements])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !busy) onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [busy, onClose])

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault()
    if (busy || !tenantId || !name.trim()) return
    setBusy(true)
    setError(null)
    const res = await consoleApi.createEvent({
      tenantId,
      name,
      date: date || null,
      type,
      packagePreset: detectedPreset,
      entitlements,
      syncRetention,
    })
    setBusy(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    onCreated(res.data)
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="create-event-pkg-title"
      className="fixed inset-0 z-[75] flex items-center justify-center p-3 sm:p-5"
    >
      <div
        className="animate-fade absolute inset-0 bg-[var(--scrim-backdrop)]"
        onClick={() => !busy && onClose()}
        aria-hidden
      />
      <div className="animate-pop relative z-10 flex max-h-[92dvh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-line bg-surface shadow-soft">
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <h2 id="create-event-pkg-title" className="font-display text-xl font-semibold text-ink">
              Buat Acara Baru &amp; Atur Paket
            </h2>
            <p className="mt-0.5 text-xs text-mute">
              Tentukan identitas acara sekaligus preset paket &amp; modul yang aktif sejak awal.
            </p>
          </div>
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            aria-label="Tutup modal buat acara"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-mute hover:bg-subtle hover:text-ink"
          >
            <X size={18} aria-hidden />
          </button>
        </div>

        <form
          id="console-create-event-form"
          onSubmit={handleSubmit}
          className="min-h-0 flex-1 space-y-5 overflow-y-auto px-5 py-4 [overscroll-behavior:contain]"
        >
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
            {!defaultTenantId && (
              <div className="sm:col-span-2">
                <label className="label text-xs" htmlFor="ce-tenant">
                  Instansi / WO
                </label>
                <select
                  id="ce-tenant"
                  className="field !min-h-[44px] text-sm"
                  disabled={busy}
                  value={tenantId}
                  onChange={(e) => setTenantId(e.target.value)}
                  required
                >
                  <option value="" disabled>
                    Pilih instansi…
                  </option>
                  {tenants.map((t) => (
                    <option key={t.id} value={t.id}>
                      {t.name} {t.status === 'suspended' ? '(Nonaktif)' : ''}
                    </option>
                  ))}
                </select>
              </div>
            )}

            <div>
              <label className="label text-xs" htmlFor="ce-name">
                Nama Acara / Mempelai
              </label>
              <input
                id="ce-name"
                className="field !min-h-[44px] text-sm"
                disabled={busy}
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="Contoh: Resepsi Adinda & Raka"
                maxLength={120}
                required
              />
            </div>

            <div>
              <label className="label text-xs" htmlFor="ce-date">
                Tanggal Acara
              </label>
              <input
                id="ce-date"
                type="date"
                className="field !min-h-[44px] text-sm tabular-nums"
                disabled={busy}
                value={date}
                onChange={(e) => setDate(e.target.value)}
              />
            </div>

            <div className="sm:col-span-2">
              <span className="label text-xs">Jenis Acara</span>
              <div className="grid grid-cols-2 gap-2 sm:max-w-xs">
                {(
                  [
                    { id: 'pernikahan', label: 'Pernikahan' },
                    { id: 'acara_umum', label: 'Acara Umum' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={busy}
                    aria-pressed={type === opt.id}
                    onClick={() => setType(opt.id)}
                    className={`min-h-[40px] rounded-xl border text-xs font-bold transition-colors ${
                      type === opt.id
                        ? 'border-primary-solid bg-primary-bg text-primary-text'
                        : 'border-line bg-canvas text-mute hover:text-ink'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>

          <div className="h-px bg-line" aria-hidden />

          <PackageEntitlementsEditor
            value={entitlements}
            syncRetention={syncRetention}
            disabled={busy}
            onChange={(next) => setEntitlements(next)}
            onSyncRetentionChange={setSyncRetention}
          />

          {error && (
            <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-text">
              {error}
            </p>
          )}
        </form>

        <div className="flex shrink-0 items-center justify-between gap-2 border-t border-line bg-surface px-5 py-3.5">
          <button
            type="button"
            disabled={busy}
            onClick={onClose}
            className="btn-soft !min-h-[44px] !px-4 text-sm"
          >
            Batal
          </button>
          <button
            type="submit"
            form="console-create-event-form"
            disabled={busy || !tenantId || !name.trim()}
            className="btn-primary !min-h-[44px] !px-5 text-sm font-bold"
          >
            {busy ? (
              <Loader2 size={16} className="animate-spin" aria-hidden />
            ) : (
              <Plus size={16} aria-hidden />
            )}
            <span>{busy ? 'Membuat Acara…' : 'Buat Acara & Simpan Paket'}</span>
          </button>
        </div>
      </div>
    </div>
  )
}

/* --------------------- Tab Utama: Paket & Modul Control Center --------------------- */

type PackageFilter = 'semua' | PackagePreset
type ModuleFilter = 'semua' | 'invitation' | 'guestbook' | 'album'

export default function ConsolePackageControlCenter({
  tenants,
  onTenantsChanged,
}: {
  tenants: readonly ConsoleTenant[]
  onTenantsChanged?: () => void
}) {
  const toast = useToast()
  const [events, setEvents] = useState<ConsoleEvent[]>([])
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const [query, setQuery] = useState('')
  const [packageFilter, setPackageFilter] = useState<PackageFilter>('semua')
  const [moduleFilter, setModuleFilter] = useState<ModuleFilter>('semua')

  const [editingEvent, setEditingEvent] = useState<ConsoleEvent | null>(null)
  const [creatingOpen, setCreatingOpen] = useState(false)

  const onTenantsChangedRef = useRef(onTenantsChanged)
  useEffect(() => {
    onTenantsChangedRef.current = onTenantsChanged
  }, [onTenantsChanged])

  const loadEvents = useCallback(async (showSpinner = false) => {
    if (showSpinner) setRefreshing(true)
    const res = await consoleApi.listAllEvents()
    setLoading(false)
    setRefreshing(false)
    if (!res.ok) {
      setError(res.message)
      return
    }
    setError(null)
    setEvents(res.data)
  }, [])

  useEffect(() => {
    void loadEvents(false)
  }, [loadEvents])

  const enriched = useMemo(
    () =>
      events.map((ev) => {
        const entitlements = resolveEventEntitlements({
          package_preset: ev.package_preset,
          entitlements: ev.entitlements,
        })
        const preset = resolveEventPackagePreset({
          package_preset: ev.package_preset,
          entitlements,
        })
        return { event: ev, entitlements, preset }
      }),
    [events],
  )

  const presetCounts = useMemo(() => {
    const counts: Record<PackageFilter, number> = {
      semua: enriched.length,
      invitation_lite: 0,
      invitation_signature: 0,
      invitation_exclusive: 0,
      guestbook_only: 0,
      full_suite: 0,
      custom: 0,
    }
    for (const item of enriched) {
      counts[item.preset] += 1
    }
    return counts
  }, [enriched])

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase()
    return enriched.filter(({ event, entitlements, preset }) => {
      if (packageFilter !== 'semua' && preset !== packageFilter) return false
      if (moduleFilter === 'invitation' && !entitlements.invitation) return false
      if (moduleFilter === 'guestbook' && !entitlements.guestbook) return false
      if (moduleFilter === 'album' && !entitlements.album) return false
      if (!q) return true
      return (
        event.name.toLowerCase().includes(q) ||
        (event.tenant_name ?? '').toLowerCase().includes(q) ||
        (event.event_code ?? '').toLowerCase().includes(q) ||
        (event.slug ?? '').toLowerCase().includes(q)
      )
    })
  }, [enriched, packageFilter, moduleFilter, query])

  const packageFilterTabs: { id: PackageFilter; label: string }[] = [
    { id: 'semua', label: 'Semua' },
    { id: 'invitation_lite', label: 'Lite' },
    { id: 'invitation_signature', label: 'Signature' },
    { id: 'invitation_exclusive', label: 'Exclusive' },
    { id: 'guestbook_only', label: 'Guestbook' },
    { id: 'full_suite', label: 'Full Suite' },
    { id: 'custom', label: 'Custom' },
  ]

  const moduleFilterChips: { id: ModuleFilter; label: string }[] = [
    { id: 'semua', label: 'Semua Modul' },
    { id: 'invitation', label: 'Undangan' },
    { id: 'guestbook', label: 'Guestbook' },
    { id: 'album', label: 'Album' },
  ]

  return (
    <div className="mx-auto max-w-6xl space-y-4">
      <section className="card overflow-hidden">
        {/* Header + Search + Actions */}
        <div className="space-y-3 border-b border-line p-4 sm:p-5">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="font-display text-xl font-semibold text-ink">
                Pusat Kontrol Paket &amp; Modul Acara
              </h2>
              <p className="mt-0.5 text-xs text-mute">
                Atur tier Undangan Digital (Lite / Signature / Exclusive), Guestbook, Live Album, dan add-on per acara secara instan.
              </p>
            </div>
            <div className="flex shrink-0 items-center gap-2">
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void loadEvents(true)}
                className="btn-soft !min-h-[40px] !px-3 text-xs font-bold"
              >
                <RefreshCw size={14} className={refreshing ? 'animate-spin' : ''} aria-hidden />
                <span className="hidden sm:inline">Muat Ulang</span>
              </button>
              <button
                type="button"
                disabled={tenants.length === 0}
                onClick={() => setCreatingOpen(true)}
                className="btn-primary !min-h-[40px] !px-3.5 text-xs font-bold"
              >
                <Plus size={15} aria-hidden />
                <span>Buat Acara</span>
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            <div className="relative min-w-[14rem] flex-1 sm:max-w-sm">
              <Search
                size={15}
                className="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-mute"
                aria-hidden
              />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Cari acara, instansi, slug, atau kode…"
                aria-label="Cari acara"
                className="field !min-h-[40px] !pl-9 !pr-8 text-xs [&::-webkit-search-cancel-button]:hidden"
              />
              {query && (
                <button
                  type="button"
                  onClick={() => setQuery('')}
                  aria-label="Hapus pencarian"
                  className="absolute right-1.5 top-1/2 flex h-7 w-7 -translate-y-1/2 items-center justify-center rounded-lg bg-subtle text-ink"
                >
                  <X size={13} aria-hidden />
                </button>
              )}
            </div>

            {/* Module filter */}
            <div
              role="group"
              aria-label="Filter modul aktif"
              className="inline-flex flex-wrap items-center gap-1 rounded-xl border border-line bg-canvas p-1"
            >
              {moduleFilterChips.map((chip) => {
                const active = moduleFilter === chip.id
                return (
                  <button
                    key={chip.id}
                    type="button"
                    aria-pressed={active}
                    onClick={() => setModuleFilter(chip.id)}
                    className={`min-h-[30px] rounded-lg px-2.5 text-[11px] font-bold transition-colors ${
                      active
                        ? 'bg-surface text-primary-text shadow-soft'
                        : 'text-mute hover:text-ink'
                    }`}
                  >
                    {chip.label}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Quick-filter tabs by Package Preset */}
          <div
            role="group"
            aria-label="Filter paket acara"
            className="flex flex-wrap items-center gap-1.5"
          >
            {packageFilterTabs.map((tab) => {
              const active = packageFilter === tab.id
              return (
                <button
                  key={tab.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setPackageFilter(tab.id)}
                  className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-full border px-3 text-xs font-semibold transition-colors ${
                    active
                      ? 'border-primary-solid bg-primary-solid text-white'
                      : 'border-line bg-surface text-ink hover:bg-subtle'
                  }`}
                >
                  <span>{tab.label}</span>
                  <span
                    className={`rounded-full px-1.5 py-0.5 text-[10.5px] tabular-nums ${
                      active ? 'bg-white/20 text-white' : 'bg-subtle text-mute'
                    }`}
                  >
                    {presetCounts[tab.id]}
                  </span>
                </button>
              )
            })}
          </div>
        </div>

        {error && (
          <div className="border-b border-line bg-warn-bg/70 px-5 py-3">
            <p role="alert" className="text-xs font-semibold text-warn-text">
              {error}
            </p>
          </div>
        )}

        {loading ? (
          <div className="space-y-2 p-5" aria-busy="true">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="skeleton h-16 rounded-xl border border-line" />
            ))}
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-12 text-center">
            <p className="text-base font-semibold text-ink">
              {events.length === 0 ? 'Belum ada acara terdaftar' : 'Tidak ada acara yang cocok'}
            </p>
            <p className="mt-1 text-xs text-mute">
              {events.length === 0
                ? 'Buat acara baru dengan paket preset menggunakan tombol "Buat Acara" di atas.'
                : 'Ubah kata kunci atau filter paket/modul untuk melihat acara lainnya.'}
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table */}
            <div className="hidden overflow-x-auto md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-line bg-canvas/75 text-xs font-semibold text-mute">
                    <th className="px-5 py-3">Acara &amp; Instansi</th>
                    <th className="px-4 py-3">Paket &amp; Modul Aktif</th>
                    <th className="px-4 py-3">Kapabilitas</th>
                    <th className="px-5 py-3 text-right">Aksi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {filtered.map(({ event, entitlements, preset }) => {
                    const summaryBadges = summarizeEntitlements(entitlements)
                    return (
                      <tr key={event.id} className="align-top transition-colors hover:bg-canvas/55">
                        <td className="px-5 py-3.5">
                          <div className="min-w-[12rem] max-w-[18rem]">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <p className="truncate text-sm font-bold text-ink">{event.name}</p>
                              {event.is_demo && (
                                <span className="rounded-full bg-vip-bg px-2 py-0.5 text-[10px] font-bold text-vip-text">
                                  Demo
                                </span>
                              )}
                            </div>
                            <p className="mt-0.5 truncate text-xs text-mute">
                              {event.tenant_name || '—'} ·{' '}
                              {event.date ? formatConsoleDate(event.date) : 'Tanggal belum diisi'}
                            </p>
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <PackagePresetPill preset={preset} />
                            <ActiveModuleChips entitlements={entitlements} compact />
                          </div>
                        </td>
                        <td className="px-4 py-3.5">
                          <div className="flex flex-wrap gap-1">
                            {summaryBadges.map((b) => (
                              <span
                                key={b}
                                className="inline-flex rounded-md bg-canvas px-2 py-0.5 text-[11px] font-medium text-mute ring-1 ring-line"
                              >
                                {b}
                              </span>
                            ))}
                          </div>
                        </td>
                        <td className="px-5 py-3.5 text-right">
                          <button
                            type="button"
                            onClick={() => setEditingEvent(event)}
                            className="btn-tint !min-h-[36px] !px-3 text-xs font-bold"
                          >
                            <SlidersHorizontal size={13} aria-hidden />
                            <span>Atur Paket</span>
                          </button>
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Cards */}
            <ul className="divide-y divide-line md:hidden">
              {filtered.map(({ event, entitlements, preset }) => (
                <li key={event.id} className="space-y-2.5 p-4">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-bold text-ink">{event.name}</p>
                      <p className="mt-0.5 truncate text-xs text-mute">
                        {event.tenant_name || '—'} ·{' '}
                        {event.date ? formatConsoleDate(event.date) : 'Tanggal belum diisi'}
                      </p>
                    </div>
                    <PackagePresetPill preset={preset} />
                  </div>
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <ActiveModuleChips entitlements={entitlements} compact />
                    <button
                      type="button"
                      onClick={() => setEditingEvent(event)}
                      className="btn-tint !min-h-[36px] !px-3 text-xs font-bold"
                    >
                      <SlidersHorizontal size={13} aria-hidden />
                      <span>Atur Paket</span>
                    </button>
                  </div>
                </li>
              ))}
            </ul>
          </>
        )}
      </section>

      {editingEvent && (
        <EventPackageDrawer
          event={editingEvent}
          onClose={() => setEditingEvent(null)}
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
            setEditingEvent(null)
            toast(`Paket "${PACKAGE_PRESET_META[updated.package_preset].label}" berhasil disimpan`)
            onTenantsChangedRef.current?.()
          }}
        />
      )}

      {creatingOpen && (
        <CreateEventWithPackageModal
          tenants={tenants}
          onClose={() => setCreatingOpen(false)}
          onCreated={(created) => {
            setEvents((prev) => [created, ...prev])
            setCreatingOpen(false)
            toast(`Acara "${created.name}" berhasil dibuat`)
            onTenantsChangedRef.current?.()
          }}
        />
      )}
    </div>
  )
}
