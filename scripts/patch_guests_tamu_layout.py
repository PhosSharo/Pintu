from pathlib import Path

p = Path("src/screens/Guests.tsx")
t = p.read_text(encoding="utf-8")

# --- imports ---
t = t.replace(
    "import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'\n",
    "import { lazy, Suspense, useDeferredValue, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'\n",
)
t = t.replace("import { createPortal } from 'react-dom'\n", "")
if "createPortal" not in t:
    t = t.replace(
        "} from 'lucide-react'\n",
        "} from 'lucide-react'\nimport { createPortal } from 'react-dom'\n",
        1,
    )

t = t.replace("  UserX,\n", "")

t = t.replace(
    "  type Chair,\n  type Guest,\n  type SeatedState,\n} from '../data/repository'\nimport { setGuestSeatedState } from '../data/actions'\n",
    "  type Chair,\n  type Guest,\n} from '../data/repository'\n",
)

t = t.replace("import { AttendanceBadge, CategoryBadge, MetaText, PaxCountBadge, TierBadge } from '../components/badges'\n", "import { AttendanceBadge, MetaText, PaxCountBadge, TierBadge } from '../components/badges'\n")

t = t.replace("import GuestForm from '../components/GuestForm'\nimport { SeatedToggle } from '../features/overview/TableRowControls'\n", "import GuestForm from '../components/GuestForm'\nimport { getTamuRowMoreActions, TAMU_ROW_MORE_LABELS, type TamuRowMoreActionId } from '../lib/tamuRowMore'\n")

# remove seated helpers
old_seated = """
  const getGuestSeatedSummary = (g: Guest): SeatedState => {
    const myChairs = chairsByGuest.get(g.id) ?? []
    if (myChairs.length === 0) return 'untracked'
    const mySlots = myChairs.flatMap((c) => getChairSlots(c).filter((s) => s.guestId === g.id))
    if (mySlots.some((s) => s.seatedState === 'duduk')) return 'duduk'
    if (mySlots.some((s) => s.seatedState === 'sedang_pergi')) return 'sedang_pergi'
    return 'untracked'
  }

  const tapGuard = useTapGuard()

  // Satu permintaan untuk seluruh rombongan, tampilan berubah pada frame yang sama.
  // Ketukan ganda pada status yang sama diabaikan selama tulisan pertama berjalan.
  const setAllGuestChairsSeated = (g: Guest, next: SeatedState) => {
    tapGuard.run(`seated:${g.id}`, () => setGuestSeatedState(g.id, next))
  }

"""
new_seated = """
  const tapGuard = useTapGuard()

"""
if old_seated not in t:
    raise SystemExit("seated helpers block not found")
t = t.replace(old_seated, new_seated, 1)

marker_start = "                const looseLabels = myChairs.filter((c) => !c.tableId).map((c) => c.label)\n"
marker_end = "              })}\n            </div>\n          )}\n\n          {list.length === 0 && ("

start = t.find(marker_start)
end = t.find(marker_end)
if start < 0 or end < 0:
    raise SystemExit(f"map block markers not found {start} {end}")

replacement = r'''                const looseLabels = myChairs.filter((c) => !c.tableId).map((c) => c.label)
                const primaryTableName = tableNames[0]
                const roomId = hasMultiRoom ? getGuestRoomId(g) : null
                const roomLabel = roomId ? roomNameById.get(roomId) : undefined
                const activeConfirm = confirmAction?.guestId === g.id ? confirmAction.type : null
                const remainingToArrive = Math.max(1, g.peopleInvited - arrived)
                const showActionBar =
                  (isTidakHadir && canMarkTidakHadir) ||
                  (!isTidakHadir && canCheckIn) ||
                  (canMarkTidakHadir && !isTidakHadir) ||
                  canEditGuests
                const rowStatus: AttendanceStatus = isTidakHadir
                  ? 'tidak_hadir'
                  : arrived > 0
                    ? 'hadir'
                    : 'belum_hadir'
                const waSent = isWaInviteSent(g)
                const waLinkInfo =
                  canEditGuests && g.inviteToken
                    ? (() => {
                        const waMessage = renderWaInviteMessage(
                          waInviteTemplate,
                          {
                            title: g.title,
                            name: g.name,
                            inviteToken: g.inviteToken,
                            tableName: primaryTableName ?? null,
                          },
                          { name: eventDisplayName, slug: eventVanitySlug },
                        )
                        const waLink = buildWhatsAppInviteUrl(g.phoneWa, waMessage)
                        const hasValidWa = Boolean(waLink.phone)
                        const waLabel = hasValidWa
                          ? waSent
                            ? 'Kirim WhatsApp (terkirim)'
                            : 'Kirim WhatsApp'
                          : waSent
                            ? 'Kirim WhatsApp — pilih kontak (terkirim)'
                            : 'Kirim WhatsApp (pilih kontak)'
                        return { url: waLink.url, hasValidWa, waLabel }
                      })()
                    : null
                const moreMenuActions = getTamuRowMoreActions({
                  canEditGuests,
                  hasInviteToken: Boolean(g.inviteToken),
                })

                const renderConfirmBanner = () => {
                  if (!activeConfirm) return null
                  return (
                    <div
                      className={`flex w-full flex-wrap items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                        activeConfirm === 'hadir'
                          ? 'border-primary-solid/50 bg-primary-bg/40 text-primary-text'
                          : activeConfirm === 'tidak_hadir'
                            ? 'border-absent-text/45 bg-absent-bg/50 text-absent-text'
                            : activeConfirm === 'hapus'
                              ? 'border-warn-text/45 bg-warn-bg text-warn-text'
                              : 'border-line bg-subtle text-ink'
                      }`}
                      role="alert"
                    >
                      <span className="text-xs font-bold">
                        {activeConfirm === 'hadir'
                          ? `Tandai ${fullName(g)} hadir (${remainingToArrive} org)?`
                          : activeConfirm === 'tidak_hadir'
                            ? `Tandai ${fullName(g)} tidak hadir?`
                            : activeConfirm === 'batal_hadir'
                              ? `Batalkan kehadiran ${fullName(g)}?`
                              : `Hapus tamu ${fullName(g)}?`}
                      </span>
                      <div className="flex shrink-0 items-center gap-1.5">
                        <button
                          type="button"
                          className="min-h-[40px] rounded-lg px-3 text-xs font-bold text-white transition-[filter,transform] duration-150 hover:brightness-95 active:scale-[0.97] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${
                            activeConfirm === 'hapus'
                              ? 'bg-warn-text'
                              : activeConfirm === 'tidak_hadir'
                                ? 'bg-absent-text'
                                : 'bg-primary-text'
                          }"
                          onClick={async () => {
                            setConfirmAction(null)
                            if (activeConfirm === 'hadir') {
                              await tapGuard.once(`checkin:${g.id}`, async () => {
                                const res = await checkIn({ guests, arrivals }, g.id, remainingToArrive)
                                flashNotice(res.message)
                              })
                            } else if (activeConfirm === 'tidak_hadir') {
                              const res = await setGuestAttendance(g.id, 'tidak_hadir')
                              flashNotice(res.message)
                            } else if (activeConfirm === 'batal_hadir' && latestArrival) {
                              const res = await undoCheckIn(latestArrival.id)
                              flashNotice(res.message)
                            } else if (activeConfirm === 'hapus') {
                              if (editing !== 'new' && editing?.id === g.id) setEditing(null)
                              const res = await deleteGuest(g.id)
                              flashNotice(res.ok ? `Tamu ${g.name} dihapus` : res.message)
                            }
                          }}
                        >
                          {activeConfirm === 'hadir'
                            ? 'Ya, Hadir'
                            : activeConfirm === 'tidak_hadir'
                              ? 'Ya, Tidak Hadir'
                              : activeConfirm === 'batal_hadir'
                                ? 'Ya, Batalkan'
                                : 'Ya, Hapus'}
                        </button>
                        <button
                          type="button"
                          className="min-h-[40px] rounded-lg border border-line bg-surface px-3 text-xs font-bold text-ink transition-colors hover:bg-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                          onClick={() => setConfirmAction(null)}
                        >
                          Batal
                        </button>
                      </div>
                    </div>
                  )
                }

                const ghostTidakHadirClass =
                  'inline-flex h-8 min-h-[32px] items-center rounded-lg px-3 text-xs font-medium text-mute transition-[background-color,color] duration-150 hover:bg-absent-bg/35 hover:text-absent-text focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus'

                return (
                  <div
                    key={g.id}
                    className={`cv-row relative space-y-2.5 px-4 py-3 transition-colors ${
                      isTidakHadir
                        ? 'bg-absent-bg/20'
                        : activeConfirm
                          ? 'bg-primary-bg/15'
                          : 'bg-surface hover:bg-subtle/35'
                    }`}
                  >
                    {isTidakHadir ? (
                      <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-absent-solid" />
                    ) : activeConfirm ? (
                      <span aria-hidden className="absolute inset-y-0 left-0 w-[3px] bg-primary-solid" />
                    ) : null}

                    {activeConfirm ? (
                      renderConfirmBanner()
                    ) : (
                      <>
                        <div className="flex items-start justify-between gap-4">
                          <div className="min-w-0 flex-1">
                            <div
                              className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-0.5"
                              title={`${fullName(g)}${g.category ? ` · ${g.category}` : ''}`}
                            >
                              {canEditGuests ? (
                                <button
                                  type="button"
                                  onClick={() => {
                                    setImporting(false)
                                    setEditing(g)
                                  }}
                                  className="min-w-0 truncate text-left text-sm font-semibold leading-snug text-ink transition-colors hover:text-primary-text sm:text-[15px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                                >
                                  {fullName(g)}
                                </button>
                              ) : (
                                <span className="min-w-0 truncate text-sm font-semibold leading-snug text-ink sm:text-[15px]">
                                  {fullName(g)}
                                </span>
                              )}
                              {g.category ? (
                                <>
                                  <span aria-hidden className="shrink-0 text-mute/45">
                                    ·
                                  </span>
                                  <span className="shrink-0 text-xs font-medium text-mute">{g.category}</span>
                                </>
                              ) : null}
                            </div>
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                              <TamuGuestMeta
                                g={g}
                                arrivedCount={arrived}
                                tableName={primaryTableName}
                                looseLabels={looseLabels}
                                roomLabel={roomLabel ?? null}
                                showRoom={hasMultiRoom}
                                onJumpToSeat={onJumpToSeat}
                              />
                              {g.rsvpStatus === 'attending' && (
                                <span className="rounded-full bg-primary-bg px-1.5 py-px text-[10px] font-bold text-primary-text">
                                  RSVP Hadir{g.rsvpPax != null ? ` (${g.rsvpPax})` : ''}
                                </span>
                              )}
                              {g.rsvpStatus === 'declined' && (
                                <span className="rounded-full bg-absent-bg px-1.5 py-px text-[10px] font-bold text-absent-text">
                                  Berhalangan
                                </span>
                              )}
                              {!isTidakHadir && g.isWalkIn && (
                                <MetaText className="text-[10px] font-medium text-mute/80">Walk-in</MetaText>
                              )}
                            </div>
                          </div>
                          <motionStatusCluster>
                            {rowStatus === 'hadir' && arrivedAt && (
                              <span className="whitespace-nowrap text-[10px] tabular-nums text-mute/75">
                                {relativeTime(arrivedAt)}
                              </span>
                            )}
                            {waSent && (
                              <span
                                className="inline-flex items-center gap-0.5 whitespace-nowrap text-[10px] font-medium text-mute"
                                title={
                                  g.waSentAt
                                    ? `Undangan WA dikirim ${relativeTime(g.waSentAt)}`
                                    : 'Undangan WA telah dikirim'
                                }
                              >
                                <Check size={10} className="shrink-0 text-primary-text/65" aria-hidden />
                                <span className="hidden sm:inline">Terkirim WA</span>
                              </span>
                            )}
                            <AttendanceBadge
                              status={rowStatus}
                              arrived={arrived}
                              invited={g.peopleInvited}
                              compact
                              className="!px-2 !py-0.5 text-[11px]"
                            />
                            {!isTidakHadir && (
                              <PaxCountBadge
                                arrived={arrived}
                                invited={g.peopleInvited}
                                className="!px-2 !py-0.5 text-[11px] tabular-nums"
                              />
                            )}
                          </motionStatusCluster>
                        </div>

                        {showActionBar && (
                          <div className="flex items-center justify-between gap-3 pt-0.5">
                            <div className="flex h-8 min-w-0 flex-1 flex-wrap items-center gap-2 whitespace-nowrap">
                              {isTidakHadir ? (
                                canMarkTidakHadir && (
                                  <>
                                    {canCheckIn && (
                                      <button
                                        type="button"
                                        className="btn-primary !h-8 !min-h-[32px] !rounded-lg !px-3.5 text-xs font-medium"
                                        onClick={() => setConfirmAction({ guestId: g.id, type: 'hadir' })}
                                      >
                                        Tandai Hadir
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      className={ghostTidakHadirClass}
                                      onClick={async () => {
                                        const res = await setGuestAttendance(g.id, 'belum_hadir')
                                        flashNotice(res.message)
                                      }}
                                    >
                                      Batalkan
                                    </button>
                                  </>
                                )
                              ) : isArrived ? (
                                <>
                                  {canCheckIn && latestArrival && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'batal_hadir' })}
                                      className="btn-soft !h-8 !min-h-[32px] !rounded-lg !px-3 text-xs font-medium"
                                    >
                                      Batal Hadir
                                    </button>
                                  )}
                                  {canCheckIn && arrived < g.peopleInvited && (
                                    <button
                                      type="button"
                                      className="btn-primary !h-8 !min-h-[32px] !rounded-lg !px-3 text-xs font-medium"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'hadir' })}
                                    >
                                      Hadir (+{remainingToArrive})
                                    </button>
                                  )}
                                  {canMarkTidakHadir && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'tidak_hadir' })}
                                      className={ghostTidakHadirClass}
                                    >
                                      Tidak Hadir
                                    </button>
                                  )}
                                </>
                              ) : (
                                <>
                                  {canCheckIn && (
                                    <button
                                      type="button"
                                      className="btn-primary !h-8 !min-h-[32px] !rounded-lg !px-3.5 text-xs font-medium"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'hadir' })}
                                    >
                                      Tandai Hadir
                                    </button>
                                  )}
                                  {canMarkTidakHadir && (
                                    <button
                                      type="button"
                                      onClick={() => setConfirmAction({ guestId: g.id, type: 'tidak_hadir' })}
                                      className={ghostTidakHadirClass}
                                    >
                                      Tidak Hadir
                                    </button>
                                  )}
                                </>
                              )}
                            </div>
                            {(canEditGuests && (g.inviteToken || waLinkInfo || moreMenuActions.length > 0)) && (
                              <TamuGuestUtilityCluster
                                guest={g}
                                copied={copiedGuestId === g.id}
                                waLinkInfo={waLinkInfo}
                                waSent={waSent}
                                moreActions={moreMenuActions}
                                printPresetLabel={printPresetLabel}
                                primaryTableName={primaryTableName}
                                onCopyLink={() => void copyInviteLink(g)}
                                onWaClick={() => handleWhatsAppInviteClick(g, waLinkInfo?.hasValidWa ?? false)}
                                onMoreAction={(action) => {
                                  if (action === 'print_qr') void quickPrintGuestQr(g, primaryTableName)
                                  if (action === 'download_qr') void downloadGuestQr(g, primaryTableName)
                                  if (action === 'edit') {
                                    setImporting(false)
                                    setEditing(g)
                                  }
                                  if (action === 'delete') setConfirmAction({ guestId: g.id, type: 'hapus' })
                                }}
                              />
                            )}
                          </div>
                        )}
                      </>
                    )}
                  </div>
                )
'''

# fix typo motionStatusCluster -> div
replacement = replacement.replace("<motionStatusCluster>", '<div className="flex shrink-0 flex-wrap items-center justify-end gap-2">')
replacement = replacement.replace("</motionStatusCluster>", "</div>")

# Find and replace from looseLabels line - we need to replace from seatedState through old return end
# The marker_start is duplicated in replacement first line - search from seatedState line instead
marker_start2 = "                const seatedState = getGuestSeatedSummary(g)\n"
start = t.find(marker_start2)
if start < 0:
    raise SystemExit("seatedState marker not found")
end = t.find(marker_end)
if end < 0:
    raise SystemExit("list empty marker not found")

t = t[:start] + replacement + t[end:]

# Remove TamuGuestStatusColumn function
old_status_col = """
function TamuGuestStatusColumn({
  g,
  arrived,
  arrivedAt,
}: {
  g: Guest
  arrived: number
  arrivedAt?: string
}) {
  const isAbsent = g.attendanceStatus === 'tidak_hadir'
  const status: AttendanceStatus = isAbsent ? 'tidak_hadir' : arrived > 0 ? 'hadir' : 'belum_hadir'
  return (
    <div className="flex shrink-0 flex-col items-end gap-1 pl-1">
      <div className="flex flex-wrap items-center justify-end gap-1.5">
        {status === 'hadir' && arrivedAt && (
          <span className="text-[10px] font-normal tabular-nums text-mute/75">{relativeTime(arrivedAt)}</span>
        )}
        {isWaInviteSent(g) && (
          <span
            className="inline-flex items-center gap-1 rounded-full border border-line bg-subtle px-2 py-0.5 text-[10px] font-bold text-primary-text"
            title={
              g.waSentAt
                ? `Undangan WA dikirim ${relativeTime(g.waSentAt)}`
                : 'Undangan WA telah dikirim'
            }
          >
            <Check size={10} aria-hidden /> Terkirim WA
          </span>
        )}
        {g.rsvpStatus === 'attending' && (
          <span className="rounded-full bg-primary-bg px-2 py-0.5 text-[10px] font-bold text-primary-text">
            RSVP Hadir{g.rsvpPax != null ? ` (${g.rsvpPax})` : ''}
          </span>
        )}
        {g.rsvpStatus === 'declined' && (
          <span className="rounded-full bg-absent-bg px-2 py-0.5 text-[10px] font-bold text-absent-text">
            Berhalangan
          </span>
        )}
        <AttendanceBadge status={status} arrived={arrived} invited={g.peopleInvited} compact />
      </div>
      {!isAbsent && (
        <div className="flex items-center gap-2">
          {g.isWalkIn && <MetaText className="text-[10px] font-medium text-mute/80">Walk-in</MetaText>}
          <PaxCountBadge arrived={arrived} invited={g.peopleInvited} />
        </div>
      )}
    </div>
  )
}

"""
if old_status_col in t:
    t = t.replace(old_status_col, "\n", 1)

helpers = r'''

function TamuGuestUtilityCluster({
  guest,
  copied,
  waLinkInfo,
  waSent,
  moreActions,
  printPresetLabel,
  primaryTableName,
  onCopyLink,
  onWaClick,
  onMoreAction,
}: {
  guest: Guest
  copied: boolean
  waLinkInfo: { url: string; hasValidWa: boolean; waLabel: string } | null
  waSent: boolean
  moreActions: TamuRowMoreActionId[]
  printPresetLabel: string
  primaryTableName?: string
  onCopyLink: () => void
  onWaClick: () => void
  onMoreAction: (action: TamuRowMoreActionId) => void
}) {
  return (
    <div className="flex shrink-0 items-center gap-1">
      {guest.inviteToken ? (
        <button
          type="button"
          className={`inline-flex h-8 w-8 items-center justify-center rounded-lg text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${
            copied ? 'bg-primary-bg/50 text-primary-text' : ''
          }`}
          aria-label={copied ? 'Link tersalin' : 'Salin link undangan'}
          title={copied ? 'Link tersalin' : 'Salin link'}
          onClick={onCopyLink}
        >
          {copied ? <Check size={16} aria-hidden /> : <Link2 size={16} aria-hidden />}
        </button>
      ) : null}
      {waLinkInfo ? (
        <a
          href={waLinkInfo.url}
          target="_blank"
          rel="noopener noreferrer"
          className={`relative inline-flex h-8 w-8 items-center justify-center rounded-lg transition-[background-color,color,transform] duration-150 hover:bg-subtle active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus ${
            waSent ? 'text-primary-text/85' : 'text-mute hover:text-ink'
          }`}
          aria-label={waLinkInfo.waLabel}
          title={waLinkInfo.waLabel}
          onClick={onWaClick}
        >
          <WhatsAppIcon size={17} />
          {waSent ? (
            <span
              aria-hidden
              className="absolute right-1 top-1 h-1.5 w-1.5 rounded-full bg-primary-solid"
            />
          ) : null}
        </a>
      ) : null}
      {moreActions.length > 0 ? (
        <TamuRowMoreMenu
          guestName={fullName(guest)}
          actions={moreActions}
          printPresetLabel={printPresetLabel}
          onSelect={onMoreAction}
        />
      ) : null}
    </div>
  )
}

function TamuRowMoreMenu({
  guestName,
  actions,
  printPresetLabel,
  onSelect,
}: {
  guestName: string
  actions: TamuRowMoreActionId[]
  printPresetLabel: string
  onSelect: (action: TamuRowMoreActionId) => void
}) {
  const [open, setOpen] = useState(false)
  const btnRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null)

  useEffect(() => {
    if (!open) return
    const btn = btnRef.current
    if (!btn) return
    const r = btn.getBoundingClientRect()
    const width = 184
    const left = Math.min(Math.max(8, r.right - width), window.innerWidth - width - 8)
    setPos({ top: r.bottom + 6, left })
  }, [open])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false)
    }
    const onDown = (e: MouseEvent) => {
      const t = e.target as Node
      if (btnRef.current?.contains(t) || panelRef.current?.contains(t)) return
      setOpen(false)
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('mousedown', onDown)
    return () => {
      window.removeEventListener('keydown', onKey)
      window.removeEventListener('mousedown', onDown)
    }
  }, [open])

  const item = (id: TamuRowMoreActionId, label: ReactNode, destructive = false) => (
    <button
      key={id}
      type="button"
      role="menuitem"
      className={`flex w-full items-center rounded-lg px-3 py-2 text-left text-xs font-medium transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-focus ${
        destructive
          ? 'text-warn-text hover:bg-warn-bg/40'
          : 'text-ink hover:bg-subtle'
      }`}
      onClick={() => {
        setOpen(false)
        onSelect(id)
      }}
    >
      {label}
    </button>
  )

  return (
    <>
      <button
        ref={btnRef}
        type="button"
        className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.96] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
        aria-label={`Menu lainnya untuk ${guestName}`}
        aria-haspopup="menu"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <MoreHorizontal size={16} aria-hidden />
      </button>
      {open && pos
        ? createPortal(
            <div
              ref={panelRef}
              role="menu"
              className="fixed z-[90] rounded-xl border border-line bg-surface p-1 shadow-[0_0_0_1px_rgba(0,0,0,0.04),0_8px_24px_rgba(0,0,0,0.08)] dark:shadow-[0_0_0_1px_rgba(255,255,255,0.08),0_8px_24px_rgba(0,0,0,0.35)]"
              style={{ top: pos.top, left: pos.left, width: 184 }}
            >
              {actions.map((id, idx) => {
                const beforeDelete = actions.indexOf('delete')
                const showDivider = id === 'delete' && idx === beforeDelete && beforeDelete > 0
                return (
                  <span key={id} className="block">
                    {showDivider ? <span aria-hidden className="my-1 block h-px bg-line" /> : null}
                    {item(
                      id,
                      id === 'print_qr' ? (
                        <>
                          <Printer size={14} className="mr-2 inline shrink-0 opacity-70" aria-hidden />
                          {TAMU_ROW_MORE_LABELS[id]}
                          <span className="ml-1 text-[10px] text-mute">({printPresetLabel})</span>
                        </>
                      ) : id === 'download_qr' ? (
                        <>
                          <Download size={14} className="mr-2 inline shrink-0 opacity-70" aria-hidden />
                          {TAMU_ROW_MORE_LABELS[id]}
                        </>
                      ) : id === 'edit' ? (
                        <>
                          <Pencil size={14} className="mr-2 inline shrink-0 opacity-70" aria-hidden />
                          {TAMU_ROW_MORE_LABELS[id]}
                        </>
                      ) : (
                        <>
                          <Trash2 size={14} className="mr-2 inline shrink-0 opacity-70" aria-hidden />
                          {TAMU_ROW_MORE_LABELS[id]}
                        </>
                      ),
                      id === 'delete',
                    )}
                  </span>
                )
              })}
            </div>,
            document.body,
          )
        : null}
    </>
  )
}
'''

insert_before = "export type { AttendanceStatus }\n\nfunction WhatsAppIcon"
if insert_before not in t:
    raise SystemExit("insert anchor not found")
t = t.replace(insert_before, helpers + "\n" + insert_before, 1)

# TamuGuestMeta compact margin tweak
t = t.replace(
    "  return (\n    <div className={`${compact ? '' : 'mt-0.5'} flex flex-wrap items-center gap-x-2 gap-y-0.5`}>",
    "  return (\n    <div className={`${compact ? '' : ''} flex flex-wrap items-center gap-x-2 gap-y-0.5`}>",
)

p.write_text(t, encoding="utf-8")
print("Guests.tsx patched")