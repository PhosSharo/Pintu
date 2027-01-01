/**
 * Mesin antrean murni & React hook untuk aliran partikel ucapan ambien (`UcapanParticleStream`)
 * di Layar Proyektor (`/a/:slug/layar`).
 *
 * Aturan utama:
 * - 0 ucapan disetujui -> tidak memunculkan partikel apa pun.
 * - 1–4 ucapan -> loop tenang dengan jeda 4500–6000 ms (maks 1 tampil bila hanya 1 ucapan,
 *   maks 2 tampil bila 2–3 ucapan) dan tidak pernah memunculkan ucapan identik berdampingan.
 * - 5+ ucapan -> jeda 3200–4200 ms, maks 3 partikel serentak di desktop (2 di layar sempit).
 * - Prioritas Realtime: ucapan baru yang belum pernah terlihat didorong ke paling depan antrean
 *   sehingga langsung tampil pada ketukan (beat) berikutnya.
 * - Jalur horizontal 3-lajur non-berulang dengan variasi deterministik ±18 px & masa hidup
 *   8500–9800 ms; spawning berhenti bersih saat `document.hidden`.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import type { EventWish } from '../../data/types'
import { filterPublicWishes } from '../../lib/moderation'

export const UCAPAN_LIFESPAN_MIN_MS = 8_500
export const UCAPAN_LIFESPAN_MAX_MS = 9_800

export const UCAPAN_FEW_COOLDOWN_MIN_MS = 4_500
export const UCAPAN_FEW_COOLDOWN_MAX_MS = 6_000

export const UCAPAN_MANY_COOLDOWN_MIN_MS = 3_200
export const UCAPAN_MANY_COOLDOWN_MAX_MS = 4_200

export const UCAPAN_MAX_ACTIVE_DESKTOP = 3
export const UCAPAN_MAX_ACTIVE_NARROW = 2

export const UCAPAN_LANE_COUNT = 3
export const UCAPAN_OFFSET_X_VARIANCE_PX = 18
export const UCAPAN_DRIFT_X_MAX_PX = 12

const INITIAL_SPAWN_DELAY_MS = 650
const REALTIME_IDLE_DELAY_MS = 220
const RESUME_SPAWN_DELAY_MS = 1_100
const MIN_REARM_DELAY_MS = 450
const EXPIRY_FALLBACK_BUFFER_MS = 450

export type UcapanLaneIndex = 0 | 1 | 2

export interface UcapanParticle {
  /** Kunci unik instans agar tiap kemunculan loop memulai keyframe CSS dari awal. */
  instanceId: string
  /** Data ucapan yang telah disetujui admin. */
  wish: EventWish
  /** Lajur horizontal non-berulang (0, 1, atau 2) di zona aman kanan-bawah. */
  lane: UcapanLaneIndex
  /** Variansi horizontal deterministik dalam rentang [-18, +18] px. */
  offsetXPx: number
  /** Drift horizontal sangat lembut saat mengapung ke atas dalam rentang [-12, +12] px. */
  driftXPx: number
  /** Masa hidup partikel dalam ms (8500–9800 ms), mengendalikan durasi @keyframes CSS. */
  lifespanMs: number
  /** Stem waktu saat partikel di-spawn (ms). */
  spawnedAt: number
  /** True jika ucapan ini baru saja masuk via Realtime pada sesi berjalan. */
  isRealtime: boolean
}

export interface UcapanQueueState {
  wishesById: ReadonlyMap<string, EventWish>
  wishOrder: readonly string[]
  seenIds: ReadonlySet<string>
  initialized: boolean
  queue: readonly string[]
  priorityIds: ReadonlySet<string>
  active: readonly UcapanParticle[]
  lastLane: UcapanLaneIndex | null
  lastSpawnAt: number | null
  spawnSeq: number
}

export interface SpawnUcapanOptions {
  now: number
  isDesktop: boolean
}

export interface SpawnUcapanResult {
  state: UcapanQueueState
  spawned: UcapanParticle | null
}

/** Hash FNV-1a 32-bit deterministik untuk variasi posisi, lajur, dan jeda. */
function hashString(input: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** Mengembalikan angka deterministik seragam di rentang [0, 1). */
function deterministicUnit(seed: string): number {
  let x = hashString(seed) || 0x9e3779b9
  x ^= (x << 13) >>> 0
  x ^= x >>> 17
  x ^= (x << 5) >>> 0
  return (x >>> 0) / 0x100000000
}

/** Membuat state awal antrean partikel ucapan yang kosong. */
export function createUcapanQueueState(): UcapanQueueState {
  return {
    wishesById: new Map(),
    wishOrder: [],
    seenIds: new Set(),
    initialized: false,
    queue: [],
    priorityIds: new Set(),
    active: [],
    lastLane: null,
    lastSpawnAt: null,
    spawnSeq: 0,
  }
}

/** Menghitung batas jumlah partikel serentak yang aman berdasarkan jumlah ucapan & lebar layar. */
export function computeUcapanConcurrencyCap(wishCount: number, isDesktop: boolean): number {
  const envCap = isDesktop ? UCAPAN_MAX_ACTIVE_DESKTOP : UCAPAN_MAX_ACTIVE_NARROW
  if (wishCount <= 0) return 0
  if (wishCount === 1) return 1
  if (wishCount <= 3) return Math.min(2, envCap)
  return envCap
}

/** Menghitung jeda antar spawn (4500–6000 ms untuk 1–4 ucapan; 3200–4200 ms untuk 5+ ucapan). */
export function computeUcapanSpawnDelayMs(wishCount: number, seq: number): number {
  const isFew = wishCount <= 4
  const minMs = isFew ? UCAPAN_FEW_COOLDOWN_MIN_MS : UCAPAN_MANY_COOLDOWN_MIN_MS
  const maxMs = isFew ? UCAPAN_FEW_COOLDOWN_MAX_MS : UCAPAN_MANY_COOLDOWN_MAX_MS
  const u = deterministicUnit(`ucapan-delay:${wishCount}:${seq}`)
  return Math.round(minMs + u * (maxMs - minMs))
}

/** Menghitung masa hidup partikel ucapan dalam rentang 8500–9800 ms. */
export function computeUcapanLifespanMs(wishId: string, seq: number): number {
  const u = deterministicUnit(`ucapan-life:${wishId}:${seq}`)
  return Math.round(UCAPAN_LIFESPAN_MIN_MS + u * (UCAPAN_LIFESPAN_MAX_MS - UCAPAN_LIFESPAN_MIN_MS))
}

/** Menghitung variasi posisi horizontal ±18 px dan drift lembut saat mengapung. */
export function computeUcapanMotionOffsets(
  wishId: string,
  seq: number,
): { offsetXPx: number; driftXPx: number } {
  const uOffset = deterministicUnit(`ucapan-offset-x:${wishId}:${seq}`)
  const uDrift = deterministicUnit(`ucapan-drift-x:${wishId}:${seq}`)
  const offsetXPx = Math.round((uOffset * 2 - 1) * UCAPAN_OFFSET_X_VARIANCE_PX)
  const driftXPx = Math.round((uDrift * 2 - 1) * UCAPAN_DRIFT_X_MAX_PX)
  return { offsetXPx, driftXPx }
}

/** Memilih lajur horizontal (0, 1, 2) yang tidak mengulang lajur terakhir & menghindari lajur terisi. */
export function pickUcapanLane(
  lastLane: UcapanLaneIndex | null,
  activeParticles: readonly UcapanParticle[],
  wishId: string,
  seq: number,
): UcapanLaneIndex {
  const allLanes: readonly UcapanLaneIndex[] = [0, 1, 2]
  const occupied = new Set<UcapanLaneIndex>(activeParticles.map((p) => p.lane))

  const freeNonRepeating = allLanes.filter((lane) => lane !== lastLane && !occupied.has(lane))
  const freeAny = allLanes.filter((lane) => !occupied.has(lane))
  const nonRepeating = allLanes.filter((lane) => lane !== lastLane)

  const pool =
    freeNonRepeating.length > 0
      ? freeNonRepeating
      : freeAny.length > 0
        ? freeAny
        : nonRepeating

  const idx = Math.floor(deterministicUnit(`ucapan-lane:${wishId}:${seq}`) * pool.length)
  return pool[Math.min(pool.length - 1, idx)]
}

function isSameWishSnapshot(a: EventWish, b: EventWish): boolean {
  return (
    a === b ||
    (a.id === b.id &&
      a.authorName === b.authorName &&
      a.message === b.message &&
      a.moderationStatus === b.moderationStatus &&
      a.createdAt === b.createdAt)
  )
}

/**
 * Menyelaraskan antrean dengan daftar ucapan terbaru dari Supabase/Realtime:
 * - Hanya menyimpan ucapan berstatus `approved`.
 * - Ucapan yang dihapus/ditolak admin segera dikeluarkan dari layar aktif & antrean.
 * - Ucapan baru yang belum pernah terlihat setelah muatan awal langsung didorong ke
 *   paling depan antrean (`priority`) agar tampil pada ketukan berikutnya.
 */
export function syncUcapanWishes(
  prev: UcapanQueueState,
  rawWishes: readonly EventWish[],
): UcapanQueueState {
  const approved = filterPublicWishes(rawWishes)

  if (approved.length === 0) {
    if (
      prev.wishOrder.length === 0 &&
      prev.active.length === 0 &&
      prev.queue.length === 0 &&
      prev.seenIds.size === 0
    ) {
      return prev
    }
    return {
      ...prev,
      wishesById: new Map(),
      wishOrder: [],
      seenIds: new Set(),
      queue: [],
      priorityIds: new Set(),
      active: [],
    }
  }

  const nextById = new Map<string, EventWish>()
  const nextOrder: string[] = []
  for (const wish of approved) {
    if (!wish.id || nextById.has(wish.id)) continue
    nextById.set(wish.id, wish)
    nextOrder.push(wish.id)
  }

  // Muatan non-kosong pertama: isi antrean secara alami tanpa menandai semua sebagai ledakan realtime.
  if (!prev.initialized) {
    return {
      ...prev,
      wishesById: nextById,
      wishOrder: nextOrder,
      seenIds: new Set(nextOrder),
      initialized: true,
      queue: [...nextOrder],
      priorityIds: new Set(),
      active: [],
    }
  }

  const unseenIds = nextOrder.filter((id) => !prev.seenIds.has(id))

  // Saring partikel aktif: hapus ucapan yg ditolak/dihapus, segarkan referensi bila teks berubah.
  let activeChanged = false
  const nextActive: UcapanParticle[] = []
  for (const particle of prev.active) {
    const fresh = nextById.get(particle.wish.id)
    if (!fresh) {
      activeChanged = true
      continue
    }
    if (isSameWishSnapshot(particle.wish, fresh)) {
      nextActive.push(particle)
    } else {
      activeChanged = true
      nextActive.push({ ...particle, wish: fresh })
    }
  }

  // Bersihkan antrean lama dari ID yang sudah hilang atau yang akan didorong ke depan.
  const unseenSet = new Set(unseenIds)
  const keptQueue = prev.queue.filter((id) => nextById.has(id) && !unseenSet.has(id))
  const nextQueue = unseenIds.length > 0 ? [...unseenIds, ...keptQueue] : keptQueue

  // Pertahankan tanda prioritas hanya untuk ID valid yang masih berada di antrean + yang baru masuk.
  const nextPriority = new Set<string>()
  for (const id of prev.priorityIds) {
    if (nextById.has(id)) nextPriority.add(id)
  }
  for (const id of unseenIds) {
    nextPriority.add(id)
  }

  // Pertahankan `seenIds` hanya untuk ucapan yang masih disetujui (bila ditolak lalu disetujui lagi,
  // ucapan tersebut akan kembali mendapat prioritas realtime).
  const nextSeen = new Set<string>(nextOrder)

  const sameOrder =
    prev.wishOrder.length === nextOrder.length &&
    prev.wishOrder.every((id, idx) => id === nextOrder[idx])
  const sameQueue =
    prev.queue.length === nextQueue.length &&
    prev.queue.every((id, idx) => id === nextQueue[idx])

  let sameWishSnapshots = sameOrder
  if (sameWishSnapshots) {
    for (const id of nextOrder) {
      const oldWish = prev.wishesById.get(id)
      const newWish = nextById.get(id)
      if (!oldWish || !newWish || !isSameWishSnapshot(oldWish, newWish)) {
        sameWishSnapshots = false
        break
      }
    }
  }

  if (sameWishSnapshots && sameQueue && !activeChanged && unseenIds.length === 0) {
    return prev
  }

  return {
    ...prev,
    wishesById: nextById,
    wishOrder: nextOrder,
    seenIds: nextSeen,
    queue: nextQueue,
    priorityIds: nextPriority,
    active: activeChanged ? nextActive : prev.active,
  }
}

/** Menghapus satu partikel yang telah menyelesaikan animasi lifespannya. */
export function removeUcapanParticle(
  state: UcapanQueueState,
  instanceId: string,
): UcapanQueueState {
  const idx = state.active.findIndex((p) => p.instanceId === instanceId)
  if (idx === -1) return state
  return {
    ...state,
    active: state.active.filter((p) => p.instanceId !== instanceId),
  }
}

/** Menghapus partikel yang masa hidupnya telah terlampaui berdasarkan stem waktu `now`. */
export function pruneExpiredUcapanParticles(
  state: UcapanQueueState,
  now: number,
): UcapanQueueState {
  let expiredAny = false
  for (const p of state.active) {
    if (now >= p.spawnedAt + p.lifespanMs) {
      expiredAny = true
      break
    }
  }
  if (!expiredAny) return state
  return {
    ...state,
    active: state.active.filter((p) => now < p.spawnedAt + p.lifespanMs),
  }
}

/**
 * Mencoba memunculkan satu partikel ucapan berikutnya sesuai kapasitas layar & aturan antrean:
 * - Memprioritaskan antrean paling depan (termasuk ucapan Realtime baru).
 * - Mengisi ulang antrean secara otomatis saat habis (looping mulus).
 * - Tidak pernah memunculkan dua partikel dengan `wish.id` yang sama secara bersamaan.
 */
export function spawnNextUcapanParticle(
  prev: UcapanQueueState,
  options: SpawnUcapanOptions,
): SpawnUcapanResult {
  const cleaned = pruneExpiredUcapanParticles(prev, options.now)
  const wishCount = cleaned.wishOrder.length
  if (wishCount === 0) {
    return { state: cleaned, spawned: null }
  }

  const cap = computeUcapanConcurrencyCap(wishCount, options.isDesktop)
  if (cleaned.active.length >= cap) {
    return { state: cleaned, spawned: null }
  }

  const activeWishIds = new Set(cleaned.active.map((p) => p.wish.id))

  // Siapkan antrean kerja: isi ulang dari `wishOrder` bila kosong.
  let workingQueue = cleaned.queue.filter((id) => cleaned.wishesById.has(id))
  if (workingQueue.length === 0) {
    workingQueue = [...cleaned.wishOrder]
  }

  let pickIdx = workingQueue.findIndex((id) => !activeWishIds.has(id))

  // Jika semua sisa ID di antrean kebetulan masih aktif di layar, tambahkan putaran berikutnya.
  if (pickIdx === -1) {
    const existing = new Set(workingQueue)
    const refill = cleaned.wishOrder.filter((id) => !existing.has(id))
    if (refill.length > 0) {
      workingQueue = [...workingQueue, ...refill]
      pickIdx = workingQueue.findIndex((id) => !activeWishIds.has(id))
    }
  }

  if (pickIdx === -1) {
    return { state: cleaned, spawned: null }
  }

  const chosenId = workingQueue[pickIdx]
  const chosenWish = cleaned.wishesById.get(chosenId)
  if (!chosenWish) {
    return { state: cleaned, spawned: null }
  }

  const nextQueue = [...workingQueue.slice(0, pickIdx), ...workingQueue.slice(pickIdx + 1)]
  const nextSeq = cleaned.spawnSeq + 1
  const lane = pickUcapanLane(cleaned.lastLane, cleaned.active, chosenId, nextSeq)
  const { offsetXPx, driftXPx } = computeUcapanMotionOffsets(chosenId, nextSeq)
  const lifespanMs = computeUcapanLifespanMs(chosenId, nextSeq)
  const isRealtime = cleaned.priorityIds.has(chosenId)

  const nextPriority = new Set(cleaned.priorityIds)
  nextPriority.delete(chosenId)

  const particle: UcapanParticle = {
    instanceId: `${chosenId}#${nextSeq}`,
    wish: chosenWish,
    lane,
    offsetXPx,
    driftXPx,
    lifespanMs,
    spawnedAt: options.now,
    isRealtime,
  }

  return {
    spawned: particle,
    state: {
      ...cleaned,
      queue: nextQueue,
      priorityIds: nextPriority,
      active: [...cleaned.active, particle],
      lastLane: lane,
      lastSpawnAt: options.now,
      spawnSeq: nextSeq,
    },
  }
}

// =============================================================================
//  REACT HOOK: SELF-MANAGING AMBIENT SPAWNER (PAUSE OTOMATIS SAAT TAB HIDDEN)
// =============================================================================

export interface UseUcapanParticleStreamOptions {
  wishes: readonly EventWish[]
  isDesktop: boolean
  enabled?: boolean
}

function isDocumentHidden(): boolean {
  return typeof document !== 'undefined' && document.hidden
}

export function useUcapanParticleStream({
  wishes,
  isDesktop,
  enabled = true,
}: UseUcapanParticleStreamOptions) {
  const stateRef = useRef<UcapanQueueState>(createUcapanQueueState())
  const [particles, setParticles] = useState<readonly UcapanParticle[]>([])

  const isDesktopRef = useRef(isDesktop)
  isDesktopRef.current = isDesktop
  const enabledRef = useRef(enabled)
  enabledRef.current = enabled

  const spawnTimerRef = useRef<number | null>(null)
  const expiryTimersRef = useRef<Map<string, number>>(new Map())

  const clearSpawnTimer = useCallback(() => {
    if (spawnTimerRef.current !== null) {
      window.clearTimeout(spawnTimerRef.current)
      spawnTimerRef.current = null
    }
  }, [])

  const clearExpiryTimer = useCallback((instanceId: string) => {
    const handle = expiryTimersRef.current.get(instanceId)
    if (handle !== undefined) {
      window.clearTimeout(handle)
      expiryTimersRef.current.delete(instanceId)
    }
  }, [])

  const clearAllExpiryTimers = useCallback(() => {
    for (const handle of expiryTimersRef.current.values()) {
      window.clearTimeout(handle)
    }
    expiryTimersRef.current.clear()
  }, [])

  const commitState = useCallback((next: UcapanQueueState) => {
    const prevActive = stateRef.current.active
    stateRef.current = next
    if (next.active !== prevActive) {
      setParticles(next.active)
    }
  }, [])

  const scheduleBeatRef = useRef<(delayOverrideMs?: number) => void>(() => {})

  const handleParticleComplete = useCallback(
    (instanceId: string) => {
      clearExpiryTimer(instanceId)
      const next = removeUcapanParticle(stateRef.current, instanceId)
      commitState(next)

      if (!enabledRef.current || isDocumentHidden() || next.wishOrder.length === 0) return

      const cap = computeUcapanConcurrencyCap(next.wishOrder.length, isDesktopRef.current)
      if (next.active.length >= cap || spawnTimerRef.current !== null) return

      if (next.priorityIds.size > 0) {
        scheduleBeatRef.current(REALTIME_IDLE_DELAY_MS)
        return
      }

      const cooldown = computeUcapanSpawnDelayMs(next.wishOrder.length, next.spawnSeq)
      if (next.wishOrder.length === 1) {
        // Satu ucapan: biarkan jeda tenang setelah pudar penuh sebelum tampil ulang.
        scheduleBeatRef.current(cooldown)
        return
      }

      const elapsed =
        next.lastSpawnAt !== null ? Math.max(0, Date.now() - next.lastSpawnAt) : cooldown
      const remaining = Math.max(MIN_REARM_DELAY_MS, cooldown - elapsed)
      scheduleBeatRef.current(remaining)
    },
    [clearExpiryTimer, commitState],
  )

  const armFallbackExpiry = useCallback(
    (particle: UcapanParticle, delayMs?: number) => {
      if (isDocumentHidden()) return
      clearExpiryTimer(particle.instanceId)
      const waitMs = Math.max(500, delayMs ?? particle.lifespanMs + EXPIRY_FALLBACK_BUFFER_MS)
      const handle = window.setTimeout(() => {
        expiryTimersRef.current.delete(particle.instanceId)
        handleParticleComplete(particle.instanceId)
      }, waitMs)
      expiryTimersRef.current.set(particle.instanceId, handle)
    },
    [clearExpiryTimer, handleParticleComplete],
  )

  const scheduleNextBeat = useCallback(
    (delayOverrideMs?: number) => {
      if (!enabledRef.current || isDocumentHidden()) return
      const current = stateRef.current
      if (current.wishOrder.length === 0) return
      if (spawnTimerRef.current !== null) return

      const cap = computeUcapanConcurrencyCap(current.wishOrder.length, isDesktopRef.current)
      if (current.active.length >= cap) return

      const delay =
        delayOverrideMs ?? computeUcapanSpawnDelayMs(current.wishOrder.length, current.spawnSeq)

      spawnTimerRef.current = window.setTimeout(() => {
        spawnTimerRef.current = null
        if (!enabledRef.current || isDocumentHidden()) return

        const { state: nextState, spawned } = spawnNextUcapanParticle(stateRef.current, {
          now: Date.now(),
          isDesktop: isDesktopRef.current,
        })
        commitState(nextState)

        if (spawned) {
          armFallbackExpiry(spawned)
        }

        const nextCap = computeUcapanConcurrencyCap(
          nextState.wishOrder.length,
          isDesktopRef.current,
        )
        if (nextState.wishOrder.length > 0 && nextState.active.length < nextCap) {
          scheduleBeatRef.current()
        }
      }, delay)
    },
    [armFallbackExpiry, commitState],
  )

  scheduleBeatRef.current = scheduleNextBeat

  // Sinkronkan daftar ucapan terbaru (termasuk prioritas Realtime & pembersihan moderasi)
  useEffect(() => {
    const prev = stateRef.current
    const hadWishes = prev.wishOrder.length > 0
    const next = syncUcapanWishes(prev, wishes)
    commitState(next)

    // Bersihkan fallback timer bagi partikel yang dicabut moderasi
    if (next.active.length !== prev.active.length) {
      const activeIds = new Set(next.active.map((p) => p.instanceId))
      for (const id of expiryTimersRef.current.keys()) {
        if (!activeIds.has(id)) clearExpiryTimer(id)
      }
    }

    if (next.wishOrder.length === 0) {
      clearSpawnTimer()
      clearAllExpiryTimers()
      return
    }

    if (!enabledRef.current || isDocumentHidden()) return

    const cap = computeUcapanConcurrencyCap(next.wishOrder.length, isDesktopRef.current)
    if (next.active.length < cap && spawnTimerRef.current === null) {
      const delay = !hadWishes
        ? INITIAL_SPAWN_DELAY_MS
        : next.priorityIds.size > 0 && next.active.length === 0
          ? REALTIME_IDLE_DELAY_MS
          : undefined
      scheduleNextBeat(delay)
    }
  }, [clearAllExpiryTimers, clearExpiryTimer, clearSpawnTimer, commitState, scheduleNextBeat, wishes])

  // Jeda / lanjutkan saat status `enabled` atau lebar layar berubah
  useEffect(() => {
    if (!enabled) {
      clearSpawnTimer()
      return
    }
    if (isDocumentHidden()) return
    const current = stateRef.current
    if (current.wishOrder.length === 0) return
    const cap = computeUcapanConcurrencyCap(current.wishOrder.length, isDesktop)
    if (current.active.length < cap && spawnTimerRef.current === null) {
      scheduleNextBeat(current.active.length === 0 ? INITIAL_SPAWN_DELAY_MS : undefined)
    }
  }, [clearSpawnTimer, enabled, isDesktop, scheduleNextBeat])

  // Jeda bersih saat tab masuk latar belakang (`document.hidden`) agar tidak menumpuk saat kembali
  useEffect(() => {
    if (typeof document === 'undefined') return

    const onVisibilityChange = () => {
      if (document.hidden) {
        clearSpawnTimer()
        clearAllExpiryTimers()
        return
      }

      // Tab kembali terlihat: pasang ulang pengaman unmount untuk partikel berjalan
      // (animasi CSS yang terjeda akan memicu `onAnimationEnd` lebih dulu secara normal).
      for (const particle of stateRef.current.active) {
        armFallbackExpiry(particle, particle.lifespanMs + EXPIRY_FALLBACK_BUFFER_MS)
      }

      if (!enabledRef.current) return
      const current = stateRef.current
      if (current.wishOrder.length === 0) return
      const cap = computeUcapanConcurrencyCap(current.wishOrder.length, isDesktopRef.current)
      if (current.active.length < cap && spawnTimerRef.current === null) {
        scheduleNextBeat(RESUME_SPAWN_DELAY_MS)
      }
    }

    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [armFallbackExpiry, clearAllExpiryTimers, clearSpawnTimer, scheduleNextBeat])

  // Bersihkan seluruh timer saat unmount
  useEffect(() => {
    return () => {
      clearSpawnTimer()
      clearAllExpiryTimers()
    }
  }, [clearAllExpiryTimers, clearSpawnTimer])

  return {
    particles,
    handleParticleComplete,
  }
}
