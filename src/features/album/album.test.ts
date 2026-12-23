import { describe, expect, it } from 'vitest'
import { buildAlbumCoverPath, buildAlbumPhotoPaths } from '../../data/albumStorage'
import { matchPublicRoute } from '../../lib/publicRoutes'
import { mapAlbumError } from './albumApi'
import {
  buildSinglePhotoDownloadName,
  formatRevealCountdown,
  formatRevealCountdownCompact,
  getOrCreateAlbumDeviceToken,
  isAlbumRevealed,
  normalizeAlbumSlug,
  remainingQuota,
} from './helpers'
import {
  buildStoreZipBytes,
  buildZipPhotoEntryName,
  crc32,
  createStoreZipBlob,
  dedupeZipFilename,
  sanitizeZipSegment,
} from './albumZip'
import {
  isAcceptableAlbumImageFile,
  selectFilesWithinQuota,
} from './useAlbumUploadQueue'
import {
  ALBUM_DISPLAY_MAX_EDGE,
  ALBUM_FILM_PRESETS,
  ALBUM_THUMB_MAX_EDGE,
  computeScaledDimensions,
  getAlbumFilmPreset,
} from './imagePipeline'
import {
  ALBUM_GUEST_GUIDE_TEXT,
  ALBUM_TABLE_TENT_LAYOUTS,
  buildAlbumQrSvg,
  buildAlbumTableTentHtml,
} from './AlbumTableTentPrint'

describe('normalizeAlbumSlug', () => {
  it('menormalkan nama pasangan, spasi, huruf besar, dan simbol menjadi slug URL-safe', () => {
    expect(normalizeAlbumSlug('Shefa & Adel')).toBe('shefa-adel')
    expect(normalizeAlbumSlug('  Resepsi   Shefa & Adel (2026)!  ')).toBe('resepsi-shefa-adel-2026')
    expect(normalizeAlbumSlug('---shefa___adel---')).toBe('shefa-adel')
  })

  it('menghapus diakritik dan mengembalikan string kosong jika tidak ada karakter alfanumerik', () => {
    expect(normalizeAlbumSlug('Réné & Chloé')).toBe('rene-chloe')
    expect(normalizeAlbumSlug('   !!! --- ___   ')).toBe('')
    expect(normalizeAlbumSlug('')).toBe('')
  })

  it('membatasi panjang maksimal 80 karakter tanpa meninggalkan tanda hubung di akhir', () => {
    const longInput = `${'a'.repeat(79)}-${'b'.repeat(20)}`
    const slug = normalizeAlbumSlug(longInput)
    expect(slug.length).toBeLessThanOrEqual(80)
    expect(slug.endsWith('-')).toBe(false)
    expect(slug).toMatch(/^[a-z0-9]+(?:-[a-z0-9]+)*$/)
  })
})

describe('isAlbumRevealed', () => {
  const now = Date.parse('2026-12-23T18:00:00Z')

  it('selalu terbuka pada mode live', () => {
    expect(isAlbumRevealed({ revealMode: 'live', revealAt: null }, now)).toBe(true)
    expect(
      isAlbumRevealed({ revealMode: 'live', revealAt: '2026-12-25T00:00:00Z' }, now),
    ).toBe(true)
  })

  it('mengikuti waktu revealAt secara akurat pada mode scheduled', () => {
    expect(isAlbumRevealed({ revealMode: 'scheduled', revealAt: null }, now)).toBe(false)
    expect(isAlbumRevealed({ revealMode: 'scheduled', revealAt: 'bukan-tanggal' }, now)).toBe(false)
    expect(
      isAlbumRevealed({ revealMode: 'scheduled', revealAt: '2026-12-23T18:00:01Z' }, now),
    ).toBe(false)
    expect(
      isAlbumRevealed({ revealMode: 'scheduled', revealAt: '2026-12-23T18:00:00Z' }, now),
    ).toBe(true)
    expect(
      isAlbumRevealed({ revealMode: 'scheduled', revealAt: '2026-12-23T17:59:59Z' }, now),
    ).toBe(true)
  })
})

describe('remainingQuota', () => {
  it('menghitung sisa kuota dan menjepit minimal 0', () => {
    expect(remainingQuota(20, 0)).toBe(20)
    expect(remainingQuota(20, 7)).toBe(13)
    expect(remainingQuota(20, 20)).toBe(0)
    expect(remainingQuota(20, 25)).toBe(0)
  })

  it('aman terhadap angka negatif atau tidak valid', () => {
    expect(remainingQuota(20, -4)).toBe(20)
    expect(remainingQuota(-5, 0)).toBe(0)
    expect(remainingQuota(Number.NaN, 3)).toBe(0)
    expect(remainingQuota(10, Number.NaN)).toBe(10)
  })
})

describe('formatRevealCountdown', () => {
  const now = Date.parse('2026-12-23T12:00:00Z')

  it('memformat hitung mundur dalam Bahasa Indonesia', () => {
    expect(formatRevealCountdown(null, now)).toBe('Jadwal buka belum ditentukan')
    expect(formatRevealCountdown('2026-12-23T11:59:00Z', now)).toBe('Sudah terbuka')
    expect(formatRevealCountdown('2026-12-23T12:00:30Z', now)).toBe('Kurang dari 1 menit lagi')
    expect(formatRevealCountdown('2026-12-23T12:45:00Z', now)).toBe('45 menit lagi')
    expect(formatRevealCountdown('2026-12-23T14:30:00Z', now)).toBe('2 jam 30 menit lagi')
    expect(formatRevealCountdown('2026-12-24T15:00:00Z', now)).toBe('1 hari 3 jam lagi')
  })
})

describe('buildAlbumPhotoPaths & buildAlbumCoverPath', () => {
  const eventId = '11111111-2222-4333-8444-555555555555'
  const photoId = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

  it('menghasilkan path relatif bersih tanpa slash awal atau URL penuh', () => {
    const webp = buildAlbumPhotoPaths(eventId, photoId, 'webp')
    expect(webp.storagePath).toBe(`${eventId}/${photoId}.webp`)
    expect(webp.thumbPath).toBe(`${eventId}/thumbs/${photoId}.webp`)

    const jpg = buildAlbumPhotoPaths(eventId, photoId, 'jpg')
    expect(jpg.storagePath).toBe(`${eventId}/${photoId}.jpg`)
    expect(jpg.thumbPath).toBe(`${eventId}/thumbs/${photoId}.jpg`)

    for (const path of [webp.storagePath, webp.thumbPath, jpg.storagePath, jpg.thumbPath]) {
      expect(path.startsWith('/')).toBe(false)
      expect(path).not.toMatch(/^https?:\/\//i)
      expect(path.includes('..')).toBe(false)
    }

    const coverPath = buildAlbumCoverPath(eventId, 'webp')
    expect(coverPath).toBe(`${eventId}/cover.webp`)
    expect(coverPath.startsWith('/')).toBe(false)
    expect(coverPath).not.toMatch(/^https?:\/\//i)
  })

  it('menolak segmen path yang tidak aman atau berupa URL', () => {
    expect(() => buildAlbumPhotoPaths('../evil', photoId, 'webp')).toThrow()
    expect(() => buildAlbumPhotoPaths(`/${eventId}`, photoId, 'webp')).toThrow()
    expect(() => buildAlbumPhotoPaths('https://cdn.example.com/a', photoId, 'webp')).toThrow()
    expect(() => buildAlbumPhotoPaths(eventId, '', 'webp')).toThrow()
    expect(() => buildAlbumCoverPath('a/b', 'jpg')).toThrow()
  })
})

describe('ALBUM_FILM_PRESETS & skala gambar', () => {
  it('menyediakan 4 preset editorial lengkap berlabel Bahasa Indonesia', () => {
    expect(ALBUM_FILM_PRESETS).toHaveLength(4)

    const ids = ALBUM_FILM_PRESETS.map((p) => p.id)
    expect(ids).toEqual(['original', 'warm', 'mono', 'night'])
    expect(new Set(ids).size).toBe(4)

    expect(ALBUM_FILM_PRESETS.map((p) => p.label)).toEqual([
      'Asli',
      'Hangat',
      'Monokrom',
      'Malam',
    ])

    for (const preset of ALBUM_FILM_PRESETS) {
      expect(preset.description.trim().length).toBeGreaterThan(0)
      expect(preset.cssFilter.trim().length).toBeGreaterThan(0)
      expect(typeof preset.applyCanvasGrade).toBe('function')
      expect(getAlbumFilmPreset(preset.id)).toBe(preset)
    }
  })

  it('menskalakan dimensi secara proporsional tanpa memperbesar gambar kecil', () => {
    expect(computeScaledDimensions(4000, 3000, ALBUM_DISPLAY_MAX_EDGE)).toEqual({
      width: 1800,
      height: 1350,
    })
    expect(computeScaledDimensions(1800, 2400, ALBUM_THUMB_MAX_EDGE)).toEqual({
      width: 300,
      height: 400,
    })
    expect(computeScaledDimensions(800, 600, ALBUM_DISPLAY_MAX_EDGE)).toEqual({
      width: 800,
      height: 600,
    })
  })
})

describe('mapAlbumError', () => {
  it('memetakan galat umum album ke pesan Bahasa Indonesia', () => {
    expect(mapAlbumError('kuota_penuh').code).toBe('QUOTA_FULL')
    expect(mapAlbumError('album_nonaktif').code).toBe('ALBUM_INACTIVE')
    expect(mapAlbumError({ message: 'Failed to fetch' }).code).toBe('NETWORK_ERROR')
    expect(mapAlbumError({ code: '23505', message: 'duplicate key value' }).code).toBe('SLUG_TAKEN')
  })
})

describe('AlbumTableTentPrint (layout cetak A5, A6, & 2× A6 di A4)', () => {
  it('menyediakan 3 pilihan tata letak cetak termasuk 1 per halaman (A5) dan 2 per halaman (A6 di A4)', () => {
    expect(ALBUM_TABLE_TENT_LAYOUTS.map((l) => l.id)).toEqual([
      'a5-single',
      'a4-a6-2up',
      'a6-single',
    ])
  })

  it('menghasilkan QR vektor SVG valid dan menyusun HTML cetak A5, A6, dan 2-up A6 di A4', async () => {
    const qrSvg = await buildAlbumQrSvg('https://pintu.example/a/shefa-adel')
    expect(qrSvg).toContain('<svg')
    expect(qrSvg).toContain('shape-rendering="crispEdges"')
    expect(qrSvg).toContain('<path d="')

    const a5Html = buildAlbumTableTentHtml({
      eventTitle: 'Shefa & Adel',
      eventDateLabel: 'Sabtu, 24 Mei 2026',
      albumUrl: 'https://pintu.example/a/shefa-adel',
      displayUrl: 'pintu.example/a/shefa-adel',
      layout: 'a5-single',
      qrSvg,
    })
    expect(a5Html).toContain('@page { size: A5 portrait;')
    expect(a5Html).toContain('Shefa &amp; Adel')
    expect(a5Html).toContain('pintu.example/a/shefa-adel')
    expect(a5Html).toContain(ALBUM_GUEST_GUIDE_TEXT)
    expect(a5Html.match(/class="tent-card"/g)).toHaveLength(1)

    const a4TwoUpHtml = buildAlbumTableTentHtml({
      eventTitle: 'Shefa & Adel',
      eventDateLabel: 'Sabtu, 24 Mei 2026',
      albumUrl: 'https://pintu.example/a/shefa-adel',
      displayUrl: 'pintu.example/a/shefa-adel',
      layout: 'a4-a6-2up',
      qrSvg,
    })
    expect(a4TwoUpHtml).toContain('@page { size: A4 landscape;')
    expect(a4TwoUpHtml).toContain('Potong di sini')
    expect(a4TwoUpHtml.match(/class="tent-card"/g)).toHaveLength(2)

    const a6Html = buildAlbumTableTentHtml({
      eventTitle: '<script>alert(1)</script>',
      eventDateLabel: null,
      albumUrl: 'https://pintu.example/a/uji',
      displayUrl: 'pintu.example/a/uji',
      layout: 'a6-single',
      qrSvg,
    })
    expect(a6Html).toContain('@page { size: A6 portrait;')
    expect(a6Html).not.toContain('<script>')
    expect(a6Html).toContain('&lt;script&gt;alert(1)&lt;/script&gt;')
    expect(a6Html.match(/class="tent-card"/g)).toHaveLength(1)
  })
})

describe('matchPublicRoute untuk /a/:slug', () => {
  it('mencocokkan rute /a/:slug beserta query ?invite=<token> opsional', () => {
    expect(matchPublicRoute('/a/shefa-adel', '')).toEqual({
      kind: 'album',
      slug: 'shefa-adel',
      inviteToken: null,
    })
    expect(matchPublicRoute('/a/shefa-adel/', '?invite=abc-123')).toEqual({
      kind: 'album',
      slug: 'shefa-adel',
      inviteToken: 'abc-123',
    })
    expect(matchPublicRoute('/a/shefa%20adel', '?invite=%20tok99%20')).toEqual({
      kind: 'album',
      slug: 'shefa adel',
      inviteToken: 'tok99',
    })
  })

  it('tidak mengganggu rute /i/:token, /sapa, atau rute utama aplikasi', () => {
    expect(matchPublicRoute('/i/tamu-01', '')).toEqual({
      kind: 'invitation',
      token: 'tamu-01',
    })
    expect(matchPublicRoute('/sapa', '?event=ev-1')).toEqual({
      kind: 'sapa',
      eventId: 'ev-1',
    })
    expect(matchPublicRoute('/', '')).toBeNull()
    expect(matchPublicRoute('/a/shefa-adel/extra', '')).toBeNull()
  })
})

describe('getOrCreateAlbumDeviceToken & formatRevealCountdownCompact', () => {
  it('menghasilkan token stabil per slug dan berbeda antar slug', () => {
    const a1 = getOrCreateAlbumDeviceToken('shefa-adel')
    const a2 = getOrCreateAlbumDeviceToken('Shefa & Adel')
    const b1 = getOrCreateAlbumDeviceToken('acara-lain')

    expect(a1.length).toBeGreaterThanOrEqual(16)
    expect(a1).toBe(a2)
    expect(b1).not.toBe(a1)
  })

  it('memformat hitung mundur ringkas untuk bilah metrik', () => {
    const now = Date.parse('2026-12-23T12:00:00Z')
    expect(formatRevealCountdownCompact(null, now)).toBe('Terjadwal')
    expect(formatRevealCountdownCompact('2026-12-23T11:59:00Z', now)).toBe('Terbuka')
    expect(formatRevealCountdownCompact('2026-12-23T12:00:30Z', now)).toBe('< 1 mnt')
    expect(formatRevealCountdownCompact('2026-12-23T12:45:00Z', now)).toBe('45 mnt')
    expect(formatRevealCountdownCompact('2026-12-23T14:30:00Z', now)).toBe('2j 30m')
    expect(formatRevealCountdownCompact('2026-12-24T15:00:00Z', now)).toBe('1h 3j')
  })
})

describe('selectFilesWithinQuota & validasi berkas antrean unggah', () => {
  it('menerima gambar berdasarkan MIME atau ekstensi dan menolak berkas non-gambar', () => {
    expect(isAcceptableAlbumImageFile({ type: 'image/jpeg', name: 'foto.jpg' })).toBe(true)
    expect(isAcceptableAlbumImageFile({ type: '', name: 'IMG_001.HEIC' })).toBe(true)
    expect(isAcceptableAlbumImageFile({ type: 'application/pdf', name: 'undangan.pdf' })).toBe(false)
    expect(isAcceptableAlbumImageFile({ type: '', name: 'catatan.txt' })).toBe(false)
  })

  it('menegakkan batas sisa kuota tamu saat memilih banyak berkas sekaligus', () => {
    const files = [
      { type: 'image/jpeg', name: '1.jpg' },
      { type: 'application/pdf', name: 'doc.pdf' },
      { type: 'image/png', name: '2.png' },
      { type: 'image/webp', name: '3.webp' },
      { type: '', name: '4.heic' },
    ]

    const limited = selectFilesWithinQuota(files, 2)
    expect(limited.accepted.map((f) => f.name)).toEqual(['1.jpg', '2.png'])
    expect(limited.skippedForQuota).toBe(2)
    expect(limited.skippedInvalid).toBe(1)

    const full = selectFilesWithinQuota(files, 0)
    expect(full.accepted).toHaveLength(0)
    expect(full.skippedForQuota).toBe(4)
    expect(full.skippedInvalid).toBe(1)
  })
})

describe('albumZip (CRC32, header ZIP STORE, & sanitasi/deduplikasi nama berkas)', () => {
  it('menghitung CRC32 IEEE 802.3 sesuai vektor uji standar', () => {
    const encoder = new TextEncoder()
    expect(crc32(new Uint8Array(0))).toBe(0x00000000)
    expect(crc32(encoder.encode('123456789'))).toBe(0xcbf43926)
  })

  it('menghasilkan berkas ZIP mode STORE yang valid dengan tanda tangan PK\\x03\\x04, PK\\x01\\x02, dan PK\\x05\\x06', () => {
    const encoder = new TextEncoder()
    const payloadA = encoder.encode('foto-pertama-webp-bytes')
    const payloadB = encoder.encode('foto-kedua-jpeg-bytes-12345')

    const bytes = buildStoreZipBytes([
      { name: '001-andi-pratama.webp', data: payloadA, modifiedAt: '2026-12-23T14:00:00Z' },
      { name: '001-andi-pratama.webp', data: payloadB, modifiedAt: '2026-12-23T14:05:00Z' },
    ])
    const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)

    // 1. Local File Header pertama (PK\x03\x04)
    expect(view.getUint32(0, true)).toBe(0x04034b50)
    expect(view.getUint16(6, true)).toBe(0x0800) // UTF-8
    expect(view.getUint16(8, true)).toBe(0) // metode STORE
    expect(view.getUint32(14, true)).toBe(crc32(payloadA))
    expect(view.getUint32(18, true)).toBe(payloadA.byteLength)
    expect(view.getUint32(22, true)).toBe(payloadA.byteLength)

    const name1Len = view.getUint16(26, true)
    const name1 = new TextDecoder().decode(bytes.subarray(30, 30 + name1Len))
    expect(name1).toBe('001-andi-pratama.webp')
    expect(bytes.subarray(30 + name1Len, 30 + name1Len + payloadA.byteLength)).toEqual(payloadA)

    // 2. Local File Header kedua harus terdeduplikasi namanya
    const secondOffset = 30 + name1Len + payloadA.byteLength
    expect(view.getUint32(secondOffset, true)).toBe(0x04034b50)
    expect(view.getUint32(secondOffset + 14, true)).toBe(crc32(payloadB))
    const name2Len = view.getUint16(secondOffset + 26, true)
    const name2 = new TextDecoder().decode(
      bytes.subarray(secondOffset + 30, secondOffset + 30 + name2Len),
    )
    expect(name2).toBe('001-andi-pratama-2.webp')

    // 3. End of Central Directory (PK\x05\x06) di 22 byte terakhir
    const eocdOffset = bytes.byteLength - 22
    expect(view.getUint32(eocdOffset, true)).toBe(0x06054b50)
    expect(view.getUint16(eocdOffset + 8, true)).toBe(2)
    expect(view.getUint16(eocdOffset + 10, true)).toBe(2)

    const cdSize = view.getUint32(eocdOffset + 12, true)
    const cdOffset = view.getUint32(eocdOffset + 16, true)
    expect(cdOffset + cdSize).toBe(eocdOffset)

    // 4. Central Directory Header pertama (PK\x01\x02) & kedua
    expect(view.getUint32(cdOffset, true)).toBe(0x02014b50)
    expect(view.getUint32(cdOffset + 42, true)).toBe(0)
    const cd2Offset = cdOffset + 46 + name1Len
    expect(view.getUint32(cd2Offset, true)).toBe(0x02014b50)
    expect(view.getUint32(cd2Offset + 42, true)).toBe(secondOffset)

    // 5. Blob pembungkus bertipe application/zip dengan ukuran identik
    const blob = createStoreZipBlob([{ name: 'uji.webp', data: payloadA }])
    expect(blob.type).toBe('application/zip')
    expect(blob.size).toBeGreaterThan(payloadA.byteLength + 90)
  })

  it('membersihkan dan mendeduplikasi nama berkas ZIP serta nama unduhan satuan', () => {
    expect(sanitizeZipSegment('  Andi Pratama (VIP)!  ')).toBe('andi-pratama-vip')
    expect(sanitizeZipSegment('Réné & Chloé')).toBe('rene-chloe')
    expect(sanitizeZipSegment('!!!')).toBe('tamu')

    const used = new Set<string>()
    expect(dedupeZipFilename('../folder/Andi Pratama.JPG', used)).toBe('folder-andi-pratama.jpg')
    expect(dedupeZipFilename('001-andi.webp', used)).toBe('001-andi.webp')
    expect(dedupeZipFilename('001-ANDI.WEBP', used)).toBe('001-andi-2.webp')
    expect(dedupeZipFilename('001-andi.webp', used)).toBe('001-andi-3.webp')

    expect(
      buildZipPhotoEntryName({
        index: 1,
        contributorName: 'Andi Pratama',
        storagePath: 'ev1/p1.webp',
      }),
    ).toBe('001-andi-pratama.webp')
    expect(
      buildZipPhotoEntryName({
        index: 12,
        contributorName: 'Siti & Budi',
        storagePath: 'ev1/p2.jpeg',
        contentType: 'image/jpeg',
      }),
    ).toBe('012-siti-budi.jpg')

    expect(
      buildSinglePhotoDownloadName({
        slug: 'shefa-adel',
        contributorName: 'Andi Pratama',
        index: 4,
        storagePath: 'ev1/p4.webp',
      }),
    ).toBe('shefa-adel-andi-pratama-004.webp')
  })
})
