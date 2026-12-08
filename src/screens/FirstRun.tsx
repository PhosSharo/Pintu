import { FileUp, Sparkles, UserPlus } from 'lucide-react'
import { loadDemoData } from '../data/repository'
import { canPerform } from '../lib/auth'
import { RoundTableIcon } from '../icons'
import { useToast } from '../components/ui'

/** Tampilan pertama kali: urutan kerja yang memang berurutan, jadi diberi nomor. */
export default function FirstRun({
  onNavigate,
  onWalkIn,
}: {
  onNavigate: (tab: 'tamu' | 'meja') => void
  onWalkIn: () => void
}) {
  const toast = useToast()
  const canSeat = canPerform('manage_seating')
  const steps = [
    { title: 'Masukkan daftar tamu', hint: 'Ketik satu per satu, atau impor dari berkas CSV Excel.' },
    { title: 'Atur meja', hint: 'Buat meja lalu ketuk tamu untuk menempatkannya.' },
    { title: 'Check-in di pintu', hint: 'Cari nama tamu, lihat nomor mejanya, ketuk Tandai Hadir.' },
  ]
  return (
    <div className="mx-auto flex h-full max-w-3xl flex-col justify-center gap-6">
      <div>
        <h2 className="font-display text-4xl font-semibold leading-tight">Selamat datang. Mari siapkan resepsinya.</h2>
        <p className="mt-2 text-lg text-mute">Semua data tersimpan di tablet ini dan tetap bisa dipakai tanpa internet.</p>
      </div>

      <ol className="card divide-y divide-line">
        {steps.map((s, i) => (
          <li key={s.title} className="flex items-center gap-4 px-6 py-4">
            <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-primary-bg text-lg font-bold text-primary-text">{i + 1}</span>
            <div>
              <p className="text-lg font-semibold">{s.title}</p>
              <p className="text-base text-mute">{s.hint}</p>
            </div>
          </li>
        ))}
      </ol>

      <div className="flex flex-wrap gap-3">
        <button className="btn-primary min-h-[56px]" onClick={() => onNavigate('tamu')}>
          <UserPlus size={22} aria-hidden /> Tambah Tamu
        </button>
        <button className="btn-soft min-h-[56px]" onClick={() => onNavigate('tamu')}>
          <FileUp size={22} aria-hidden /> Impor CSV
        </button>
        {canSeat && (
          <button className="btn-soft min-h-[56px]" onClick={() => onNavigate('meja')}>
            <RoundTableIcon size={22} /> Buat Meja
          </button>
        )}
        <button
          className="btn-tint min-h-[56px]"
          onClick={async () => {
            await loadDemoData()
            toast('Data contoh dimuat. Coba cari "Hendra"')
          }}
        >
          <Sparkles size={22} aria-hidden /> Coba dengan Data Contoh
        </button>
      </div>
      <button className="self-start text-base font-semibold text-primary-text underline underline-offset-4" onClick={onWalkIn}>
        Ada tamu tanpa undangan? Catat sebagai walk-in
      </button>
    </div>
  )
}
