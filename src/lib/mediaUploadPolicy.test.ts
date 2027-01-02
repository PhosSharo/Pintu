import { describe, expect, it } from 'vitest'
import {
  CACHE_CONTROL_IMMUTABLE,
  MAX_AUDIO_BYTES,
  MAX_HERO_VIDEO_BYTES,
  MAX_IMAGE_BYTES,
  MAX_OG_THUMBNAIL_BYTES,
  MAX_VIDEO_BYTES,
  buildR2ObjectKey,
  createPresignedR2PutUrl,
  normalizeMediaMime,
  validateMediaUploadRequest,
} from '../../supabase/functions/_shared/mediaUploadPolicy'
import { albumStorage, extractAlbumStoragePath } from '../data/albumStorage'

const EVENT_ID = '11111111-2222-4333-8444-555555555555'
const PHOTO_ID = 'aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee'

describe('sign-media-upload MIME, size limits, R2 keys & AWS SigV4 binding', () => {
  it('menerima seluruh format gambar sah (jpeg, png, webp, avif) hingga 5 MB dan menolak di atas 5 MB', () => {
    expect(MAX_IMAGE_BYTES).toBe(5 * 1024 * 1024)

    for (const mime of ['image/jpeg', 'image/png', 'image/webp', 'image/avif', 'image/jpg']) {
      const ok = validateMediaUploadRequest({
        purpose: 'invitation_gallery',
        mimeType: mime,
        sizeBytes: MAX_IMAGE_BYTES,
      })
      expect(ok.ok).toBe(true)
      if (ok.ok) {
        expect(ok.category).toBe('image')
        expect(ok.maxBytes).toBe(MAX_IMAGE_BYTES)
      }
    }

    const oversized = validateMediaUploadRequest({
      purpose: 'album_photo',
      mimeType: 'image/webp',
      sizeBytes: MAX_IMAGE_BYTES + 1,
    })
    expect(oversized).toMatchObject({ ok: false, status: 400, code: 'file_too_large' })

    const zeroBytes = validateMediaUploadRequest({
      purpose: 'album_photo',
      mimeType: 'image/webp',
      sizeBytes: 0,
    })
    expect(zeroBytes).toMatchObject({ ok: false, status: 400, code: 'invalid_size' })
  })

  it('menerima seluruh format audio sah (mpeg, mp4, ogg) hingga 15 MB dan menolak > 15 MB atau format non-audio', () => {
    expect(MAX_AUDIO_BYTES).toBe(15 * 1024 * 1024)
    expect(normalizeMediaMime('audio/mp3')).toBe('audio/mpeg')
    expect(normalizeMediaMime('audio/x-m4a')).toBe('audio/mp4')

    for (const mime of ['audio/mpeg', 'audio/mp4', 'audio/ogg']) {
      const ok = validateMediaUploadRequest({
        purpose: 'invitation_audio',
        mimeType: mime,
        sizeBytes: MAX_AUDIO_BYTES,
      })
      expect(ok.ok).toBe(true)
      if (ok.ok) {
        expect(ok.category).toBe('audio')
        expect(ok.maxBytes).toBe(MAX_AUDIO_BYTES)
      }
    }

    const oversized = validateMediaUploadRequest({
      purpose: 'invitation_audio',
      mimeType: 'audio/mpeg',
      sizeBytes: MAX_AUDIO_BYTES + 1,
    })
    expect(oversized).toMatchObject({ ok: false, status: 400, code: 'file_too_large' })

    const wrongCategory = validateMediaUploadRequest({
      purpose: 'invitation_audio',
      mimeType: 'image/webp',
      sizeBytes: 120_000,
    })
    expect(wrongCategory).toMatchObject({ ok: false, status: 400, code: 'mime_mismatch' })
  })

  it('menerima video MP4/WebM hingga 50 MB (serta batas 12 MB khusus hero video) dan menolak MIME berbahaya', () => {
    expect(MAX_VIDEO_BYTES).toBe(50 * 1024 * 1024)
    expect(MAX_HERO_VIDEO_BYTES).toBe(12 * 1024 * 1024)

    for (const mime of ['video/mp4', 'video/webm']) {
      const ok = validateMediaUploadRequest({
        purpose: 'invitation_video',
        mimeType: mime,
        sizeBytes: MAX_VIDEO_BYTES,
      })
      expect(ok.ok).toBe(true)
    }

    expect(
      validateMediaUploadRequest({
        purpose: 'invitation_video',
        mimeType: 'video/mp4',
        sizeBytes: MAX_VIDEO_BYTES + 1,
      }),
    ).toMatchObject({ ok: false, status: 400, code: 'file_too_large' })

    expect(
      validateMediaUploadRequest({
        purpose: 'invitation_hero_video',
        mimeType: 'video/mp4',
        sizeBytes: MAX_HERO_VIDEO_BYTES + 1,
      }),
    ).toMatchObject({ ok: false, status: 400, code: 'file_too_large' })

    for (const badMime of ['text/html', 'image/svg+xml', 'application/javascript', 'application/pdf']) {
      expect(
        validateMediaUploadRequest({
          purpose: 'invitation_cover',
          mimeType: badMime,
          sizeBytes: 10_000,
        }),
      ).toMatchObject({ ok: false, status: 400, code: 'unsupported_mime' })
    }
  })

  it('menempatkan 100% key media di bawah prefix events/{eventId}/... untuk semua purpose', () => {
    expect(
      buildR2ObjectKey({ eventId: EVENT_ID, purpose: 'invitation_cover', fileId: PHOTO_ID, ext: 'webp' }),
    ).toBe(`events/${EVENT_ID}/invitation/cover/${PHOTO_ID}.webp`)

    expect(
      buildR2ObjectKey({ eventId: EVENT_ID, purpose: 'invitation_og_thumbnail', fileId: PHOTO_ID, ext: 'jpg' }),
    ).toBe(`events/${EVENT_ID}/invitation/og/${PHOTO_ID}.jpg`)

    expect(
      buildR2ObjectKey({ eventId: EVENT_ID, purpose: 'invitation_preloader', fileId: PHOTO_ID, ext: 'webp' }),
    ).toBe(`events/${EVENT_ID}/invitation/preloader/${PHOTO_ID}.webp`)

    expect(
      buildR2ObjectKey({ eventId: EVENT_ID, purpose: 'invitation_audio', fileId: PHOTO_ID, ext: 'mp3' }),
    ).toBe(`events/${EVENT_ID}/invitation/audio/${PHOTO_ID}.mp3`)

    expect(
      buildR2ObjectKey({ eventId: EVENT_ID, purpose: 'invitation_video', fileId: PHOTO_ID, ext: 'mp4' }),
    ).toBe(`events/${EVENT_ID}/invitation/video/${PHOTO_ID}.mp4`)

    expect(
      buildR2ObjectKey({ eventId: EVENT_ID, purpose: 'album_photo', fileId: PHOTO_ID, ext: 'webp' }),
    ).toBe(`events/${EVENT_ID}/album/${PHOTO_ID}.webp`)

    expect(
      buildR2ObjectKey({ eventId: EVENT_ID, purpose: 'album_thumb', fileId: PHOTO_ID, ext: 'webp' }),
    ).toBe(`events/${EVENT_ID}/album/thumbs/${PHOTO_ID}.webp`)

    expect(
      buildR2ObjectKey({ eventId: EVENT_ID, purpose: 'album_cover', fileId: PHOTO_ID, ext: 'webp' }),
    ).toBe(`events/${EVENT_ID}/album/cover/${PHOTO_ID}.webp`)

    expect(
      buildR2ObjectKey({ eventId: EVENT_ID, purpose: 'welcome_backdrop', fileId: PHOTO_ID, ext: 'webp' }),
    ).toBe(`events/${EVENT_ID}/welcome/${PHOTO_ID}.webp`)
  })

  it('mengikat Cache-Control immutable, Content-Length, Content-Type, dan Host ke dalam presigned SigV4 PUT URL', async () => {
    const objectKey = buildR2ObjectKey({
      eventId: EVENT_ID,
      purpose: 'album_photo',
      fileId: PHOTO_ID,
      ext: 'webp',
    })

    const signed = await createPresignedR2PutUrl({
      endpoint: 'https://account123.r2.cloudflarestorage.com',
      bucket: 'nero-media',
      accessKeyId: 'AKIA_TEST_KEY',
      secretAccessKey: 'SECRET_TEST_VALUE',
      region: 'auto',
      objectKey,
      contentType: 'image/webp',
      contentLength: 345_678,
      now: new Date('2027-01-06T09:00:00.000Z'),
    })

    expect(signed.signedHeaders).toBe('cache-control;content-length;content-type;host')
    expect(signed.cacheControl).toBe(CACHE_CONTROL_IMMUTABLE)
    expect(signed.requiredHeaders).toEqual({
      'Content-Type': 'image/webp',
      'Cache-Control': 'public, max-age=31536000, immutable',
    })

    const parsed = new URL(signed.uploadUrl)
    expect(parsed.origin).toBe('https://account123.r2.cloudflarestorage.com')
    expect(parsed.pathname).toBe(`/nero-media/${objectKey}`)
    expect(parsed.searchParams.get('X-Amz-Algorithm')).toBe('AWS4-HMAC-SHA256')
    expect(parsed.searchParams.get('X-Amz-SignedHeaders')).toBe(
      'cache-control;content-length;content-type;host',
    )
    expect(parsed.searchParams.get('X-Amz-Signature')).toMatch(/^[0-9a-f]{64}$/)

    // Mengubah contentLength harus mengubah tanda tangan SigV4 secara kriptografis
    const signedDifferentLen = await createPresignedR2PutUrl({
      endpoint: 'https://account123.r2.cloudflarestorage.com',
      bucket: 'nero-media',
      accessKeyId: 'AKIA_TEST_KEY',
      secretAccessKey: 'SECRET_TEST_VALUE',
      region: 'auto',
      objectKey,
      contentType: 'image/webp',
      contentLength: 999_999,
      now: new Date('2027-01-06T09:00:00.000Z'),
    })
    expect(new URL(signedDifferentLen.uploadUrl).searchParams.get('X-Amz-Signature')).not.toBe(
      parsed.searchParams.get('X-Amz-Signature'),
    )
  })

  it('memaksa invitation_og_thumbnail selalu image/jpeg dan ukuran <= 250 KB', () => {
    expect(MAX_OG_THUMBNAIL_BYTES).toBe(250 * 1024)

    const validJpeg = validateMediaUploadRequest({
      purpose: 'invitation_og_thumbnail',
      mimeType: 'image/jpeg',
      sizeBytes: MAX_OG_THUMBNAIL_BYTES,
    })
    expect(validJpeg).toMatchObject({ ok: true, ext: 'jpg', maxBytes: 250 * 1024 })

    const rejectedWebp = validateMediaUploadRequest({
      purpose: 'invitation_og_thumbnail',
      mimeType: 'image/webp',
      sizeBytes: 120_000,
    })
    expect(rejectedWebp).toMatchObject({ ok: false, status: 400, code: 'mime_mismatch' })

    const rejectedOversize = validateMediaUploadRequest({
      purpose: 'invitation_og_thumbnail',
      mimeType: 'image/jpeg',
      sizeBytes: MAX_OG_THUMBNAIL_BYTES + 1,
    })
    expect(rejectedOversize).toMatchObject({ ok: false, status: 400, code: 'file_too_large' })
    if (!rejectedOversize.ok) {
      expect(rejectedOversize.message).toContain('250 KB')
    }
  })

  it('menyusun & mengekstrak URL publik Album Acara melalui domain Cloudflare R2 media.neromoments.com', () => {
    const key = `events/${EVENT_ID}/album/${PHOTO_ID}.webp`
    const publicUrl = albumStorage.getPublicUrl(key)
    expect(publicUrl).toBe(`https://media.neromoments.com/${key}`)
    expect(extractAlbumStoragePath(publicUrl)).toBe(key)
  })
})
