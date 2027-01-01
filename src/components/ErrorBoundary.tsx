/**
 * Jaring pengaman terakhir untuk seluruh aplikasi.
 *
 * Di tengah acara, layar kosong berarti petugas kehilangan pintu masuk tanpa
 * tahu harus berbuat apa. Kesalahan tak terduga karena itu harus tetap
 * menampilkan sesuatu yang tenang, menyebutkan apa yang terjadi, dan memberi
 * satu tombol yang jelas: **Muat Ulang**.
 *
 * Komponen kelas dipakai karena hanya `componentDidCatch` yang dapat menangkap
 * galat render; hook belum punya padanannya.
 */
import { Component, type ErrorInfo, type ReactNode } from 'react'
import { AlertTriangle, RotateCw } from 'lucide-react'
import { RingsIcon } from '../icons'

interface Props {
  children: ReactNode
}

interface State {
  error: Error | null
}

export class ErrorBoundary extends Component<Props, State> {
  state: State = { error: null }

  static getDerivedStateFromError(error: Error): State {
    return { error }
  }

  componentDidCatch(error: Error, info: ErrorInfo) {
    // Simpan jejak komponen di konsol developer; tidak pernah ditampilkan ke staf.
    console.error('Kesalahan tak terduga:', error, info.componentStack)
  }

  /** Muat ulang penuh: keadaan aplikasi diambil ulang bersih dari server. */
  private reload = () => {
    window.location.reload()
  }

  render() {
    const { error } = this.state
    if (!error) return this.props.children

    return (
      <main className="flex min-h-[100dvh] flex-col overflow-y-auto bg-canvas px-5 py-6 [overscroll-behavior:contain]">
        <div className="card mx-auto my-auto w-full max-w-md space-y-4 p-7 text-center">
          <span className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-warn-bg text-warn-text">
            <AlertTriangle size={28} aria-hidden />
          </span>
          <div>
            <h1 className="font-display text-2xl font-semibold text-ink">Aplikasi berhenti sejenak</h1>
            <p className="mt-2 text-base text-mute">
              Terjadi gangguan yang tidak terduga. Data acara Anda tetap aman tersimpan di server — cukup muat ulang
              halaman ini untuk melanjutkan.
            </p>
          </div>
          <button type="button" className="btn-primary w-full" onClick={this.reload}>
            <RotateCw size={19} aria-hidden /> Muat Ulang
          </button>
          <p className="flex items-center justify-center gap-1.5 text-xs font-semibold text-mute">
            <RingsIcon size={15} aria-hidden /> NERO
          </p>
        </div>
      </main>
    )
  }
}

export default ErrorBoundary
