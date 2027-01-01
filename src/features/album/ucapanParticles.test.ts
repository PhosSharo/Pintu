import { describe, expect, it } from 'vitest'
import type { EventWish } from '../../data/types'
import {
  UCAPAN_FEW_COOLDOWN_MAX_MS,
  UCAPAN_FEW_COOLDOWN_MIN_MS,
  UCAPAN_LIFESPAN_MAX_MS,
  UCAPAN_LIFESPAN_MIN_MS,
  UCAPAN_MANY_COOLDOWN_MAX_MS,
  UCAPAN_MANY_COOLDOWN_MIN_MS,
  UCAPAN_MAX_ACTIVE_DESKTOP,
  UCAPAN_MAX_ACTIVE_NARROW,
  UCAPAN_OFFSET_X_VARIANCE_PX,
  computeUcapanConcurrencyCap,
  computeUcapanLifespanMs,
  computeUcapanMotionOffsets,
  computeUcapanSpawnDelayMs,
  createUcapanQueueState,
  removeUcapanParticle,
  spawnNextUcapanParticle,
  syncUcapanWishes,
} from './ucapanParticles'

function makeWish(
  id: string,
  overrides?: Partial<EventWish>,
): EventWish {
  return {
    id,
    eventId: 'ev-1',
    guestId: null,
    authorName: `Tamu ${id}`,
    message: `Selamat menempuh hidup baru, semoga selalu berbahagia (${id}).`,
    moderationStatus: 'approved',
    createdAt: '2026-12-23T12:00:00Z',
    moderatedAt: '2026-12-23T12:01:00Z',
    ...overrides,
  }
}

describe('ucapanParticles (antrean, loop tenang, batas serentak, & prioritas Realtime)', () => {
  it('tidak memunculkan partikel apa pun saat daftar ucapan kosong atau belum ada yang disetujui', () => {
    expect(computeUcapanConcurrencyCap(0, true)).toBe(0)
    expect(computeUcapanConcurrencyCap(0, false)).toBe(0)

    let state = createUcapanQueueState()
    state = syncUcapanWishes(state, [])
    expect(state.wishOrder).toEqual([])
    expect(state.active).toEqual([])

    const emptyAttempt = spawnNextUcapanParticle(state, { now: 1_000, isDesktop: true })
    expect(emptyAttempt.spawned).toBeNull()
    expect(emptyAttempt.state.active).toHaveLength(0)

    // Ucapan pending/rejected juga harus diabaikan
    state = syncUcapanWishes(state, [
      makeWish('w-pending', { moderationStatus: 'pending' }),
      makeWish('w-rejected', { moderationStatus: 'rejected' }),
    ])
    const unapprovedAttempt = spawnNextUcapanParticle(state, { now: 2_000, isDesktop: true })
    expect(unapprovedAttempt.spawned).toBeNull()
    expect(unapprovedAttempt.state.wishOrder).toEqual([])
  })

  it('melakukan loop aman untuk 1 ucapan dengan batas maksimal 1 tampil dan jeda tenang 4500–6000ms', () => {
    expect(computeUcapanConcurrencyCap(1, true)).toBe(1)
    expect(computeUcapanConcurrencyCap(1, false)).toBe(1)

    for (let seq = 0; seq < 20; seq++) {
      const delay = computeUcapanSpawnDelayMs(1, seq)
      expect(delay).toBeGreaterThanOrEqual(UCAPAN_FEW_COOLDOWN_MIN_MS)
      expect(delay).toBeLessThanOrEqual(UCAPAN_FEW_COOLDOWN_MAX_MS)
    }

    let state = syncUcapanWishes(createUcapanQueueState(), [makeWish('w1')])

    const first = spawnNextUcapanParticle(state, { now: 1_000, isDesktop: true })
    expect(first.spawned?.wish.id).toBe('w1')
    expect(first.state.active).toHaveLength(1)
    state = first.state

    // Selama partikel pertama masih aktif, tidak boleh muncul duplikat berdampingan
    const blocked = spawnNextUcapanParticle(state, { now: 5_000, isDesktop: true })
    expect(blocked.spawned).toBeNull()
    expect(blocked.state.active).toHaveLength(1)

    // Setelah partikel pertama selesai lifespannya, ucapan yang sama muncul ulang secara tenang
    const afterDone = removeUcapanParticle(state, first.spawned!.instanceId)
    expect(afterDone.active).toHaveLength(0)

    const looped = spawnNextUcapanParticle(afterDone, { now: 15_000, isDesktop: true })
    expect(looped.spawned?.wish.id).toBe('w1')
    expect(looped.spawned?.instanceId).not.toBe(first.spawned?.instanceId)
    expect(looped.spawned?.lane).not.toBe(first.spawned?.lane)
    expect(looped.state.active).toHaveLength(1)
  })

  it('melakukan loop aman untuk 2–3 ucapan tanpa melampaui batas maksimal 2 dan tanpa duplikat aktif', () => {
    expect(computeUcapanConcurrencyCap(2, true)).toBe(2)
    expect(computeUcapanConcurrencyCap(3, true)).toBe(2)
    expect(computeUcapanConcurrencyCap(3, false)).toBe(2)

    for (const count of [2, 3, 4]) {
      for (let seq = 0; seq < 15; seq++) {
        const delay = computeUcapanSpawnDelayMs(count, seq)
        expect(delay).toBeGreaterThanOrEqual(UCAPAN_FEW_COOLDOWN_MIN_MS)
        expect(delay).toBeLessThanOrEqual(UCAPAN_FEW_COOLDOWN_MAX_MS)
      }
    }

    let state = syncUcapanWishes(createUcapanQueueState(), [
      makeWish('w1'),
      makeWish('w2'),
      makeWish('w3'),
    ])

    const s1 = spawnNextUcapanParticle(state, { now: 1_000, isDesktop: true })
    expect(s1.spawned?.wish.id).toBe('w1')
    state = s1.state

    const s2 = spawnNextUcapanParticle(state, { now: 6_000, isDesktop: true })
    expect(s2.spawned?.wish.id).toBe('w2')
    expect(s2.spawned?.lane).not.toBe(s1.spawned?.lane)
    state = s2.state

    // Sudah 2 aktif -> spawn ke-3 tertahan hingga salah satu selesai
    const capped = spawnNextUcapanParticle(state, { now: 7_000, isDesktop: true })
    expect(capped.spawned).toBeNull()
    expect(capped.state.active).toHaveLength(2)

    // Begitu w1 selesai, w3 muncul
    state = removeUcapanParticle(state, s1.spawned!.instanceId)
    const s3 = spawnNextUcapanParticle(state, { now: 11_000, isDesktop: true })
    expect(s3.spawned?.wish.id).toBe('w3')
    state = s3.state

    // Begitu w2 selesai, antrean terisi ulang & memunculkan w1 (bukan w3 yang masih aktif)
    state = removeUcapanParticle(state, s2.spawned!.instanceId)
    const s4 = spawnNextUcapanParticle(state, { now: 16_000, isDesktop: true })
    expect(s4.spawned?.wish.id).toBe('w1')
    expect(new Set(s4.state.active.map((p) => p.wish.id)).size).toBe(2)
  })

  it('menegakkan batas serentak 3 desktop / 2 layar sempit, jeda 3200–4200ms, dan parameter gerak GPU untuk 5+ ucapan', () => {
    expect(computeUcapanConcurrencyCap(5, true)).toBe(UCAPAN_MAX_ACTIVE_DESKTOP)
    expect(computeUcapanConcurrencyCap(5, false)).toBe(UCAPAN_MAX_ACTIVE_NARROW)
    expect(computeUcapanConcurrencyCap(12, true)).toBe(3)
    expect(computeUcapanConcurrencyCap(12, false)).toBe(2)

    for (let seq = 0; seq < 25; seq++) {
      const delay = computeUcapanSpawnDelayMs(6, seq)
      expect(delay).toBeGreaterThanOrEqual(UCAPAN_MANY_COOLDOWN_MIN_MS)
      expect(delay).toBeLessThanOrEqual(UCAPAN_MANY_COOLDOWN_MAX_MS)

      const life = computeUcapanLifespanMs(`w-${seq}`, seq)
      expect(life).toBeGreaterThanOrEqual(UCAPAN_LIFESPAN_MIN_MS)
      expect(life).toBeLessThanOrEqual(UCAPAN_LIFESPAN_MAX_MS)

      const offsets = computeUcapanMotionOffsets(`w-${seq}`, seq)
      expect(offsets.offsetXPx).toBeGreaterThanOrEqual(-UCAPAN_OFFSET_X_VARIANCE_PX)
      expect(offsets.offsetXPx).toBeLessThanOrEqual(UCAPAN_OFFSET_X_VARIANCE_PX)
    }

    const wishes = [makeWish('w1'), makeWish('w2'), makeWish('w3'), makeWish('w4'), makeWish('w5')]
    let desktopState = syncUcapanWishes(createUcapanQueueState(), wishes)
    for (let i = 0; i < 3; i++) {
      const res = spawnNextUcapanParticle(desktopState, { now: 1_000 + i * 3_400, isDesktop: true })
      expect(res.spawned).not.toBeNull()
      desktopState = res.state
    }
    // 3 partikel aktif di desktop menempati 3 lajur berbeda & ke-4 ditahan
    expect(desktopState.active).toHaveLength(3)
    expect(new Set(desktopState.active.map((p) => p.lane)).size).toBe(3)
    expect(spawnNextUcapanParticle(desktopState, { now: 8_000, isDesktop: true }).spawned).toBeNull()

    // Di layar sempit, maksimal 2 partikel aktif
    let narrowState = syncUcapanWishes(createUcapanQueueState(), wishes)
    narrowState = spawnNextUcapanParticle(narrowState, { now: 1_000, isDesktop: false }).state
    narrowState = spawnNextUcapanParticle(narrowState, { now: 4_500, isDesktop: false }).state
    expect(narrowState.active).toHaveLength(2)
    expect(spawnNextUcapanParticle(narrowState, { now: 7_500, isDesktop: false }).spawned).toBeNull()
  })

  it('memprioritaskan ucapan Realtime baru di paling depan antrean mendahului ucapan loop', () => {
    const initial = [makeWish('w1'), makeWish('w2'), makeWish('w3'), makeWish('w4'), makeWish('w5')]
    let state = syncUcapanWishes(createUcapanQueueState(), initial)

    // Spawn 1 ucapan awal (w1) -> antrean tersisa [w2, w3, w4, w5]
    const s1 = spawnNextUcapanParticle(state, { now: 1_000, isDesktop: true })
    expect(s1.spawned?.wish.id).toBe('w1')
    expect(s1.spawned?.isRealtime).toBe(false)
    state = s1.state

    // Poll ulang data identik tidak mengubah antrean atau memicu tanda realtime
    const afterPoll = syncUcapanWishes(state, initial)
    expect(afterPoll).toBe(state)

    // Ucapan Realtime baru (w-live) tiba dari Supabase
    const withRealtime = [makeWish('w-live'), ...initial]
    state = syncUcapanWishes(state, withRealtime)
    expect(state.queue[0]).toBe('w-live')

    // Ketukan berikutnya langsung memunculkan w-live mendahului w2..w5
    const s2 = spawnNextUcapanParticle(state, { now: 4_500, isDesktop: true })
    expect(s2.spawned?.wish.id).toBe('w-live')
    expect(s2.spawned?.isRealtime).toBe(true)
    state = s2.state

    // Ketukan setelahnya kembali melanjutkan antrean normal (w2)
    const s3 = spawnNextUcapanParticle(state, { now: 8_000, isDesktop: true })
    expect(s3.spawned?.wish.id).toBe('w2')
    expect(s3.spawned?.isRealtime).toBe(false)
  })

  it('segera menghapus partikel aktif & antrean bila ucapan ditolak atau dihapus admin', () => {
    const w1 = makeWish('w1')
    const w2 = makeWish('w2')
    const w3 = makeWish('w3')
    let state = syncUcapanWishes(createUcapanQueueState(), [w1, w2, w3])

    state = spawnNextUcapanParticle(state, { now: 1_000, isDesktop: true }).state
    expect(state.active.map((p) => p.wish.id)).toEqual(['w1'])

    // Admin menolak w1 dan menghapus w2 -> hanya w3 tersisa
    state = syncUcapanWishes(state, [
      { ...w1, moderationStatus: 'rejected' },
      w3,
    ])
    expect(state.active).toHaveLength(0)
    expect(state.queue).toEqual(['w3'])

    const next = spawnNextUcapanParticle(state, { now: 2_000, isDesktop: true })
    expect(next.spawned?.wish.id).toBe('w3')
  })
})
