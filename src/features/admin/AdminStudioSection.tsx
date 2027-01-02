/**
 * Halaman Penuh Mandiri: NERO Studio (diluncurkan dari Panel Admin).
 * Berjalan penuh `100vw × 100dvh` tanpa bilah samping Admin, dengan tombol
 * kembali ke Panel Admin di sudut kiri-atas.
 */
import { Suspense, lazy, useEffect, useMemo, useState } from 'react'
import { ArrowLeft } from 'lucide-react'
import { useEvent, useGuests, useTables } from '../../data/repository'
import { optimisticPatch } from '../../data/optimistic'
import { requestResync } from '../../data/refresh'
import { getHostAlbumConfig } from '../album/albumApi'
import { useCan } from '../../lib/permissions'
import { resolveEventEntitlements, resolveEventPackagePreset } from '../../lib/entitlements'
import NeroLoadingScreen from '../../components/NeroLoadingScreen'
import AdminModuleUpgradeCard from './AdminModuleUpgradeCard'

const InvitationStudioEditor = lazy(() => import('../invitation/InvitationStudioEditor'))

export interface AdminStudioSectionProps {
  onExit: () => void
}

export default function AdminStudioSection({ onExit }: AdminStudioSectionProps) {
  const event = useEvent()
  const guests = useGuests()
  const tables = useTables()
  const canManageEvent = useCan('manage_event')
  const [albumSlug, setAlbumSlug] = useState<string | null>(null)

  const sampleGuest = useMemo(() => guests.find((g) => Boolean(g.inviteToken)), [guests])
  const sampleTableName = useMemo(
    () =>
      sampleGuest?.tableId
        ? (tables.find((t) => t.id === sampleGuest.tableId)?.name ?? null)
        : null,
    [sampleGuest?.tableId, tables],
  )

  useEffect(() => {
    if (!event?.id) {
      setAlbumSlug(null)
      return
    }
    let alive = true
    void getHostAlbumConfig(event.id).then((res) => {
      if (!alive) return
      setAlbumSlug(res.ok ? res.data?.slug ?? null : null)
    })
    return () => {
      alive = false
    }
  }, [event?.id])

  if (!event) {
    return (
      <div className="flex h-dvh w-full flex-col overflow-hidden bg-canvas">
        <header className="flex h-14 shrink-0 items-center border-b border-line bg-surface px-4">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl px-2 text-ink transition-colors hover:bg-subtle active:scale-[0.98]"
          >
            <ArrowLeft size={16} aria-hidden />
            <span className="font-display text-base font-semibold">NERO Studio</span>
          </button>
        </header>
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <div className="card max-w-md space-y-4 p-6 text-center text-sm text-mute">
            <p>
              Pilih atau buat acara terlebih dahulu di bagian <strong className="text-ink">Acara</strong>.
            </p>
            <button type="button" onClick={onExit} className="btn-primary w-full">
              Kembali ke Panel Admin
            </button>
          </div>
        </div>
      </div>
    )
  }

  const entitlements = resolveEventEntitlements(event)
  const packagePreset = resolveEventPackagePreset(event)

  if (!entitlements.invitation) {
    return (
      <div className="flex h-dvh w-full flex-col overflow-hidden bg-canvas">
        <header className="flex h-14 shrink-0 items-center border-b border-line bg-surface px-4">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex min-h-[40px] items-center gap-2 rounded-xl px-2 text-ink transition-colors hover:bg-subtle active:scale-[0.98]"
          >
            <ArrowLeft size={16} aria-hidden />
            <span className="font-display text-base font-semibold">NERO Studio</span>
          </button>
        </header>
        <div className="flex min-h-0 flex-1 items-center justify-center p-6">
          <div className="w-full max-w-xl space-y-4">
            <AdminModuleUpgradeCard
              moduleName="NERO Studio"
              description="Editor visual undangan digital untuk memilih tema, mengatur konten acara, musik latar, video, serta pratinjau langsung."
              unlockRequirement="Tersedia di paket Invitation Lite, Signature, Exclusive, Full Suite, atau add-on Digital Invitation."
              currentPreset={packagePreset}
            />
            <div className="flex justify-center">
              <button type="button" onClick={onExit} className="btn-soft">
                <ArrowLeft size={15} aria-hidden /> Kembali ke Panel Admin
              </button>
            </div>
          </div>
        </div>
      </div>
    )
  }

  return (
    <Suspense fallback={<NeroLoadingScreen label="Menyiapkan NERO Studio" />}>
      <InvitationStudioEditor
        event={event}
        albumSlug={albumSlug}
        canEdit={canManageEvent}
        onExit={onExit}
        exitLabel="NERO Studio"
        sampleGuest={
          sampleGuest
            ? {
                id: sampleGuest.id,
                title: sampleGuest.title,
                name: sampleGuest.name,
                peopleInvited: sampleGuest.peopleInvited,
                inviteToken: sampleGuest.inviteToken,
                tableName: sampleTableName,
              }
            : null
        }
        onSaved={({ invitationTemplate, invitationConfig }) => {
          optimisticPatch((snap) => ({
            ...snap,
            event: {
              ...snap.event,
              invitationTemplate,
              invitationConfig,
            },
          }))
          requestResync()
        }}
      />
    </Suspense>
  )
}
