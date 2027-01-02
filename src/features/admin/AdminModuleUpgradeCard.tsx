/**
 * Kartu status upgrade yang tenang & informatif khusus Panel Admin WO.
 * Tidak pernah ditampilkan kepada pengantin atau tamu (Portal Pengantin & publik
 * menyembunyikan modul nonaktif sepenuhnya tanpa ikon gembok atau upsell).
 */
import { Lock, Sparkles } from 'lucide-react'
import { PACKAGE_PRESET_META, type PackagePreset } from '../../lib/entitlements'

export interface AdminModuleUpgradeCardProps {
  moduleName: string
  description: string
  unlockRequirement: string
  currentPreset?: PackagePreset
  compact?: boolean
}

export default function AdminModuleUpgradeCard({
  moduleName,
  description,
  unlockRequirement,
  currentPreset,
  compact = false,
}: AdminModuleUpgradeCardProps) {
  const currentLabel = currentPreset ? PACKAGE_PRESET_META[currentPreset].label : null

  return (
    <section
      aria-label={`${moduleName} tidak aktif pada paket saat ini`}
      className={`card border-dashed border-line bg-surface/90 ${
        compact ? 'p-4 sm:p-5' : 'mx-auto max-w-2xl p-6 sm:p-8'
      }`}
    >
      <div className={`flex ${compact ? 'items-start gap-3.5' : 'flex-col items-center text-center'}`}>
        <span
          className={`flex shrink-0 items-center justify-center rounded-2xl border border-line bg-subtle text-mute ${
            compact ? 'h-10 w-10' : 'mb-4 h-13 w-13'
          }`}
        >
          <Lock size={compact ? 17 : 22} aria-hidden />
        </span>

        <div className="min-w-0 flex-1 space-y-2">
          <div className={`flex flex-wrap items-center gap-2 ${compact ? '' : 'justify-center'}`}>
            <h2
              className={`font-display font-semibold text-ink ${
                compact ? 'text-lg' : 'text-2xl'
              }`}
            >
              {moduleName}
            </h2>
            <span className="inline-flex items-center gap-1 rounded-full bg-subtle px-2.5 py-0.5 text-[11px] font-bold text-mute">
              <Lock size={10} aria-hidden />
              <span>Terkunci</span>
            </span>
          </div>

          <p className="text-sm leading-relaxed text-mute">{description}</p>

          <div
            className={`inline-flex flex-wrap items-center gap-1.5 rounded-xl border border-primary-solid/25 bg-primary-bg/45 px-3 py-2 text-xs font-semibold text-primary-text ${
              compact ? '' : 'mx-auto'
            }`}
          >
            <Sparkles size={13} className="shrink-0" aria-hidden />
            <span>{unlockRequirement}</span>
          </div>

          <p className="pt-0.5 text-xs text-mute">
            {currentLabel ? (
              <>
                Paket acara saat ini: <strong className="text-ink">{currentLabel}</strong>. Hubungi admin NERO untuk mengaktifkan modul atau upgrade paket ini.
              </>
            ) : (
              'Hubungi admin NERO untuk mengaktifkan modul atau melakukan upgrade paket acara ini.'
            )}
          </p>
        </div>
      </div>
    </section>
  )
}
