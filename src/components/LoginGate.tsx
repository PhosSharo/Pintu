import { useState, type FormEvent, type ReactNode } from 'react'
import { AlertTriangle, Eye, EyeOff, LogIn } from 'lucide-react'
import { DEFAULT_WEDDING_NAME, useWedding } from '../data/repository'
import { login, useAuthed } from '../lib/auth'
import { RingsIcon } from '../icons'

/** Menampilkan layar masuk sampai pengguna terautentikasi; setelah itu menampilkan aplikasi. */
export default function LoginGate({ children }: { children: ReactNode }) {
  const authed = useAuthed()
  return authed ? <>{children}</> : <LoginScreen />
}

function LoginScreen() {
  const wedding = useWedding()
  const [username, setUsername] = useState('')
  const [password, setPassword] = useState('')
  const [show, setShow] = useState(false)
  const [error, setError] = useState(false)

  const submit = (e: FormEvent) => {
    e.preventDefault() // Enter di kolom mana pun memicu submit form ini
    if (!login(username, password)) setError(true)
  }

  return (
    <main className="flex min-h-dvh items-center justify-center bg-canvas p-6">
      <div className="w-full max-w-md">
        <div className="mb-6 text-center">
          <span className="mx-auto mb-4 flex h-16 w-16 items-center justify-center rounded-3xl bg-primary-bg text-primary-text">
            <RingsIcon size={36} />
          </span>
          <h1 className="font-display text-4xl font-semibold" translate="no">
            {wedding?.name ?? DEFAULT_WEDDING_NAME}
          </h1>
          <p className="mt-1 text-base text-mute">Pintu · Penataan tamu dan check-in resepsi pernikahan</p>
        </div>

        <form onSubmit={submit} className="card space-y-5 p-7" noValidate>
          <div>
            <label className="label" htmlFor="login-user">
              Username
            </label>
            <input
              id="login-user"
              name="username"
              className="field text-lg"
              value={username}
              onChange={(e) => {
                setUsername(e.target.value)
                setError(false)
              }}
              autoComplete="username"
              autoCapitalize="none"
              autoCorrect="off"
              spellCheck={false}
              autoFocus
              aria-invalid={error}
              aria-describedby={error ? 'login-error' : undefined}
            />
          </div>

          <div>
            <label className="label" htmlFor="login-pass">
              Password
            </label>
            <div className="relative">
              <input
                id="login-pass"
                name="password"
                type={show ? 'text' : 'password'}
                className="field !pr-16 text-lg"
                value={password}
                onChange={(e) => {
                  setPassword(e.target.value)
                  setError(false)
                }}
                autoComplete="current-password"
                autoCapitalize="none"
                spellCheck={false}
                aria-invalid={error}
                aria-describedby={error ? 'login-error' : undefined}
              />
              <button
                type="button"
                onClick={() => setShow((s) => !s)}
                aria-label={show ? 'Sembunyikan password' : 'Tampilkan password'}
                aria-pressed={show}
                className="absolute right-1.5 top-1/2 flex h-12 w-12 -translate-y-1/2 items-center justify-center rounded-xl bg-subtle text-ink transition-transform active:scale-95"
              >
                {show ? <EyeOff size={22} aria-hidden /> : <Eye size={22} aria-hidden />}
              </button>
            </div>
          </div>

          <div id="login-error" role="alert" className={error ? 'flex items-center gap-2 rounded-xl bg-warn-bg px-4 py-3 text-base font-semibold text-warn-text' : 'hidden'}>
            {error && (
              <>
                <AlertTriangle size={20} className="shrink-0" aria-hidden />
                Username atau password salah
              </>
            )}
          </div>

          <button type="submit" className="btn-primary min-h-[64px] w-full !text-xl">
            <LogIn size={24} aria-hidden /> Masuk
          </button>
        </form>

        <p className="mt-4 text-center text-sm text-mute">Setelah masuk, layar tetap terbuka walau tablet offline atau dimuat ulang.</p>
      </div>
    </main>
  )
}
