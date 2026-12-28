/**
 * Pemanggil RPC Supabase publik super-ringan berbasis `fetch()` native.
 *
 * Dipakai pada jalur kritis tamu Undangan Digital (`/i/:token`, `/<guest>/i/:token`,
 * `/<couple>/<guest>/i/:token`) agar browser HP tamu tidak perlu mengunduh maupun
 * menginisialisasi bundel `@supabase/supabase-js` (~130 kB Auth/Realtime/Storage)
 * hanya untuk memuat undangan, RSVP, dan ucapan.
 */

function readPublicRpcConfig(): { url: string; anonKey: string } {
  const url = String(import.meta.env.VITE_SUPABASE_URL ?? '')
    .trim()
    .replace(/\/+$/, '')
  const anonKey = String(import.meta.env.VITE_SUPABASE_ANON_KEY ?? '').trim()
  return { url, anonKey }
}

export const isPublicRpcConfigured = (() => {
  const { url, anonKey } = readPublicRpcConfig()
  return Boolean(url && anonKey)
})()

export type PublicRpcResponse<T = unknown> =
  | { ok: true; data: T }
  | { ok: false; kind: 'network' | 'http'; status?: number; message?: string }

export async function callPublicRpc<T = unknown>(
  fnName: string,
  params: Record<string, unknown>,
  opts?: { signal?: AbortSignal },
): Promise<PublicRpcResponse<T>> {
  const { url, anonKey } = readPublicRpcConfig()
  if (!url || !anonKey) {
    return { ok: false, kind: 'network', message: 'Supabase belum dikonfigurasi.' }
  }

  try {
    const response = await fetch(`${url}/rest/v1/rpc/${encodeURIComponent(fnName)}`, {
      method: 'POST',
      headers: {
        apikey: anonKey,
        Authorization: `Bearer ${anonKey}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify(params),
      signal: opts?.signal,
    })

    if (!response.ok) {
      let message: string | undefined
      try {
        const errBody = (await response.json()) as { message?: string; hint?: string }
        message = errBody?.message || errBody?.hint
      } catch {
        /* abaikan bila respons error bukan JSON */
      }
      return { ok: false, kind: 'http', status: response.status, message }
    }

    if (response.status === 204) {
      return { ok: true, data: null as T }
    }

    const data = (await response.json()) as T
    return { ok: true, data }
  } catch {
    return { ok: false, kind: 'network' }
  }
}
