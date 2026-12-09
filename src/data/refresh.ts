/**
 * Penjaga kebenaran akhir untuk potret acara.
 *
 * Lapisan kecepatan (yang membuat layar berubah pada frame yang sama):
 * - `cache.ts` + `optimistic.ts` menambal potret seketika setelah tulisan
 *   perangkat ini sendiri.
 * - `realtime.ts` + `realtime-patch.ts` menambal baris dari perangkat lain.
 *
 * Lapisan kebenaran (berkas ini):
 * - Siaran Realtime bisa terlewat (koneksi tenda, tab tidur). Karena itu setiap
 *   tulisan menandai potret "perlu direkonsiliasi", lalu satu muat ulang
 *   digabung dan dijadwalkan setelah aktivitas mereda — bukan sepuluh muat
 *   ulang per ketukan seperti sebelumnya.
 * - Muat ulang segera hanya untuk peristiwa nyata: tersambung kembali,
 *   membuka acara, atau perubahan skema yang tidak bisa ditambal per baris
 *   (mis. undangan massal).
 *
 * Modul ini sengaja tidak mengimpor TanStack Query: `main.tsx` mendaftarkan
 * jembatannya sekali saat aplikasi mulai.
 */

type Refresher = () => Promise<void> | void

const refreshers = new Set<Refresher>()

/** Didaftarkan oleh titik masuk aplikasi; mengembalikan fungsi pelepas. */
export function registerDataRefresher(refresher: Refresher): () => void {
  refreshers.add(refresher)
  return () => refreshers.delete(refresher)
}

/** Jeda tenang sebelum rekonsiliasi. Satu kali per ledakan ketukan. */
const RECONCILE_DELAY_MS = 2000

let timer: ReturnType<typeof setTimeout> | null = null
let running = false
let rerun = false

async function flush(): Promise<void> {
  timer = null
  if (running) {
    rerun = true
    return
  }
  running = true
  try {
    for (const refresher of refreshers) {
      await refresher()
    }
  } finally {
    running = false
    if (rerun) {
      rerun = false
      scheduleReconcile()
    }
  }
}

function scheduleReconcile(): void {
  if (timer) clearTimeout(timer)
  timer = setTimeout(() => {
    void flush()
  }, RECONCILE_DELAY_MS)
}

/**
 * Tandai potret perlu direkonsiliasi. Dipanggil setelah tulisan berhasil;
 * jadwalnya menjauh setiap kali ada tulisan baru sehingga antrean check-in
 * cepat tidak pernah memicu muat ulang di tengah jalan.
 */
export function requestResync(): void {
  scheduleReconcile()
}

/** Segarkan segera tanpa menunggu (mis. setelah tersambung kembali). */
export function refreshEventData(): void {
  if (timer) {
    clearTimeout(timer)
    timer = null
  }
  void flush()
}

/** Segarkan segera, tetapi tanpa memblokir pemanggil. */
export function refreshEventDataSoon(): void {
  setTimeout(() => refreshEventData(), 0)
}
