/**
 * Penjaga ketukan ganda untuk aksi yang langsung menulis ke server.
 *
 * Petugas memegang tablet sambil berdiri, sering dengan satu tangan dan sarung
 * tangan — dua ketukan pada tombol yang sama dalam sepersekian detik adalah
 * hal biasa. Tampilan sudah optimistis, jadi tanpa penjaga ini antrean tulis
 * ganda bisa sampai ke server (dua catatan kedatangan, dua perubahan status).
 *
 * Pemakaian:
 *
 *   const guard = useTapGuard()
 *   onClick={() => guard.run(guest.id, () => doCheckIn(guest))}
 *
 * Kunci dilepas setelah janji selesai, dan juga sebagai jaring pengaman
 * setelah `maxHoldMs` supaya kegagalan jaringan yang menggantung tidak
 * membuat tombol terkunci selamanya.
 */
import { useCallback, useEffect, useRef } from 'react'

/** Batas waktu jaring pengaman: kunci dilepas walau janji tak pernah selesai. */
const MAX_HOLD_MS = 8000

export interface TapGuard {
  /**
   * Jalankan `fn` bila kunci untuk `key` sedang bebas. Mengembalikan `true`
   * bila benar-benar dijalankan, `false` bila ketukan diabaikan.
   */
  run: (key: string, fn: () => Promise<unknown> | unknown) => boolean
  /**
   * Padanan `run` yang dapat ditunggu: mengembalikan hasil `fn`, atau
   * `undefined` bila ketukan diabaikan karena aksi yang sama masih berjalan.
   */
  once: <T>(key: string, fn: () => Promise<T>) => Promise<T | undefined>
  /** Lepas kunci lebih awal (mis. saat modal ditutup atau tamu berganti). */
  release: (key: string) => void
}

export function useTapGuard(): TapGuard {
  const locked = useRef<Set<string>>(new Set())
  const timers = useRef<Map<string, number>>(new Map())

  const release = useCallback((key: string) => {
    locked.current.delete(key)
    const timer = timers.current.get(key)
    if (timer !== undefined) {
      window.clearTimeout(timer)
      timers.current.delete(key)
    }
  }, [])

  const once = useCallback(
    async <T,>(key: string, fn: () => Promise<T>): Promise<T | undefined> => {
      if (locked.current.has(key)) return undefined
      locked.current.add(key)
      const safety = window.setTimeout(() => release(key), MAX_HOLD_MS)
      timers.current.set(key, safety)
      try {
        return await fn()
      } finally {
        release(key)
      }
    },
    [release],
  )

  const run = useCallback(
    (key: string, fn: () => Promise<unknown> | unknown): boolean => {
      if (locked.current.has(key)) return false
      void once(key, async () => fn())
      return true
    },
    [once],
  )

  // Bersihkan timer bila komponen dilepas di tengah aksi.
  useEffect(() => {
    const pending = timers.current
    return () => {
      for (const timer of pending.values()) window.clearTimeout(timer)
      pending.clear()
      locked.current.clear()
    }
  }, [])

  return { run, once, release }
}
