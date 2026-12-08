import { useEffect, useRef, useState } from 'react'
import { Check, Download, Lock, FileSpreadsheet, Palette, Pencil, Plus, RotateCcw, Sparkles, Trash2, Upload, X } from 'lucide-react'
import {
  addCategory,
  deleteCategory,
  downloadAttendanceCsv,
  downloadBackupJson,
  getLastBackupAt,
  loadDemoData,
  renameCategory,
  resetAllData,
  restoreFromJsonText,
  updateWedding,
  useWedding,
} from '../data/repository'
import { ConfirmDialog, useToast } from '../components/ui'
import { logoutStaff } from '../lib/auth'

function Section({ title, hint, children }: { title: string; hint?: string; children: React.ReactNode }) {
  return (
    <section className="card p-6">
      <h2 className="font-display text-2xl font-semibold">{title}</h2>
      {hint && <p className="mb-4 mt-1 text-base text-mute">{hint}</p>}
      {!hint && <div className="mb-4" />}
      {children}
    </section>
  )
}

export default function Settings() {
  const wedding = useWedding()
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)

  const [name, setName] = useState('')
  const [date, setDate] = useState('')
  const [newCat, setNewCat] = useState('')
  const [renaming, setRenaming] = useState<{ from: string; to: string } | null>(null)
  const [delCat, setDelCat] = useState<string | null>(null)
  const [pendingRestore, setPendingRestore] = useState<string | null>(null)
  const [confirmDemo, setConfirmDemo] = useState(false)
  const [confirmReset, setConfirmReset] = useState(false)
  const [lastBackup, setLastBackup] = useState(getLastBackupAt)

  useEffect(() => {
    if (wedding) {
      setName(wedding.name)
      setDate(wedding.date)
    }
  }, [wedding?.id]) // eslint-disable-line react-hooks/exhaustive-deps

  if (!wedding) return null
  const dirty = name.trim() !== wedding.name || date !== wedding.date

  const onRestoreFile = async (f?: File) => {
    if (!f) return
    setPendingRestore(await f.text())
    if (fileRef.current) fileRef.current.value = ''
  }

  return (
    <div className="mx-auto h-full max-w-5xl space-y-4 overflow-y-auto pb-6">
      <div className="grid grid-cols-2 gap-4">
        <Section title="Data Pernikahan">
          <form
            className="space-y-4"
            onSubmit={async (e) => {
              e.preventDefault()
              await updateWedding({ name: name.trim() || wedding.name, date })
              toast('Data pernikahan disimpan')
            }}
          >
            <div>
              <label className="label" htmlFor="s-name">Nama Pernikahan</label>
              <input id="s-name" name="nama-pernikahan" autoComplete="off" className="field" value={name} onChange={(e) => setName(e.target.value)} placeholder="Contoh: Pernikahan Shefa & Adel" />
            </div>
            <div>
              <label className="label" htmlFor="s-date">Tanggal Acara</label>
              <input id="s-date" type="date" className="field" value={date} onChange={(e) => setDate(e.target.value)} />
            </div>
            <button className="btn-primary" disabled={!dirty}>
              <Check size={20} /> Simpan
            </button>
          </form>
        </Section>

        <Section title="Daftar Kategori Tamu" hint="Dipakai sebagai pilihan cepat saat menambah tamu.">
          <form
            className="mb-3 flex gap-2"
            onSubmit={async (e) => {
              e.preventDefault()
              await addCategory(newCat)
              setNewCat('')
            }}
          >
            <input className="field" value={newCat} onChange={(e) => setNewCat(e.target.value)} placeholder="Kategori baru, contoh: Alumni SMA" aria-label="Nama kategori baru" />
            <button className="btn-primary shrink-0" disabled={!newCat.trim()}>
              <Plus size={20} /> Tambah
            </button>
          </form>
          <ul className="max-h-64 space-y-2 overflow-y-auto">
            {wedding.customCategories.map((c) =>
              renaming?.from === c ? (
                <li key={c} className="flex gap-2">
                  <input
                    className="field"
                    autoFocus
                    value={renaming.to}
                    onChange={(e) => setRenaming({ from: c, to: e.target.value })}
                    onKeyDown={async (e) => {
                      if (e.key === 'Enter') {
                        await renameCategory(c, renaming.to)
                        setRenaming(null)
                      }
                    }}
                    aria-label={`Nama baru untuk ${c}`}
                  />
                  <button
                    className="btn-primary !px-4"
                    onClick={async () => {
                      await renameCategory(c, renaming.to)
                      setRenaming(null)
                    }}
                    aria-label="Simpan nama"
                  >
                    <Check size={20} />
                  </button>
                  <button className="btn-soft !px-4" onClick={() => setRenaming(null)} aria-label="Batal ubah nama">
                    <X size={20} />
                  </button>
                </li>
              ) : (
                <li key={c} className="flex min-h-[52px] items-center gap-2 rounded-xl border border-line px-4 py-1.5">
                  <span className="flex-1 text-base font-semibold">{c}</span>
                  <button className="btn-soft !min-h-[44px] !px-3" onClick={() => setRenaming({ from: c, to: c })} aria-label={`Ubah nama ${c}`}>
                    <Pencil size={18} /> Ubah
                  </button>
                  <button className="btn-danger !min-h-[44px] !px-3" onClick={() => setDelCat(c)} aria-label={`Hapus ${c}`}>
                    <Trash2 size={18} /> Hapus
                  </button>
                </li>
              ),
            )}
            {wedding.customCategories.length === 0 && <li className="text-base text-mute">Belum ada kategori.</li>}
          </ul>
        </Section>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Section title="Cadangan & Pulihkan (JSON)" hint="Simpan salinan seluruh data ke berkas, atau pulihkan dari salinan sebelumnya. Disarankan sebelum hari acara.">
          <input ref={fileRef} type="file" accept=".json,application/json" className="hidden" onChange={(e) => onRestoreFile(e.target.files?.[0])} />
          <div className="flex flex-wrap gap-3">
            <button className="btn-tint" onClick={() => downloadBackupJson().then(() => { setLastBackup(getLastBackupAt()); toast('Cadangan diunduh') })}>
              <Download size={20} /> Unduh Cadangan
            </button>
            <button className="btn-soft" onClick={() => fileRef.current?.click()}>
              <Upload size={20} /> Pulihkan dari Berkas
            </button>
          </div>
          <p className={`mt-4 rounded-xl px-4 py-2.5 text-base font-semibold ${lastBackup ? 'bg-primary-bg text-primary-text' : 'bg-warn-bg text-warn-text'}`}>
            {lastBackup
              ? `Cadangan terakhir: ${new Date(lastBackup).toLocaleString('id-ID', { dateStyle: 'medium', timeStyle: 'short' })}`
              : 'Belum pernah mencadangkan data di tablet ini.'}
          </p>
        </Section>

        <Section title="Ekspor Kehadiran (CSV)" hint="Daftar semua tamu, meja, jumlah undangan, total hadir, waktu hadir pertama, status walk-in, dan catatan. Dapat dibuka di Excel.">
          <button className="btn-tint" onClick={() => downloadAttendanceCsv().then(() => toast('Berkas CSV diunduh'))}>
            <FileSpreadsheet size={20} /> Unduh CSV Kehadiran
          </button>
        </Section>
      </div>

      <div className="grid grid-cols-2 gap-4">
        <Section title="Data Contoh" hint="Muat 25 tamu dan 5 meja contoh untuk mencoba aplikasi. Data yang ada akan diganti.">
          <div className="flex flex-wrap gap-3">
            <button className="btn-tint" onClick={() => setConfirmDemo(true)}>
              <Sparkles size={20} /> Muat Data Contoh Pernikahan
            </button>
            <button className="btn-danger" onClick={() => setConfirmReset(true)}>
              <RotateCcw size={20} /> Reset Semua Data
            </button>
          </div>
        </Section>

        <Section title="Mengganti Warna Tema">
          <div className="flex gap-3 text-base">
            <Palette className="mt-0.5 shrink-0 text-mute" size={22} />
            <p className="text-mute">
              Semua warna diatur lewat variabel di bagian atas berkas <code className="rounded bg-subtle px-1.5 py-0.5 font-semibold text-ink">src/index.css</code>. Ubah beberapa nilai di sana, lalu bangun ulang aplikasi. Contoh palet lain tersedia di komentar berkas tersebut.
            </p>
          </div>
        </Section>
      </div>

      <Section title="Kunci Layar Petugas" hint="Keluar dari sesi petugas aktif dan kembali ke layar PIN. Semua data tamu, kursi, dan kehadiran tetap tersimpan.">
        <button className="btn-soft" onClick={logoutStaff}>
          <Lock size={20} aria-hidden /> Kunci Layar / Keluar
        </button>
      </Section>

      {delCat && (
        <ConfirmDialog
          title="Hapus kategori?"
          confirmLabel="Ya, Hapus Kategori"
          message={`Kategori "${delCat}" dihapus dari daftar. Tamu yang memakainya menjadi tanpa kategori.`}
          onClose={() => setDelCat(null)}
          onConfirm={() => deleteCategory(delCat)}
        />
      )}
      {pendingRestore !== null && (
        <ConfirmDialog
          title="Pulihkan dari cadangan?"
          confirmLabel="Ya, Timpa Data Saya"
          message="Seluruh data saat ini (tamu, meja, dan kehadiran) akan DIGANTI dengan isi berkas cadangan. Tindakan ini tidak bisa dibatalkan."
          onClose={() => setPendingRestore(null)}
          onConfirm={async () => {
            try {
              await restoreFromJsonText(pendingRestore)
              toast('Data berhasil dipulihkan')
            } catch (e) {
              window.alert(e instanceof Error ? e.message : 'Gagal memulihkan data.')
            }
          }}
        />
      )}
      {confirmDemo && (
        <ConfirmDialog
          title="Muat data contoh?"
          confirmLabel="Ya, Muat Data Contoh"
          message="Seluruh tamu, meja, dan catatan kehadiran saat ini akan diganti dengan data contoh."
          onClose={() => setConfirmDemo(false)}
          onConfirm={async () => {
            await loadDemoData()
            toast('Data contoh dimuat')
          }}
        />
      )}
      {confirmReset && (
        <ConfirmDialog
          title="Reset semua data?"
          confirmLabel="Ya, Hapus Semuanya"
          message="Semua tamu, meja, dan catatan kehadiran akan dihapus permanen. Unduh cadangan dulu bila masih diperlukan."
          onClose={() => setConfirmReset(false)}
          onConfirm={async () => {
            await resetAllData()
            toast('Semua data direset')
          }}
        />
      )}
    </div>
  )
}
