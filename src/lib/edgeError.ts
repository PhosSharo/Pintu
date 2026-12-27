/**
 * Pengurai galat seragam untuk `supabase.functions.invoke(...)`.
 *
 * Di peramban modern, `FunctionsHttpError.context` adalah objek Fetch `Response`
 * yang properti `.body`-nya berupa `ReadableStream` (`typeof body === 'object'`).
 * Pemeriksaan `typeof context.body === 'object'` saja akan salah mengambil stream
 * kosong sehingga pesan JSON asli dari Edge Function tidak pernah terbaca.
 *
 * Helper ini membaca status HTTP dan mem-parse JSON `Response` terlebih dahulu
 * (melalui `.clone().json()` / `.json()`), baru jatuh ke plain-object mock untuk
 * unit test.
 */
export interface ParsedEdgeError {
  status: number | null
  code: string | null
  message: string | null
  lockedForSeconds?: number
  isNetworkError: boolean
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  if (!value || typeof value !== 'object') return false
  if (typeof ReadableStream !== 'undefined' && value instanceof ReadableStream) return false
  if (Array.isArray(value)) return false
  // Tolak objek mirip stream yang tidak membawa field JSON biasa
  if ('getReader' in value && typeof (value as { getReader?: unknown }).getReader === 'function') {
    return false
  }
  return true
}

function extractFields(record: Record<string, unknown>): {
  code: string | null
  message: string | null
  lockedForSeconds?: number
} {
  const rawCode = record.code ?? record.error
  const code =
    typeof rawCode === 'string' && rawCode.trim()
      ? rawCode.trim()
      : typeof rawCode === 'number'
        ? String(rawCode)
        : null
  const rawMsg = record.message ?? record.msg
  const message = typeof rawMsg === 'string' && rawMsg.trim() ? rawMsg.trim() : null
  const lockedForSeconds =
    typeof record.locked_for_seconds === 'number' && Number.isFinite(record.locked_for_seconds)
      ? record.locked_for_seconds
      : undefined
  return { code, message, lockedForSeconds }
}

export async function parseEdgeFunctionError(error: unknown): Promise<ParsedEdgeError> {
  if (!error || typeof error !== 'object') {
    return { status: null, code: null, message: null, isNetworkError: false }
  }

  const errObj = error as {
    name?: string
    message?: string
    context?: {
      status?: number
      body?: unknown
      clone?: () => { json?: () => Promise<unknown>; text?: () => Promise<string> }
      json?: () => Promise<unknown>
      text?: () => Promise<string>
    }
  }

  const context = errObj.context
  const status = typeof context?.status === 'number' && Number.isFinite(context.status) ? context.status : null
  const isNetworkError =
    errObj.name === 'FunctionsFetchError' ||
    errObj.name === 'FunctionsRelayError' ||
    (status === null &&
      typeof errObj.message === 'string' &&
      /failed to send|failed to fetch|network/i.test(errObj.message))

  // 1. Fetch Response (peramban / Deno / Node): baca body JSON terlebih dahulu.
  if (context && (typeof context.clone === 'function' || typeof context.json === 'function')) {
    try {
      const target = typeof context.clone === 'function' ? context.clone() : context
      if (typeof target.json === 'function') {
        const parsed = await target.json()
        if (isPlainRecord(parsed)) {
          const fields = extractFields(parsed)
          return { status, ...fields, isNetworkError: false }
        }
      }
    } catch {
      // Coba baca teks mentah jika bukan JSON valid
      try {
        const target = typeof context.clone === 'function' ? context.clone() : context
        if (typeof target.text === 'function') {
          const rawText = (await target.text()).trim()
          if (rawText) {
            try {
              const parsed = JSON.parse(rawText)
              if (isPlainRecord(parsed)) {
                const fields = extractFields(parsed)
                return { status, ...fields, isNetworkError: false }
              }
            } catch {
              /* bukan JSON */
            }
          }
        }
      } catch {
        /* abaikan jika body sudah dikonsumsi */
      }
    }
  }

  // 2. Plain object body (mis. dari unit test atau wrapper kustom).
  if (context && isPlainRecord(context.body)) {
    const fields = extractFields(context.body)
    return { status, ...fields, isNetworkError: false }
  }

  return {
    status,
    code: null,
    message: null,
    isNetworkError,
  }
}
