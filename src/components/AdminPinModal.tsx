import { useEffect, useState } from 'react'
import { KeyRound, ShieldCheck } from 'lucide-react'
import PinPad from './PinPad'
import { Modal } from './ui'
import { isAdminPinSet, loginAdminWithPin, resolveTenantId, setAdminPin } from '../lib/adminPin'
import { useAuth } from '../lib/session'

type Stage = 'current' | 'create' | 'confirm'

/**
 * Modal PIN Admin berbasis numpad sentuh — tanpa satu pun kolom email atau
 * `<input type="password">`, sehingga peramban tidak pernah menawarkan
 * autofill maupun menyimpan kredensial admin di tablet.
 *
 * Tiga langkah:
 * - `current` : PIN lama diminta lebih dulu bila PIN Admin sudah ada (ubah PIN).
 * - `create`  : buat 6 angka baru.
 * - `confirm` : ketik ulang 6 angka yang sama.
 */
export function AdminPinModal({
  open,
  mode,
  tenantId,
  onClose,
  onVerified,
  onSaved,
  title,
  footer,
}: {
  open: boolean
  mode: 'masuk' | 'atur'
  /** Instansi yang PIN-nya diperiksa. Boleh kosong: diambil dari sesi/perangkat. */
  tenantId?: string | null
  onClose: () => void
  /** Dipanggil setelah sesi admin berhasil dipulihkan (mode masuk). */
  onVerified?: () => void
  /** Dipanggil setelah PIN baru tersimpan (mode atur). */
  onSaved?: () => void
  title?: string
  /** Tautan sekunder di bawah numpad (mis. jalan keluar "Lupa PIN?"). */
  footer?: React.ReactNode
}) {
  const [pin, setPin] = useState('')
  const [firstPin, setFirstPin] = useState('')
  const [stage, setStage] = useState<Stage>('create')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [lockSeconds, setLockSeconds] = useState(0)

  useEffect(() => {
    if (!open) return
    setPin('')
    setFirstPin('')
    setStage('create')
    setError(null)
    setBusy(false)
    setLockSeconds(0)
    if (mode !== 'atur') return
    // Ubah PIN selalu menuntut PIN lama lebih dulu.
    void isAdminPinSet()
      .then((isSet) => setStage(isSet ? 'current' : 'create'))
      .catch(() => setStage('create'))
  }, [open, mode])

  useEffect(() => {
    if (lockSeconds <= 0) return
    const id = window.setTimeout(() => setLockSeconds((s) => Math.max(0, s - 1)), 1000)
    return () => window.clearTimeout(id)
  }, [lockSeconds])

  const locked = lockSeconds > 0
  const tid = tenantId ?? null

  const verifyCurrent = async (value: string) => {
    const resolved = tid ?? (await resolveTenantId())
    if (!resolved) {
      setError('Instansi tablet ini belum terbaca. Muat ulang lalu coba lagi.')
      return
    }
    setBusy(true)
    setError(null)
    const res = await loginAdminWithPin({ tenantId: resolved, pin: value })
    setBusy(false)
    if (!res.ok) {
      setError(res.message ?? 'PIN Admin tidak dikenali.')
      setPin('')
      if (res.lockedForSeconds) setLockSeconds(res.lockedForSeconds)
      return
    }
    if (mode === 'masuk') {
      onVerified?.()
      onClose()
      return
    }
    // Sudah lolos PIN lama: lanjut membuat PIN baru.
    setPin('')
    setStage('create')
  }

  const submit = async (value: string) => {
    if (busy || locked) return
    if (mode === 'masuk' || stage === 'current') return verifyCurrent(value)
    if (stage === 'create') {
      setFirstPin(value)
      setPin('')
      setError(null)
      setStage('confirm')
      return
    }
    if (value !== firstPin) {
      setError('Konfirmasi PIN tidak sama. Ulangi dari awal.')
      setPin('')
      setFirstPin('')
      setStage('create')
      return
    }
    setBusy(true)
    setError(null)
    const res = await setAdminPin(value)
    setBusy(false)
    if (!res.ok) {
      setError(res.message ?? 'Gagal menyimpan PIN Admin.')
      setPin('')
      setFirstPin('')
      setStage('create')
      return
    }
    onSaved?.()
    onClose()
  }

  const heading =
    mode === 'masuk'
      ? (title ?? 'Masuk Panel Admin')
      : stage === 'current'
        ? 'Masukkan PIN Lama'
        : stage === 'confirm'
          ? 'Ulangi PIN Admin Baru'
          : (title ?? 'Atur PIN Admin')

  const hint =
    mode === 'masuk'
      ? 'Masukkan PIN Admin 6 angka untuk membuka panel.'
      : stage === 'current'
        ? 'PIN Admin sudah aktif. Masukkan PIN lama sebelum membuat yang baru.'
        : stage === 'confirm'
          ? 'Ketik ulang 6 angka yang sama untuk memastikan tidak ada salah tekan.'
          : 'Buat PIN Admin 6 angka. PIN ini membuka Panel Admin dan menjadi kunci kembali dari layar petugas.'

  const submitLabel = busy
    ? mode === 'masuk'
      ? 'Memeriksa…'
      : 'Menyimpan…'
    : locked
      ? `Terkunci (${lockSeconds} dtk)`
      : mode === 'masuk' || stage === 'current' || stage === 'create'
        ? 'Lanjut'
        : 'Simpan PIN Admin'

  return (
    <Modal title={heading} onClose={onClose} dismissOnBackdrop={!busy}>
      <div className="space-y-4">
        <p className="text-sm text-mute">{hint}</p>
        <PinPad
          pin={pin}
          length={6}
          onChange={(v) => {
            setPin(v)
            setError(null)
          }}
          onSubmit={() => void submit(pin)}
          disabled={busy || locked}
          submitLabel={submitLabel}
          error={locked ? `Terlalu banyak percobaan salah. Coba lagi dalam ${lockSeconds} detik.` : error}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="flex min-w-0 items-center gap-1.5 text-[11px] text-mute">
            {mode === 'masuk' ? <ShieldCheck size={13} aria-hidden /> : <KeyRound size={13} aria-hidden />}
            <span className="min-w-0">
              PIN tidak diketik lewat papan ketik peramban, jadi tidak bisa tersimpan atau terisi otomatis.
            </span>
          </p>
          <button type="button" className="btn-soft !min-h-[40px] !px-3 text-xs" onClick={onClose} disabled={busy}>
            Batal
          </button>
        </div>
        {footer && <div className="border-t border-line pt-3 text-center">{footer}</div>}
      </div>
    </Modal>
  )
}

/**
 * Pastikan PIN Admin sudah ada sebelum tablet diserahkan ke layar petugas.
 * Bila belum diatur, modal pembuatan PIN tampil lebih dulu; setelah tersimpan
 * pemanggil melanjutkan sendiri apa yang tadi tertahan.
 */
export function useEnsureAdminPin() {
  const { claims } = useAuth()
  const [pending, setPending] = useState<(() => void) | null>(null)
  const [checking, setChecking] = useState(false)

  const guard = async (proceed: () => void) => {
    if (checking) return
    setChecking(true)
    const isSet = await isAdminPinSet().catch(() => false)
    setChecking(false)
    if (isSet) {
      proceed()
      return
    }
    setPending(() => proceed)
  }

  const modal = (
    <AdminPinModal
      open={pending !== null}
      mode="atur"
      tenantId={claims.tenantId}
      onClose={() => setPending(null)}
      onSaved={() => {
        const after = pending
        setPending(null)
        after?.()
      }}
      title="Buat PIN Admin"
    />
  )

  return { checking, guard, modal, open: pending !== null }
}
