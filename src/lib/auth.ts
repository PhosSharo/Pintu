import { useSyncExternalStore } from 'react'

/**
 * Gerbang sederhana di sisi klien, tanpa jaringan sama sekali, agar tetap berfungsi offline.
 * Ini pencegah akses iseng, bukan keamanan sungguhan: nilai VITE_* ikut terkirim ke browser.
 * Ganti kredensial lewat Environment Variables di Vercel (VITE_ADMIN_USER / VITE_ADMIN_PASS).
 */
const ADMIN_USER: string = import.meta.env.VITE_ADMIN_USER || 'admin_zaky'
const ADMIN_PASS: string = import.meta.env.VITE_ADMIN_PASS || 'admin_zaky123'

const KEY = 'wedding_app_auth'
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

function read(): boolean {
  try {
    return localStorage.getItem(KEY) === 'true'
  } catch {
    return false
  }
}

export function login(username: string, password: string): boolean {
  if (username.trim() !== ADMIN_USER || password !== ADMIN_PASS) return false
  try {
    localStorage.setItem(KEY, 'true')
  } catch {
    /* penyimpanan diblokir: sesi hanya berlaku sampai muat ulang */
  }
  sessionAuthed = true
  emit()
  return true
}

/** Hanya menghapus tanda masuk. Data pernikahan di IndexedDB tidak disentuh. */
export function logout(): void {
  try {
    localStorage.removeItem(KEY)
  } catch {
    /* abaikan */
  }
  sessionAuthed = false
  emit()
}

// Cadangan di memori bila localStorage tidak bisa ditulis
let sessionAuthed = false

const subscribe = (cb: () => void) => {
  listeners.add(cb)
  window.addEventListener('storage', cb) // sinkron antar tab
  return () => {
    listeners.delete(cb)
    window.removeEventListener('storage', cb)
  }
}

export function useAuthed(): boolean {
  return useSyncExternalStore(subscribe, () => read() || sessionAuthed)
}
