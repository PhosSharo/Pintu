import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, FileUp } from 'lucide-react'
import { importGuests, useGuests } from '../data/repository'
import { FIELD_LABEL, parseGuestCsv } from '../lib/csvImport'
import { nameKey } from '../lib/guests'
import { Modal } from './ui'

/**
 * Panel Impor CSV Inline (bukan popup modal, menggulir mandiri di samping daftar tamu).
 */
export default function CsvImportModal({
  onClose,
  onImported,
}: {
  onClose: () => void
  onImported?: (message: string) => void
}) {
  const guests = useGuests()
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
  const delimLabel = parsed
    ? parsed.delimiter === ';'
      ? 'titik koma (;)'
      : parsed.delimiter === '\t'
        ? 'tab'
        : parsed.delimiter === ','
          ? 'koma (,)'
          : parsed.delimiter
    : ''

  const onFile = async (f: File | undefined) => {
    if (!f) return
    setFileName(f.name)
    setText(await f.text())
  }

  const confirm = async () => {
    setBusy(true)
    const res = await importGuests(toImport)
    onImported?.(`${res.added} tamu diimpor${res.tablesCreated ? `, ${res.tablesCreated} meja baru dibuat` : ''}`)
    onClose()
  }

  return (
    <Modal wide dismissOnBackdrop={false} title="Impor Tamu dari CSV" onClose={onClose}>
      <div className="space-y-4">
        <p className="text-sm text-mute">
          Pilih berkas CSV dari Excel atau Google Sheets. Kolom yang didukung: nama, gelar/sapaan, jumlah/pax/orang, kategori/grup, vip, catatan, meja.
        </p>
        <input
          ref={fileRef}
          type="file"
          accept=".csv,text/csv,text/plain"
          className="hidden"
          onChange={(e) => onFile(e.target.files?.[0])}
        />
        <div className="flex flex-wrap items-center gap-3">
          <button type="button" className="btn-tint !min-h-[44px]" onClick={() => fileRef.current?.click()}>
            <FileUp size={18} /> {fileName ? 'Pilih Berkas Lain' : 'Pilih Berkas CSV'}
          </button>
          {fileName && <span className="truncate text-sm font-semibold text-ink">{fileName}</span>}
        </div>

        {parsed && analysis && (
          <>
            {!parsed.mapping.name ? (
              <div className="flex gap-3 rounded-xl bg-warn-bg p-4 text-warn-text" role="alert">
                <AlertTriangle className="shrink-0" size={20} />
                <p className="text-sm">
                  Kolom nama tidak ditemukan. Pastikan baris pertama berisi judul kolom seperti &ldquo;Nama&rdquo;. Kolom terbaca:{' '}
                  {parsed.headers.join(', ') || 'tidak ada'}.
                </p>
              </div>
            ) : (
              <>
                <div className="rounded-xl bg-subtle p-3.5 text-sm">
                  <p>
                    <span className="font-semibold">{parsed.rows.length} tamu</span> terbaca, pemisah {delimLabel}
                    {parsed.skipped > 0 && `, ${parsed.skipped} baris tanpa nama dilewati`}.
                  </p>
                  <p className="mt-1 text-xs text-mute">
                    Kolom dikenali:{' '}
                    {(Object.keys(parsed.mapping) as (keyof typeof parsed.mapping)[])
                      .map((f) => `${FIELD_LABEL[f]} (${parsed.mapping[f]})`)
                      .join(', ')}
                    .
                  </p>
                </div>

                <div className="overflow-x-auto rounded-xl border border-line">
                  <table className="w-full text-left text-xs">
                    <caption className="sr-only">Pratinjau 5 baris pertama</caption>
                    <thead className="bg-subtle">
                      <tr>
                        {['Nama', 'Orang', 'VIP', 'Meja', 'Status'].map((h) => (
                          <th key={h} className="px-2.5 py-2 font-semibold">
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {parsed.rows.slice(0, 5).map((r, i) => (
                        <tr key={i} className="border-t border-line">
                          <td className="px-2.5 py-2 font-semibold">
                            {r.title ? `${r.title} ` : ''}
                            {r.name}
                          </td>
                          <td className="px-2.5 py-2 tabular-nums">{r.peopleInvited}</td>
                          <td className="px-2.5 py-2">{r.isVip ? 'Ya' : '-'}</td>
                          <td className="px-2.5 py-2">{r.tableName ?? '-'}</td>
                          <td className="px-2.5 py-2">
                            {analysis.flags[i] ? (
                              <span className="pill bg-warn-bg text-warn-text">Duplikat</span>
                            ) : (
                              <span className="pill bg-primary-bg text-primary-text">Baru</span>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                {analysis.dupCount > 0 && (
                  <label className="flex min-h-[48px] cursor-pointer items-center gap-3 rounded-xl bg-warn-bg px-3.5 py-2.5 text-warn-text">
                    <input
                      type="checkbox"
                      className="h-5 w-5 accent-[var(--accent-primary-solid)]"
                      checked={skipDup}
                      onChange={(e) => setSkipDup(e.target.checked)}
                    />
                    <span className="text-xs font-medium">
                      <span className="font-bold">{analysis.dupCount} nama duplikat</span>. Lewati saat impor.
                    </span>
                  </label>
                )}
              </>
            )}
          </>
        )}

        <div className="flex justify-end gap-2.5 border-t border-line pt-4">
          <button type="button" className="btn-soft !min-h-[42px] text-sm" onClick={onClose}>
            Batal
          </button>
          <button
            type="button"
            className="btn-primary !min-h-[42px] text-sm"
            disabled={busy || !toImport.length || !parsed?.mapping.name}
            onClick={confirm}
          >
            Impor {toImport.length} Tamu
          </button>
        </div>
      </div>
    </Modal>
  )
}
