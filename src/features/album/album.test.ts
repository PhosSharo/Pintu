import { describe, expect, it } from 'vitest'
import { buildAlbumCoverPath, buildAlbumPhotoPaths } from '../../data/albumStorage'
import { mapAlbumError } from './albumApi'
import {
  formatRevealCountdown,
  isAlbumRevealed,
  normalizeAlbumSlug,
  remainingQuota,
} from './helpers'
import {
  ALBUM_DISPLAY_MAX_EDGE,
  ALBUM_FILM_PRESETS,
  ALBUM_THUMB_MAX_EDGE,
  computeScaledDimensions,
  getAlbumFilmPreset,
} from './imagePipeline'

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
