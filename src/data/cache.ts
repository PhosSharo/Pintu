/**
 * Jembatan tipis antara lapisan data dan cache tampilan (TanStack Query).
 *
 * Tujuan:
 * 1. Tulisan yang sukses langsung **menambal** potret acara di cache sehingga
 *    layar berubah pada frame yang sama — tanpa menunggu jaringan.
 * 2. Permintaan muat ulang **digabung** (debounce) agar lima ketukan cepat tidak
 *    memicu lima pengambilan sepuluh tabel.
 * 3. Pembaca potret tersedia untuk menghitung pembalikan (rollback) optimistis.
 *
 * Modul ini tidak mengimpor React maupun TanStack Query secara langsung;
 * `main.tsx` mendaftarkan jembatannya sekali saat aplikasi mulai.
 */
import type { EventSnapshot } from './queries'

interface Bridge {
  read: () => EventSnapshot | undefined
  patch: (updater: (snapshot: EventSnapshot) => EventSnapshot) => void
  invalidate: () => void
  /**
   * Ambil potret segar dari server tanpa sisipan tambalan. Dipakai sebelum
   * menghitung pembalikan ketika cache tidak memuat potret acara.
   */
  ensureFresh?: () => Promise<void>
}
let bridge: Bridge | null = null

export function registerSnapshotBridge(next: Bridge): () => void {
  bridge = next
  return () => {
    if (bridge === next) bridge = null
  }
}

/** Potret terbaru yang diketahui cache (tanpa memicu permintaan jaringan). */
export function readSnapshot(): EventSnapshot | undefined {
  return bridge?.read()
}

/**
 * Tambal potret di cache sekarang juga. Semua layar yang memakai potret ini
 * ikut berubah pada render berikutnya (satu microtask), bukan setelah refetch.
 */
export function patchSnapshot(updater: (snapshot: EventSnapshot) => EventSnapshot): void {
  bridge?.patch(updater)
}

/** Minta muat ulang dari server, digabung dalam satu jendela singkat. */
export function requestResync(): void {
  bridge?.invalidate()
}

/** Pastikan potret tersedia sebelum tambalan optimistis dihitung. */
export async function ensureSnapshot(): Promise<EventSnapshot | undefined> {
  const current = readSnapshot()
  if (current) return current
  await bridge?.ensureFresh?.()
  return readSnapshot()
}
