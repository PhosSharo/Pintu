/**
 * Kebijakan Service Worker rute publik tamu:
 * - Hanya `StaffAppRoot` (Admin / Meja Regis / Denah / Layar Sapa) yang mendaftarkan `/sw.js`.
 * - Pada tampilan publik tamu (`PublicInvitation`, `PublicAlbumScreen`, termasuk subdomain
 *   wildcard `*.neromoments.com`), Service Worker tidak pernah didaftarkan; jika terdapat
 *   registrasi SW lama dari versi sebelumnya, cabut secara senyap tanpa memaksa reload halaman.
 */

export function isPublicGuestSwExcludedRoute(
  route: { kind: string } | null | undefined,
): boolean {
  return route?.kind === 'invitation' || route?.kind === 'album'
}

export interface MinimalSwRegistration {
  unregister: () => Promise<boolean>
}

export interface MinimalSwContainer {
  getRegistrations: () => Promise<readonly MinimalSwRegistration[]>
}

export async function unregisterLegacyServiceWorkersQuietly(
  swContainer?: MinimalSwContainer | null,
): Promise<number> {
  const container =
    swContainer !== undefined
      ? swContainer
      : typeof navigator !== 'undefined' && 'serviceWorker' in navigator
        ? navigator.serviceWorker
        : null

  if (!container || typeof container.getRegistrations !== 'function') {
    return 0
  }

  try {
    const registrations = await container.getRegistrations()
    if (!registrations || registrations.length === 0) return 0
    const results = await Promise.all(
      registrations.map((reg) => reg.unregister().catch(() => false)),
    )
    return results.filter(Boolean).length
  } catch {
    return 0
  }
}
