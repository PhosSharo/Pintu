import 'fake-indexeddb/auto'
import Dexie from 'dexie'
import { describe, expect, it } from 'vitest'
import {
  DEFAULT_ADMIN_PIN,
  DEFAULT_EVENT_ID,
  DEFAULT_REGISTRASI_PIN,
  DEFAULT_ROOM_ID,
  DEFAULT_TENANT_ID,
  DEFAULT_USHER_PIN,
  PintuDB,
  WEDDING_ID,
  exportBackup,
  parseBackup,
  restoreBackup,
} from './db'
import { verifyPinSync } from '../lib/pinHash'

describe('Migrasi Skema PintuDB v2 -> v5, Konversi Fasilitas vs Area & Multi-Ruangan', () => {
  it('memigrasikan database Dexie v2 ke v5: kursi individual, Fasilitas vs Area, pelebaran label terpotong tanpa geser anchor, dan ruangan bawaan', async () => {
    const dbName = `pintu-migration-test-${Date.now()}`

    const v2 = new Dexie(dbName)
    v2.version(1).stores({
      wedding: 'id',
      guests: 'id, tableId, name, isWalkIn',
      seatTables: 'id, name',
      arrivals: 'id, guestId, arrivedAt',
    })
    v2.version(2).stores({
      wedding: 'id',
      guests: 'id, tableId, name, isWalkIn',
      seatTables: 'id, name',
      arrivals: 'id, guestId, arrivedAt',
      floorBlocks: 'id, kind',
    })

    await v2.open()
    await v2.table('wedding').put({
      id: WEDDING_ID,
      name: 'Pernikahan Lama',
      date: '2026-12-12',
      customCategories: ['Keluarga', 'Teman'],
      createdAt: '2026-01-01T00:00:00.000Z',
      updatedAt: '2026-01-01T00:00:00.000Z',
    })
    await v2.table('seatTables').bulkAdd([
      {
        id: 'tb-vip',
        name: 'VIP A',
        capacity: 4,
        x: 160,
        y: 176,
        shape: 'round',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'tb-reg',
        name: 'Meja 1',
        capacity: 6,
        shape: 'rect',
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    await v2.table('guests').bulkAdd([
      {
        id: 'g-vip',
        title: 'Bpk.',
        name: 'Hendra',
        peopleInvited: 2,
        category: 'Keluarga',
        tableId: 'tb-vip',
        isVip: true,
        note: 'Dekat panggung',
        isWalkIn: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'g-reg',
        name: 'Rizky',
        peopleInvited: 3,
        category: 'Teman',
        tableId: 'tb-reg',
        isVip: false,
        note: '',
        isWalkIn: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'g-unassigned',
        name: 'Fajar',
        peopleInvited: 1,
        tableId: null,
        isVip: false,
        note: '',
        isWalkIn: false,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    await v2.table('arrivals').add({
      id: 'arr-1',
      guestId: 'g-vip',
      peopleArrived: 2,
      arrivedAt: '2026-12-12T10:00:00.000Z',
      createdAt: '2026-12-12T10:00:00.000Z',
      updatedAt: '2026-12-12T10:00:00.000Z',
    })
    await v2.table('floorBlocks').bulkAdd([
      {
        id: 'blk-1',
        label: 'Pelaminan',
        kind: 'stage',
        x: 200,
        y: 32,
        width: 400,
        height: 96,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'blk-prasmanan',
        label: 'Prasmanan',
        kind: 'label',
        x: 320,
        y: 80,
        width: 96, // terlalu sempit di data lama -> harus dilebarkan otomatis tanpa menggeser (x, y)
        height: 48,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
      {
        id: 'blk-keluarga',
        label: 'Keluarga',
        kind: 'label',
        x: 120,
        y: 420,
        width: 220,
        height: 56,
        createdAt: '2026-01-01T00:00:00.000Z',
        updatedAt: '2026-01-01T00:00:00.000Z',
      },
    ])
    v2.close()

    const latest = new PintuDB(dbName)
    await latest.open()

    const wedding = await latest.wedding.get(WEDDING_ID)
    expect(wedding?.tenantId).toBe(DEFAULT_TENANT_ID)
    expect(wedding?.eventId).toBe(DEFAULT_EVENT_ID)
    expect(wedding?.seatedTrackingEnabled).toBe(false)
    expect(verifyPinSync(DEFAULT_ADMIN_PIN, wedding!.adminPinHash!, DEFAULT_EVENT_ID)).toBe(true)
    expect(wedding?.convertedFacilityLabels).toEqual(expect.arrayContaining(['Pelaminan', 'Prasmanan']))
    expect(wedding?.convertedFacilityLabels).not.toContain('Keluarga')

    // Ruangan bawaan Lantai 1 terbuat dan ditempelkan ke semua objek denah
    const rooms = await latest.rooms.toArray()
    expect(rooms).toHaveLength(1)
    expect(rooms[0].id).toBe(DEFAULT_ROOM_ID)

    const tables = await latest.seatTables.toArray()
    expect(tables).toHaveLength(2)
    for (const tb of tables) {
      expect(tb.tenantId).toBe(DEFAULT_TENANT_ID)
      expect(tb.eventId).toBe(DEFAULT_EVENT_ID)
      expect(tb.roomId).toBe(DEFAULT_ROOM_ID)
      expect(tb.width).toBeGreaterThan(0)
      expect(tb.height).toBeGreaterThan(0)
    }

    const chairs = await latest.chairs.toArray()
    expect(chairs).toHaveLength(10)

    const vipGuest = await latest.guests.get('g-vip')
    expect(vipGuest?.tier).toBe('VIP')
    expect(vipGuest?.attendanceStatus).toBe('hadir')
    expect(vipGuest?.chairIds).toHaveLength(2)

    const prasmanan = await latest.floorBlocks.get('blk-prasmanan')
    expect(prasmanan?.elementType).toBe('fasilitas')
    expect(prasmanan?.x).toBe(320)
    expect(prasmanan?.y).toBe(80)
    expect(prasmanan!.width).toBeGreaterThanOrEqual(160) // diperlebar otomatis tanpa menggeser anchor

    const keluarga = await latest.floorBlocks.get('blk-keluarga')
    expect(keluarga?.elementType).toBe('area')
    expect(keluarga?.roomId).toBe(DEFAULT_ROOM_ID)

    const staff = await latest.staff.toArray()
    const regStaff = staff.find((s) => s.role === 'registrasi')!
    const usherStaff = staff.find((s) => s.role === 'usher')!
    expect(verifyPinSync(DEFAULT_REGISTRASI_PIN, regStaff.pinHash, DEFAULT_EVENT_ID)).toBe(true)
    expect(verifyPinSync(DEFAULT_USHER_PIN, usherStaff.pinHash, DEFAULT_EVENT_ID)).toBe(true)

    // Store rundownItems v6 tersedia dan siap dipakai
    expect(await latest.rundownItems.count()).toBe(0)

    latest.close()
    await Dexie.delete(dbName)
  })

  it('memulihkan berkas JSON cadangan versi 2 lama ke skema terbaru v5 dengan aman', async () => {
    const dbName = `pintu-restore-v2-${Date.now()}`
    const targetDb = new PintuDB(dbName)
    await targetDb.open()

    const legacyJson = JSON.stringify({
      app: 'pintu',
      version: 2,
      exportedAt: '2026-05-01T00:00:00.000Z',
      wedding: {
        id: 'wedding',
        name: 'Acara Cadangan V2',
        date: '2026-08-17',
        customCategories: ['VIP Keluarga'],
        createdAt: '2026-05-01T00:00:00.000Z',
        updatedAt: '2026-05-01T00:00:00.000Z',
      },
      tables: [
        {
          id: 't1',
          name: 'Meja Kecil',
          capacity: 2,
          createdAt: '2026-05-01T00:00:00.000Z',
          updatedAt: '2026-05-01T00:00:00.000Z',
        },
      ],
      guests: [
        {
          id: 'g1',
          name: 'Keluarga Besar',
          peopleInvited: 4,
          tableId: 't1',
          isVip: false,
          note: '',
          isWalkIn: false,
          createdAt: '2026-05-01T00:00:00.000Z',
          updatedAt: '2026-05-01T00:00:00.000Z',
        },
      ],
      arrivals: [],
    })

    await restoreBackup(parseBackup(legacyJson), targetDb)

    const rooms = await targetDb.rooms.toArray()
    expect(rooms).toHaveLength(1)
    const chairs = await targetDb.chairs.where('tableId').equals('t1').toArray()
    expect(chairs).toHaveLength(4)
    const guest = await targetDb.guests.get('g1')
    expect(guest?.chairIds).toHaveLength(4)
    expect(guest?.tier).toBe('Reguler')

    // Simpan sesi rundown v6, ekspor cadangan v6, lalu pulihkan kembali dengan utuh
    await targetDb.rundownItems.put({
      id: 'rd-1',
      tenantId: DEFAULT_TENANT_ID,
      eventId: DEFAULT_EVENT_ID,
      startTime: '18:30',
      endTime: '19:00',
      title: 'Kirab Pengantin',
      pic: 'MC & Usher',
      location: 'Pelaminan',
      roleTarget: 'usher',
      notes: 'Sterilkan jalur tengah',
      status: 'berlangsung',
      isImportant: true,
      order: 0,
      createdAt: '2026-05-01T00:00:00.000Z',
      updatedAt: '2026-05-01T00:00:00.000Z',
    })
    const exported = await exportBackup(targetDb)
    expect(exported.version).toBe(6)
    expect(exported.rundownItems).toHaveLength(1)

    await targetDb.rundownItems.clear()
    await restoreBackup(parseBackup(JSON.stringify(exported)), targetDb)
    const restoredRd = await targetDb.rundownItems.get('rd-1')
    expect(restoredRd?.title).toBe('Kirab Pengantin')
    expect(restoredRd?.status).toBe('berlangsung')
    expect(restoredRd?.isImportant).toBe(true)

    targetDb.close()
    await Dexie.delete(dbName)
  })
})
