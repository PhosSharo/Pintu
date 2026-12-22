/**
 * Pembaca kode QR di balik antarmuka tipis.
 *
 * Urutan sumber kode pada layar Pemindai:
 *   1. Pembaca papan ketik (keyboard-wedge) Bluetooth — bekerja di semua peramban.
 *   2. Adapter kamera native bila tersedia (mis. @capacitor-mlkit/barcode-scanning).
 *   3. Kamera peramban (BarcodeDetector) bila perangkat mendukungnya.
 *
 * Dengan begitu layar Pemindai tidak perlu mengetahui teknologi pemindainya.
 */

export type ScannerSource = 'keyboard' | 'camera'

export interface ScanListener {
  (value: string, source: ScannerSource): void
}

let cameraSubscription: { stop: () => void } | null = null

export const scanner = {
  /** Apakah pemindai kamera peramban tersedia. */
  hasCameraScanner(): boolean {
    return typeof window !== 'undefined' && 'BarcodeDetector' in window
  },

  /** Mendengarkan kode yang dikirim perangkat papan ketik (keyboard-wedge). */
  watchKeyboard(listener: ScanListener, target: EventTarget = window): () => void {
    let buffer = ''
    let lastKeyAt = 0

    const onKey = (event: Event) => {
      const e = event as KeyboardEvent
      const el = e.target as HTMLElement | null
      // Abaikan pengetikan pada kolom masukan biasa.
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) {
        return
      }
      const now = Date.now()
      if (now - lastKeyAt > 120) buffer = ''
      lastKeyAt = now

      if (e.key === 'Enter') {
        const value = buffer.trim()
        buffer = ''
        if (value) listener(value, 'keyboard')
        return
      }
      if (e.key.length === 1) buffer += e.key
    }

    target.addEventListener('keydown', onKey)
    return () => target.removeEventListener('keydown', onKey)
  },

  /** Judul human-readable untuk kode QR undangan: hanya dipakai untuk pencarian. */
  normalizeScanValue(raw: string): string {
    let value = raw.trim()
    if (/^PNT:/i.test(value)) return value.replace(/\s+/g, ' ')
    try {
      const url = new URL(value)
      const invitePath = url.pathname.replace(/\/+$/, '').match(/^\/i\/([^/]+)$/i)
      if (invitePath) {
        try {
          return decodeURIComponent(invitePath[1])
        } catch {
          return invitePath[1]
        }
      }
      const guest = url.searchParams.get('tamu') ?? url.searchParams.get('guest')
      if (guest) value = guest
    } catch {
      /* bukan URL, gunakan apa adanya */
    }
    return value.replace(/\s+/g, ' ')
  },

  /** Hentikan pemindaian kamera aktif (bila ada). */
  stopCamera(): void {
    cameraSubscription?.stop()
    cameraSubscription = null
  },

  /**
   * Kaitkan pemindai kamera native Capacitor di kemudian hari:
   *   await scanner.attachNativeScanner(MlkitScanner)
   */
  attachNativeScanner(native: {
    start: (cb: (value: string) => void) => Promise<{ stop: () => void }>
  }): Promise<void> {
    return native
      .start((value) => {
        const clean = value.trim()
        if (clean) window.dispatchEvent(new CustomEvent('pintu:scan', { detail: clean }))
      })
      .then((handle) => {
        cameraSubscription = handle
      })
  },
}
