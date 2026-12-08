/**
 * Penyimpanan kunci-nilai kecil di balik antarmuka tipis.
 *
 * Isi yang disimpan di sini HANYA metadata non-rahasia (mis. pasangan tablet
 * ke acara). Sesi autentikasi tetap ditangani Supabase Auth agar token tetap
 * dapat disegarkan secara aman.
 *
 * Saat dibungkus Capacitor, adapter ini cukup diganti ke `@capacitor/preferences`
 * lewat `attachNativeAdapter` tanpa menyentuh layar mana pun.
 */

export interface KeyValueStorage {
  get(key: string): Promise<string | null>
  set(key: string, value: string): Promise<void>
  remove(key: string): Promise<void>
}

const webStorage: KeyValueStorage = {
  async get(key) {
    try {
      return localStorage.getItem(key)
    } catch {
      return null
    }
  },
  async set(key, value) {
    try {
      localStorage.setItem(key, value)
    } catch {
      /* mode privat dapat memblokir localStorage */
    }
  },
  async remove(key) {
    try {
      localStorage.removeItem(key)
    } catch {
      /* abaikan */
    }
  },
}

let adapter: KeyValueStorage = webStorage

export const storage = {
  get adapter(): KeyValueStorage {
    return adapter
  },

  /** Ganti ke adapter native (mis. @capacitor/preferences) saat berjalan di Capacitor. */
  attachNativeAdapter(next: KeyValueStorage): void {
    adapter = next
  },

  async getJson<T>(key: string): Promise<T | null> {
    const raw = await adapter.get(key)
    if (!raw) return null
    try {
      return JSON.parse(raw) as T
    } catch {
      return null
    }
  },

  async setJson(key: string, value: unknown): Promise<void> {
    await adapter.set(key, JSON.stringify(value))
  },

  get: (key: string) => adapter.get(key),
  set: (key: string, value: string) => adapter.set(key, value),
  remove: (key: string) => adapter.remove(key),
}

/** Versi sinkron untuk kode yang berjalan sebelum penyimpanan async siap. */
export function readLocalSync(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}
