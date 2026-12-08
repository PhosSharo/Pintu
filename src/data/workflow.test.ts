import 'fake-indexeddb/auto'
import { describe, expect, it, beforeEach } from 'vitest'
import { db, initDatabase } from './db'
import {
  addFloorRoom,
  addWalkIn,
  assignGuest,
  assignGuestToChair,
  assignGuestToLooseChairs,
  attachChairsToTable,
  autoLayoutTableChairs,
  bulkAddSeatingElements,
  checkIn,
  deleteFloorRoom,
  deleteRundownItem,
  detachChairsFromTable,
  loadRundownTemplate,
  markAllArrivedGuestsSeated,
  markGuestTidakHadir,
  moveSingleGuestSeat,
  releaseAllGuestChairs,
  renameFloorRoom,
  reorderRundownItem,
  resetAllData,
  resetAllRundownStatuses,
  resolveGuestChangeRequest,
  restoreGuestChairs,
  restoreGuestFromTidakHadir,
  saveGuest,
  saveRundownItem,
  setChairSeatedState,
  setElementsLocked,
  setRundownItemStatus,
  setSeatedTrackingEnabled,
  sortRundownItems,
  submitGuestChangeRequest,
  toggleChairSeatedState,
  updateChairSeatCount,
} from './repository'
import { loginWithPin, unlockTabletRoleChange } from '../lib/auth'
import { resolveDefaultDenahMode } from '../features/floorplan/FloorPlanScreen'
import { canonicalizeChairGeometry, computeTableUnitBounds, DEFAULT_RECT_SIZE, flipAngle } from './geometry'

async function switchRole(role: 'registrasi' | 'usher') {
  const w = await db.wedding.get('wedding')
  unlockTabletRoleChange({
    adminPin: '9900',
    adminPinHash: w?.adminPinHash,
    eventId: w!.eventId,
    nextRole: null,
  })
  const staff = await db.staff.toArray()
  const res = loginWithPin({
    pin: role === 'registrasi' ? '1111' : '2222',
    expectedRole: role,
    staffList: staff,
    eventId: w!.eventId,
  })
  expect(res.ok).toBe(true)
}

describe('Alur Peran, Permintaan Perubahan, Multi-Ruangan, Meja Tanpa Kursi & Kursi Rombongan', () => {
  beforeEach(async () => {
    await initDatabase()
    await resetAllData()
    await switchRole('usher')
  })

  it('menentukan mode awal Denah berdasarkan tanggal acara (Atur Denah sebelum tanggal / kosong, Pantau Acara pada hari-H)', () => {
    expect(resolveDefaultDenahMode('')).toBe('atur')
    expect(resolveDefaultDenahMode(undefined)).toBe('atur')
    expect(resolveDefaultDenahMode('2099-12-31')).toBe('atur')
    expect(resolveDefaultDenahMode('2020-01-01')).toBe('pantau')
  })

  it('mendukung multi-ruangan, meja tanpa kursi, pasang/lepas kursi mandiri + auto-layout, kunci objek, dan pindah 1 kursi dari rombongan', async () => {
    const room2Id = await addFloorRoom('Lantai 2')
    await renameFloorRoom(room2Id, 'Ballroom Atas')
    expect((await db.rooms.get(room2Id))?.name).toBe('Ballroom Atas')

    // Buat Meja Saja (0 kursi) di Ballroom Atas
    const tableOnly = await bulkAddSeatingElements({
      includeTable: true,
      tableShape: 'rect',
      tableName: 'VIP Utama',
      chairCount: 0,
      roomId: room2Id,
      originX: 300,
      originY: 300,
    })
    expect(tableOnly.tableId).toBeTruthy()
    expect(tableOnly.chairIds).toHaveLength(0)
    expect((await db.seatTables.get(tableOnly.tableId!))?.capacity).toBe(0)

    // Buat 4 kursi mandiri + 1 sofa, lalu pasang 4 kursi mandiri ke VIP Utama
    const loose = await bulkAddSeatingElements({
      includeTable: false,
      chairCount: 4,
      chairKind: 'single',
      roomId: room2Id,
      originX: 500,
      originY: 300,
    })
    const extraSofa = await bulkAddSeatingElements({
      includeTable: false,
      chairCount: 1,
      chairKind: 'sofa',
      seatCountPerChair: 2,
      roomId: room2Id,
      originX: 640,
      originY: 300,
    })
    await updateChairSeatCount(extraSofa.chairIds[0], 3)
    expect((await db.chairs.get(extraSofa.chairIds[0]))?.seatCount).toBe(3)

    await attachChairsToTable(loose.chairIds, tableOnly.tableId!, true)
    expect((await db.seatTables.get(tableOnly.tableId!))?.capacity).toBe(4)
    await autoLayoutTableChairs(tableOnly.tableId!, 'two_sides')

    // Lepas 1 kursi kembali menjadi kursi mandiri
    const detachedId = loose.chairIds[3]
    await detachChairsFromTable([detachedId])
    expect((await db.chairs.get(detachedId))?.tableId).toBeNull()
    expect((await db.seatTables.get(tableOnly.tableId!))?.capacity).toBe(3)

    // Kunci meja beserta kursi anaknya
    await setElementsLocked([{ kind: 'table', id: tableOnly.tableId! }], true)
    expect((await db.seatTables.get(tableOnly.tableId!))?.locked).toBe(true)
    await setElementsLocked([{ kind: 'table', id: tableOnly.tableId! }], false)

    // Tambah tamu rombongan 3 orang (oleh Meja Registrasi), lalu tempatkan oleh Usher & pindahkan HANYA kursi #2 ke sofa mandiri
    await switchRole('registrasi')
    const hendriId = await saveGuest({
      title: 'Bpk.',
      name: 'Hendri',
      peopleInvited: 3,
      tier: 'VIP',
      tableId: null,
      note: '',
    })

    await switchRole('usher')
    await assignGuest(hendriId, tableOnly.tableId!)
    const hendriBefore = await db.guests.get(hendriId)
    expect(hendriBefore?.chairIds).toHaveLength(3)
    const [c1, c2, c3] = hendriBefore!.chairIds

    // Pindahkan hanya 1 kursi (#2) ke sofa mandiri tanpa mencabut kursi #1 dan #3
    const moveRes = await moveSingleGuestSeat(hendriId, c2, extraSofa.chairIds[0])
    expect(moveRes.status).toBe('placed')
    const hendriAfter = await db.guests.get(hendriId)
    expect(hendriAfter?.chairIds).toEqual([c1, extraSofa.chairIds[0], c3])
    expect((await db.chairs.get(c2))?.guestId).toBeNull()
    expect((await db.chairs.get(c1))?.guestId).toBe(hendriId)
    expect((await db.chairs.get(extraSofa.chairIds[0]))?.guestId).toBe(hendriId)

    // Hapus ruangan kedua -> tamu otomatis kembali ke Belum Ada Kursi dengan aman
    const fallbackRoom = await deleteFloorRoom(room2Id)
    expect(fallbackRoom).toBeTruthy()
    expect((await db.guests.get(hendriId))?.chairIds).toEqual([])
  })

  it('menegakkan izin peran ketat, mempertahankan kursi merah, dan memproses alur Ajukan Perubahan Usher -> Persetujuan Registrasi', async () => {
    const { tableId, chairIds } = await bulkAddSeatingElements({
      includeTable: true,
      tableName: 'VIP 1',
      chairCount: 4,
      originX: 200,
      originY: 200,
    })

    // Usher TIDAK diizinkan menambah/mengedit tamu atau menandai hadir / tidak hadir secara langsung
    await expect(
      saveGuest({ name: 'Ilegal Oleh Usher', peopleInvited: 2, tier: 'Reguler', tableId: null, note: '' }),
    ).rejects.toThrow()

    // Beralih ke Meja Registrasi untuk mendaftarkan tamu & menandai Tidak Hadir
    await switchRole('registrasi')
    const g1 = await saveGuest({
      name: 'Tamu Batal',
      peopleInvited: 1,
      tier: 'VIP',
      tableId: null,
      note: '',
    })
    const g2 = await saveGuest({
      name: 'Tamu Rombongan',
      peopleInvited: 2,
      tier: 'Reguler',
      tableId: null,
      note: '',
    })

    // Meja Registrasi TIDAK diizinkan menempatkan kursi
    await expect(assignGuest(g1, tableId)).rejects.toThrow(/Registrasi/)

    // Usher menempatkan g1 ke kursi pertama
    await switchRole('usher')
    await assignGuestToChair(g1, chairIds[0])
    const redChairId = chairIds[0]

    // Usher TIDAK boleh langsung menandai Tidak Hadir atau Check-in
    await expect(markGuestTidakHadir(g1)).rejects.toThrow(/Registrasi/)
    await expect(checkIn(g2, 2)).rejects.toThrow(/Registrasi/)

    // Meja Registrasi menandai g1 Tidak Hadir -> kursi tetap dipegang (kursi merah!)
    await switchRole('registrasi')
    await markGuestTidakHadir(g1)
    expect((await db.guests.get(g1))?.attendanceStatus).toBe('tidak_hadir')
    expect((await db.guests.get(g1))?.chairIds).toEqual([redChairId])
    expect((await db.chairs.get(redChairId))?.guestId).toBe(g1)

    // Pulihkan lalu tandai Tidak Hadir kembali
    await restoreGuestFromTidakHadir(g1)
    expect((await db.guests.get(g1))?.attendanceStatus).toBe('belum_hadir')
    await markGuestTidakHadir(g1)

    // Registrasi mencatat walk-in, lalu Usher mengalihkan kursi merah ke walk-in -> otomatis status duduk = 'duduk'
    const wiId = await addWalkIn({
      name: 'Tamu Pengganti Walkin',
      people: 1,
      tier: 'Umum',
    })

    await switchRole('usher')
    await assignGuestToChair(wiId, redChairId)
    const updatedChair = await db.chairs.get(redChairId)
    expect(updatedChair?.guestId).toBe(wiId)
    expect(updatedChair?.seatedState).toBe('duduk')
    expect((await db.guests.get(g1))?.chairIds).toEqual([])

    // Usher menempatkan g2 dan mengajukan perubahan ("Ajukan Perubahan") ke Meja Registrasi
    await assignGuestToChair(g2, chairIds[1])
    const reqId = await submitGuestChangeRequest({
      guestId: g2,
      requestedAttendance: 'hadir',
      requestedArrivedCount: 3,
      requestedPeopleInvited: 3,
      requestedTier: 'VIP',
      note: 'Sudah duduk bersama 3 anggota keluarga',
    })
    const pendingReq = await db.changeRequests.get(reqId)
    expect(pendingReq?.status).toBe('menunggu')
    expect(pendingReq?.requesterRole).toBe('usher')

    // Usher tidak boleh menyetujui permintaannya sendiri
    await expect(resolveGuestChangeRequest(reqId, 'disetujui')).rejects.toThrow()

    // Meja Registrasi menyetujui permintaan dalam 1 ketukan -> data tamu & kehadiran diperbarui + mencatat pemohon & penyetuju
    await switchRole('registrasi')
    await resolveGuestChangeRequest(reqId, 'disetujui')
    const resolvedReq = await db.changeRequests.get(reqId)
    expect(resolvedReq?.status).toBe('disetujui')
    expect(resolvedReq?.approverRole).toBe('registrasi')
    expect(resolvedReq?.resolvedAt).toBeTruthy()

    const g2Updated = await db.guests.get(g2)
    expect(g2Updated?.attendanceStatus).toBe('hadir')
    expect(g2Updated?.peopleInvited).toBe(3)
    expect(g2Updated?.tier).toBe('VIP')

    // Pelacakan duduk oleh Usher
    await switchRole('usher')
    await setSeatedTrackingEnabled(true)
    await setChairSeatedState(chairIds[1], 'sedang_pergi')
    expect((await db.chairs.get(chairIds[1]))?.seatedState).toBe('sedang_pergi')
    const toggled = await toggleChairSeatedState(redChairId)
    expect(toggled).toBe('sedang_pergi')

    const marked = await markAllArrivedGuestsSeated()
    expect(marked).toBeGreaterThanOrEqual(2)
    expect((await db.chairs.get(chairIds[1]))?.seatedState).toBe('duduk')

    await releaseAllGuestChairs(g2)
    expect((await db.chairs.get(chairIds[1]))?.guestId).toBeNull()
  })

  it('mengelola Susunan Acara (Rundown) CRUD, urutan, template, dan perpindahan sesi berlangsung otomatis bagi Registrasi & Usher', async () => {
    // Meja Registrasi memuat template resepsi dan menambah sesi kustom
    await switchRole('registrasi')
    const tplCount = await loadRundownTemplate(true)
    expect(tplCount).toBeGreaterThanOrEqual(7)

    const customId = await saveRundownItem({
      startTime: '17:00',
      endTime: '17:15',
      title: 'Doa Pembuka Panitia',
      pic: 'Koordinator EO',
      location: 'Meja Registrasi',
      roleTarget: 'registrasi',
      isImportant: false,
      notes: 'Sebelum pintu dibuka',
    })

    let sorted = sortRundownItems(await db.rundownItems.toArray())
    expect(sorted[0].id).toBe(customId)

    // Registrasi memulai sesi pertama -> status 'berlangsung'
    await setRundownItemStatus(customId, 'berlangsung')
    expect((await db.rundownItems.get(customId))?.status).toBe('berlangsung')

    // Usher juga dapat memperbarui sesi, memulai sesi berikutnya (otomatis menyelesaikan sesi sebelumnya), menggeser urutan, & menghapus
    await switchRole('usher')
    const secondId = sorted[1].id
    await setRundownItemStatus(secondId, 'berlangsung', { exclusiveActive: true })
    expect((await db.rundownItems.get(customId))?.status).toBe('selesai')
    expect((await db.rundownItems.get(secondId))?.status).toBe('berlangsung')

    await saveRundownItem(
      {
        startTime: sorted[1].startTime,
        endTime: sorted[1].endTime,
        title: 'Briefing Akhir Tim Lapangan',
        pic: 'Koordinator & Usher',
        location: 'Ballroom',
        roleTarget: 'semua',
        isImportant: true,
        notes: 'Catatan diperbarui oleh Usher',
      },
      secondId,
    )
    expect((await db.rundownItems.get(secondId))?.title).toBe('Briefing Akhir Tim Lapangan')

    await reorderRundownItem(secondId, 'down')
    sorted = sortRundownItems(await db.rundownItems.toArray())
    expect(sorted.findIndex((x) => x.id === secondId)).toBeGreaterThanOrEqual(1)

    await resetAllRundownStatuses()
    expect((await db.rundownItems.toArray()).every((x) => x.status === 'belum')).toBe(true)

    await deleteRundownItem(customId)
    expect(await db.rundownItems.get(customId)).toBeUndefined()
  })

  it('memperbesar ukuran meja secara dinamis agar Kursi Panjang tidak tumpang tindih serta mendukung Balik Horizontal & Vertikal', async () => {
    // Buat meja persegi dengan 4 Kursi Panjang (masing-masing 4 dudukan -> bentang lebar ~136px)
    const created = await bulkAddSeatingElements({
      includeTable: true,
      tableShape: 'rect',
      tableName: 'Meja Lounge VIP',
      chairCount: 4,
      chairKind: 'sofa',
      seatCountPerChair: 4,
      originX: 400,
      originY: 400,
    })

    const tb = await db.seatTables.get(created.tableId!)
    expect(tb).toBeTruthy()
    // Lebar & tinggi meja wajib membesar melebihi ukuran bawaan (148x92) untuk memuat Kursi Panjang 4 dudukan di 4 sisi
    expect(tb!.width).toBeGreaterThan(DEFAULT_RECT_SIZE.width)
    expect(tb!.height).toBeGreaterThan(DEFAULT_RECT_SIZE.height)
    expect(tb!.capacity).toBe(16)

    const placedChairs = await db.chairs.where('tableId').equals(tb!.id).toArray()
    expect(placedChairs).toHaveLength(4)

    // Verifikasi tidak ada satupun AABB kursi panjang yang saling bertumpuk (overlap)
    const boxes = placedChairs.map((c) => computeTableUnitBounds(c, [], 0))
    for (let i = 0; i < boxes.length; i++) {
      for (let j = i + 1; j < boxes.length; j++) {
        const a = boxes[i]
        const b = boxes[j]
        const overlapX = a.x < b.x + b.width && a.x + a.width > b.x
        const overlapY = a.y < b.y + b.height && a.y + a.height > b.y
        expect(overlapX && overlapY).toBe(false)
      }
    }

    // Uji auto-layout 2 sisi berhadapan dengan 6 Kursi Panjang -> lebar meja membesar lebih lanjut bebas tumpang tindih
    const more = await bulkAddSeatingElements({
      includeTable: false,
      chairCount: 2,
      chairKind: 'sofa',
      seatCountPerChair: 3,
      originX: 600,
      originY: 400,
    })
    await attachChairsToTable(more.chairIds, tb!.id, false)
    await autoLayoutTableChairs(tb!.id, 'two_sides')
    const expandedTb = await db.seatTables.get(tb!.id)
    expect(expandedTb!.width).toBeGreaterThan(300)

    // Uji helper Balik Horizontal (Kiri <-> Kanan) & Balik Vertikal (Atas <-> Bawah)
    expect(flipAngle(90, 'horizontal')).toBe(270)
    expect(flipAngle(270, 'horizontal')).toBe(90)
    expect(flipAngle(0, 'vertical')).toBe(180)
    expect(flipAngle(180, 'vertical')).toBe(0)
    expect(flipAngle(45, 'horizontal')).toBe(315)
    expect(flipAngle(45, 'vertical')).toBe(135)

    // Kursi tunggal yang berdiri horizontal (0°) tetap membalik arah hadap bila diklik Balik Horizontal (fallback180)
    expect(flipAngle(0, 'horizontal', true)).toBe(180)

    // Kanonikalisasi kursi panjang tegak (portrait legacy) menjadi mendatar + rotasi ekuivalen
    const canon = canonicalizeChairGeometry({ x: 100, y: 100, width: 32, height: 104, rotation: 0 })
    expect(canon.width).toBe(104)
    expect(canon.height).toBe(32)
    expect(canon.rotation).toBe(270)
  })

  it('menempatkan tamu ke kursi tanpa meja secara pintar (utamakan sofa pas, atau kelompok kursi berdekatan) dan mendukung Undo/restore', async () => {
    // Buat 2 kursi tunggal + 1 sofa 3 dudukan + 1 sofa 6 dudukan tanpa meja, dan 1 meja reguler
    const singles = await bulkAddSeatingElements({
      includeTable: false,
      chairCount: 2,
      chairKind: 'single',
      originX: 100,
      originY: 100,
    })
    const sofa3 = await bulkAddSeatingElements({
      includeTable: false,
      chairCount: 1,
      chairKind: 'sofa',
      seatCountPerChair: 3,
      originX: 250,
      originY: 100,
    })
    const sofa6 = await bulkAddSeatingElements({
      includeTable: false,
      chairCount: 1,
      chairKind: 'sofa',
      seatCountPerChair: 6,
      originX: 450,
      originY: 100,
    })
    const tbl = await bulkAddSeatingElements({
      includeTable: true,
      tableName: 'Meja Reguler',
      chairCount: 4,
      originX: 700,
      originY: 100,
    })

    await switchRole('registrasi')
    const g3 = await saveGuest({ name: 'Keluarga Tiga', peopleInvited: 3, tier: 'VIP', tableId: null, note: '' })
    const g2 = await saveGuest({ name: 'Pasangan Dua', peopleInvited: 2, tier: 'Reguler', tableId: null, note: '' })
    const gPairSingles = await saveGuest({ name: 'Pasangan Kursi', peopleInvited: 2, tier: 'Umum', tableId: null, note: '' })

    await switchRole('usher')
    // Rombongan 3 orang harus memilih sofa 3 dudukan (bukan sofa 6 dudukan atau memecah kursi tunggal)
    const assigned3 = await assignGuestToLooseChairs(g3)
    expect(assigned3).toEqual(sofa3.chairIds)
    const g3Rec = await db.guests.get(g3)
    expect(g3Rec?.tableId).toBeNull()
    expect(g3Rec?.chairIds).toEqual(sofa3.chairIds)

    // Rombongan 2 orang berikutnya memilih sofa6 yang masih muat 1 unit
    const assigned2 = await assignGuestToLooseChairs(g2)
    expect(assigned2).toEqual(sofa6.chairIds)

    // Rombongan 2 orang ketiga: kedua sofa terisi, sehingga mengelompokkan 2 kursi tunggal berdekatan
    const assignedSingles = await assignGuestToLooseChairs(gPairSingles)
    expect(assignedSingles).toEqual(singles.chairIds)

    // Pindahkan Keluarga Tiga ke Meja Reguler lalu batalkan (restore) kembali ke kursi tanpa meja semula
    await assignGuest(g3, tbl.tableId!)
    expect((await db.guests.get(g3))?.tableId).toBe(tbl.tableId)
    expect((await db.chairs.get(sofa3.chairIds[0]))?.guestId).toBeNull()

    await restoreGuestChairs(g3, sofa3.chairIds, null)
    const restored = await db.guests.get(g3)
    expect(restored?.tableId).toBeNull()
    expect(restored?.chairIds).toEqual(sofa3.chairIds)
    expect((await db.chairs.get(sofa3.chairIds[0]))?.guestId).toBe(g3)
    expect(singles.chairIds).toHaveLength(2)
  })
})
