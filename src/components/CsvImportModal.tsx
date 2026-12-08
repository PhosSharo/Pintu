import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, FileUp } from 'lucide-react'
import { useEventSnapshot, useGuests } from '../data/repository'
import { importGuests } from '../data/csv'
import { FIELD_LABEL, parseGuestCsv, type ParsedCsv } from '../lib/csvImport'
import { fullName, nameKey } from '../lib/guests'
import { Modal, useToast } from './ui'

/**
 * Impor daftar tamu dari berkas CSV/Excel. Pratinjau menampilkan kolom yang
 * dikenali, nama ganda, dan jumlah baris yang akan dibuat sebelum disimpan.
 */
export default function CsvImportModal({
  onClose,
  onImported,
}: {
  onClose: () => void
  onImported?: (message: string) => void
}) {
  const { snapshot } = useEventSnapshot()
  const guests = useGuests()
  const toast = useToast()
  const fileRef = useRef<HTMLInputElement>(null)

  const [parsed, setParsed] = useState<ParsedCsv | null>(null)
  const [fileName, setFileName] = useState<string | null>(null)
  const [createTables, setCreateTables] = useState(true)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const existingKeys = useMemo(() => new Set(guests.map((g) => nameKey(g.name))), [guests])
  const duplicateCount = useMemo(
    () => (parsed ? parsed.rows.filter((r) => existingKeys.has(nameKey(r.name))).length : 0),
    [parsed, existingKeys],
  )

  const readFile = async (file?: File) => {
    if (!file) return
    setError(null)
    setFileName(file.name)
    const text = await file.text()
    try {
      setParsed(parseGuestCsv(text))
    } catch {
      setError('Berkas tidak dapat dibaca sebagai CSV.')
    }
  }

  const runImport = async () => {
    if (!parsed || !snapshot || busy) return
    setBusy(true)
    setError(null)
    const res = await importGuests(snapshot.event.id, snapshot, parsed.rows, { createMissingTables: createTables })
    setBusy(false)
    const extras = [res.tablesCreated > 0 ? `${res.tablesCreated} meja baru` : '', res.categoriesCreated > 0 ? `${res.categoriesCreated} kategori baru` : '']
      .filter(Boolean)
      .join(', ')
    const message = `${res.added} tamu diimpor${extras ? ` (${extras})` : ''}`
    if (onImported) onImported(message)
    else toast(message)
    if (res.errors.length > 0) setError(`${res.errors.length} baris gagal: ${res.errors.slice(0, 2).join('; ')}`)
    else onClose()
  }

  return (
    <Modal title="Impor Tamu dari Berkas" onClose={onClose} wide>
      <div className="space-y-4">
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv,.txt"
          className="hidden"
          onChange={(e) => void readFile(e.target.files?.[0])}
        />

        <div className="rounded-2xl border border-dashed border-line bg-subtle/60 px-5 py-6 text-center">
          <FileUp size={30} className="mx-auto text-primary-text" aria-hidden />
          <p className="mt-2 text-base font-semibold text-ink">
            {fileName ?? 'Pilih berkas CSV berisi daftar tamu'}
          </p>
          <p className="mt-1 text-xs text-mute">
            Kolom yang dikenali: Nama, Gelar, Jumlah, Kategori, Catatan, Meja. Pemisah koma atau titik koma.
          </p>
          <button type="button" className="btn-soft mt-3" onClick={() => fileRef.current?.click()}>
            <FileUp size={18} aria-hidden /> Pilih Berkas
          </button>
        </div>

        {parsed && (
          <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-2 text-xs font-semibold text-ink">
              {Object.entries(parsed.mapping).map(([field, header]) => (
                <span key={field} className="rounded-full bg-primary-bg px-2.5 py-1 text-primary-text">
                  {FIELD_LABEL[field as keyof typeof FIELD_LABEL]}: {header}
                </span>
              ))}
              {Object.keys(parsed.mapping).length === 0 && (
                <span className="text-warn-text">Tidak ada kolom yang dikenali. Pastikan ada kolom &ldquo;Nama&rdquo;.</span>
              )}
            </div>

            <div className="flex flex-wrap gap-3 text-sm">
              <span className="rounded-xl bg-surface px-3 py-1.5 font-semibold text-ink ring-1 ring-line">
                {parsed.rows.length} baris siap diimpor
              </span>
              {parsed.skipped > 0 && (
                <span className="rounded-xl bg-warn-bg px-3 py-1.5 font-semibold text-warn-text">
                  {parsed.skipped} baris tanpa nama dilewati
                </span>
              )}
              {duplicateCount > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-xl bg-warn-bg px-3 py-1.5 font-semibold text-warn-text">
                  <AlertTriangle size={14} aria-hidden /> {duplicateCount} nama mirip yang sudah terdaftar
                </span>
              )}
            </div>

            <label className="flex items-center gap-2 text-sm text-ink">
              <input
                type="checkbox"
                checked={createTables}
                onChange={(e) => setCreateTables(e.target.checked)}
                className="h-4 w-4 accent-primary-solid"
              />
              Buat meja otomatis untuk nama meja yang belum ada
            </label>

            <div className="max-h-56 overflow-y-auto rounded-xl border border-line">
              <table className="w-full border-collapse text-left text-xs">
                <thead className="sticky top-0 bg-subtle text-ink">
                  <tr>
                    <th className="px-3 py-2 font-bold">Nama</th>
                    <th className="px-3 py-2 font-bold">Jumlah</th>
                    <th className="px-3 py-2 font-bold">Kategori</th>
                    <th className="px-3 py-2 font-bold">Meja</th>
                    <th className="px-3 py-2 font-bold">Catatan</th>
                  </tr>
                </thead>
                <tbody>
                  {parsed.rows.slice(0, 50).map((r, i) => (
                    <tr key={`${r.name}-${i}`} className="border-t border-line/70">
                      <td className="px-3 py-1.5 font-semibold">
                        {[r.title, fullName({ title: null, name: r.name })].filter(Boolean).join(' ')}
                      </td>
                      <td className="px-3 py-1.5 tabular-nums">{r.peopleInvited}</td>
                      <td className="px-3 py-1.5">{r.category ?? '—'}</td>
                      <td className="px-3 py-1.5">{r.tableName ?? '—'}</td>
                      <td className="max-w-[14rem] truncate px-3 py-1.5 text-mute">{r.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {parsed.rows.length > 50 && (
              <p className="text-xs text-mute">Menampilkan 50 baris pertama dari {parsed.rows.length}.</p>
            )}
          </div>
        )}

        {error && (
          <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2 text-sm font-semibold text-warn-text">
            {error}
          </p>
        )}

        <div className="flex flex-wrap justify-end gap-2 border-t border-line pt-3.5">
          <button type="button" className="btn-soft !min-h-[42px] !px-4 text-sm" onClick={onClose}>
            Tutup
          </button>
          <button
            type="button"
            className="btn-primary !min-h-[42px] !px-5 text-sm"
            disabled={!parsed || parsed.rows.length === 0 || busy}
            onClick={() => void runImport()}
          >
            <FileUp size={16} aria-hidden /> {busy ? 'Mengimpor…' : `Impor ${parsed?.rows.length ?? 0} Tamu`}
          </button>
        </div>
      </div>
    </Modal>
  )
}
