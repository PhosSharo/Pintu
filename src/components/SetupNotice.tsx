import { Database } from 'lucide-react'
import { RingsIcon } from '../icons'

/** Ditampilkan saat kunci publik Supabase belum diisi di `.env.local`. */
export default function SetupNotice() {
  return (
    <main className="flex min-h-[100dvh] flex-col overflow-y-auto bg-canvas px-5 py-6 [overscroll-behavior:contain]">
      <div className="card mx-auto my-auto w-full max-w-xl space-y-5 p-8">
        <span className="flex h-14 w-14 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
          <RingsIcon size={32} />
        </span>
        <div>
          <h1 className="font-display text-3xl font-semibold text-ink">NERO belum tersambung</h1>
          <p className="mt-2 text-base text-mute">
            Aplikasi membutuhkan alamat dan kunci publik Supabase. Buat berkas{' '}
            <code className="rounded bg-subtle px-1.5 py-0.5 font-semibold text-ink">.env.local</code> berisi:
          </p>
        </div>
        <pre className="overflow-x-auto rounded-xl bg-ink px-4 py-3 text-sm text-canvas">
          <code>{'VITE_SUPABASE_URL=...\nVITE_SUPABASE_ANON_KEY=...'}</code>
        </pre>
        <p className="flex items-start gap-2 rounded-xl bg-subtle px-4 py-3 text-sm text-mute">
          <Database size={18} className="mt-0.5 shrink-0 text-primary-text" aria-hidden />
          Hanya kunci publik yang dipakai di peramban. Kunci rahasia (service role) tidak pernah dipakai aplikasi ini.
        </p>
      </div>
    </main>
  )
}
