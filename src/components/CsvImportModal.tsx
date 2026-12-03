import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, FileUp } from 'lucide-react'
import { importGuests, useGuests } from '../data/repository'
import { FIELD_LABEL, parseGuestCsv } from '../lib/csvImport'
import { nameKey } from '../lib/guests'
import { Modal, useToast } from './ui'

export default function CsvImportModal({ onClose }: { onClose: () => void }) {
  const guests = useGuests()
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)
  const [fileName, setFileName] = useState('')
  const [text, setText] = useState<string | null>(null)
  const [skipDup, setSkipDup] = useState(true)
  const [busy, setBusy] = useState(false)

  const parsed = useMemo(() => (text === null ? null : parseGuestCsv(text)), [text])

  const existing = useMemo(() => new Set(guests.map((g) => nameKey(g.name))), [guests])
  const analysis = useMemo(() => {
    if (!parsed) return null
    const seen = new Set<string>()
    const flags = parsed.rows.map((r) => {
      const k = nameKey(r.name)
      const dup = existing.has(k) || seen.has(k)
      seen.add(k)
      return dup
    })
    return { flags, dupCount: flags.filter(Boolean).length }
  }, [parsed, existing])

  const toImport = parsed && analysis ? parsed.rows.filter((_, i) => !(skipDup && analysis.flags[i])) : []
  const delimLabel = parsed ? (parsed.delimiter === ';' ? 'titik koma (;)' : parsed.delimiter === '\t' ? 'tab' : parsed.delimiter === ',' ? 'koma (,)' : parsed.delimiter) : ''

  const onFile = async (f: File | undefined) => {
    if (!f) return
    setFileName(f.name)
    setText(await f.text())
  }

  const confirm = async () => {
    setBusy(true)
    const res = await importGuests(toImport)
    toast(`${res.added} tamu diimpor${res.tablesCreated ? `, ${res.tablesCreated} meja baru dibuat` : ''}`)
    onClose()
  }

  return (
    <Modal title="Impor Tamu dari CSV" onClose={onClose} wide dismissOnBackdrop={false}>
      <div className="space-y-5">
        <p className="text-base text-mute">
          Pilih berkas CSV dari Excel atau Google Sheets. Pemisah koma atau titik koma dikenali otomatis. Kolom yang didukung: nama, gelar/sapaan, jumlah/pax/orang, kategori/grup, vip, catatan, meja.
        </p>
        <input ref={fileRef} type="file" accept=".csv,text/csv,text/plain" className="hidden" onChange={(e) => onFile(e.target.files?.[0])} />
        <button className="btn-tint" onClick={() => fileRef.current?.click()}>
          <FileUp size={20} /> {fileName ? 'Pilih Berkas Lain' : 'Pilih Berkas CSV'}
        </button>
        {fileName && <span className="ml-3 text-base font-semibold">{fileName}</span>}

        {parsed && analysis && (
          <>
            {!parsed.mapping.name ? (
              <div className="flex gap-3 rounded-xl bg-warn-bg p-4 text-warn-text" role="alert">
                <AlertTriangle className="shrink-0" size={22} />
                <p className="text-base">Kolom nama tidak ditemukan. Pastikan baris pertama berisi judul kolom, misalnya "Nama". Kolom terbaca: {parsed.headers.join(', ') || 'tidak ada'}.</p>
              </div>
            ) : (
              <>
                <div className="rounded-xl bg-subtle p-4 text-base">
                  <p>
                    <span className="font-semibold">{parsed.rows.length} tamu</span> terbaca, pemisah {delimLabel}
                    {parsed.skipped > 0 && `, ${parsed.skipped} baris tanpa nama dilewati`}.
                  </p>
                  <p className="mt-1 text-mute">
                    Kolom dikenali:{' '}
                    {(Object.keys(parsed.mapping) as (keyof typeof parsed.mapping)[]).map((f) => `${FIELD_LABEL[f]} (${parsed.mapping[f]})`).join(', ')}.
                  </p>
                  {parsed.rows.some((r) => r.tableName) && <p className="mt-1 text-mute">Meja yang belum ada akan dibuat otomatis dengan kapasitas 10.</p>}
                </div>

                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-left text-base">
                    <caption className="sr-only">Pratinjau 5 baris pertama</caption>
                    <thead className="bg-subtle text-sm">
                      <tr>
                        {['Gelar', 'Nama', 'Orang', 'Kategori', 'VIP', 'Meja', 'Catatan', 'Status'].map((h) => (
                          <th key={h} className="px-3 py-2 font-semibold">{h}</th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {parsed.rows.slice(0, 5).map((r, i) => (
                        <tr key={i} className="border-t border-line">
                          <td className="px-3 py-2.5">{r.title ?? ''}</td>
                          <td className="px-3 py-2.5 font-semibold">{r.name}</td>
                          <td className="px-3 py-2.5">{r.peopleInvited}</td>
                          <td className="px-3 py-2.5">{r.category ?? ''}</td>
                          <td className="px-3 py-2.5">{r.isVip ? 'Ya' : 'Tidak'}</td>
                          <td className="px-3 py-2.5">{r.tableName ?? ''}</td>
                          <td className="max-w-[160px] truncate px-3 py-2.5">{r.note}</td>
                          <td className="px-3 py-2.5">
                            {analysis.flags[i] ? <span className="pill bg-warn-bg text-warn-text">Duplikat</span> : <span className="pill bg-primary-bg text-primary-text">Baru</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {parsed.rows.length > 5 && <p className="text-sm text-mute">Menampilkan 5 dari {parsed.rows.length} baris.</p>}

                {analysis.dupCount > 0 && (
                  <label className="flex min-h-[56px] cursor-pointer items-center gap-3 rounded-xl bg-warn-bg px-4 py-3 text-warn-text">
                    <input type="checkbox" className="h-6 w-6 accent-[var(--accent-primary-solid)]" checked={skipDup} onChange={(e) => setSkipDup(e.target.checked)} />
                    <span className="text-base">
                      <span className="font-semibold">{analysis.dupCount} nama duplikat</span> (sudah ada atau muncul dua kali). Lewati saat impor.
                    </span>
                  </label>
                )}
              </>
            )}
          </>
        )}

        <div className="flex justify-end gap-3 border-t border-line pt-4">
          <button className="btn-soft" onClick={onClose}>Batal</button>
          <button className="btn-primary" disabled={busy || !toImport.length || !parsed?.mapping.name} onClick={confirm}>
            Impor {toImport.length} Tamu
          </button>
        </div>
      </div>
    </Modal>
  )
}
