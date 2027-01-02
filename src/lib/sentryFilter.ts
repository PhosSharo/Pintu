export type SentrySurface = 'guest' | 'staff'

export interface SentryEventLike {
  message?: string
  tags?: Record<string, string | number | boolean | bigint | symbol | null | undefined>
  exception?: {
    values?: Array<{
      type?: string
      value?: string
    }>
  }
}

export interface SentryHintLike {
  originalException?: unknown
}

const BENIGN_NOISE_PATTERNS: readonly RegExp[] = [
  /ResizeObserver loop/i,
  /\bFailed to fetch\b/i,
  /\bLoad failed\b/i,
  /\bNetworkError\b/i,
  /\bNetwork request failed\b/i,
  /The Internet connection appears to be offline/i,
  /The network connection was lost/i,
]

function extractCandidateMessages(event: SentryEventLike, hint?: SentryHintLike): string[] {
  const messages: string[] = []
  if (typeof event.message === 'string' && event.message.trim()) {
    messages.push(event.message)
  }
  const values = event.exception?.values
  if (Array.isArray(values)) {
    for (const item of values) {
      if (typeof item?.value === 'string' && item.value.trim()) {
        messages.push(item.value)
      }
      if (typeof item?.type === 'string' && typeof item?.value === 'string') {
        messages.push(`${item.type}: ${item.value}`)
      }
    }
  }
  const orig = hint?.originalException
  if (orig instanceof Error && orig.message) {
    messages.push(orig.message)
  } else if (typeof orig === 'string' && orig.trim()) {
    messages.push(orig)
  }
  return messages
}

/**
 * Menyaring gangguan peramban umum (ResizeObserver loop & kegagalan jaringan saat luring)
 * agar kuota Sentry tetap fokus pada galat aplikasi yang nyata.
 */
export function shouldDropBenignBrowserError(
  event: SentryEventLike,
  hint?: SentryHintLike,
): boolean {
  const messages = extractCandidateMessages(event, hint)
  for (const msg of messages) {
    for (const pattern of BENIGN_NOISE_PATTERNS) {
      if (pattern.test(msg)) return true
    }
  }
  return false
}

export function applySentryBeforeSend<T extends SentryEventLike>(
  event: T,
  hint: SentryHintLike | undefined,
  surface: SentrySurface,
): (T & { tags: NonNullable<SentryEventLike['tags']> }) | null {
  if (shouldDropBenignBrowserError(event, hint)) {
    return null
  }
  event.tags = {
    ...event.tags,
    surface,
  }
  return event as T & { tags: NonNullable<SentryEventLike['tags']> }
}
