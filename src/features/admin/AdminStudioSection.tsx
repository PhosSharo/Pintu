/**
 * Seksi Panel Admin: Studio Undangan (tab mandiri penuh layar / full-bleed workbench).
 * Terpisah sepenuhnya dari tab `Undangan & WA`.
 */
import { useEffect, useMemo, useState } from 'react'
import { useEvent, useGuests, useTables } from '../../data/repository'
import { optimisticPatch } from '../../data/optimistic'
import { requestResync } from '../../data/refresh'
import { getHostAlbumConfig } from '../album/albumApi'
import { useCan } from '../../lib/permissions'
import InvitationStudioEditor from '../invitation/InvitationStudioEditor'

export default function AdminStudioSection() {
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
      <div className="flex min-h-0 flex-1 items-center justify-center p-6">
        <div className="card max-w-md p-6 text-center text-sm text-mute">
          Pilih atau buat acara terlebih dahulu di tab <strong className="text-ink">Acara</strong>.
        </div>
      </div>
    )
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      <InvitationStudioEditor
        event={event}
        albumSlug={albumSlug}
        canEdit={canManageEvent}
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
    </div>
  )
}
