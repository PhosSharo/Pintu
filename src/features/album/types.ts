import type { AlbumImageExt } from '../../data/albumStorage'
import type { ModerationStatus } from '../../data/types'

export type AlbumRevealMode = 'live' | 'scheduled'

export type AlbumFilterId = 'original' | 'warm' | 'mono' | 'night'

export type AlbumPhotoScope = 'all' | 'mine'

export type AlbumErrorCode =
  | 'ALBUM_NOT_FOUND'
  | 'ALBUM_INACTIVE'
  | 'QUOTA_FULL'
  | 'INVALID_NAME'
  | 'INVALID_DEVICE'
  | 'INVALID_INPUT'
  | 'PARTICIPANT_NOT_FOUND'
  | 'PHOTO_NOT_FOUND'
  | 'DUPLICATE_PHOTO'
  | 'SLUG_TAKEN'
  | 'FORBIDDEN'
  | 'RATE_LIMITED'
  | 'STORAGE_ERROR'
  | 'NETWORK_ERROR'
  | 'UNKNOWN'

export type AlbumResult<T> =
  | { ok: true; data: T }
  | { ok: false; code: AlbumErrorCode; message: string }

export interface AlbumConfig {
  eventId: string
  slug: string
  coverPath: string | null
  revealMode: AlbumRevealMode
  revealAt: string | null
  maxPhotosPerGuest: number
  defaultFilter: AlbumFilterId
  guestCanViewAll: boolean
  createdAt: string
  updatedAt: string
}

export interface AlbumParticipant {
  id: string
  eventId: string
  displayName: string
  guestId: string | null
  photoCount: number
  createdAt: string
}

export interface AlbumPhoto {
  id: string
  eventId: string
  participantId: string
  participantName: string
  storagePath: string
  thumbPath: string
  filterUsed: AlbumFilterId
  width: number
  height: number
  sizeBytes: number
  isHidden: boolean
  moderationStatus: ModerationStatus
  moderatedAt?: string | null
  isMine?: boolean
  createdAt: string
}

export interface PublicAlbumEvent {
  id: string
  name: string
  date: string | null
  coupleNames: string | null
}

export interface PublicAlbumInfo {
  config: AlbumConfig
  event: PublicAlbumEvent
  isRevealed: boolean
  totalPhotos: number
  participantCount: number
  participant: AlbumParticipant | null
  prefillGuestName: string | null
}

export interface AlbumPhotoPage {
  items: AlbumPhoto[]
  nextCursor: string | null
  hasMore: boolean
  isRevealed: boolean
}

export interface UpsertHostAlbumConfigInput {
  eventId: string
  slug: string
  coverPath?: string | null
  revealMode?: AlbumRevealMode
  revealAt?: string | null
  maxPhotosPerGuest?: number
  defaultFilter?: AlbumFilterId
  guestCanViewAll?: boolean
}

export interface ProcessedAlbumPhoto {
  displayBlob: Blob
  thumbBlob: Blob
  width: number
  height: number
  sizeBytes: number
  ext: AlbumImageExt
  contentType: 'image/webp' | 'image/jpeg'
}

export interface ProcessedAlbumCover {
  blob: Blob
  width: number
  height: number
  sizeBytes: number
  ext: AlbumImageExt
  contentType: 'image/webp' | 'image/jpeg'
}

export interface AlbumFilmPreset {
  id: AlbumFilterId
  label: string
  description: string
  /** Filter CSS 60fps untuk pratinjau langsung di jendela kamera ponsel. */
  cssFilter: string
  /** Langkah pewarnaan Canvas saat membakar foto tampilan & thumbnail. */
  applyCanvasGrade: (ctx: CanvasRenderingContext2D, width: number, height: number) => void
}
