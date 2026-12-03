import { AlertTriangle, Monitor, MoreVertical, Tablet } from 'lucide-react'

/**
 * Penutup layar penuh untuk layar HP baik posisi tegak (max-width: 767px)
 * maupun posisi mendatar yang terlalu pendek (max-width: 959px dan max-height: 520px).
 * Menggunakan aturan CSS murni (.mobile-blocker di src/index.css) agar bebas kedip (zero flicker),
 * tetap mengizinkan tablet (termasuk saat papan ketik terbuka), laptop, serta mode Situs Desktop tegak.
 */
export default function MobileBlocker() {
  return (
    <div
      role="alertdialog"
      aria-label="Akses layar HP dibatasi"
      className="mobile-blocker no-print fixed inset-0 z-[9999] items-center justify-center overflow-y-auto bg-canvas p-4 [overscroll-behavior:contain] print:hidden"
    >
      <div className="card my-auto w-full max-w-md p-6 text-center shadow-soft">
        <div className="mx-auto mb-3 flex h-12 w-12 items-center justify-center rounded-2xl bg-warn-bg text-warn-text">
          <AlertTriangle size={26} aria-hidden />
        </div>

        <span className="inline-flex items-center gap-1.5 rounded-full bg-warn-bg px-3 py-1 text-xs font-bold text-warn-text">
          Akses Layar HP Dibatasi
        </span>

        <h1 className="mt-3 font-display text-2xl font-semibold leading-snug text-ink">
          Maaf, Anda Tidak Dapat Melihat atau Menggunakan Sistem Ini
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-mute">
          Tampilan layar HP (baik tegak maupun mendatar) dikunci secara otomatis. Sistem pengelolaan tamu serta check-in resepsi ini dirancang khusus untuk layar tablet dan laptop agar pengoperasian berjalan aman dan optimal.
        </p>

        <div className="mt-5 border-t border-line pt-4 text-left">
          <p className="mb-2.5 text-xs font-bold text-ink">Cara membuka akses sistem:</p>
          <div className="space-y-2.5">
            <div className="flex items-start gap-3 rounded-xl border border-primary-solid/30 bg-primary-bg/55 px-3.5 py-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-primary-text shadow-soft">
                <Tablet size={18} aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-ink">1. Buka di Tablet atau Laptop</p>
                <p className="text-xs leading-relaxed text-mute">Paling disarankan untuk tampilan dan pengoperasian optimal.</p>
              </div>
            </div>

            <div className="flex items-start gap-3 rounded-xl border border-line bg-subtle/70 px-3.5 py-3">
              <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-ink">
                <Monitor size={18} aria-hidden />
              </span>
              <div className="min-w-0">
                <p className="text-sm font-bold text-ink">2. Aktifkan Situs Desktop (Mode Portrait)</p>
                <p className="text-xs leading-relaxed text-mute">
                  Jika terpaksa membuka di HP, klik menu browser (<MoreVertical size={13} className="inline -translate-y-px" aria-hidden /> / AA), centang <em>Situs Desktop</em>, dan gunakan dalam posisi tegak.
                </p>
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
