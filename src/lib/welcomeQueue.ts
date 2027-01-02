/**
 * Mesin status murni + React hook untuk antrean sambutan Layar Sapa TV.
 *
 * Aturan waktu (ketat):
 * 1. Idle -> tamu check-in: langsung tampilkan tamu tersebut.
 * 2. Tahan 15 detik (`WELCOME_HOLD_MS = 15_000`): bila tidak ada tamu lain
 *    yang check-in, sambutan bertahan 15 detik lalu memudar bersih ke latar mempelai.
 * 3. Berpindah langsung saat tamu berikutnya tiba: bila tamu lain check-in
 *    ketika sambutan sedang tampil, segera ganti ke tamu berikutnya dalam antrean
 *    (hanya menegakkan batas minimum `WELCOME_BURST_FLOOR_MS = 1_500` ms bila
 *    beberapa tamu dipindai dalam detik yang sama agar nama tetap terbaca), lalu
 *    reset penghitung 15 detik untuk tamu baru tersebut.
 */
import { useCallback, useEffect, useRef, useState } from 'react'

export const WELCOME_HOLD_MS = 15_000
export const WELCOME_BURST_FLOOR_MS = 1_500
export const WELCOME_EXIT_MS = 280
/** Batas maksimum antrean tunggu di memori agar Layar Sapa TV stabil 4+ jam & selalu menampilkan 10 check-in terbaru. */
export const WELCOME_MAX_PENDING = 10

export interface WelcomeGreetingItem {
  id: string
  guestId?: string
  name: string
  tableName: string | null
  isVip: boolean
}

export interface WelcomeQueueState<T extends WelcomeGreetingItem = WelcomeGreetingItem> {
  current: T | null
  leaving: boolean
  pendingCount: number
}

export interface WelcomeQueueClock {
  now: () => number
  setTimeout: (fn: () => void, ms: number) => ReturnType<typeof setTimeout>
  clearTimeout: (handle: ReturnType<typeof setTimeout>) => void
}

export interface WelcomeQueueOptions {
  holdMs?: number
  burstFloorMs?: number
  exitMs?: number
  maxPending?: number
  clock?: WelcomeQueueClock
}

const defaultClock: WelcomeQueueClock = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => globalThis.setTimeout(fn, ms),
  clearTimeout: (handle) => globalThis.clearTimeout(handle),
}

export class WelcomeQueueController<T extends WelcomeGreetingItem = WelcomeGreetingItem> {
  private readonly holdMs: number
  private readonly burstFloorMs: number
  private readonly exitMs: number
  private readonly maxPending: number
  private readonly clock: WelcomeQueueClock
  private readonly onChange: (state: WelcomeQueueState<T>) => void

  private current: T | null = null
  private leaving = false
  private shownAt = 0
  private pending: T[] = []
  private holdTimer: ReturnType<typeof setTimeout> | null = null
  private floorTimer: ReturnType<typeof setTimeout> | null = null
  private exitTimer: ReturnType<typeof setTimeout> | null = null
  private disposed = false

  constructor(
    onChange: (state: WelcomeQueueState<T>) => void,
    options?: WelcomeQueueOptions,
  ) {
    this.onChange = onChange
    this.holdMs = options?.holdMs ?? WELCOME_HOLD_MS
    this.burstFloorMs = options?.burstFloorMs ?? WELCOME_BURST_FLOOR_MS
    this.exitMs = options?.exitMs ?? WELCOME_EXIT_MS
    this.maxPending = Math.max(1, Math.floor(options?.maxPending ?? WELCOME_MAX_PENDING))
    this.clock = options?.clock ?? defaultClock
  }

  getState(): WelcomeQueueState<T> {
    return {
      current: this.current,
      leaving: this.leaving,
      pendingCount: this.pending.length,
    }
  }

  enqueue(item: T): void {
    if (this.disposed) return

    // Jika layar idle atau sedang pudar keluar ke latar idle, langsung tampilkan tamu baru.
    if (!this.current || this.leaving) {
      this.clearTimers()
      this.showItem(item)
      return
    }

    this.pending.push(item)
    if (this.pending.length > this.maxPending) {
      // Buang item antrean paling lama agar memori tetap terikat & TV tetap menampilkan 10 check-in terbaru.
      this.pending.splice(0, this.pending.length - this.maxPending)
    }

    const elapsed = Math.max(0, this.clock.now() - this.shownAt)
    if (elapsed >= this.burstFloorMs) {
      const next = this.pending.shift()
      if (next) {
        this.clearTimers()
        this.showItem(next)
      }
      return
    }

    // Masih di bawah batas minimum 1,5 detik: tunda hanya sisa milidetiknya.
    this.clearHoldTimer()
    if (this.floorTimer === null) {
      const remaining = Math.max(0, this.burstFloorMs - elapsed)
      this.floorTimer = this.clock.setTimeout(() => {
        this.floorTimer = null
        if (this.disposed) return
        const next = this.pending.shift()
        if (next) {
          this.showItem(next)
        } else if (this.current) {
          this.scheduleHold()
        }
      }, remaining)
    }

    this.emit()
  }

  reset(): void {
    if (this.disposed) return
    this.clearTimers()
    this.pending = []
    this.current = null
    this.leaving = false
    this.shownAt = 0
    this.emit()
  }

  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    this.clearTimers()
    this.pending = []
    this.current = null
    this.leaving = false
  }

  private showItem(item: T): void {
    this.clearTimers()
    this.current = item
    this.leaving = false
    this.shownAt = this.clock.now()

    if (this.pending.length > 0) {
      // Masih ada tamu menunggu dalam ledakan scan beruntun: tahan 1,5 detik lalu ganti.
      this.floorTimer = this.clock.setTimeout(() => {
        this.floorTimer = null
        if (this.disposed) return
        const next = this.pending.shift()
        if (next) {
          this.showItem(next)
        } else if (this.current) {
          this.scheduleHold()
        }
      }, this.burstFloorMs)
    } else {
      this.scheduleHold()
    }

    this.emit()
  }

  private scheduleHold(): void {
    this.clearHoldTimer()
    this.holdTimer = this.clock.setTimeout(() => {
      this.holdTimer = null
      if (this.disposed) return
      if (this.pending.length > 0) {
        const next = this.pending.shift()
        if (next) {
          this.showItem(next)
          return
        }
      }
      this.beginExit()
    }, this.holdMs)
  }

  private beginExit(): void {
    if (!this.current || this.disposed) return
    this.leaving = true
    this.emit()

    this.clearExitTimer()
    this.exitTimer = this.clock.setTimeout(() => {
      this.exitTimer = null
      if (this.disposed) return
      if (this.pending.length > 0) {
        const next = this.pending.shift()
        if (next) {
          this.showItem(next)
          return
        }
      }
      this.current = null
      this.leaving = false
      this.shownAt = 0
      this.emit()
    }, this.exitMs)
  }

  private clearHoldTimer(): void {
    if (this.holdTimer !== null) {
      this.clock.clearTimeout(this.holdTimer)
      this.holdTimer = null
    }
  }

  private clearFloorTimer(): void {
    if (this.floorTimer !== null) {
      this.clock.clearTimeout(this.floorTimer)
      this.floorTimer = null
    }
  }

  private clearExitTimer(): void {
    if (this.exitTimer !== null) {
      this.clock.clearTimeout(this.exitTimer)
      this.exitTimer = null
    }
  }

  private clearTimers(): void {
    this.clearHoldTimer()
    this.clearFloorTimer()
    this.clearExitTimer()
  }

  private emit(): void {
    if (this.disposed) return
    this.onChange(this.getState())
  }
}

/**
 * React hook antrean Layar Sapa TV. Membersihkan seluruh timer secara otomatis
 * saat komponen dilepas (unmount) atau acara diganti.
 */
export function useWelcomeQueue<T extends WelcomeGreetingItem = WelcomeGreetingItem>(
  options?: Pick<WelcomeQueueOptions, 'holdMs' | 'burstFloorMs' | 'exitMs' | 'maxPending'>,
) {
  const [state, setState] = useState<WelcomeQueueState<T>>({
    current: null,
    leaving: false,
    pendingCount: 0,
  })
  const optionsRef = useRef(options)
  optionsRef.current = options
  const controllerRef = useRef<WelcomeQueueController<T> | null>(null)

  const getController = useCallback((): WelcomeQueueController<T> => {
    if (!controllerRef.current) {
      controllerRef.current = new WelcomeQueueController<T>(setState, optionsRef.current)
    }
    return controllerRef.current
  }, [])

  useEffect(() => {
    const ctrl = getController()
    return () => {
      ctrl.dispose()
      if (controllerRef.current === ctrl) {
        controllerRef.current = null
      }
    }
  }, [getController])

  const enqueue = useCallback(
    (item: T) => {
      getController().enqueue(item)
    },
    [getController],
  )

  const reset = useCallback(() => {
    controllerRef.current?.reset()
  }, [])

  return {
    current: state.current,
    leaving: state.leaving,
    pendingCount: state.pendingCount,
    enqueue,
    reset,
  }
}
