import {
  captureException,
  init,
  setTag,
  withScope,
  type ErrorEvent,
  type EventHint,
} from '@sentry/react'
import { applySentryBeforeSend, type SentrySurface } from './lib/sentryFilter'

export type { SentrySurface }

function readMetaRelease(): string | undefined {
  if (typeof document === 'undefined') return undefined
  const content = document
    .querySelector('meta[name="sentry-release"]')
    ?.getAttribute('content')
    ?.trim()
  return content || undefined
}

let initialized = false
let currentSurface: SentrySurface = 'staff'

/**
 * Inisialisasi Sentry super-ringan (errors-only di produksi, tanpa Session Replay,
 * tanpa console logging integration, dan `tracesSampleRate: 0` di produksi) agar
 * aman di 1.000+ ponsel tamu ballroom dan hemat kuota.
 */
export function initSentry(surface: SentrySurface): boolean {
  currentSurface = surface
  const dsn: string = (import.meta.env.VITE_SENTRY_DSN ?? '').trim()
  if (!dsn || import.meta.env.MODE === 'test') return false

  if (initialized) {
    setTag('surface', surface)
    return true
  }

  const environment: string =
    (import.meta.env.VITE_SENTRY_ENVIRONMENT ?? '').trim() || import.meta.env.MODE
  const release: string | undefined =
    (import.meta.env.VITE_SENTRY_RELEASE ?? '').trim() || readMetaRelease()

  init({
    dsn,
    environment,
    release,
    // Errors-only di produksi: nol overhead tracing & nol pemakaian kuota span pada 1.000 ponsel tamu.
    tracesSampleRate: 0,
    integrations: [],
    initialScope: {
      tags: {
        surface,
      },
    },
    beforeSend(event: ErrorEvent, hint: EventHint) {
      return applySentryBeforeSend(event, hint, currentSurface)
    },
  })

  initialized = true
  return true
}

export function captureReactError(
  error: unknown,
  errorInfo?: { componentStack?: string | null },
  kind: 'uncaught' | 'caught' | 'recoverable' = 'uncaught',
): void {
  if (!initialized) return
  withScope((scope) => {
    scope.setTag('surface', currentSurface)
    scope.setTag('react.error_handler', kind)
    if (errorInfo?.componentStack) {
      scope.setContext('react', { componentStack: errorInfo.componentStack })
    }
    captureException(error)
  })
}
