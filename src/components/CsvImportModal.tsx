import { useMemo, useRef, useState } from 'react'
import { AlertTriangle, Download, FileUp } from 'lucide-react'
import { useEventSnapshot, useGuests } from '../data/repository'
import { importGuests } from '../data/csv'
import { parseGuestCsv, parseGuestSheet, type ParsedCsv } from '../lib/csvImport'
import { nameKey } from '../lib/guests'
import { Modal, useToast } from './ui'

/**
 * Impor daftar tamu dari berkas CSV atau Excel. Pratinjau menampilkan kolom yang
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
  /** Mode impor saat acara sudah punya tamu: tambahkan atau ganti seluruhnya. */
  const [mode, setMode] = useState<'append' | 'replace'>('append')
  /**
   * Buang baris kembar dari berkas impor. Bawaan mati: dua tamu bisa benar-benar
   * bernama sama (mis. dua "Ibu Siti"), jadi membuangnya diam-diam berisiko.
   */
  const [dropDuplicates, setDropDuplicates] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)

  const existingCount = guests.length
  const hasExisting = existingCount > 0
  const replacing = hasExisting && mode === 'replace'

  const existingKeys = useMemo(() => new Set(guests.map((g) => nameKey(g.name))), [guests])
  const duplicateCount = useMemo(
    () => (parsed ? parsed.rows.filter((r) => existingKeys.has(nameKey(r.name))).length : 0),
    [parsed, existingKeys],
  )
  /** Baris dalam berkas yang namanya sama dengan baris lain di berkas yang sama. */
  const fileDuplicateCount = useMemo(() => {
    if (!parsed) return 0
    const seen = new Set<string>()
    let dupes = 0
    for (const r of parsed.rows) {
      const key = nameKey(r.name)
      if (seen.has(key)) dupes++
      else seen.add(key)
    }
    return dupes
  }, [parsed])
  const rowsToImport = useMemo(() => {
    if (!parsed) return []
    if (!dropDuplicates) return parsed.rows
    const seen = new Set<string>()
    return parsed.rows.filter((r) => {
      const key = nameKey(r.name)
      if (seen.has(key)) return false
      seen.add(key)
      return true
    })
  }, [parsed, dropDuplicates])

  const readFile = async (file?: File) => {
    if (!file) return
    setError(null)
    setFileName(file.name)
    setDropDuplicates(false)
    if (/\.xlsx$/i.test(file.name)) {
      try {
        // Dimuat saat dibutuhkan saja agar bundel awal tetap ringan.
        const { readSheet } = await import('read-excel-file/browser')
        // Lembar pertama: pada template resmi ini adalah "Daftar Tamu".
        const sheet = await readSheet(file)
        setParsed(parseGuestSheet(sheet))
      } catch {
        setParsed(null)
        setError('Berkas Excel tidak dapat dibaca. Pastikan berkas berformat .xlsx dan tidak diproteksi.')
      }
      return
    }
    const text = await file.text()
    try {
      setParsed(parseGuestCsv(text))
    } catch {
      setError('Berkas tidak dapat dibaca sebagai CSV.')
    }
  }

  /** Unduh template resmi agar klien memakai nama kolom yang dikenali. */
  const downloadTemplate = async () => {
    try {
      const res = await fetch('/template-tamu.xlsx')
      if (!res.ok) throw new Error(String(res.status))
      const blob = await res.blob()
      const url = URL.createObjectURL(blob)
      const a = document.createElement('a')
      a.href = url
      a.download = 'Template-Daftar-Tamu.xlsx'
      document.body.appendChild(a)
      a.click()
      a.remove()
      URL.revokeObjectURL(url)
    } catch {
      setError('Template gagal diunduh. Periksa koneksi lalu coba lagi.')
    }
  }

  const runImport = async () => {
    if (!parsed || !snapshot || busy) return
    setBusy(true)
    setError(null)
    const res = await importGuests(snapshot.event.id, snapshot, rowsToImport, {
      replaceExisting: replacing,
    })
    setBusy(false)
    const extras = res.categoriesCreated > 0 ? `${res.categoriesCreated} kategori baru` : ''
    const message = replacing
      ? `${existingCount} tamu lama diganti · ${res.added} tamu diimpor${extras ? ` (${extras})` : ''}`
      : `${res.added} tamu diimpor${extras ? ` (${extras})` : ''}`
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
          accept=".xlsx,.csv,text/csv"
          className="hidden"
          onChange={(e) => {
            const file = e.target.files?.[0]
            e.target.value = ''
            void readFile(file)
          }}
        />

        <div className="rounded-2xl border border-dashed border-line bg-subtle/60 px-5 py-6 text-center">
          <FileUp size={30} className="mx-auto text-primary-text" aria-hidden />
          <p className="mt-2 text-base font-semibold text-ink">
            {fileName ?? 'Pilih berkas Excel atau CSV berisi daftar tamu'}
          </p>
          <p className="mt-1 text-xs text-mute">
            Kolom yang dikenali: Nama, Gelar, Jumlah Orang, Kategori, Tipe, Catatan. Berkas .csv boleh memakai
            pemisah koma atau titik koma.
          </p>
          <div className="mt-3 flex flex-wrap items-center justify-center gap-2">
            <button type="button" className="btn-soft" onClick={() => fileRef.current?.click()}>
              <FileUp size={18} aria-hidden /> Pilih Berkas
            </button>
            <button type="button" className="btn-tint" onClick={() => void downloadTemplate()}>
              <Download size={18} aria-hidden /> Unduh Template
            </button>
          </div>
        </div>

        {parsed && (
          <div className="space-y-3">
            {/* Hanya penanda masalah; daftar kolom yang dikenali tidak ditampilkan. */}
            {Object.keys(parsed.mapping).length === 0 && (
              <p className="text-xs font-semibold text-warn-text">
                Tidak ada kolom yang dikenali. Pastikan ada kolom &ldquo;Nama&rdquo;.
              </p>
            )}

            <div className="flex flex-wrap gap-3 text-sm">
              <span className="rounded-xl bg-surface px-3 py-1.5 font-semibold text-ink ring-1 ring-line">
                {rowsToImport.length} dari {parsed.rows.length} baris akan diimpor
              </span>
              {parsed.skipped > 0 && (
                <span className="rounded-xl bg-warn-bg px-3 py-1.5 font-semibold text-warn-text">
                  {parsed.skipped} baris tanpa nama dilewati
                </span>
              )}
              {duplicateCount > 0 && !replacing && (
                <span className="inline-flex items-center gap-1.5 rounded-xl bg-warn-bg px-3 py-1.5 font-semibold text-warn-text">
                  <AlertTriangle size={14} aria-hidden /> {duplicateCount} nama sudah ada di daftar
                  {dropDuplicates ? ' — akan dibuang' : ' — tetap akan ditambahkan'}
                </span>
              )}
              {fileDuplicateCount > 0 && (
                <span className="inline-flex items-center gap-1.5 rounded-xl bg-warn-bg px-3 py-1.5 font-semibold text-warn-text">
                  <AlertTriangle size={14} aria-hidden /> {fileDuplicateCount} nama kembar di dalam berkas
                  {dropDuplicates ? ' — akan dibuang' : ' — tetap akan ditambahkan'}
                </span>
              )}
            </div>

            {(duplicateCount > 0 || fileDuplicateCount > 0) && !replacing && (
              <label className="flex items-start gap-2 text-sm text-ink">
                <input
                  type="checkbox"
                  checked={dropDuplicates}
                  onChange={(e) => setDropDuplicates(e.target.checked)}
                  className="mt-0.5 h-4 w-4 accent-primary-solid"
                />
                <span>
                  Lewati baris dengan nama yang sudah ada
                  <span className="block text-xs text-mute">
                    Nama dibandingkan tanpa gelar dan tanpa peka huruf besar/kecil. Biarkan mati bila memang ada dua
                    tamu berbeda dengan nama sama — keduanya akan tetap diimpor.
                  </span>
                </span>
              </label>
            )}

            {hasExisting && (
              <fieldset className="rounded-xl border border-line bg-subtle/50 p-3">
                <legend className="px-1 text-xs font-bold uppercase tracking-wide text-mute">
                  Cara memasukkan data
                </legend>
                <div className="mt-1 space-y-1.5">
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 text-sm text-ink hover:bg-surface">
                    <input
                      type="radio"
                      name="import-mode"
                      className="mt-0.5 h-4 w-4 accent-primary-solid"
                      checked={mode === 'append'}
                      onChange={() => setMode('append')}
                    />
                    <span>
                      <span className="font-semibold">Tambahkan ke daftar yang ada</span>
                      <span className="block text-xs text-mute">
                        {existingCount} tamu lama tetap tersimpan dan daftar baru ditambahkan di bawahnya.
                      </span>
                    </span>
                  </label>
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-lg px-2 py-1.5 text-sm text-ink hover:bg-surface">
                    <input
                      type="radio"
                      name="import-mode"
                      className="mt-0.5 h-4 w-4 accent-warn-text"
                      checked={mode === 'replace'}
                      onChange={() => setMode('replace')}
                    />
                    <span>
                      <span className="font-semibold">Ganti semua tamu yang ada</span>
                      <span className="block text-xs text-mute">
                        Daftar lama dihapus lebih dulu, lalu diganti isi berkas ini.
                      </span>
                    </span>
                  </label>
                </div>
              </fieldset>
            )}

            {replacing && (
              <div
                role="alert"
                className="flex items-start gap-2.5 rounded-xl border border-warn-text/30 bg-warn-bg px-3.5 py-3 text-sm text-warn-text"
              >
                <AlertTriangle size={18} className="mt-0.5 shrink-0" aria-hidden />
                <span>
                  <strong>{existingCount} tamu</strong> yang ada beserta status kehadiran dan penempatan kursinya
                  akan dihapus permanen. Tindakan ini tidak dapat dibatalkan.
                </span>
              </div>
            )}

            <p className="rounded-xl bg-subtle/60 px-3.5 py-2.5 text-xs text-mute">
              Pembagian meja tidak diambil dari berkas — meja dan kursi ditata di Denah setelah tamu masuk.
              {parsed.rows.some((r) => r.tableName) ? ' Kolom Meja pada berkas ini akan diabaikan.' : ''}
            </p>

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
                  {rowsToImport.slice(0, 50).map((r, i) => {
                    // Tandai nama kembar supaya baris yang mirip tetap bisa dibedakan.
                    const dupInFile = rowsToImport.findIndex((x) => nameKey(x.name) === nameKey(r.name)) !== i
                    const dupExisting = existingKeys.has(nameKey(r.name))
                    return (
                      <tr key={`${r.name}-${i}`} className="border-t border-line/70">
                        <td className="px-3 py-1.5 font-semibold">
                          {r.title ? <span className="text-mute">{r.title} </span> : null}
                          {r.name}
                          {dupInFile && <span className="ml-1.5 text-[10px] font-bold text-warn-text">KEMBAR</span>}
                          {dupExisting && !replacing && (
                            <span className="ml-1.5 text-[10px] font-bold text-warn-text">SUDAH ADA</span>
                          )}
                        </td>
                        <td className="px-3 py-1.5 tabular-nums">{r.peopleInvited}</td>
                        <td className="px-3 py-1.5">{r.category ?? '—'}</td>
                        <td className="px-3 py-1.5 text-mute">
                          {r.tableName ? `${r.tableName} · diabaikan` : '—'}
                        </td>
                        <td className="max-w-[14rem] truncate px-3 py-1.5 text-mute">{r.note || '—'}</td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
            {rowsToImport.length > 50 && (
              <p className="text-xs text-mute">Menampilkan 50 baris pertama dari {rowsToImport.length}.</p>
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
            className={
              replacing
                ? 'btn !min-h-[42px] !px-5 text-sm bg-[#B4472F] font-semibold text-white hover:brightness-95 disabled:opacity-50'
                : 'btn-primary !min-h-[42px] !px-5 text-sm'
            }
            disabled={rowsToImport.length === 0 || busy}
            onClick={() => void runImport()}
          >
            <FileUp size={16} aria-hidden />{' '}
            {busy
              ? 'Mengimpor…'
              : replacing
                ? `Ganti & Impor ${rowsToImport.length} Tamu`
                : hasExisting
                  ? `Tambahkan ${rowsToImport.length} Tamu`
                  : `Impor ${rowsToImport.length} Tamu`}
          </button>
        </div>
      </div>
    </Modal>
  )
}
