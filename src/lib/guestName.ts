/** Format nama lengkap tamu beserta gelar (ringan, tanpa dependensi modul operasional). */
export function fullName(g: { title?: string | null; name: string }): string {
  return g.title ? `${g.title} ${g.name}` : g.name
}
