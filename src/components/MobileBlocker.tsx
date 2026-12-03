import { Monitor, MoreVertical, RotateCw, Tablet } from 'lucide-react'

/**
 * Penutup layar penuh untuk layar sempit (< 768px) setelah pengguna berhasil masuk.
 * Menggunakan kelas CSS murni (flex md:hidden print:hidden) agar bebas kedip (zero flicker)
 * dan otomatis terbuka begitu layar diputar mendatar, mode Situs Desktop diaktifkan,
 * atau dibuka di tablet/laptop.
 */
export default function MobileBlocker() {
  return (
    <div
      role="region"
      aria-label="Gunakan Layar Lebih Lebar"
      className="no-print fixed inset-0 z-[9999] flex items-center justify-center overflow-y-auto bg-canvas p-5 [overscroll-behavior:contain] md:hidden print:hidden"
    >
      <div className="card my-auto w-full max-w-md p-6 text-center shadow-soft">
        <div className="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
          <Tablet size={28} aria-hidden />
        </div>

        <h1 className="font-display text-2xl font-semibold leading-snug text-ink">Gunakan Layar Lebih Lebar</h1>
        <p className="mt-2 text-sm leading-relaxed text-mute">
          Aplikasi ini dirancang khusus untuk tampilan tablet dan laptop agar pengelolaan tamu dan check-in berjalan optimal.
        </p>

        <div className="mt-5 space-y-2.5 text-left">
          <div className="flex items-start gap-3 rounded-xl border border-primary-solid/30 bg-primary-bg/55 px-3.5 py-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-primary-text shadow-soft">
              <Tablet size={18} aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink">Buka di Tablet atau Laptop</p>
              <p className="text-xs leading-relaxed text-mute">Paling disarankan untuk penggunaan terbaik.</p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-line bg-subtle/70 px-3.5 py-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-ink">
              <RotateCw size={18} aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink">Putar ke Mode Landscape</p>
              <p className="text-xs leading-relaxed text-mute">Miringkan HP Anda ke posisi mendatar.</p>
            </div>
          </div>

          <div className="flex items-start gap-3 rounded-xl border border-line bg-subtle/70 px-3.5 py-3">
            <span className="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-surface text-ink">
              <Monitor size={18} aria-hidden />
            </span>
            <div className="min-w-0">
              <p className="text-sm font-bold text-ink">Aktifkan Situs Desktop</p>
              <p className="text-xs leading-relaxed text-mute">
                Pilih menu browser (<MoreVertical size={13} className="inline -translate-y-px" aria-hidden /> / AA) lalu centang <em>Situs Desktop</em>.
              </p>
            </div>
          </div>
        </div>
      </div>
    </div>
  )
}
