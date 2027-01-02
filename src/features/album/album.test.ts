import { describe, expect, it, vi } from 'vitest'
import { buildAlbumCoverPath, buildAlbumPhotoPaths } from '../../data/albumStorage'
import { matchPublicRoute, parsePublicRoute } from '../../lib/publicRoutes'
import {
  DEFAULT_MAX_PHOTOS_PER_GUEST,
  MAX_PHOTOS_PER_GUEST_LIMIT,
  fetchPublicAlbum,
  joinPublicAlbum,
  mapAlbumError,
} from './albumApi'

type RpcHandler = (
  fnName: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: null | { message: string; code?: string } }>

let activeRpcHandler: RpcHandler | null = null

vi.mock('../../lib/supabase', () => ({
  SUPABASE_URL: 'https://test.supabase.local',
  SUPABASE_ANON_KEY: 'test-anon-key',
  isSupabaseConfigured: true,
  getSupabase: () => ({
    rpc: (fnName: string, args: Record<string, unknown>) => {
      if (!activeRpcHandler) {
        return Promise.resolve({ data: null, error: { message: 'RPC mock belum disetel' } })
      }
      return activeRpcHandler(fnName, args)
    },
  }),
}))
import {
  ALBUM_CONTRIBUTOR_STRIP_CAP,
  buildAlbumContributors,
  buildInvitationAlbumUrl,
  buildSinglePhotoDownloadName,
  clampMasonryAspectRatio,
  clampPhotoAspectRatio,
  distributeMasonryColumns,
  extractEventMonogram,
  filterAlbumContributors,
  formatRevealCountdown,
  formatRevealCountdownCompact,
  formatSocialPostTime,
  getContributorShortName,
  clearAlbumDeviceToken,
  getOrCreateAlbumDeviceToken,
  isAlbumRevealed,
  normalizeAlbumSlug,
  partitionContributorStrip,
  readAlbumViewMode,
  remainingQuota,
} from './helpers'
import {
  applyOptimisticPhotoDeleted,
  applyOptimisticPhotoHidden,
  buildHostContributorOptions,
  computeHostModerationCounts,
  filterHostAlbumPhotos,
  mergeHostAlbumPhotos,
} from './AlbumHostModeration'
import type { AlbumPhoto } from './types'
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
  ALBUM_THUMB_MAX_EDGE,
  computeScaledDimensions,
} from './imagePipeline'
import {
  ALBUM_GUEST_GUIDE_TEXT,
  ALBUM_TABLE_TENT_LAYOUTS,
  buildAlbumQrSvg,
  buildAlbumTableTentHtml,
} from './AlbumTableTentPrint'
import {
  ALBUM_WALL_MAX_PHOTOS,
  ALBUM_WALL_MAX_ZOOM,
  ALBUM_WALL_MIN_ZOOM,
  POLAROID_BREATHE_DURATION_MAX_SEC,
  POLAROID_BREATHE_DURATION_MIN_SEC,
  POLAROID_BREATHE_SCALE_MAX,
  POLAROID_BREATHE_SCALE_MIN,
  POLAROID_DRIFT_MAX_PX,
  POLAROID_DRIFT_MIN_PX,
  POLAROID_RESTING_TILT_MAX_DEG,
  POLAROID_SHUFFLE_INTERVAL_MAX_MS,
  POLAROID_SHUFFLE_INTERVAL_MIN_MS,
  POLAROID_SPOTLIGHT_CYCLE_MAX_MS,
  POLAROID_SPOTLIGHT_CYCLE_MIN_MS,
  POLAROID_SPOTLIGHT_SCALE_MAX,
  POLAROID_SPOTLIGHT_SCALE_MIN,
  applyCanvasRubberBand,
  bringPolaroidToFront,
  buildAlbumPhotoDeepLinkUrl,
  buildAlbumPublicUrl,
  clampCanvasPan,
  clampCanvasZoom,
  clampPolaroidPosition,
  clearPolaroidArrivalFlags,
  computeAmbientSpotlightCycleMs,
  computeCanvasPanBounds,
  computeCanvasReleaseTarget,
  computeDropSettleRotation,
  computePolaroidBreathingParams,
  computePolaroidMotionParams,
  computePolaroidPhotoJitter,
  computePolaroidShuffleIntervalMs,
  computePolaroidWallLayout,
  computeZoomedCanvasPan,
  createSeededRng,
  hashString,
  movePolaroidCard,
  pickAmbientSpotlightPhotoId,
  reconcilePolaroidCards,
  shufflePolaroidCards,
  tidyPolaroidCards,
} from './wallLayout'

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

  it('menghasilkan key relatif Cloudflare R2 bersih di bawah events/{eventId}/album/ tanpa slash awal atau URL penuh', () => {
    const webp = buildAlbumPhotoPaths(eventId, photoId, 'webp')
    expect(webp.storagePath).toBe(`events/${eventId}/album/${photoId}.webp`)
    expect(webp.thumbPath).toBe(`events/${eventId}/album/thumbs/${photoId}.webp`)

    const jpg = buildAlbumPhotoPaths(eventId, photoId, 'jpg')
    expect(jpg.storagePath).toBe(`events/${eventId}/album/${photoId}.jpg`)
    expect(jpg.thumbPath).toBe(`events/${eventId}/album/thumbs/${photoId}.jpg`)

    for (const path of [webp.storagePath, webp.thumbPath, jpg.storagePath, jpg.thumbPath]) {
      expect(path.startsWith('/')).toBe(false)
      expect(path).not.toMatch(/^https?:\/\//i)
      expect(path.includes('..')).toBe(false)
    }

    const coverPath = buildAlbumCoverPath(eventId, 'webp')
    expect(coverPath).toBe(`events/${eventId}/album/cover.webp`)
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

describe('Batas kuota 5 foto/tamu & skala gambar asli (tanpa filter film)', () => {
  it('menetapkan kuota bawaan dan batas atas maksimal 5 foto per tamu', () => {
    expect(DEFAULT_MAX_PHOTOS_PER_GUEST).toBe(5)
    expect(MAX_PHOTOS_PER_GUEST_LIMIT).toBe(5)
    expect(remainingQuota(DEFAULT_MAX_PHOTOS_PER_GUEST, 0)).toBe(5)
    expect(remainingQuota(DEFAULT_MAX_PHOTOS_PER_GUEST, 5)).toBe(0)
    expect(remainingQuota(DEFAULT_MAX_PHOTOS_PER_GUEST, 8)).toBe(0)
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

describe('parsePublicRoute / matchPublicRoute untuk /a/:slug', () => {
  it('mencocokkan rute /a/:slug, menghapus trailing slash, mendekode URI, dan menormalkan slug', () => {
    expect(parsePublicRoute('/a/shefa-adel', '')).toEqual({
      kind: 'album',
      slug: 'shefa-adel',
      inviteToken: null,
    })
    expect(matchPublicRoute('/a/Shefa-Adel///', '?invite=abc-123')).toEqual({
      kind: 'album',
      slug: 'shefa-adel',
      inviteToken: 'abc-123',
    })
    expect(parsePublicRoute('/a/Shefa%20%26%20Adel/', '?invite=%20tok99%20')).toEqual({
      kind: 'album',
      slug: 'shefa-adel',
      inviteToken: 'tok99',
    })
    expect(parsePublicRoute('/A/Armando_Saputra/', '')).toEqual({
      kind: 'album',
      slug: 'armando-saputra',
      inviteToken: null,
    })
    // URI rusak (% tidak lengkap) tidak melempar galat
    expect(parsePublicRoute('/a/armando%2', '')).toEqual({
      kind: 'album',
      slug: 'armando-2',
      inviteToken: null,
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

describe('getOrCreateAlbumDeviceToken & helper tampilan sosial', () => {
  it('mengisolasi device_token per slug:anon vs slug:invite tanpa kunci fallback bersama', () => {
    const store = new Map<string, string>()
    const prevWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v)
        },
      },
    }

    try {
      const a1 = getOrCreateAlbumDeviceToken('shefa-adel')
      const a2 = getOrCreateAlbumDeviceToken('Shefa & Adel')
      const b1 = getOrCreateAlbumDeviceToken('acara-lain')
      const invalid = getOrCreateAlbumDeviceToken('   !!!   ')

      expect(a1.length).toBeGreaterThanOrEqual(16)
      expect(a1).toBe(a2)
      expect(b1).not.toBe(a1)
      expect(invalid).toBe('')

      expect(store.get('pintu_album_device:shefa-adel:anon')).toBe(a1)
      expect(store.get('pintu_album_device:acara-lain:anon')).toBe(b1)
      expect(store.has('pintu_album_device:default:anon')).toBe(false)
      expect(store.size).toBe(2)

      const inviteTok = 'invite-tamu-a'
      const inviteDevice = getOrCreateAlbumDeviceToken('shefa-adel', inviteTok)
      expect(inviteDevice).not.toBe(a1)
      expect(store.get(`pintu_album_device:shefa-adel:invite:${inviteTok}`)).toBe(inviteDevice)
      expect(store.size).toBe(3)
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window
      } else {
        ;(globalThis as { window?: unknown }).window = prevWindow
      }
    }
  })

  it('menjepit rasio aspek foto feed antara 4:5 dan 16:9 serta menyingkat nama & waktu posting', () => {
    expect(clampPhotoAspectRatio(1000, 3000)).toBeCloseTo(4 / 5, 5)
    expect(clampPhotoAspectRatio(4000, 1000)).toBeCloseTo(16 / 9, 5)
    expect(clampPhotoAspectRatio(1200, 1200)).toBe(1)
    expect(clampPhotoAspectRatio(0, 0)).toBeCloseTo(4 / 5, 5)

    expect(getContributorShortName('Andi Pratama')).toBe('Andi')
    expect(getContributorShortName('Bpk. Hendra Wijaya')).toBe('Hendra')
    expect(getContributorShortName('Zaky')).toBe('Zaky')

    const now = Date.parse('2026-12-23T14:30:00Z')
    expect(formatSocialPostTime('2026-12-23T14:29:40Z', now)).toBe('Baru saja')
    expect(formatSocialPostTime('2026-12-23T14:15:00Z', now)).toBe('15 mnt')
    expect(formatSocialPostTime('', now)).toBe('')
  })

  it('clearAlbumDeviceToken hanya menghapus cakupan slug + invite yang aktif', () => {
    const store = new Map<string, string>()
    const prevWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v)
        },
        removeItem: (k: string) => {
          store.delete(k)
        },
      },
    }

    try {
      const anon = getOrCreateAlbumDeviceToken('slug-a')
      const inviteB = getOrCreateAlbumDeviceToken('slug-a', 'tok-b')
      const inviteC = getOrCreateAlbumDeviceToken('slug-a', 'tok-c')
      expect(inviteB).not.toBe(anon)
      expect(inviteB).not.toBe(inviteC)

      clearAlbumDeviceToken('slug-a', 'tok-b')
      expect(store.has('pintu_album_device:slug-a:invite:tok-b')).toBe(false)
      expect(store.get('pintu_album_device:slug-a:anon')).toBe(anon)
      expect(store.get('pintu_album_device:slug-a:invite:tok-c')).toBe(inviteC)

      const nextInviteB = getOrCreateAlbumDeviceToken('slug-a', 'tok-b')
      expect(nextInviteB).not.toBe(inviteB)
      expect(store.get('pintu_album_device:slug-a:invite:tok-b')).toBe(nextInviteB)
    } finally {
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window
      } else {
        ;(globalThis as { window?: unknown }).window = prevWindow
      }
    }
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

function makeHostPhoto(overrides: Partial<AlbumPhoto> & { id: string }): AlbumPhoto {
  return {
    eventId: 'ev-1',
    participantId: 'part-1',
    participantName: 'Andi Pratama',
    storagePath: `ev-1/${overrides.id}.webp`,
    thumbPath: `ev-1/thumbs/${overrides.id}.webp`,
    filterUsed: 'warm',
    width: 1200,
    height: 1600,
    sizeBytes: 240_000,
    isHidden: false,
    moderationStatus: 'approved',
    createdAt: '2026-12-23T12:00:00Z',
    ...overrides,
  }
}

describe('AlbumHostModeration (filter, kontributor, update optimis, & merge paginasi)', () => {
  const samplePhotos: AlbumPhoto[] = [
    makeHostPhoto({
      id: 'p-3',
      participantId: 'part-b',
      participantName: 'Budi Santoso',
      isHidden: false,
      createdAt: '2026-12-23T13:00:00Z',
    }),
    makeHostPhoto({
      id: 'p-2',
      participantId: 'part-a',
      participantName: 'Andi Pratama',
      isHidden: true,
      createdAt: '2026-12-23T12:30:00Z',
    }),
    makeHostPhoto({
      id: 'p-1',
      participantId: 'part-a',
      participantName: 'Andi Pratama',
      isHidden: false,
      createdAt: '2026-12-23T12:00:00Z',
    }),
  ]

  it('menghitung ringkasan foto dan menyusun daftar kontributor terurut rapi', () => {
    expect(computeHostModerationCounts(samplePhotos)).toEqual({
      total: 3,
      visible: 2,
      hidden: 1,
    })

    expect(buildHostContributorOptions(samplePhotos)).toEqual([
      {
        id: 'part-a',
        name: 'Andi Pratama',
        totalCount: 2,
        visibleCount: 1,
        hiddenCount: 1,
      },
      {
        id: 'part-b',
        name: 'Budi Santoso',
        totalCount: 1,
        visibleCount: 1,
        hiddenCount: 0,
      },
    ])
  })

  it('menyaring foto berdasarkan visibilitas (Semua/Tampil/Tersembunyi) dan kontributor', () => {
    expect(filterHostAlbumPhotos(samplePhotos, { visibility: 'all' }).map((p) => p.id)).toEqual([
      'p-3',
      'p-2',
      'p-1',
    ])
    expect(
      filterHostAlbumPhotos(samplePhotos, { visibility: 'visible' }).map((p) => p.id),
    ).toEqual(['p-3', 'p-1'])
    expect(filterHostAlbumPhotos(samplePhotos, { visibility: 'hidden' }).map((p) => p.id)).toEqual([
      'p-2',
    ])
    expect(
      filterHostAlbumPhotos(samplePhotos, {
        visibility: 'visible',
        contributorId: 'part-a',
      }).map((p) => p.id),
    ).toEqual(['p-1'])
    expect(
      filterHostAlbumPhotos(samplePhotos, {
        visibility: 'hidden',
        contributorId: 'part-b',
      }),
    ).toEqual([])
  })

  it('menerapkan sembunyikan/tampilkan optimis beserta rollback tanpa merusak aksi lain', () => {
    const serverCounts = { total: 120, visible: 118, hidden: 2 }

    // 1. Sembunyikan p-3 secara optimis
    const hiddenRes = applyOptimisticPhotoHidden(samplePhotos, serverCounts, 'p-3', true)
    expect(hiddenRes.changed).toBe(true)
    expect(hiddenRes.photos.find((p) => p.id === 'p-3')?.isHidden).toBe(true)
    expect(hiddenRes.counts).toEqual({ total: 120, visible: 117, hidden: 3 })

    // 2. Sementara itu host juga menampilkan p-2 secara paralel
    const shownRes = applyOptimisticPhotoHidden(hiddenRes.photos, hiddenRes.counts, 'p-2', false)
    expect(shownRes.changed).toBe(true)
    expect(shownRes.counts).toEqual({ total: 120, visible: 118, hidden: 2 })

    // 3. Permintaan p-3 gagal -> rollback hanya p-3, perubahan p-2 tetap terjaga
    const rolledBack = applyOptimisticPhotoHidden(shownRes.photos, shownRes.counts, 'p-3', false)
    expect(rolledBack.changed).toBe(true)
    expect(rolledBack.photos.find((p) => p.id === 'p-3')?.isHidden).toBe(false)
    expect(rolledBack.photos.find((p) => p.id === 'p-2')?.isHidden).toBe(false)
    expect(rolledBack.counts).toEqual({ total: 120, visible: 119, hidden: 1 })

    // No-op untuk ID tidak ditemukan atau status sama
    expect(applyOptimisticPhotoHidden(samplePhotos, serverCounts, 'p-1', false).changed).toBe(false)
    expect(applyOptimisticPhotoHidden(samplePhotos, serverCounts, 'missing', true).changed).toBe(
      false,
    )
  })

  it('menghapus foto dari state lokal & memperbarui counter tampil/tersembunyi dengan tepat', () => {
    const counts = { total: 10, visible: 8, hidden: 2 }

    const delVisible = applyOptimisticPhotoDeleted(samplePhotos, counts, 'p-3')
    expect(delVisible.removed?.id).toBe('p-3')
    expect(delVisible.photos.map((p) => p.id)).toEqual(['p-2', 'p-1'])
    expect(delVisible.counts).toEqual({ total: 9, visible: 7, hidden: 2 })

    const delHidden = applyOptimisticPhotoDeleted(delVisible.photos, delVisible.counts, 'p-2')
    expect(delHidden.removed?.id).toBe('p-2')
    expect(delHidden.photos.map((p) => p.id)).toEqual(['p-1'])
    expect(delHidden.counts).toEqual({ total: 8, visible: 7, hidden: 1 })

    const delMissing = applyOptimisticPhotoDeleted(delHidden.photos, delHidden.counts, 'tidak-ada')
    expect(delMissing.removed).toBeNull()
    expect(delMissing.counts).toEqual({ total: 8, visible: 7, hidden: 1 })
  })

  it('menggabungkan halaman foto tanpa duplikasi dan tetap terurut terbaru dulu', () => {
    const incoming: AlbumPhoto[] = [
      makeHostPhoto({
        id: 'p-2',
        participantName: 'Andi Pratama (baru)',
        isHidden: false,
        createdAt: '2026-12-23T12:30:00Z',
      }),
      makeHostPhoto({
        id: 'p-0',
        participantName: 'Citra',
        isHidden: true,
        createdAt: '2026-12-23T11:00:00Z',
      }),
    ]

    const merged = mergeHostAlbumPhotos(samplePhotos, incoming)
    expect(merged.map((p) => p.id)).toEqual(['p-3', 'p-2', 'p-1', 'p-0'])
    expect(merged.find((p) => p.id === 'p-2')?.isHidden).toBe(false)
  })
})

describe('buildInvitationAlbumUrl (tautan /i/:token -> /a/:slug?invite=<token>)', () => {
  it('menyusun URL album dengan parameter invite ter-encode dan dapat diparsing kembali oleh matchPublicRoute', () => {
    const href = buildInvitationAlbumUrl('shefa-adel', 'Ab12Cd34')
    expect(href).toBe('/a/shefa-adel?invite=Ab12Cd34')

    const [pathname, rawQuery] = (href ?? '').split('?')
    expect(matchPublicRoute(pathname, `?${rawQuery}`)).toEqual({
      kind: 'album',
      slug: 'shefa-adel',
      inviteToken: 'Ab12Cd34',
    })

    expect(buildInvitationAlbumUrl('Shefa & Adel', '  tok+1/2&x  ')).toBe(
      '/a/shefa-adel?invite=tok%2B1%2F2%26x',
    )
    expect(buildInvitationAlbumUrl('shefa-adel', '')).toBe('/a/shefa-adel')
    expect(buildInvitationAlbumUrl('shefa-adel', null)).toBe('/a/shefa-adel')
  })

  it('mengembalikan null bila album_slug kosong atau tidak valid', () => {
    expect(buildInvitationAlbumUrl(null, 'Ab12Cd34')).toBeNull()
    expect(buildInvitationAlbumUrl(undefined, 'Ab12Cd34')).toBeNull()
    expect(buildInvitationAlbumUrl('   ', 'Ab12Cd34')).toBeNull()
    expect(buildInvitationAlbumUrl('!!!', 'Ab12Cd34')).toBeNull()
  })
})

describe('extractEventMonogram (monogram sampul dua huruf)', () => {
  it('membuang awalan acara dan mengambil huruf awal tiap nama pasangan', () => {
    expect(extractEventMonogram('Pernikahan Armando & Saputra')).toBe('AS')
    expect(extractEventMonogram('Resepsi Shefa & Adel')).toBe('SA')
    expect(extractEventMonogram('Akad Nikah Budi & Rani')).toBe('BR')
    expect(extractEventMonogram('The Wedding of Maya + Dimas')).toBe('MD')
    expect(extractEventMonogram('Walimatul Ursy Ninda dan Raka')).toBe('NR')
  })

  it('mengambil dua huruf awal untuk nama tunggal tanpa pasangan', () => {
    expect(extractEventMonogram('Rahmawati')).toBe('RA')
    expect(extractEventMonogram('Agnes')).toBe('AG')
  })

  it('mengembalikan AA untuk judul kosong atau tanpa huruf', () => {
    expect(extractEventMonogram('')).toBe('AA')
    expect(extractEventMonogram('   --- & ---   ')).toBe('AA')
    expect(extractEventMonogram('!!')).toBe('AA')
  })
})

describe('masonry Pinterest & default mode tampilan', () => {
  it('menjepit rasio aspek masonry antara 0.56 dan 1.85 dengan fallback 4:5', () => {
    expect(clampMasonryAspectRatio(1000, 3000)).toBeCloseTo(0.56, 5)
    expect(clampMasonryAspectRatio(4000, 1000)).toBeCloseTo(1.85, 5)
    expect(clampMasonryAspectRatio(900, 1200)).toBeCloseTo(0.75, 5)
    expect(clampMasonryAspectRatio(1600, 1200)).toBeCloseTo(4 / 3, 5)
    expect(clampMasonryAspectRatio(0, 1000)).toBeCloseTo(0.8, 5)
    expect(clampMasonryAspectRatio(Number.NaN, 500)).toBeCloseTo(0.8, 5)
  })

  it('membagi item masonry ke kolom terpendek secara deterministik dan stabil saat paginasi', () => {
    const page1 = [
      { id: 'p1', ratio: 0.6 }, // tinggi (1/0.6 = 1.67) -> col 0
      { id: 'p2', ratio: 1.5 }, // lebar (1/1.5 = 0.67) -> col 1
      { id: 'p3', ratio: 1.0 }, // persegi -> col 1 (lebih pendek dari col 0)
      { id: 'p4', ratio: 0.8 }, // -> col 0
    ]

    const colsPage1 = distributeMasonryColumns(page1, 2, (x) => x.ratio)
    expect(colsPage1).toHaveLength(2)
    // Baris paling atas selalu kiri-ke-kanan kronologis
    expect(colsPage1[0][0]).toEqual({ item: page1[0], originalIndex: 0 })
    expect(colsPage1[1][0]).toEqual({ item: page1[1], originalIndex: 1 })
    // Item ke-3 masuk kolom 1 yang jauh lebih pendek
    expect(colsPage1[1][1]).toEqual({ item: page1[2], originalIndex: 2 })
    expect(colsPage1[0][1]).toEqual({ item: page1[3], originalIndex: 3 })

    // Saat halaman 2 ditambahkan di belakang, seluruh item halaman 1 tetap di kolom semula
    const page2 = [...page1, { id: 'p5', ratio: 1.2 }, { id: 'p6', ratio: 0.75 }]
    const colsPage2 = distributeMasonryColumns(page2, 2, (x) => x.ratio)
    expect(colsPage2[0].slice(0, 2)).toEqual(colsPage1[0])
    expect(colsPage2[1].slice(0, 2)).toEqual(colsPage1[1])
    expect(colsPage2.flat().map((e) => e.originalIndex).sort((a, b) => a - b)).toEqual([
      0, 1, 2, 3, 4, 5,
    ])
  })

  it('menjadikan galeri Masonry (grid) sebagai mode bawaan saat belum ada preferensi tersimpan', () => {
    expect(readAlbumViewMode()).toBe('grid')
  })
})

describe('isolasi slug lintas album (tidak pernah auto-login ke slug sebelumnya)', () => {
  it('membuka slug-a, bergabung sebagai Andi, lalu membuka slug-b di browser yang sama menghasilkan token baru & tidak auto-login sebagai Andi', async () => {
    const store = new Map<string, string>()
    const prevWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v)
        },
        removeItem: (k: string) => {
          store.delete(k)
        },
        clear: () => {
          store.clear()
        },
      },
    }

    const albumsBySlug: Record<
      string,
      { eventId: string; eventName: string; coupleNames: string; slug: string }
    > = {
      'slug-a': {
        eventId: '11111111-1111-4111-8111-111111111111',
        eventName: 'Pernikahan Armando & Saputra',
        coupleNames: 'Armando & Saputra',
        slug: 'slug-a',
      },
      'slug-b': {
        eventId: '22222222-2222-4222-8222-222222222222',
        eventName: 'Pernikahan Shefa & Adel',
        coupleNames: 'Shefa & Adel',
        slug: 'slug-b',
      },
    }

    const guestsByEvent: Record<
      string,
      Array<{ id: string; invite_token: string; name: string }>
    > = {
      '11111111-1111-4111-8111-111111111111': [
        { id: 'guest-a', invite_token: 'tok-a', name: 'Tamu A' },
        { id: 'guest-b', invite_token: 'tok-b', name: 'Tamu B' },
      ],
    }

    const participants: Array<{
      id: string
      event_id: string
      device_token: string
      display_name: string
      guest_id: string | null
      created_at: string
    }> = []

    const rpcCalls: Array<{ fnName: string; args: Record<string, unknown> }> = []

    activeRpcHandler = async (fnName, args) => {
      rpcCalls.push({ fnName, args })
      const slug = String(args.p_slug ?? '')
        .trim()
        .toLowerCase()
      const device = String(args.p_device_token ?? '').trim() || null
      const invite =
        String(args.p_invite_token ?? '')
          .trim() || null
      const entry = albumsBySlug[slug]
      if (!entry) {
        return { data: { ok: false, error: 'album_tidak_ditemukan' }, error: null }
      }

      const resolveParticipant = () => {
        if (invite) {
          const guest = (guestsByEvent[entry.eventId] ?? []).find(
            (g) => g.invite_token === invite,
          )
          if (!guest) return null
          return (
            participants.find(
              (p) => p.event_id === entry.eventId && p.guest_id === guest.id,
            ) ?? null
          )
        }
        if (device) {
          return (
            participants.find(
              (p) =>
                p.event_id === entry.eventId &&
                p.device_token === device &&
                p.guest_id === null,
            ) ?? null
          )
        }
        return null
      }

      if (fnName === 'fetch_public_album') {
        const found = resolveParticipant()
        const prefill = invite
          ? (guestsByEvent[entry.eventId] ?? []).find((g) => g.invite_token === invite)?.name ??
            null
          : null
        return {
          data: {
            ok: true,
            config: {
              event_id: entry.eventId,
              slug: entry.slug,
              cover_path: null,
              reveal_mode: 'live',
              reveal_at: null,
              max_photos_per_guest: 20,
              default_filter: 'warm',
              guest_can_view_all: true,
              created_at: '2026-12-23T00:00:00Z',
              updated_at: '2026-12-23T00:00:00Z',
            },
            event: {
              id: entry.eventId,
              name: entry.eventName,
              date: '2026-12-15',
              couple_names: entry.coupleNames,
            },
            is_revealed: true,
            total_photos: 0,
            participant_count: participants.filter((p) => p.event_id === entry.eventId).length,
            participant: found ? { ...found, photo_count: 0 } : null,
            prefill_guest_name: prefill,
          },
          error: null,
        }
      }

      if (fnName === 'join_public_album') {
        const name = String(args.p_display_name ?? '').trim()
        if (!device) return { data: { ok: false, error: 'perangkat_tidak_valid' }, error: null }

        if (invite) {
          const guest = (guestsByEvent[entry.eventId] ?? []).find(
            (g) => g.invite_token === invite,
          )
          if (!guest) return { data: { ok: false, error: 'undangan_tidak_valid' }, error: null }
          let existing = participants.find(
            (p) => p.event_id === entry.eventId && p.guest_id === guest.id,
          )
          if (!existing) {
            existing = {
              id: `part-${participants.length + 1}`,
              event_id: entry.eventId,
              device_token: device,
              display_name: name,
              guest_id: guest.id,
              created_at: '2026-12-23T01:00:00Z',
            }
            participants.push(existing)
          } else {
            existing.device_token = device
            existing.display_name = name
          }
        } else {
          let existing = participants.find(
            (p) =>
              p.event_id === entry.eventId && p.device_token === device && p.guest_id === null,
          )
          if (!existing) {
            existing = {
              id: `part-${participants.length + 1}`,
              event_id: entry.eventId,
              device_token: device,
              display_name: name,
              guest_id: null,
              created_at: '2026-12-23T01:00:00Z',
            }
            participants.push(existing)
          } else {
            existing.display_name = name
          }
        }
        const saved = resolveParticipant()!
        return {
          data: {
            ok: true,
            participant: { ...saved, photo_count: 0 },
            photo_count: 0,
          },
          error: null,
        }
      }

      return { data: null, error: { message: `Unexpected RPC ${fnName}` } }
    }

    try {
      // 1. Buka /a/slug-a dan bergabung sebagai "Andi"
      const routeA = parsePublicRoute('/a/slug-a', '')
      expect(routeA).toEqual({ kind: 'album', slug: 'slug-a', inviteToken: null })
      const slugA = routeA?.kind === 'album' ? routeA.slug : ''
      const tokenA = getOrCreateAlbumDeviceToken(slugA)

      const initialA = await fetchPublicAlbum({ slug: slugA, deviceToken: tokenA })
      expect(initialA.ok).toBe(true)
      if (!initialA.ok) return
      expect(initialA.data.config.slug).toBe('slug-a')
      expect(initialA.data.participant).toBeNull()

      const joinedA = await joinPublicAlbum({
        slug: slugA,
        displayName: 'Andi',
        deviceToken: tokenA,
      })
      expect(joinedA.ok).toBe(true)
      if (!joinedA.ok) return
      expect(joinedA.data.participant.displayName).toBe('Andi')

      // 2. Beralih ke /a/slug-b di browser & localStorage yang sama
      const routeB = parsePublicRoute('/a/slug-b', '')
      expect(routeB).toEqual({ kind: 'album', slug: 'slug-b', inviteToken: null })
      const slugB = routeB?.kind === 'album' ? routeB.slug : ''
      const tokenB = getOrCreateAlbumDeviceToken(slugB)

      expect(tokenB).not.toBe('')
      expect(tokenB).not.toBe(tokenA)
      expect(store.get('pintu_album_device:slug-a:anon')).toBe(tokenA)
      expect(store.get('pintu_album_device:slug-b:anon')).toBe(tokenB)

      const loadedB = await fetchPublicAlbum({ slug: slugB, deviceToken: tokenB })
      expect(loadedB.ok).toBe(true)
      if (!loadedB.ok) return

      expect(rpcCalls[rpcCalls.length - 1]).toEqual({
        fnName: 'fetch_public_album',
        args: {
          p_slug: 'slug-b',
          p_device_token: tokenB,
          p_invite_token: null,
        },
      })
      expect(loadedB.data.config.slug).toBe('slug-b')
      expect(loadedB.data.event.coupleNames).toBe('Shefa & Adel')
      expect(loadedB.data.participant).toBeNull()

      // 3. Kembali ke /a/slug-a tetap mengenali "Andi" tanpa memengaruhi slug-b
      const reloadedA = await fetchPublicAlbum({
        slug: slugA,
        deviceToken: getOrCreateAlbumDeviceToken(slugA),
      })
      expect(reloadedA.ok).toBe(true)
      if (!reloadedA.ok) return
      expect(reloadedA.data.config.slug).toBe('slug-a')
      expect(reloadedA.data.participant?.displayName).toBe('Andi')

      // 4. Menghapus localStorage harus mencetak token baru (tidak menghidupkan ulang token RAM lama)
      store.clear()
      const freshTokenAfterClear = getOrCreateAlbumDeviceToken('slug-a')
      expect(freshTokenAfterClear).not.toBe(tokenA)
      expect(store.get('pintu_album_device:slug-a:anon')).toBe(freshTokenAfterClear)
    } finally {
      activeRpcHandler = null
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window
      } else {
        ;(globalThis as { window?: unknown }).window = prevWindow
      }
    }
  })

  it('menolak respons RPC jika config.slug tidak cocok atau membuang peserta dari event_id berbeda', async () => {
    activeRpcHandler = async () => ({
      data: {
        ok: true,
        config: {
          event_id: '11111111-1111-4111-8111-111111111111',
          slug: 'slug-a',
          cover_path: null,
          reveal_mode: 'live',
          reveal_at: null,
          max_photos_per_guest: 20,
          default_filter: 'warm',
          guest_can_view_all: true,
          created_at: '2026-12-23T00:00:00Z',
          updated_at: '2026-12-23T00:00:00Z',
        },
        event: {
          id: '11111111-1111-4111-8111-111111111111',
          name: 'Acara A',
          date: '2026-12-15',
          couple_names: 'Armando & Saputra',
        },
        is_revealed: true,
        total_photos: 0,
        participant_count: 1,
        participant: {
          id: 'part-1',
          event_id: '11111111-1111-4111-8111-111111111111',
          display_name: 'Andi',
          guest_id: null,
          photo_count: 0,
          created_at: '2026-12-23T01:00:00Z',
        },
        prefill_guest_name: null,
      },
      error: null,
    })

    try {
      const mismatchedSlugRes = await fetchPublicAlbum({ slug: 'slug-b', deviceToken: 'tok-b' })
      expect(mismatchedSlugRes.ok).toBe(false)
      if (!mismatchedSlugRes.ok) {
        expect(mismatchedSlugRes.code).toBe('ALBUM_NOT_FOUND')
      }

      // Simulasikan peserta lintas event meski slug cocok
      activeRpcHandler = async () => ({
        data: {
          ok: true,
          config: {
            event_id: '22222222-2222-4222-8222-222222222222',
            slug: 'slug-b',
            cover_path: null,
            reveal_mode: 'live',
            reveal_at: null,
            max_photos_per_guest: 20,
            default_filter: 'warm',
            guest_can_view_all: true,
            created_at: '2026-12-23T00:00:00Z',
            updated_at: '2026-12-23T00:00:00Z',
          },
          event: {
            id: '22222222-2222-4222-8222-222222222222',
            name: 'Acara B',
            date: '2026-12-16',
            couple_names: 'Shefa & Adel',
          },
          is_revealed: true,
          total_photos: 0,
          participant_count: 0,
          participant: {
            id: 'part-leaked',
            event_id: '11111111-1111-4111-8111-111111111111',
            display_name: 'Andi',
            guest_id: null,
            photo_count: 2,
            created_at: '2026-12-23T01:00:00Z',
          },
          prefill_guest_name: null,
        },
        error: null,
      })

      const crossEventRes = await fetchPublicAlbum({ slug: 'slug-b', deviceToken: 'tok-b' })
      expect(crossEventRes.ok).toBe(true)
      if (crossEventRes.ok) {
        expect(crossEventRes.data.config.slug).toBe('slug-b')
        expect(crossEventRes.data.config.maxPhotosPerGuest).toBe(5)
        expect(crossEventRes.data.config.defaultFilter).toBe('original')
        expect(crossEventRes.data.participant).toBeNull()
      }
    } finally {
      activeRpcHandler = null
    }
  })

  it('mengisolasi device_token & identitas tamu per invite pada slug yang sama (tok-a vs tok-b)', async () => {
    const store = new Map<string, string>()
    const prevWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = {
      localStorage: {
        getItem: (k: string) => store.get(k) ?? null,
        setItem: (k: string, v: string) => {
          store.set(k, v)
        },
        removeItem: (k: string) => {
          store.delete(k)
        },
      },
    }

    const eventId = '11111111-1111-4111-8111-111111111111'
    const guestsByEvent: Record<string, Array<{ id: string; invite_token: string; name: string }>> = {
      [eventId]: [
        { id: 'guest-a', invite_token: 'tok-a', name: 'Tamu A' },
        { id: 'guest-b', invite_token: 'tok-b', name: 'Tamu B' },
      ],
    }

    const participants: Array<{
      id: string
      event_id: string
      device_token: string
      display_name: string
      guest_id: string | null
      created_at: string
    }> = []

    activeRpcHandler = async (fnName, args) => {
      const slug = String(args.p_slug ?? '')
        .trim()
        .toLowerCase()
      const device = String(args.p_device_token ?? '').trim() || null
      const invite =
        String(args.p_invite_token ?? '')
          .trim() || null
      if (slug !== 'slug-a') {
        return { data: { ok: false, error: 'album_tidak_ditemukan' }, error: null }
      }

      const resolveParticipant = () => {
        if (invite) {
          const guest = (guestsByEvent[eventId] ?? []).find((g) => g.invite_token === invite)
          if (!guest) return null
          return participants.find((p) => p.event_id === eventId && p.guest_id === guest.id) ?? null
        }
        if (device) {
          return (
            participants.find(
              (p) => p.event_id === eventId && p.device_token === device && p.guest_id === null,
            ) ?? null
          )
        }
        return null
      }

      if (fnName === 'fetch_public_album') {
        const found = resolveParticipant()
        const prefill = invite
          ? (guestsByEvent[eventId] ?? []).find((g) => g.invite_token === invite)?.name ?? null
          : null
        return {
          data: {
            ok: true,
            config: {
              event_id: eventId,
              slug: 'slug-a',
              cover_path: null,
              reveal_mode: 'live',
              reveal_at: null,
              max_photos_per_guest: 20,
              default_filter: 'warm',
              guest_can_view_all: true,
              created_at: '2026-12-23T00:00:00Z',
              updated_at: '2026-12-23T00:00:00Z',
            },
            event: {
              id: eventId,
              name: 'Pernikahan Armando & Saputra',
              date: '2026-12-15',
              couple_names: 'Armando & Saputra',
            },
            is_revealed: true,
            total_photos: 0,
            participant_count: participants.length,
            participant: found ? { ...found, photo_count: 0 } : null,
            prefill_guest_name: prefill,
          },
          error: null,
        }
      }

      if (fnName === 'join_public_album') {
        const name = String(args.p_display_name ?? '').trim()
        if (!device) return { data: { ok: false, error: 'perangkat_tidak_valid' }, error: null }
        if (!invite) return { data: { ok: false, error: 'undangan_tidak_valid' }, error: null }

        const guest = (guestsByEvent[eventId] ?? []).find((g) => g.invite_token === invite)
        if (!guest) return { data: { ok: false, error: 'undangan_tidak_valid' }, error: null }

        let existing = participants.find((p) => p.event_id === eventId && p.guest_id === guest.id)
        if (!existing) {
          existing = {
            id: `part-${participants.length + 1}`,
            event_id: eventId,
            device_token: device,
            display_name: name,
            guest_id: guest.id,
            created_at: '2026-12-23T01:00:00Z',
          }
          participants.push(existing)
        } else {
          existing.device_token = device
          existing.display_name = name
        }
        const saved = resolveParticipant()!
        return {
          data: { ok: true, participant: { ...saved, photo_count: 0 }, photo_count: 0 },
          error: null,
        }
      }

      return { data: null, error: { message: `Unexpected RPC ${fnName}` } }
    }

    try {
      const slug = 'slug-a'
      const tokenInviteA = getOrCreateAlbumDeviceToken(slug, 'tok-a')
      const tokenInviteB = getOrCreateAlbumDeviceToken(slug, 'tok-b')
      expect(tokenInviteB).not.toBe(tokenInviteA)
      expect(store.get('pintu_album_device:slug-a:invite:tok-a')).toBe(tokenInviteA)
      expect(store.get('pintu_album_device:slug-a:invite:tok-b')).toBe(tokenInviteB)

      const joinedA = await joinPublicAlbum({
        slug,
        displayName: 'Tamu A',
        deviceToken: tokenInviteA,
        inviteToken: 'tok-a',
      })
      expect(joinedA.ok).toBe(true)
      if (!joinedA.ok) return

      const fetchBBeforeJoin = await fetchPublicAlbum({
        slug,
        deviceToken: tokenInviteB,
        inviteToken: 'tok-b',
      })
      expect(fetchBBeforeJoin.ok).toBe(true)
      if (!fetchBBeforeJoin.ok) return
      expect(fetchBBeforeJoin.data.participant).toBeNull()
      expect(fetchBBeforeJoin.data.prefillGuestName).toBe('Tamu B')

      const joinedB = await joinPublicAlbum({
        slug,
        displayName: 'Tamu B',
        deviceToken: tokenInviteB,
        inviteToken: 'tok-b',
      })
      expect(joinedB.ok).toBe(true)
      if (!joinedB.ok) return

      const reloadA = await fetchPublicAlbum({
        slug,
        deviceToken: tokenInviteA,
        inviteToken: 'tok-a',
      })
      expect(reloadA.ok).toBe(true)
      if (!reloadA.ok) return
      expect(reloadA.data.participant?.displayName).toBe('Tamu A')
      expect(reloadA.data.participant?.guestId).toBe('guest-a')

      const reloadB = await fetchPublicAlbum({
        slug,
        deviceToken: tokenInviteB,
        inviteToken: 'tok-b',
      })
      expect(reloadB.ok).toBe(true)
      if (!reloadB.ok) return
      expect(reloadB.data.participant?.displayName).toBe('Tamu B')
      expect(reloadB.data.participant?.guestId).toBe('guest-b')
    } finally {
      activeRpcHandler = null
      if (prevWindow === undefined) {
        delete (globalThis as { window?: unknown }).window
      } else {
        ;(globalThis as { window?: unknown }).window = prevWindow
      }
    }
  })
})

describe('Album Wall Proyektor (/a/:slug/layar, tata letak Polaroid, & deep-link foto)', () => {
  it('mencocokkan rute /a/:slug/layar di parsePublicRoute, menghapus trailing slash, dan menormalkan slug', () => {
    expect(parsePublicRoute('/a/shefa-adel/layar', '')).toEqual({
      kind: 'album-wall',
      slug: 'shefa-adel',
    })
    expect(matchPublicRoute('/a/Shefa-Adel/layar///', '')).toEqual({
      kind: 'album-wall',
      slug: 'shefa-adel',
    })
    expect(parsePublicRoute('/A/Shefa%20%26%20Adel/LAYAR/', '')).toEqual({
      kind: 'album-wall',
      slug: 'shefa-adel',
    })
    // Rute lain tetap tidak terpengaruh
    expect(parsePublicRoute('/a/shefa-adel/extra', '')).toBeNull()
    expect(parsePublicRoute('/a/shefa-adel/layar/extra', '')).toBeNull()
  })

  it('menghasilkan posisi & rotasi Polaroid deterministik per photo.id, terjepit [-4.5, +4.5] deg, dan dibatasi maksimal 30 foto', () => {
    const manyPhotos = Array.from({ length: 64 }, (_, i) => ({ id: `photo-${i + 1}` }))

    const runA = computePolaroidWallLayout(manyPhotos)
    const runB = computePolaroidWallLayout(manyPhotos)

    expect(runA).toHaveLength(ALBUM_WALL_MAX_PHOTOS)
    expect(runA).toEqual(runB)
    expect(runA[0].photo.id).toBe('photo-1')
    expect(runA[ALBUM_WALL_MAX_PHOTOS - 1].photo.id).toBe(`photo-${ALBUM_WALL_MAX_PHOTOS}`)

    const uniqueCells = new Set(runA.map((s) => s.cellIndex))
    expect(uniqueCells.size).toBe(ALBUM_WALL_MAX_PHOTOS)

    for (const slot of runA) {
      expect(slot.xPct).toBeGreaterThanOrEqual(9.5)
      expect(slot.xPct).toBeLessThanOrEqual(90.5)
      expect(slot.yPct).toBeGreaterThanOrEqual(13)
      expect(slot.yPct).toBeLessThanOrEqual(87)
      expect(slot.rotationDeg).toBeGreaterThanOrEqual(-POLAROID_RESTING_TILT_MAX_DEG)
      expect(slot.rotationDeg).toBeLessThanOrEqual(POLAROID_RESTING_TILT_MAX_DEG)
      expect(computePolaroidPhotoJitter(slot.photo.id).rotationDeg).toBe(slot.rotationDeg)
    }

    // Batas custom tetap dihormati dan tidak bisa melewati 30
    expect(computePolaroidWallLayout(manyPhotos, { maxItems: 12 })).toHaveLength(12)
    expect(computePolaroidWallLayout(manyPhotos, { maxItems: 100 })).toHaveLength(
      ALBUM_WALL_MAX_PHOTOS,
    )
  })

  it('menjaga posisi Polaroid lama tetap stabil (nol layout jump) saat foto baru masuk via polling', () => {
    // 1. Saat < 30 foto: foto lama tetap di posisi identik saat foto baru masuk di depan
    const initial = [
      { id: 'p-3' },
      { id: 'p-2' },
      { id: 'p-1' },
    ]
    const layoutBefore = computePolaroidWallLayout(initial)
    const layoutAfterArrival = computePolaroidWallLayout([{ id: 'p-4' }, ...initial])

    for (const prevSlot of layoutBefore) {
      const nextSlot = layoutAfterArrival.find((s) => s.photo.id === prevSlot.photo.id)
      expect(nextSlot).toBeDefined()
      expect(nextSlot?.cellIndex).toBe(prevSlot.cellIndex)
      expect(nextSlot?.xPct).toBe(prevSlot.xPct)
      expect(nextSlot?.yPct).toBe(prevSlot.yPct)
      expect(nextSlot?.rotationDeg).toBe(prevSlot.rotationDeg)
    }

    // 2. Saat sudah penuh 30 foto: foto #31 menggeser foto terlama, 29 foto bertahan tetap di tempatnya
    const full30 = Array.from({ length: 30 }, (_, i) => ({ id: `full-${30 - i}` }))
    const fullLayout = computePolaroidWallLayout(full30)
    const prevCellMap = new Map(fullLayout.map((s) => [s.photo.id, s.cellIndex]))
    const oldestEvictedSlot = fullLayout.find((s) => s.photo.id === 'full-1')!

    const next30 = [{ id: 'full-31' }, ...full30.slice(0, 29)]
    const updatedLayout = computePolaroidWallLayout(next30, { previousCellById: prevCellMap })

    for (const prevSlot of fullLayout) {
      if (prevSlot.photo.id === 'full-1') continue
      const kept = updatedLayout.find((s) => s.photo.id === prevSlot.photo.id)
      expect(kept?.cellIndex).toBe(prevSlot.cellIndex)
      expect(kept?.xPct).toBe(prevSlot.xPct)
      expect(kept?.yPct).toBe(prevSlot.yPct)
      expect(kept?.rotationDeg).toBe(prevSlot.rotationDeg)
    }

    // Foto baru mewarisi sel foto terlama yang keluar tanpa menimpa foto lain
    const freshSlot = updatedLayout.find((s) => s.photo.id === 'full-31')
    expect(freshSlot?.cellIndex).toBe(oldestEvictedSlot.cellIndex)
  })

  it('menyusun URL deep-link per foto (/a/<slug>?photo=<id>) dan URL publik utama dengan bersih', () => {
    expect(buildAlbumPublicUrl('Shefa & Adel', 'https://pintu.example/')).toBe(
      'https://pintu.example/a/shefa-adel',
    )
    expect(buildAlbumPublicUrl('shefa-adel')).toBe('/a/shefa-adel')

    expect(
      buildAlbumPhotoDeepLinkUrl(
        'Shefa & Adel',
        'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee',
        'https://pintu.example/',
      ),
    ).toBe('https://pintu.example/a/shefa-adel?photo=aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee')

    expect(buildAlbumPhotoDeepLinkUrl('shefa-adel', '  photo+1/2  ')).toBe(
      '/a/shefa-adel?photo=photo%2B1%2F2',
    )
    expect(buildAlbumPhotoDeepLinkUrl('shefa-adel', '   ', 'https://pintu.example')).toBe(
      'https://pintu.example/a/shefa-adel',
    )
    expect(buildAlbumPhotoDeepLinkUrl('   !!!   ', 'p-1', 'https://pintu.example')).toBe('')
  })

  it('menghasilkan PRNG & parameter gerak organik deterministik (tilt ±4.5deg, drift ±6..±14px, siklus 10–18d, skala 0.985–1.035, spotlight 1.07–1.10)', () => {
    // Seed sama -> keluaran identik; seed berbeda -> keluaran berbeda
    expect(hashString('nero-seed')).toBe(hashString('nero-seed'))
    expect(hashString('nero-seed')).not.toBe(hashString('nero-seed-2'))

    const rng1 = createSeededRng('photo-alpha')
    const rng2 = createSeededRng('photo-alpha')
    const seq1 = [rng1(), rng1(), rng1(), rng1()]
    const seq2 = [rng2(), rng2(), rng2(), rng2()]
    expect(seq1).toEqual(seq2)
    for (const v of seq1) {
      expect(v).toBeGreaterThanOrEqual(0)
      expect(v).toBeLessThan(1)
    }

    const a = computePolaroidBreathingParams('photo-alpha')
    const aRepeat = computePolaroidMotionParams('photo-alpha')
    const b = computePolaroidBreathingParams('photo-beta')

    expect(a).toEqual(aRepeat)
    expect(a.restingTiltDeg).toBeGreaterThanOrEqual(-POLAROID_RESTING_TILT_MAX_DEG)
    expect(a.restingTiltDeg).toBeLessThanOrEqual(POLAROID_RESTING_TILT_MAX_DEG)
    for (const drift of [a.driftX1Px, a.driftY1Px, a.driftX2Px, a.driftY2Px]) {
      expect(Math.abs(drift)).toBeGreaterThanOrEqual(POLAROID_DRIFT_MIN_PX)
      expect(Math.abs(drift)).toBeLessThanOrEqual(POLAROID_DRIFT_MAX_PX)
    }
    expect(a.durationSec).toBeGreaterThanOrEqual(POLAROID_BREATHE_DURATION_MIN_SEC)
    expect(a.durationSec).toBeLessThanOrEqual(POLAROID_BREATHE_DURATION_MAX_SEC)
    expect(a.delaySec).toBeLessThanOrEqual(0)
    expect(a.delaySec).toBeGreaterThanOrEqual(-a.durationSec)
    expect(a.scaleMin).toBeGreaterThanOrEqual(POLAROID_BREATHE_SCALE_MIN)
    expect(a.scaleMin).toBeLessThan(1)
    expect(a.scaleMax).toBeGreaterThan(1)
    expect(a.scaleMax).toBeLessThanOrEqual(POLAROID_BREATHE_SCALE_MAX)
    expect(a.spotlightScale).toBeGreaterThanOrEqual(POLAROID_SPOTLIGHT_SCALE_MIN)
    expect(a.spotlightScale).toBeLessThanOrEqual(POLAROID_SPOTLIGHT_SCALE_MAX)
    expect([0, 1, 2, 3]).toContain(a.variant)
    expect(a.delaySec).not.toBe(b.delaySec)
  })

  it('melakukan kocok posisi Polaroid deterministik per shuffleEpoch (permutasi valid, >= 4 foto, hormati kartu manual) & siklus spotlight', () => {
    // < 4 foto tidak dikocok
    const three = reconcilePolaroidCards([], [{ id: 'p-1' }, { id: 'p-2' }, { id: 'p-3' }]).cards
    expect(shufflePolaroidCards(three, 1, 'shefa-adel')).toBe(three)

    // >= 4 foto: seed & epoch identik menghasilkan hasil identik; epoch baru menghasilkan permutasi valid
    const photos = Array.from({ length: 8 }, (_, i) => ({ id: `photo-${i + 1}` }))
    const initial = reconcilePolaroidCards([], photos).cards
    const initialCellsSorted = initial.map((c) => c.cellIndex).sort((a, b) => a - b)

    const epoch1A = shufflePolaroidCards(initial, 1, 'shefa-adel')
    const epoch1B = shufflePolaroidCards(initial, 1, 'shefa-adel')
    const epoch2 = shufflePolaroidCards(initial, 2, 'shefa-adel')

    expect(epoch1A).toEqual(epoch1B)
    expect(epoch1A.map((c) => c.photo.id)).toEqual(initial.map((c) => c.photo.id))
    expect(epoch1A.map((c) => c.cellIndex).sort((a, b) => a - b)).toEqual(initialCellsSorted)
    expect(epoch2.map((c) => c.cellIndex).sort((a, b) => a - b)).toEqual(initialCellsSorted)
    // Setiap epoch baru menyegarkan posisi (bukan permutasi identitas)
    expect(epoch1A.map((c) => c.cellIndex)).not.toEqual(initial.map((c) => c.cellIndex))
    expect(epoch2.map((c) => c.cellIndex)).not.toEqual(epoch1A.map((c) => c.cellIndex))

    // Kartu yang sudah diseret manual tetap di posisinya saat dinding dikocok
    const withManual = movePolaroidCard(initial, 'photo-2', {
      xPct: 33.5,
      yPct: 62.5,
      rotationDeg: 2.5,
    })
    const shuffledWithManual = shufflePolaroidCards(withManual, 3, 'shefa-adel')
    const keptManual = shuffledWithManual.find((c) => c.photo.id === 'photo-2')!
    expect(keptManual.isManuallyPlaced).toBe(true)
    expect(keptManual.xPct).toBe(33.5)
    expect(keptManual.yPct).toBe(62.5)
    expect(keptManual.rotationDeg).toBe(2.5)

    // Interval kocok (18–22d) dan siklus spotlight (9–11d) deterministik & dalam rentang
    const shuffleMsA = computePolaroidShuffleIntervalMs('shefa-adel', 1)
    const shuffleMsB = computePolaroidShuffleIntervalMs('shefa-adel', 1)
    expect(shuffleMsA).toBe(shuffleMsB)
    expect(shuffleMsA).toBeGreaterThanOrEqual(POLAROID_SHUFFLE_INTERVAL_MIN_MS)
    expect(shuffleMsA).toBeLessThanOrEqual(POLAROID_SHUFFLE_INTERVAL_MAX_MS)

    const spotMsA = computeAmbientSpotlightCycleMs('shefa-adel', 2)
    const spotMsB = computeAmbientSpotlightCycleMs('shefa-adel', 2)
    expect(spotMsA).toBe(spotMsB)
    expect(spotMsA).toBeGreaterThanOrEqual(POLAROID_SPOTLIGHT_CYCLE_MIN_MS)
    expect(spotMsA).toBeLessThanOrEqual(POLAROID_SPOTLIGHT_CYCLE_MAX_MS)

    // Pemilihan foto spotlight deterministik & tidak mengulang foto sebelumnya
    expect(pickAmbientSpotlightPhotoId([], 0, null, 'shefa-adel')).toBeNull()
    const pick1 = pickAmbientSpotlightPhotoId(initial, 0, null, 'shefa-adel')
    const pick1Repeat = pickAmbientSpotlightPhotoId(initial, 0, null, 'shefa-adel')
    expect(pick1).toBe(pick1Repeat)
    expect(initial.some((c) => c.photo.id === pick1)).toBe(true)

    const pick2 = pickAmbientSpotlightPhotoId(initial, 1, pick1, 'shefa-adel')
    expect(pick2).not.toBe(pick1)
    expect(initial.some((c) => c.photo.id === pick2)).toBe(true)
  })

  it('mempertahankan posisi seret pengguna saat foto baru disetujui realtime & memberi zIndex puncak + isNewArrival', () => {
    const initialPhotos = [{ id: 'p-3' }, { id: 'p-2' }, { id: 'p-1' }]
    const seen = new Set(initialPhotos.map((p) => p.id))

    // 1. Muatan awal tidak memicu animasi kedatangan baru
    const boot = reconcilePolaroidCards([], initialPhotos, {
      markUnseenAsArrival: false,
      seenIds: new Set(),
    })
    expect(boot.arrivedIds).toEqual([])
    expect(boot.cards.every((c) => !c.isNewArrival && !c.isManuallyPlaced)).toBe(true)

    // 2. Operator menyeret p-2 ke posisi khusus di meja
    const afterDrag = movePolaroidCard(boot.cards, 'p-2', {
      xPct: 24.5,
      yPct: 71.25,
      rotationDeg: -4.5,
    })
    const draggedCard = afterDrag.find((c) => c.photo.id === 'p-2')!
    expect(draggedCard.isManuallyPlaced).toBe(true)
    expect(draggedCard.xPct).toBe(24.5)
    expect(draggedCard.yPct).toBe(71.25)
    expect(draggedCard.rotationDeg).toBe(-4.5)
    const maxZBeforeArrival = Math.max(...afterDrag.map((c) => c.zIndex))
    expect(draggedCard.zIndex).toBe(maxZBeforeArrival)

    // 3. Admin menyetujui foto baru p-4 & p-5 (p-5 paling baru) secara realtime
    const liveUpdate = reconcilePolaroidCards(
      afterDrag,
      [{ id: 'p-5' }, { id: 'p-4' }, ...initialPhotos],
      {
        markUnseenAsArrival: true,
        seenIds: seen,
        nextArrivalNonce: boot.nextArrivalNonce,
      },
    )

    // Posisi hasil seret p-2 dan kartu lama lainnya TIDAK berubah sama sekali
    const keptDragged = liveUpdate.cards.find((c) => c.photo.id === 'p-2')!
    expect(keptDragged.xPct).toBe(24.5)
    expect(keptDragged.yPct).toBe(71.25)
    expect(keptDragged.rotationDeg).toBe(-4.5)
    expect(keptDragged.isManuallyPlaced).toBe(true)
    expect(keptDragged.isNewArrival).toBe(false)

    // Foto baru mendapat tanda isNewArrival + zIndex paling atas (p-5 tertinggi)
    const card4 = liveUpdate.cards.find((c) => c.photo.id === 'p-4')!
    const card5 = liveUpdate.cards.find((c) => c.photo.id === 'p-5')!
    expect(liveUpdate.arrivedIds).toEqual(['p-4', 'p-5'])
    expect(card4.isNewArrival).toBe(true)
    expect(card5.isNewArrival).toBe(true)
    expect(card4.zIndex).toBeGreaterThan(maxZBeforeArrival)
    expect(card5.zIndex).toBeGreaterThan(card4.zIndex)
    expect(card5.arrivalNonce).toBeGreaterThan(card4.arrivalNonce)

    // 4. Menghapus tanda isNewArrival tidak mengubah koordinat apa pun
    const settled = clearPolaroidArrivalFlags(liveUpdate.cards, liveUpdate.arrivedIds)
    expect(settled.every((c) => !c.isNewArrival)).toBe(true)
    expect(settled.find((c) => c.photo.id === 'p-2')?.xPct).toBe(24.5)

    // 5. Mengangkat p-1 ke depan & merapikan papan (`Rapikan`)
    const front = bringPolaroidToFront(settled, 'p-1')
    expect(front.find((c) => c.photo.id === 'p-1')?.zIndex).toBe(
      Math.max(...front.map((c) => c.zIndex)),
    )
    const tidied = tidyPolaroidCards(front)
    expect(tidied.every((c) => !c.isManuallyPlaced && !c.isNewArrival)).toBe(true)

    // 6. Penjepitan koordinat & kemiringan drop
    expect(clampPolaroidPosition(-20, 140)).toEqual({ xPct: 7, yPct: 90 })
    expect(computeDropSettleRotation(0, 500)).toBeLessThanOrEqual(11)
    expect(computeDropSettleRotation(0, -500)).toBeGreaterThanOrEqual(-11)
  })

  it('mempertahankan referensi array & kartu identik saat poll tidak membawa perubahan (nol re-render sia-sia)', () => {
    const photos = [
      { id: 'p-2', participantName: 'Budi', thumbPath: 'a/2.webp' },
      { id: 'p-1', participantName: 'Siti', thumbPath: 'a/1.webp' },
    ]
    const seen = new Set(photos.map((p) => p.id))
    const first = reconcilePolaroidCards([], photos, {
      markUnseenAsArrival: false,
      seenIds: new Set(),
    })

    // Poll ulang dengan salinan objek foto baru bernilai sama -> referensi array tidak berubah
    const clonedSame = photos.map((p) => ({ ...p }))
    const noopPoll = reconcilePolaroidCards(first.cards, clonedSame, {
      markUnseenAsArrival: true,
      seenIds: seen,
      nextArrivalNonce: first.nextArrivalNonce,
    })
    expect(noopPoll.cards).toBe(first.cards)
    expect(noopPoll.arrivedIds).toEqual([])

    // Saat 1 foto baru masuk, 2 kartu lama tetap memakai referensi objek yang persis sama
    const withNew = reconcilePolaroidCards(
      first.cards,
      [{ id: 'p-3', participantName: 'Andi', thumbPath: 'a/3.webp' }, ...clonedSame],
      {
        markUnseenAsArrival: true,
        seenIds: seen,
        nextArrivalNonce: first.nextArrivalNonce,
      },
    )
    expect(withNew.cards).toHaveLength(3)
    expect(withNew.cards[1]).toBe(first.cards[0])
    expect(withNew.cards[2]).toBe(first.cards[1])
  })

  it('menghitung batas pan kanvas, rubber-band tepi, dan inersia lepas (patuh reduced-motion)', () => {
    const bounds = computeCanvasPanBounds(1200, 800)
    expect(bounds).toEqual({ minX: -660, maxX: 660, minY: -440, maxY: 440 })

    expect(clampCanvasPan(900, -600, bounds)).toEqual({ x: 660, y: -440 })
    expect(clampCanvasPan(120, -80, bounds)).toEqual({ x: 120, y: -80 })

    // Di dalam batas -> 1:1 tanpa distorsi; melewati batas -> melambat elastis (rubber-band)
    expect(applyCanvasRubberBand(100, -50, bounds)).toEqual({ x: 100, y: -50 })
    const stretched = applyCanvasRubberBand(760, -540, bounds, 0.22)
    expect(stretched.x).toBeCloseTo(682, 1)
    expect(stretched.y).toBeCloseTo(-462, 1)

    // Lepas dengan kecepatan -> meluncur halus lalu dijepit dalam batas
    const glided = computeCanvasReleaseTarget({ x: 100, y: 0 }, { vx: 1.5, vy: -0.5 }, bounds, false)
    expect(glided.x).toBeCloseTo(310, 1)
    expect(glided.y).toBeCloseTo(-70, 1)

    // Kecepatan ekstrem tetap dibatasi maksimum glide & bounds
    const clampedGlide = computeCanvasReleaseTarget(
      { x: 600, y: 0 },
      { vx: 10, vy: 0 },
      bounds,
      false,
    )
    expect(clampedGlide.x).toBe(660)

    // Mode reduced-motion: tanpa inersia, hanya menjepit balik ke dalam batas
    expect(computeCanvasReleaseTarget({ x: 700, y: 50 }, { vx: 2, vy: 2 }, bounds, true)).toEqual({
      x: 660,
      y: 50,
    })

    // Zoom kanvas: menjepit ke [MIN, MAX], meluaskan batas pan saat zoom > 1, dan menahan titik fokus kursor
    expect(clampCanvasZoom(0.1)).toBe(ALBUM_WALL_MIN_ZOOM)
    expect(clampCanvasZoom(5)).toBe(ALBUM_WALL_MAX_ZOOM)
    expect(clampCanvasZoom(1.35)).toBe(1.35)

    const zoomedBounds = computeCanvasPanBounds(1200, 800, 2)
    expect(zoomedBounds.maxX).toBeGreaterThan(bounds.maxX)
    expect(zoomedBounds.maxY).toBeGreaterThan(bounds.maxY)

    // Zoom 1x -> 2x di titik fokus (+100, -50) dari pusat menggeser pan (-100, +50) agar titik fokus tetap diam
    expect(
      computeZoomedCanvasPan({ x: 0, y: 0 }, 1, 2, zoomedBounds, { x: 100, y: -50 }),
    ).toEqual({ x: -100, y: 50 })
  })
})

describe('strip kontributor skalabel 50–150 tamu (maks 8 + overflow + cari tamu)', () => {
  it('hanya memasukkan tamu dengan >= 1 foto, mengecualikan diri sendiri, dan mengurutkan terbaru/teraktif', () => {
    const photos: AlbumPhoto[] = [
      makeHostPhoto({
        id: 'p-self',
        participantId: 'me',
        participantName: 'Saya Sendiri',
        createdAt: '2026-12-27T14:00:00Z',
      }),
      makeHostPhoto({
        id: 'p-a1',
        participantId: 'guest-a',
        participantName: 'Andi Pratama',
        thumbPath: 'ev-1/thumbs/p-a1.webp',
        createdAt: '2026-12-27T12:00:00Z',
      }),
      makeHostPhoto({
        id: 'p-a2',
        participantId: 'guest-a',
        participantName: 'Andi Pratama',
        thumbPath: 'ev-1/thumbs/p-a2.webp',
        createdAt: '2026-12-27T13:30:00Z',
      }),
      makeHostPhoto({
        id: 'p-b1',
        participantId: 'guest-b',
        participantName: 'Bpk. Budi Santoso',
        thumbPath: 'ev-1/thumbs/p-b1.webp',
        createdAt: '2026-12-27T13:45:00Z',
      }),
    ]

    const contributors = buildAlbumContributors(photos, 'me')
    expect(contributors).toHaveLength(2)
    expect(contributors.map((c) => c.id)).toEqual(['guest-b', 'guest-a'])
    expect(contributors[0]).toMatchObject({
      id: 'guest-b',
      shortName: 'Budi',
      photoCount: 1,
    })
    expect(contributors[1]).toMatchObject({
      id: 'guest-a',
      shortName: 'Andi',
      photoCount: 2,
      latestThumbPath: 'ev-1/thumbs/p-a2.webp',
    })
  })

  it('membatasi strip utama maksimal 8 kontributor, menghitung +N overflow, dan mengangkat tamu terpilih dari luar top-8', () => {
    expect(ALBUM_CONTRIBUTOR_STRIP_CAP).toBe(8)

    const manyContributors = Array.from({ length: 150 }, (_, idx) => ({
      id: `guest-${idx + 1}`,
      name: idx === 74 ? 'Réné Wijaya' : `Tamu Ke-${idx + 1}`,
      shortName: idx === 74 ? 'Réné' : `Tamu${idx + 1}`,
      photoCount: idx % 5 === 0 ? 4 : 1,
    }))
    // Sisipkan tamu pasif (0 foto) untuk memastikan ia tidak pernah dirender
    const withSilent = [
      ...manyContributors,
      { id: 'silent-1', name: 'Tamu Pasif', shortName: 'Pasif', photoCount: 0 },
    ]

    const defaultStrip = partitionContributorStrip(withSilent)
    expect(defaultStrip.visible).toHaveLength(8)
    expect(defaultStrip.overflowCount).toBe(142)
    expect(defaultStrip.selectedOverflow).toBeNull()
    expect(defaultStrip.visible.every((c) => c.photoCount >= 1)).toBe(true)

    // Memilih tamu di dalam top-8 tidak menduplikasinya ke selectedOverflow
    const topSelected = partitionContributorStrip(withSilent, { activeParticipantId: 'guest-3' })
    expect(topSelected.selectedOverflow).toBeNull()

    // Memilih tamu #75 dari lembar Pilih Tamu menampilkannya sebagai bubble aktif terpisah
    const overflowSelected = partitionContributorStrip(withSilent, {
      activeParticipantId: 'guest-75',
    })
    expect(overflowSelected.visible).toHaveLength(8)
    expect(overflowSelected.overflowCount).toBe(142)
    expect(overflowSelected.selectedOverflow?.id).toBe('guest-75')
    expect(overflowSelected.selectedOverflow?.name).toBe('Réné Wijaya')

    // Saat <= 8 kontributor, tidak ada bubble overflow (+0)
    const smallStrip = partitionContributorStrip(manyContributors.slice(0, 6))
    expect(smallStrip.visible).toHaveLength(6)
    expect(smallStrip.overflowCount).toBe(0)
    expect(smallStrip.selectedOverflow).toBeNull()

    // Pencarian sheet Pilih Tamu mendukung 150 tamu, bebas kapital & diakritik
    expect(filterAlbumContributors(manyContributors, '')).toHaveLength(150)
    expect(filterAlbumContributors(manyContributors, 'rene').map((c) => c.id)).toEqual(['guest-75'])
    expect(filterAlbumContributors(manyContributors, 'Tamu Ke-149').map((c) => c.id)).toEqual([
      'guest-149',
    ])
    expect(filterAlbumContributors(manyContributors, 'tidak-ada-nama')).toEqual([])
  })
})
