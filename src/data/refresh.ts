/**
 * Penanda "data acara berubah" untuk memperbarui cache tampilan.
 *
 * Realtime menangani perubahan yang datang dari perangkat LAIN. Untuk tulisan
 * yang dibuat perangkat ini sendiri, cache disegarkan langsung di sini supaya
 * layar tidak menunggu siaran jaringan sebelum menampilkan hasilnya.
 *
 * Modul ini sengaja tidak mengimpor TanStack Query agar lapisan data tetap
 * bebas dari detail UI: `main.tsx` mendaftarkan penyegar sekali saat mulai.
 */

type Refresher = () => Promise<void> | void

const refreshers = new Set<Refresher>()

/** Didaftarkan oleh titik masuk aplikasi; mengembalikan fungsi pelepas. */
export function registerDataRefresher(refresher: Refresher): () => void {
  refreshers.add(refresher)
  return () => refreshers.delete(refresher)
}

/** Panggil setelah tulisan berhasil agar seluruh tampilan acara ikut segar. */
export function refreshEventData(): void {
  for (const refresher of refreshers) {
    void refresher()
  }
}
