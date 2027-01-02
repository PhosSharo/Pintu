import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  WELCOME_BURST_FLOOR_MS,
  WELCOME_EXIT_MS,
  WELCOME_HOLD_MS,
  WELCOME_MAX_PENDING,
  WelcomeQueueController,
  type WelcomeGreetingItem,
  type WelcomeQueueState,
} from './welcomeQueue'

function makeGuest(id: string, name: string, isVip = false): WelcomeGreetingItem {
  return {
    id,
    guestId: `guest-${id}`,
    name,
    tableName: isVip ? 'VIP 1' : 'A2',
    isVip,
  }
}

describe('WelcomeQueueController (antrean Layar Sapa TV 15 detik)', () => {
  beforeEach(() => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-28T10:00:00.000Z'))
  })

  afterEach(() => {
    vi.useRealTimers()
  })

  it('menahan sambutan selama tepat 15 detik saat idle, lalu memudar bersih ke latar mempelai', () => {
    const states: WelcomeQueueState[] = []
    const ctrl = new WelcomeQueueController((s) => states.push(s))

    ctrl.enqueue(makeGuest('1', 'Bpk. Hendra Wijaya', true))
    expect(ctrl.getState()).toEqual({
      current: expect.objectContaining({ id: '1', name: 'Bpk. Hendra Wijaya', isVip: true }),
      leaving: false,
      pendingCount: 0,
    })

    // Masih bertahan pada 14.999 ms
    vi.advanceTimersByTime(WELCOME_HOLD_MS - 1)
    expect(ctrl.getState().current?.id).toBe('1')
    expect(ctrl.getState().leaving).toBe(false)

    // Tepat pada 15.000 ms mulai pudar keluar
    vi.advanceTimersByTime(1)
    expect(ctrl.getState().current?.id).toBe('1')
    expect(ctrl.getState().leaving).toBe(true)

    // Setelah durasi animasi keluar, kembali idle (latar mempelai)
    vi.advanceTimersByTime(WELCOME_EXIT_MS)
    expect(ctrl.getState()).toEqual({
      current: null,
      leaving: false,
      pendingCount: 0,
    })

    ctrl.dispose()
  })

  it('segera berpindah ke tamu berikutnya tanpa menunggu sisa 15 detik dan mereset timer 15 detik', () => {
    const ctrl = new WelcomeQueueController(() => {})

    ctrl.enqueue(makeGuest('1', 'Ibu Sari'))
    // 5 detik berlalu (>= 1,5 detik floor)
    vi.advanceTimersByTime(5_000)
    expect(ctrl.getState().current?.id).toBe('1')

    // Tamu kedua check-in: harus LANGSUNG tampil
    ctrl.enqueue(makeGuest('2', 'Bpk. Budi'))
    expect(ctrl.getState()).toEqual({
      current: expect.objectContaining({ id: '2', name: 'Bpk. Budi' }),
      leaving: false,
      pendingCount: 0,
    })

    // 11 detik kemudian (total 16 detik sejak tamu 1), tamu 2 HARUS masih tampil karena timer 15 detik di-reset
    vi.advanceTimersByTime(11_000)
    expect(ctrl.getState().current?.id).toBe('2')
    expect(ctrl.getState().leaving).toBe(false)

    // 4 detik lagi (genap 15 detik untuk tamu 2): mulai keluar lalu idle
    vi.advanceTimersByTime(4_000)
    expect(ctrl.getState().leaving).toBe(true)

    vi.advanceTimersByTime(WELCOME_EXIT_MS)
    expect(ctrl.getState().current).toBeNull()

    ctrl.dispose()
  })

  it('menegakkan batas minimum 1,5 detik saat beberapa tamu dipindai bersamaan agar nama terbaca', () => {
    const ctrl = new WelcomeQueueController(() => {})

    // 3 tamu dipindai dalam 200 ms
    ctrl.enqueue(makeGuest('1', 'Tamu Satu'))
    vi.advanceTimersByTime(100)
    ctrl.enqueue(makeGuest('2', 'Tamu Dua'))
    vi.advanceTimersByTime(100)
    ctrl.enqueue(makeGuest('3', 'Tamu Tiga'))

    // Pada t = 200 ms, Tamu Satu masih tampil, 2 tamu antre
    expect(ctrl.getState().current?.id).toBe('1')
    expect(ctrl.getState().pendingCount).toBe(2)

    // Pada t = 1.499 ms, Tamu Satu belum berkedip keluar
    vi.advanceTimersByTime(WELCOME_BURST_FLOOR_MS - 201)
    expect(ctrl.getState().current?.id).toBe('1')

    // Tepat pada t = 1.500 ms -> berganti ke Tamu Dua
    vi.advanceTimersByTime(1)
    expect(ctrl.getState().current?.id).toBe('2')
    expect(ctrl.getState().pendingCount).toBe(1)

    // 1.500 ms berikutnya -> berganti ke Tamu Tiga (terakhir di antrean)
    vi.advanceTimersByTime(WELCOME_BURST_FLOOR_MS)
    expect(ctrl.getState().current?.id).toBe('3')
    expect(ctrl.getState().pendingCount).toBe(0)

    // Tamu terakhir mendapat penuh 15 detik hold
    vi.advanceTimersByTime(WELCOME_HOLD_MS - 1)
    expect(ctrl.getState().current?.id).toBe('3')
    expect(ctrl.getState().leaving).toBe(false)

    vi.advanceTimersByTime(1)
    expect(ctrl.getState().leaving).toBe(true)

    vi.advanceTimersByTime(WELCOME_EXIT_MS)
    expect(ctrl.getState().current).toBeNull()

    ctrl.dispose()
  })

  it('membatalkan animasi keluar jika tamu baru tiba tepat saat sapaan lama sedang memudar', () => {
    const ctrl = new WelcomeQueueController(() => {})

    ctrl.enqueue(makeGuest('1', 'Tamu Awal'))
    vi.advanceTimersByTime(WELCOME_HOLD_MS)
    expect(ctrl.getState().leaving).toBe(true)

    // 100 ms di tengah fase leaving, tamu baru tiba
    vi.advanceTimersByTime(100)
    ctrl.enqueue(makeGuest('2', 'Tamu Baru'))
    expect(ctrl.getState()).toEqual({
      current: expect.objectContaining({ id: '2', name: 'Tamu Baru' }),
      leaving: false,
      pendingCount: 0,
    })

    // Pastikan timer exit lama tidak pernah menghapus Tamu Baru
    vi.advanceTimersByTime(WELCOME_EXIT_MS + 500)
    expect(ctrl.getState().current?.id).toBe('2')
    expect(ctrl.getState().leaving).toBe(false)

    ctrl.dispose()
  })

  it('membersihkan seluruh timer secara aman saat dispose dipanggil', () => {
    const onChange = vi.fn()
    const ctrl = new WelcomeQueueController(onChange)

    ctrl.enqueue(makeGuest('1', 'Tamu A'))
    ctrl.enqueue(makeGuest('2', 'Tamu B'))
    onChange.mockClear()

    ctrl.dispose()
    expect(vi.getTimerCount()).toBe(0)

    // Maju 30 detik + coba enqueue baru setelah dispose: tidak boleh ada callback lagi
    vi.advanceTimersByTime(30_000)
    ctrl.enqueue(makeGuest('3', 'Tamu C'))
    expect(onChange).not.toHaveBeenCalled()
  })

  it('membatasi antrean tunggu maksimal 10 check-in terbaru saat terjadi lonjakan tamu ballroom', () => {
    expect(WELCOME_MAX_PENDING).toBe(10)
    const shown: string[] = []
    const ctrl = new WelcomeQueueController((state) => {
      if (state.current && !state.leaving && shown[shown.length - 1] !== state.current.id) {
        shown.push(state.current.id)
      }
    })

    // 25 tamu check-in serentak dalam gelombang masuk ballroom
    ctrl.enqueue(makeGuest('g-1', 'Tamu 1'))
    for (let i = 2; i <= 25; i++) {
      ctrl.enqueue(makeGuest(`g-${i}`, `Tamu ${i}`))
    }

    // Antrean di memori tidak pernah melebihi 10 item
    expect(ctrl.getState().current?.id).toBe('g-1')
    expect(ctrl.getState().pendingCount).toBe(10)

    // Saat antrean dikuras, hanya 10 tamu terbaru (g-16..g-25) yang tersisa
    for (let step = 0; step < 10; step++) {
      vi.advanceTimersByTime(WELCOME_BURST_FLOOR_MS)
    }
    expect(ctrl.getState().pendingCount).toBe(0)
    expect(ctrl.getState().current?.id).toBe('g-25')
    expect(shown).toEqual([
      'g-1',
      'g-16',
      'g-17',
      'g-18',
      'g-19',
      'g-20',
      'g-21',
      'g-22',
      'g-23',
      'g-24',
      'g-25',
    ])

    ctrl.dispose()
  })
})
