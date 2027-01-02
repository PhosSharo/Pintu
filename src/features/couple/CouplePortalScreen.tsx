/**
 * Workspace Utama Portal Pengantin — NERO
 *
 * 5 tab terfokus dengan dukungan penuh Tema Terang & Gelap + Live Sync Supabase Realtime:
 * 1. `Undang Tamu`       -> Live sync tamu + draf inline NotionGuestTable + kirim pengajuan merge ke WO
 * 2. `Ucapan & Doa`      -> Halaman komentar bergaya thread + balasan pengantin inline
 * 3. `Galeri Pengunjung` -> Grid foto pengunjung yang disetujui + lightbox + unduh 1-ketuk
 * 4. `NERO Studio`       -> Workbench mandiri penuh layar (Katalog Tema & Editor Kanvas)
 * 5. `Album & Foto`      -> Unggah/urutkan/hapus foto mempelai (Latar TV) & Foto Sampul Album
 */
import {
  Suspense,
  lazy,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type DragEvent,
} from 'react'
import {
  CalendarClock,
  Camera,
  Check,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  EyeOff,
  ImagePlus,
  KeyRound,
  Loader2,
  LogOut,
  MessageSquareHeart,
  Palette,
  RefreshCw,
  Send,
  Trash2,
  Upload,
  Users,
  X,
  XCircle,
} from 'lucide-react'
import {
  albumStorage,
  extractAlbumStoragePath,
  resolveWelcomeBackdropUrl,
} from '../../data/albumStorage'
import {
  fetchCoupleEventWorkspace,
  submitGuestMergeRequest,
  updateCoupleEventPhotos,
  updateOwnCouplePin,
  type CoupleWorkspaceData,
} from '../../data/couplePortal'
import { isValidCouplePin } from '../../lib/phone'
import { replyToEventWish } from '../../data/wishes'
import type { Guest, GuestMergeRequestRowPayload, GuestSessionScope } from '../../data/types'
import { processAlbumCover } from '../album/imagePipeline'
import '../album/album.css'
import AlbumLightbox from '../album/AlbumLightbox'
import { buildSinglePhotoDownloadName } from '../album/helpers'
import type { AlbumPhoto } from '../album/types'
import { formatDateShort, formatTime, relativeTime } from '../../lib/format'
import { fullName } from '../../lib/guests'
import { formatGuestSessionLabel, normalizeGuestSessionScope } from '../../lib/guestSession'
import { extractSelectedGuestIds, pruneSelectedNotionRowIds } from '../../lib/notionTableRows'
import {
  canUseWelcomeScreen,
  isInvitationOnly,
  resolveEventEntitlements,
} from '../../lib/entitlements'
import { buildGuestInvitationUrl, resolveEventVanitySlug } from '../../lib/invitationUrl'
import { buildWhatsAppInviteUrl, renderWaInviteMessage } from '../../lib/waInvite'
import { getSupabase } from '../../lib/supabase'
import { signOut } from '../../lib/session'
import NotionGuestTable, {
  type NotionGuestAppendInput,
  type NotionGuestRow,
} from '../../components/NotionGuestTable'
import { ThemeToggleButton } from '../../components/ThemeToggle'
import { Modal, SelectDropdown, useToast, type SelectOption } from '../../components/ui'
import { RingsIcon } from '../../icons'
import NeroLoadingScreen from '../../components/NeroLoadingScreen'
import RetentionWarningBanner from '../../components/RetentionWarningBanner'
import { resolveLiveEventDisplay } from '../invitation/schema'
import CoupleWishesFeed from './CoupleWishesFeed'

const InvitationStudioEditor = lazy(() => import('../invitation/InvitationStudioEditor'))

type CoupleTab = 'tamu' | 'ucapan' | 'galeri' | 'studio' | 'foto'

const COUPLE_TABS: {
  id: CoupleTab
  label: string
  shortLabel: string
  Icon: React.ComponentType<{ size?: number }>
}[] = [
  { id: 'tamu', label: 'Undang Tamu', shortLabel: 'Tamu', Icon: Users },
  { id: 'ucapan', label: 'Ucapan & Doa', shortLabel: 'Ucapan', Icon: MessageSquareHeart },
  { id: 'galeri', label: 'Galeri Pengunjung', shortLabel: 'Galeri', Icon: Camera },
  { id: 'studio', label: 'NERO Studio', shortLabel: 'Studio', Icon: Palette },
  { id: 'foto', label: 'Album & Foto', shortLabel: 'Album', Icon: ImagePlus },
]

const MOBILE_NAV_GRID_CLASSES: Record<number, string> = {
  1: 'grid-cols-1',
  2: 'grid-cols-2',
  3: 'grid-cols-3',
  4: 'grid-cols-4',
  5: 'grid-cols-5',
}

const MAX_BACKDROP_PHOTOS = 8
const MAX_INPUT_BYTES = 20 * 1024 * 1024
const SLIDESHOW_PRESETS = [5, 8, 12, 20] as const

interface DraftNewGuestRow extends NotionGuestAppendInput {
  id: string
}

function makeUid(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID()
  }
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`
}

function safeAssetUrl(path: string | null | undefined): string {
  if (!path) return ''
  try {
    return albumStorage.getPublicUrl(path)
  } catch {
    return ''
  }
}

function formatWhen(iso: string): string {
  const rel = relativeTime(iso)
  const time = formatTime(iso)
  const parsed = Date.parse(iso)
  if (!Number.isNaN(parsed) && Date.now() - parsed < 24 * 60 * 60 * 1000) {
    return rel || time
  }
  const dateShort = formatDateShort(iso)
  if (dateShort && time) return `${dateShort} · ${time}`
  return rel || dateShort || time
}

function guestToDraftFields(guest: Guest): NotionGuestAppendInput {
  return {
    name: guest.name,
    title: guest.title ?? '',
    pax: guest.peopleInvited,
    category: guest.category ?? '',
    tier: guest.tier ?? '',
    sessionScope: normalizeGuestSessionScope(guest.sessionScope),
    phoneWa: guest.phoneWa ?? '',
  }
}

function sameDraftFields(a: NotionGuestAppendInput, b: NotionGuestAppendInput): boolean {
  return (
    a.name.trim() === b.name.trim() &&
    a.title.trim() === b.title.trim() &&
    Math.max(1, Math.round(a.pax) || 1) === Math.max(1, Math.round(b.pax) || 1) &&
    a.category.trim() === b.category.trim() &&
    a.tier.trim() === b.tier.trim() &&
    normalizeGuestSessionScope(a.sessionScope) === normalizeGuestSessionScope(b.sessionScope) &&
    a.phoneWa.trim() === b.phoneWa.trim()
  )
}

const COUPLE_BULK_SESSION_OPTIONS: SelectOption<'' | GuestSessionScope>[] = [
  { value: 'all', label: 'Semua', sub: 'Tampilkan Akad & Resepsi' },
  { value: 'akad', label: 'Akad', sub: 'Hanya sesi Akad', tone: 'primary' },
  { value: 'resepsi', label: 'Resepsi', sub: 'Hanya sesi Resepsi', tone: 'warn' },
]

export interface CouplePortalScreenProps {
  eventId: string
  portalSlug: string
}

export default function CouplePortalScreen({ eventId, portalSlug }: CouplePortalScreenProps) {
  const toast = useToast()

  const [tab, setTab] = useState<CoupleTab>('tamu')
  const [studioOpen, setStudioOpen] = useState(false)
  const [workspace, setWorkspace] = useState<CoupleWorkspaceData | null>(null)
  const [loading, setLoading] = useState(true)
  const [refreshing, setRefreshing] = useState(false)
  const [loadError, setLoadError] = useState<string | null>(null)

  // Draf lokal pengantin untuk Tab 1 (tidak langsung mengubah `public.guests`)
  const [newRows, setNewRows] = useState<DraftNewGuestRow[]>([])
  const [editedLiveById, setEditedLiveById] = useState<Record<string, NotionGuestAppendInput>>({})
  const [deletedLiveIds, setDeletedLiveIds] = useState<Record<string, true>>({})
  const [selectedRowIds, setSelectedRowIds] = useState<Set<string>>(() => new Set())
  const [mergeNote, setMergeNote] = useState('')
  const [submittingMerge, setSubmittingMerge] = useState(false)
  const [confirmStageDeleteGuest, setConfirmStageDeleteGuest] = useState<Guest | null>(null)
  const [confirmSubmitDeleteOpen, setConfirmSubmitDeleteOpen] = useState(false)
  const [copiedInviteGuestId, setCopiedInviteGuestId] = useState<string | null>(null)
  const copiedInviteTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(copiedInviteTimerRef.current), [])

  // State Tab 2: Ucapan & Doa
  const [savingReplyId, setSavingReplyId] = useState<string | null>(null)

  // State Tab 3: Galeri Pengunjung
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null)
  const [downloadingPhotoId, setDownloadingPhotoId] = useState<string | null>(null)

  // State Tab 4: Foto Mempelai & Sampul
  const [photoBusy, setPhotoBusy] = useState(false)
  const [uploadingCount, setUploadingCount] = useState(0)
  const [photoError, setPhotoError] = useState<string | null>(null)
  const [dragActive, setDragActive] = useState(false)
  const [coverBusy, setCoverBusy] = useState(false)

  // Modal Ubah PIN mandiri oleh Pengantin
  const [pinModalOpen, setPinModalOpen] = useState(false)
  const [newPin, setNewPin] = useState('')
  const [confirmNewPin, setConfirmNewPin] = useState('')
  const [showNewPin, setShowNewPin] = useState(false)
  const [pinBusy, setPinBusy] = useState(false)
  const [pinError, setPinError] = useState<string | null>(null)

  const backdropFileRef = useRef<HTMLInputElement>(null)
  const coverFileRef = useRef<HTMLInputElement>(null)
  const mountedRef = useRef(true)
  const seqRef = useRef(0)

  useEffect(() => {
    mountedRef.current = true
    return () => {
      mountedRef.current = false
    }
  }, [])

  const loadWorkspace = useCallback(
    async (silent = false) => {
      const seq = ++seqRef.current
      if (silent) setRefreshing(true)
      else setLoading(true)

      const res = await fetchCoupleEventWorkspace(eventId)
      if (!mountedRef.current || seqRef.current !== seq) return

      setLoading(false)
      setRefreshing(false)
      if (res.ok) {
        setWorkspace(res.data)
        setLoadError(null)
      } else {
        setLoadError(res.message)
      }
    },
    [eventId],
  )

  useEffect(() => {
    void loadWorkspace(false)
  }, [loadWorkspace])

  // Langganan Live Sync Supabase Realtime (tamu live, status merge, ucapan, galeri, acara)
  useEffect(() => {
    if (!eventId) return
    const supabase = getSupabase()
    let debounceTimer: ReturnType<typeof setTimeout> | undefined

    const scheduleSilentRefresh = () => {
      clearTimeout(debounceTimer)
      debounceTimer = setTimeout(() => {
        void loadWorkspace(true)
      }, 280)
    }

    const channel = supabase
      .channel(`couple-portal-live:${eventId}`)
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'guests', filter: `event_id=eq.${eventId}` },
        scheduleSilentRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'guest_merge_requests', filter: `event_id=eq.${eventId}` },
        scheduleSilentRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'event_wishes', filter: `event_id=eq.${eventId}` },
        scheduleSilentRefresh,
      )
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'album_photos', filter: `event_id=eq.${eventId}` },
        scheduleSilentRefresh,
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'events', filter: `id=eq.${eventId}` },
        scheduleSilentRefresh,
      )
      .subscribe()

    return () => {
      clearTimeout(debounceTimer)
      void supabase.removeChannel(channel)
    }
  }, [eventId, loadWorkspace])

  const categoryNames = useMemo(
    () => (workspace?.categories ?? []).map((c) => c.name),
    [workspace?.categories],
  )
  const tierNames = useMemo(
    () => (workspace?.tiers ?? []).map((t) => t.name),
    [workspace?.tiers],
  )
  const categoryColors = useMemo(
    () => Object.fromEntries((workspace?.categories ?? []).map((c) => [c.name, c.color])),
    [workspace?.categories],
  )
  const tierColors = useMemo(
    () => Object.fromEntries((workspace?.tiers ?? []).map((t) => [t.name, t.color])),
    [workspace?.tiers],
  )
  const defaultTierName = useMemo(
    () =>
      workspace?.tiers.find((t) => t.isDefault)?.name ??
      workspace?.tiers[0]?.name ??
      'Reguler',
    [workspace?.tiers],
  )

  const liveGuestById = useMemo(
    () => new Map((workspace?.guests ?? []).map((g) => [g.id, g])),
    [workspace?.guests],
  )

  // Gabungkan tamu live + editan lokal + pengajuan hapus + baris baru ke format `NotionGuestRow`
  const tableRows: NotionGuestRow[] = useMemo(() => {
    const liveRows: NotionGuestRow[] = (workspace?.guests ?? []).map((g) => {
      const isMarkedDelete = Boolean(deletedLiveIds[g.id])
      const override = editedLiveById[g.id]
      const base = guestToDraftFields(g)
      const active = override ?? base
      const isEdited = !isMarkedDelete && Boolean(override && !sameDraftFields(override, base))
      return {
        id: `live:${g.id}`,
        name: active.name,
        title: active.title,
        pax: active.pax,
        category: active.category,
        tier: active.tier,
        sessionScope: normalizeGuestSessionScope(active.sessionScope),
        phoneWa: active.phoneWa,
        selectable: !isMarkedDelete,
        badgeLabel: isMarkedDelete ? 'Ajukan Hapus' : isEdited ? 'Diubah' : 'Live',
        badgeTone: isMarkedDelete ? 'danger' : isEdited ? 'edited' : 'live',
        subHint: isMarkedDelete
          ? 'Akan diajukan hapus saat Anda kirim Pengajuan Merge ke WO'
          : null,
        rowReadOnly: isMarkedDelete,
        deleteMarked: isMarkedDelete,
        canRevert: isEdited || isMarkedDelete,
        revertTitle: isMarkedDelete ? 'Batalkan pengajuan hapus' : 'Batalkan perubahan baris ini',
        canDelete: !isMarkedDelete,
        deleteTitle: 'Ajukan hapus tamu ini',
      }
    })

    const draftAddedRows: NotionGuestRow[] = newRows.map((r) => ({
      id: `new:${r.id}`,
      name: r.name,
      title: r.title,
      pax: r.pax,
      category: r.category,
      tier: r.tier,
      sessionScope: normalizeGuestSessionScope(r.sessionScope),
      phoneWa: r.phoneWa,
      selectable: false,
      badgeLabel: 'Baru',
      badgeTone: 'new',
      canDelete: true,
      deleteTitle: 'Hapus baris draf',
      canRevert: false,
    }))

    return [...liveRows, ...draftAddedRows]
  }, [workspace?.guests, editedLiveById, deletedLiveIds, newRows])

  const validGuestIdSet = useMemo(
    () => new Set((workspace?.guests ?? []).map((g) => g.id)),
    [workspace?.guests],
  )
  const validSelectableRowIds = useMemo(
    () =>
      new Set(
        (workspace?.guests ?? []).filter((g) => !deletedLiveIds[g.id]).map((g) => `live:${g.id}`),
      ),
    [workspace?.guests, deletedLiveIds],
  )

  useEffect(() => {
    setSelectedRowIds((prev) => {
      if (prev.size === 0) return prev
      const pruned = pruneSelectedNotionRowIds(prev, validSelectableRowIds)
      return pruned.size === prev.size ? prev : pruned
    })
  }, [validSelectableRowIds])

  const stagedDeleteGuests = useMemo(
    () =>
      Object.keys(deletedLiveIds)
        .map((id) => liveGuestById.get(id))
        .filter((g): g is Guest => Boolean(g)),
    [deletedLiveIds, liveGuestById],
  )

  // Ringkasan draf siap dikirim ke WO (penghapusan tetap wajib melalui Merge ke WO)
  const stagedPayload: GuestMergeRequestRowPayload[] = useMemo(() => {
    const out: GuestMergeRequestRowPayload[] = []

    for (const original of stagedDeleteGuests) {
      out.push({
        clientRowId: `del-${original.id}`,
        targetGuestId: original.id,
        action: 'delete',
        name: original.name.trim(),
        title: (original.title ?? '').trim(),
        pax: Math.max(1, Math.min(999, Math.round(original.peopleInvited) || 1)),
        category: (original.category ?? '').trim(),
        tier: (original.tier ?? '').trim(),
        phoneWa: (original.phoneWa ?? '').trim(),
        sessionScope: normalizeGuestSessionScope(original.sessionScope),
      })
    }

    for (const [guestId, edited] of Object.entries(editedLiveById)) {
      if (deletedLiveIds[guestId]) continue
      const original = liveGuestById.get(guestId)
      if (!original) continue
      const base = guestToDraftFields(original)
      if (sameDraftFields(edited, base)) continue
      if (!edited.name.trim()) continue
      out.push({
        clientRowId: `upd-${guestId}`,
        targetGuestId: guestId,
        action: 'update',
        name: edited.name.trim(),
        title: edited.title.trim(),
        pax: Math.max(1, Math.min(999, Math.round(edited.pax) || 1)),
        category: edited.category.trim(),
        tier: edited.tier.trim(),
        phoneWa: edited.phoneWa.trim(),
        sessionScope: normalizeGuestSessionScope(edited.sessionScope),
      })
    }

    for (const row of newRows) {
      if (!row.name.trim()) continue
      out.push({
        clientRowId: `add-${row.id}`,
        targetGuestId: null,
        action: 'add',
        name: row.name.trim(),
        title: row.title.trim(),
        pax: Math.max(1, Math.min(999, Math.round(row.pax) || 1)),
        category: row.category.trim(),
        tier: row.tier.trim() || defaultTierName,
        phoneWa: row.phoneWa.trim(),
        sessionScope: normalizeGuestSessionScope(row.sessionScope),
      })
    }

    return out
  }, [stagedDeleteGuests, editedLiveById, deletedLiveIds, liveGuestById, newRows, defaultTierName])

  const totalLiveGuests = workspace?.guests.length ?? 0
  const totalPeople = useMemo(
    () =>
      tableRows.reduce(
        (sum, r) => (!r.deleteMarked && r.name.trim() ? sum + Math.max(1, r.pax) : sum),
        0,
      ),
    [tableRows],
  )
  const rsvpStats = useMemo(() => {
    let attending = 0
    let attendingPax = 0
    let declined = 0
    let pending = 0
    for (const g of workspace?.guests ?? []) {
      if (g.rsvpStatus === 'attending') {
        attending += 1
        attendingPax += g.rsvpPax ? Math.min(g.peopleInvited, g.rsvpPax) : g.peopleInvited
      } else if (g.rsvpStatus === 'declined') {
        declined += 1
      } else {
        pending += 1
      }
    }
    return { attending, attendingPax, declined, pending }
  }, [workspace?.guests])

  const entitlements = useMemo(
    () => resolveEventEntitlements(workspace?.event),
    [workspace?.event],
  )
  const invitationOnly = isInvitationOnly(entitlements)
  const welcomeEnabled = canUseWelcomeScreen(entitlements)
  const albumEnabled = entitlements.album
  const invitationEnabled = entitlements.invitation
  const guestbookEnabled = entitlements.guestbook

  const visibleTabs = useMemo(() => {
    return COUPLE_TABS.filter((item) => {
      if (item.id === 'tamu') return invitationEnabled || guestbookEnabled
      if (item.id === 'ucapan') return invitationEnabled
      if (item.id === 'galeri') return albumEnabled
      if (item.id === 'studio') return invitationEnabled
      if (item.id === 'foto') return welcomeEnabled || albumEnabled
      return true
    }).map((item) => {
      if (item.id === 'tamu' && invitationOnly) {
        return { ...item, label: 'Daftar Tamu Undangan', shortLabel: 'Tamu' }
      }
      if (item.id === 'foto') {
        if (welcomeEnabled && !albumEnabled) {
          return { ...item, label: 'Foto Mempelai', shortLabel: 'Foto' }
        }
        if (!welcomeEnabled && albumEnabled) {
          return { ...item, label: 'Sampul Album', shortLabel: 'Sampul' }
        }
      }
      return item
    })
  }, [invitationEnabled, guestbookEnabled, albumEnabled, welcomeEnabled, invitationOnly])

  useEffect(() => {
    if (!workspace) return
    if (studioOpen && !invitationEnabled) {
      setStudioOpen(false)
    }
    if (visibleTabs.length > 0 && !visibleTabs.some((t) => t.id === tab)) {
      setTab(visibleTabs[0].id)
    }
  }, [workspace, visibleTabs, tab, studioOpen, invitationEnabled])

  const eventVanitySlug = useMemo(
    () => (workspace ? resolveEventVanitySlug(workspace.event) : portalSlug),
    [workspace, portalSlug],
  )

  const handleCopyGuestInviteLink = useCallback(
    async (guest: Guest) => {
      if (!guest.inviteToken) return
      const url = buildGuestInvitationUrl({
        token: guest.inviteToken,
        eventSlug: eventVanitySlug,
        guestName: guest.name,
      })
      let copied = false
      try {
        if (navigator.clipboard?.writeText) {
          await navigator.clipboard.writeText(url)
          copied = true
        }
      } catch {
        /* fallback di bawah */
      }
      if (!copied) {
        try {
          const area = document.createElement('textarea')
          area.value = url
          area.style.position = 'fixed'
          area.style.opacity = '0'
          document.body.appendChild(area)
          area.select()
          copied = document.execCommand('copy')
          area.remove()
        } catch {
          copied = false
        }
      }
      if (copied) {
        setCopiedInviteGuestId(guest.id)
        clearTimeout(copiedInviteTimerRef.current)
        copiedInviteTimerRef.current = setTimeout(() => setCopiedInviteGuestId(null), 1800)
        toast(`Link undangan ${fullName(guest)} disalin`)
      } else {
        toast('Gagal menyalin link undangan')
      }
    },
    [eventVanitySlug, toast],
  )

  const latestMergeRequest = workspace?.mergeRequests[0] ?? null

  // Handler tabel Notion
  const handleUpdateTableRow = useCallback(
    (rowId: string, patch: Partial<NotionGuestAppendInput>) => {
      if (rowId.startsWith('live:')) {
        const guestId = rowId.slice(5)
        if (deletedLiveIds[guestId]) return
        const original = liveGuestById.get(guestId)
        if (!original) return
        const base = guestToDraftFields(original)
        setEditedLiveById((prev) => {
          const current = prev[guestId] ?? base
          const next: NotionGuestAppendInput = { ...current, ...patch }
          if (sameDraftFields(next, base)) {
            const copy = { ...prev }
            delete copy[guestId]
            return copy
          }
          return { ...prev, [guestId]: next }
        })
        return
      }

      if (rowId.startsWith('new:')) {
        const draftId = rowId.slice(4)
        setNewRows((prev) =>
          prev.map((row) => (row.id === draftId ? { ...row, ...patch } : row)),
        )
      }
    },
    [liveGuestById, deletedLiveIds],
  )

  const handleAddBlankRow = useCallback(() => {
    const id = makeUid()
    setNewRows((prev) => [
      ...prev,
      {
        id,
        name: '',
        title: '',
        pax: 1,
        category: categoryNames[0] ?? '',
        tier: defaultTierName,
        sessionScope: 'all',
        phoneWa: '',
      },
    ])
    return `new:${id}`
  }, [categoryNames, defaultTierName])

  const handleAppendRows = useCallback(
    (incoming: NotionGuestAppendInput[]) => {
      const additions: DraftNewGuestRow[] = incoming.map((row) => ({
        id: makeUid(),
        name: row.name,
        title: row.title,
        pax: Math.max(1, Math.round(row.pax) || 1),
        category: row.category,
        tier: row.tier || defaultTierName,
        sessionScope: normalizeGuestSessionScope(row.sessionScope),
        phoneWa: row.phoneWa,
      }))
      setNewRows((prev) => [...prev, ...additions])
    },
    [defaultTierName],
  )

  const handleDeleteRow = useCallback(
    (rowId: string) => {
      if (rowId.startsWith('new:')) {
        const draftId = rowId.slice(4)
        setNewRows((prev) => prev.filter((r) => r.id !== draftId))
        return
      }
      if (rowId.startsWith('live:')) {
        const guestId = rowId.slice(5)
        const target = liveGuestById.get(guestId)
        if (!target || deletedLiveIds[guestId]) return
        setConfirmStageDeleteGuest(target)
      }
    },
    [deletedLiveIds, liveGuestById],
  )

  const confirmStageDeleteLiveGuest = () => {
    const target = confirmStageDeleteGuest
    if (!target) return
    setConfirmStageDeleteGuest(null)
    setDeletedLiveIds((prev) => ({ ...prev, [target.id]: true }))
    setEditedLiveById((prev) => {
      if (!(target.id in prev)) return prev
      const copy = { ...prev }
      delete copy[target.id]
      return copy
    })
    toast(
      `${fullName(target)} ditandai hapus — kirim Pengajuan Merge ke WO agar perubahan diterapkan`,
    )
  }

  const handleBulkStageSessionScope = useCallback(
    (selectedIds: string[], nextScope: GuestSessionScope) => {
      const guestIds = extractSelectedGuestIds(selectedIds, validGuestIdSet)
      if (guestIds.length === 0) return
      setEditedLiveById((prev) => {
        const next = { ...prev }
        for (const guestId of guestIds) {
          if (deletedLiveIds[guestId]) continue
          const original = liveGuestById.get(guestId)
          if (!original) continue
          const base = guestToDraftFields(original)
          const updated: NotionGuestAppendInput = { ...(next[guestId] ?? base), sessionScope: nextScope }
          if (sameDraftFields(updated, base)) {
            delete next[guestId]
          } else {
            next[guestId] = updated
          }
        }
        return next
      })
      setSelectedRowIds(new Set())
      toast(
        `${guestIds.length} tamu diatur ke sesi ${formatGuestSessionLabel(nextScope)} — kirim Pengajuan Merge untuk menerapkan`,
      )
    },
    [validGuestIdSet, deletedLiveIds, liveGuestById, toast],
  )

  const handleRevertRow = useCallback((rowId: string) => {
    if (!rowId.startsWith('live:')) return
    const guestId = rowId.slice(5)
    setDeletedLiveIds((prev) => {
      if (!(guestId in prev)) return prev
      const copy = { ...prev }
      delete copy[guestId]
      return copy
    })
    setEditedLiveById((prev) => {
      if (!(guestId in prev)) return prev
      const copy = { ...prev }
      delete copy[guestId]
      return copy
    })
  }, [])

  const executeSubmitMerge = async () => {
    if (submittingMerge || stagedPayload.length === 0) return
    setConfirmSubmitDeleteOpen(false)
    setSubmittingMerge(true)
    const res = await submitGuestMergeRequest({
      eventId,
      note: mergeNote,
      rows: stagedPayload,
    })
    setSubmittingMerge(false)

    if (!res.ok) {
      toast(res.message)
      return
    }

    setNewRows([])
    setEditedLiveById({})
    setDeletedLiveIds({})
    setMergeNote('')
    setWorkspace((prev) =>
      prev
        ? { ...prev, mergeRequests: [res.data, ...prev.mergeRequests] }
        : prev,
    )
    toast(`${stagedPayload.length} perubahan tamu dikirim ke WO untuk ditinjau`)
  }

  const handleSubmitMerge = () => {
    if (submittingMerge || stagedPayload.length === 0) return
    if (stagedDeleteGuests.length > 0) {
      setConfirmSubmitDeleteOpen(true)
      return
    }
    void executeSubmitMerge()
  }

  // Handler Tab 2: Balasan Pengantin di Ucapan & Doa
  const handleSaveWishReply = async (wishId: string, nextText: string): Promise<boolean> => {
    if (savingReplyId) return false
    const trimmed = nextText.trim()
    setSavingReplyId(wishId)
    const res = await replyToEventWish(wishId, trimmed)
    setSavingReplyId(null)

    if (!res.ok) {
      toast(res.message)
      return false
    }

    setWorkspace((prev) =>
      prev
        ? {
            ...prev,
            wishes: prev.wishes.map((w) => (w.id === wishId ? res.data : w)),
          }
        : prev,
    )
    toast(trimmed ? 'Balasan pengantin disimpan' : 'Balasan pengantin dihapus')
    return true
  }

  // Handler Tab 3: Unduh foto satuan dari Galeri Pengunjung
  const handleDownloadVisitorPhoto = async (photo: AlbumPhoto, index: number) => {
    const fullUrl = safeAssetUrl(photo.storagePath)
    if (!fullUrl || downloadingPhotoId) return
    setDownloadingPhotoId(photo.id)
    try {
      const response = await fetch(fullUrl, { mode: 'cors', credentials: 'omit' })
      if (!response.ok) throw new Error('fetch-failed')
      const blob = await response.blob()
      const filename = buildSinglePhotoDownloadName({
        slug: workspace?.albumConfig?.slug || portalSlug,
        contributorName: photo.participantName,
        index: index + 1,
        storagePath: photo.storagePath,
        contentType: response.headers.get('content-type') || blob.type,
      })
      const objectUrl = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = filename
      anchor.rel = 'noopener'
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      window.setTimeout(() => URL.revokeObjectURL(objectUrl), 4000)
      toast(`Foto dari ${photo.participantName} diunduh`)
    } catch {
      window.open(fullUrl, '_blank', 'noopener,noreferrer')
    } finally {
      setDownloadingPhotoId(null)
    }
  }

  // Handler Tab 4: Kelola Foto Mempelai (Latar Layar Sapa TV & Sampul)
  const backdrops = useMemo(
    () => workspace?.event.welcomeBackdropUrls ?? [],
    [workspace?.event.welcomeBackdropUrls],
  )
  const slideshowSeconds = workspace?.event.welcomeSlideshowSeconds ?? 8
  const remainingSlots = Math.max(0, MAX_BACKDROP_PHOTOS - backdrops.length)

  const handleUploadBackdrops = async (files: FileList | File[] | null) => {
    if (!files || files.length === 0 || photoBusy) return
    if (remainingSlots <= 0) {
      setPhotoError(`Maksimal ${MAX_BACKDROP_PHOTOS} foto mempelai.`)
      return
    }

    const validFiles = Array.from(files)
      .filter((f) => f.type.startsWith('image/') && f.size <= MAX_INPUT_BYTES)
      .slice(0, remainingSlots)

    if (validFiles.length === 0) {
      setPhotoError('Pilih berkas gambar (JPG, PNG, WebP) dengan ukuran maksimal 20 MB.')
      return
    }

    setPhotoError(null)
    setPhotoBusy(true)
    setUploadingCount(validFiles.length)

    const uploadedUrls: string[] = []
    const uploadedPaths: string[] = []
    let failedCount = 0

    try {
      for (const file of validFiles) {
        try {
          const processed = await processAlbumCover(file)
          const uploaded = await albumStorage.uploadWelcomeBackdrop({
            eventId,
            backdropId: makeUid(),
            blob: processed.blob,
            ext: processed.ext,
            contentType: processed.contentType,
          })
          uploadedUrls.push(uploaded.publicUrl)
          uploadedPaths.push(uploaded.path)
        } catch {
          failedCount += 1
        }
      }

      if (uploadedUrls.length === 0) {
        setPhotoError('Gagal mengunggah foto. Periksa koneksi internet lalu coba lagi.')
        return
      }

      const nextUrls = [...backdrops, ...uploadedUrls].slice(0, MAX_BACKDROP_PHOTOS)
      const res = await updateCoupleEventPhotos({ eventId, backdropUrls: nextUrls })
      if (!res.ok) {
        void albumStorage.deletePaths(uploadedPaths).catch(() => undefined)
        setPhotoError(res.message)
        return
      }

      setWorkspace((prev) =>
        prev
          ? {
              ...prev,
              event: {
                ...prev.event,
                welcomeBackdropUrls: res.data.welcomeBackdropUrls,
              },
            }
          : prev,
      )
      toast(
        failedCount > 0
          ? `${uploadedUrls.length} foto disimpan (${failedCount} gagal)`
          : `${uploadedUrls.length} foto mempelai disimpan`,
      )
    } finally {
      setPhotoBusy(false)
      setUploadingCount(0)
      if (backdropFileRef.current) backdropFileRef.current.value = ''
    }
  }

  const handleReorderBackdrop = async (index: number, dir: -1 | 1) => {
    if (photoBusy) return
    const target = index + dir
    if (target < 0 || target >= backdrops.length) return
    const next = backdrops.slice()
    const [moved] = next.splice(index, 1)
    next.splice(target, 0, moved)

    setPhotoBusy(true)
    const res = await updateCoupleEventPhotos({ eventId, backdropUrls: next })
    setPhotoBusy(false)
    if (!res.ok) {
      toast(res.message)
      return
    }
    setWorkspace((prev) =>
      prev
        ? {
            ...prev,
            event: { ...prev.event, welcomeBackdropUrls: res.data.welcomeBackdropUrls },
          }
        : prev,
    )
  }

  const handleRemoveBackdrop = async (index: number) => {
    if (photoBusy) return
    const removed = backdrops[index]
    if (!removed) return
    const next = backdrops.filter((_, i) => i !== index)

    setPhotoBusy(true)
    const res = await updateCoupleEventPhotos({ eventId, backdropUrls: next })
    setPhotoBusy(false)
    if (!res.ok) {
      toast(res.message)
      return
    }
    setWorkspace((prev) =>
      prev
        ? {
            ...prev,
            event: { ...prev.event, welcomeBackdropUrls: res.data.welcomeBackdropUrls },
          }
        : prev,
    )
    const storagePath = extractAlbumStoragePath(removed)
    if (storagePath) {
      void albumStorage.deletePaths([storagePath]).catch(() => undefined)
    }
    toast('Foto mempelai dihapus')
  }

  const handleSlideshowInterval = async (sec: number) => {
    if (photoBusy || sec === slideshowSeconds) return
    setPhotoBusy(true)
    const res = await updateCoupleEventPhotos({ eventId, slideshowSeconds: sec })
    setPhotoBusy(false)
    if (!res.ok) {
      toast(res.message)
      return
    }
    setWorkspace((prev) =>
      prev
        ? {
            ...prev,
            event: { ...prev.event, welcomeSlideshowSeconds: res.data.welcomeSlideshowSeconds },
          }
        : prev,
    )
    toast(`Interval slide diubah ke ${sec} detik`)
  }

  const handleUploadCover = async (file?: File) => {
    if (!file || coverBusy) return
    if (!file.type.startsWith('image/') || file.size > MAX_INPUT_BYTES) {
      toast('Pilih gambar JPG/PNG/WebP maksimal 20 MB.')
      return
    }
    setCoverBusy(true)
    try {
      const processed = await processAlbumCover(file)
      const { coverPath } = await albumStorage.uploadCover({
        eventId,
        blob: processed.blob,
        ext: processed.ext,
        contentType: processed.contentType,
      })
      const res = await updateCoupleEventPhotos({ eventId, albumCoverPath: coverPath })
      if (!res.ok) {
        toast(res.message)
        return
      }
      setWorkspace((prev) =>
        prev && prev.albumConfig
          ? {
              ...prev,
              albumConfig: { ...prev.albumConfig, coverPath },
            }
          : prev,
      )
      toast('Foto sampul undangan & album diperbarui')
    } catch {
      toast('Gagal mengunggah foto sampul. Coba lagi.')
    } finally {
      setCoverBusy(false)
      if (coverFileRef.current) coverFileRef.current.value = ''
    }
  }

  const handleRemoveCover = async () => {
    const oldPath = workspace?.albumConfig?.coverPath
    if (!oldPath || coverBusy) return
    setCoverBusy(true)
    const res = await updateCoupleEventPhotos({ eventId, clearCover: true })
    setCoverBusy(false)
    if (!res.ok) {
      toast(res.message)
      return
    }
    void albumStorage.deletePaths([oldPath]).catch(() => undefined)
    setWorkspace((prev) =>
      prev && prev.albumConfig
        ? { ...prev, albumConfig: { ...prev.albumConfig, coverPath: null } }
        : prev,
    )
    toast('Foto sampul dihapus')
  }

  const handleBackdropDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault()
    setDragActive(false)
    if (photoBusy) return
    void handleUploadBackdrops(e.dataTransfer.files)
  }

  const handleOpenPinModal = () => {
    setNewPin('')
    setConfirmNewPin('')
    setShowNewPin(false)
    setPinError(null)
    setPinModalOpen(true)
  }

  const handleSaveNewPin = async (e: React.FormEvent) => {
    e.preventDefault()
    if (pinBusy) return
    const clean = newPin.trim()
    if (!isValidCouplePin(clean)) {
      setPinError('PIN baru harus terdiri dari tepat 6 digit angka.')
      return
    }
    if (clean !== confirmNewPin.trim()) {
      setPinError('Konfirmasi PIN tidak cocok.')
      return
    }
    setPinBusy(true)
    setPinError(null)
    const res = await updateOwnCouplePin(clean)
    setPinBusy(false)
    if (!res.ok) {
      setPinError(res.message)
      return
    }
    setPinModalOpen(false)
    setNewPin('')
    setConfirmNewPin('')
    toast('PIN masuk Anda berhasil diperbarui')
  }

  if (loading && !workspace) {
    return (
      <main className="min-h-[100dvh] bg-canvas p-4 sm:p-6">
        <div className="mx-auto max-w-6xl space-y-4">
          <div className="skeleton h-16 rounded-2xl border border-line" />
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="skeleton h-20 rounded-2xl border border-line" />
            ))}
          </div>
          <div className="skeleton h-96 rounded-2xl border border-line" />
        </div>
      </main>
    )
  }

  if (!workspace) {
    return (
      <main className="flex min-h-[100dvh] items-center justify-center bg-canvas p-6">
        <div className="card max-w-md space-y-4 p-7 text-center">
          <p className="font-display text-xl font-semibold text-ink">
            Tidak Dapat Memuat Portal Pengantin
          </p>
          <p className="text-sm text-mute">{loadError ?? 'Periksa sambungan internet lalu coba lagi.'}</p>
          <button type="button" onClick={() => void loadWorkspace(false)} className="btn-primary w-full">
            <RefreshCw size={16} aria-hidden /> Coba Lagi
          </button>
        </div>
      </main>
    )
  }

  const liveDisplay = resolveLiveEventDisplay({
    eventName: workspace.event.name,
    eventDate: workspace.event.date,
    invitationConfig: workspace.event.invitationConfig,
  })
  const displayTitle = liveDisplay.coupleNames || workspace.event.name
  const formattedDate = liveDisplay.eventDateLabel || null
  const sampleGuestWithToken = workspace.guests.find((g) => Boolean(g.inviteToken))
  const coverUrl = safeAssetUrl(workspace.albumConfig?.coverPath)

  const latestStatusText = !latestMergeRequest
    ? 'Belum ada'
    : latestMergeRequest.status === 'pending'
      ? 'Menunggu Konfirmasi WO'
      : latestMergeRequest.status === 'merged'
        ? 'Sudah Digabung'
        : 'Perlu Revisi / Ditolak'

  const latestStatusTone = !latestMergeRequest
    ? 'text-mute'
    : latestMergeRequest.status === 'pending'
      ? 'text-warn-text'
      : latestMergeRequest.status === 'merged'
        ? 'text-primary-text'
        : 'text-absent-text'

  const hasMobileDockedMergeBar = tab === 'tamu' && stagedPayload.length > 0

  if (studioOpen && invitationEnabled) {
    return (
      <div className="flex h-dvh w-full min-h-0 flex-col overflow-hidden bg-canvas text-ink">
        <Suspense fallback={<NeroLoadingScreen contained label="Menyiapkan NERO Studio" />}>
          <InvitationStudioEditor
            event={workspace.event}
            albumSlug={albumEnabled ? (workspace.albumConfig?.slug ?? null) : null}
            canEdit
            onExit={() => setStudioOpen(false)}
            exitLabel="Kembali"
            approvedWishes={workspace.wishes}
            sampleGuest={
              sampleGuestWithToken
                ? {
                    id: sampleGuestWithToken.id,
                    title: sampleGuestWithToken.title,
                    name: sampleGuestWithToken.name,
                    peopleInvited: sampleGuestWithToken.peopleInvited,
                    inviteToken: sampleGuestWithToken.inviteToken,
                    tableName: null,
                  }
                : null
            }
            onSaved={({ invitationTemplate, invitationConfig }) => {
              setWorkspace((prev) =>
                prev
                  ? {
                      ...prev,
                      event: {
                        ...prev.event,
                        invitationTemplate,
                        invitationConfig,
                      },
                    }
                  : prev,
              )
            }}
          />
        </Suspense>
      </div>
    )
  }

  return (
    <div className="flex min-h-[100dvh] flex-col overflow-x-clip bg-canvas text-ink">
      {/* ======================== HEADER EDITORIAL NERO ======================== */}
      <header className="sticky top-0 z-30 shrink-0 border-b border-line bg-surface">
        <div className="mx-auto max-w-6xl px-3.5 pt-[max(0.6rem,env(safe-area-inset-top))] sm:px-6 md:pt-[max(0.75rem,env(safe-area-inset-top))]">
          <div className="flex items-center justify-between gap-2 pb-2.5 md:gap-3 md:pb-3">
            <div className="flex min-w-0 flex-1 items-center gap-2.5 md:gap-3">
              <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-primary-bg text-primary-text md:h-11 md:w-11 md:rounded-2xl">
                <RingsIcon size={20} className="md:hidden" />
                <RingsIcon size={23} className="hidden md:block" />
              </span>
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-1.5 md:gap-2">
                  <span className="truncate text-[10px] font-bold uppercase tracking-[0.16em] text-primary-text md:text-[11px] md:tracking-[0.18em]">
                    NERO · Portal Pengantin
                  </span>
                  <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary-bg/75 px-1.5 py-0.5 text-[10px] font-bold text-primary-text md:px-2 md:text-[10.5px]">
                    <span className="h-1.5 w-1.5 rounded-full bg-primary-solid" aria-hidden />
                    <span className="hidden sm:inline">Live Sync</span>
                    <span className="sm:hidden">Live</span>
                  </span>
                </div>
                <h1 className="truncate font-display text-lg font-semibold leading-tight text-ink sm:text-xl md:text-2xl">
                  {displayTitle}
                </h1>
                {formattedDate && (
                  <p className="hidden truncate text-xs text-mute sm:block">{formattedDate}</p>
                )}
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-1.5 md:gap-2">
              <button
                type="button"
                disabled={refreshing}
                onClick={() => void loadWorkspace(true)}
                aria-label="Segarkan data portal"
                title="Segarkan data"
                className="btn-soft !min-h-[40px] !px-2.5 text-xs md:!min-h-[42px] md:!px-3"
              >
                <RefreshCw size={15} className={refreshing ? 'animate-spin' : ''} aria-hidden />
                <span className="hidden sm:inline">Segarkan</span>
              </button>
              <button
                type="button"
                onClick={handleOpenPinModal}
                aria-label="Ubah PIN masuk"
                title="Ubah PIN"
                className="btn-soft !min-h-[40px] !px-2.5 text-xs md:!min-h-[42px] md:!px-3"
              >
                <KeyRound size={15} aria-hidden />
                <span className="hidden md:inline">Ubah PIN</span>
              </button>
              <ThemeToggleButton variant="icon" />
              <button
                type="button"
                onClick={() => void signOut()}
                aria-label="Keluar dari Portal Pengantin"
                title="Keluar"
                className="btn-soft !min-h-[40px] !px-2.5 text-xs font-bold text-mute hover:text-ink md:!min-h-[42px] md:!px-3"
              >
                <LogOut size={15} aria-hidden />
                <span className="hidden sm:inline">Keluar</span>
              </button>
            </div>
          </div>

          {/* Tab Fokus Portal Pengantin — modul nonaktif disembunyikan sepenuhnya tanpa ikon gembok */}
          <nav
            aria-label="Menu Portal Pengantin"
            className="hidden gap-1 md:flex"
          >
            {visibleTabs.map((item) => {
              const active = tab === item.id
              const badgeCount =
                item.id === 'tamu' && stagedPayload.length > 0
                  ? stagedPayload.length
                  : item.id === 'ucapan'
                    ? workspace.wishes.length
                    : item.id === 'galeri'
                      ? workspace.albumPhotos.length
                      : null

              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => {
                    if (item.id === 'studio') {
                      setStudioOpen(true)
                    } else {
                      setTab(item.id)
                    }
                  }}
                  aria-current={active ? 'page' : undefined}
                  className={`relative flex min-h-[46px] shrink-0 items-center gap-2 border-b-2 px-3.5 text-sm font-bold transition-[color,border-color] duration-150 ${
                    active
                      ? 'border-primary-solid text-primary-text'
                      : 'border-transparent text-mute hover:text-ink'
                  }`}
                >
                  <item.Icon size={16} />
                  <span>{item.label}</span>
                  {badgeCount !== null && badgeCount > 0 && (
                    <span
                      className={`inline-flex min-w-[20px] items-center justify-center rounded-full px-1.5 py-0.5 text-[11px] font-bold tabular-nums leading-none ${
                        item.id === 'tamu'
                          ? 'bg-warn-bg text-warn-text'
                          : active
                            ? 'bg-primary-bg text-primary-text'
                            : 'bg-subtle text-mute'
                      }`}
                    >
                      {badgeCount}
                    </span>
                  )}
                </button>
              )
            })}
          </nav>
        </div>
      </header>

      {/* ======================== KONTEN TAB AKTIF ======================== */}
      <main
        className={`relative z-0 mx-auto w-full max-w-6xl flex-1 px-3.5 py-4 sm:px-6 md:py-5 md:pb-12 ${
          hasMobileDockedMergeBar
            ? 'pb-[calc(9.5rem+env(safe-area-inset-bottom))]'
            : 'pb-[calc(5.25rem+env(safe-area-inset-bottom))]'
        }`}
      >
        <RetentionWarningBanner
          event={workspace.event}
          policy={workspace.retentionPolicy}
          audience="couple"
          onOpenAlbum={albumEnabled ? () => setTab('galeri') : undefined}
          onOpenGuests={() => setTab('tamu')}
          className="mb-4"
        />
        {/* ======================== TAB 1: UNDANG TAMU / DAFTAR TAMU UNDANGAN ======================== */}
        {tab === 'tamu' && (
          <div className="screen-in space-y-4 md:space-y-5">
            {/* Bilah Ringkasan */}
            {invitationOnly ? (
              <section
                aria-label="Ringkasan tamu undangan dan RSVP"
                className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4"
              >
                <div className="card p-3 sm:p-4">
                  <p className="text-[11px] font-semibold text-mute sm:text-xs">Total Tamu Undangan</p>
                  <p className="mt-0.5 font-display text-xl font-semibold tabular-nums text-ink sm:mt-1 sm:text-2xl">
                    {totalLiveGuests}
                  </p>
                  <p className="mt-0.5 truncate text-[10.5px] tabular-nums text-mute sm:text-[11px]">
                    {totalPeople} orang diundang
                  </p>
                </div>

                <div className="card p-3 sm:p-4">
                  <p className="text-[11px] font-semibold text-mute sm:text-xs">Hadir (RSVP)</p>
                  <p className="mt-0.5 font-display text-xl font-semibold tabular-nums text-primary-text sm:mt-1 sm:text-2xl">
                    {rsvpStats.attending}
                  </p>
                  <p className="mt-0.5 truncate text-[10.5px] tabular-nums text-mute sm:text-[11px]">
                    {rsvpStats.attendingPax} orang terkonfirmasi
                  </p>
                </div>

                <div className="card p-3 sm:p-4">
                  <p className="text-[11px] font-semibold text-mute sm:text-xs">Berhalangan (RSVP)</p>
                  <p className="mt-0.5 font-display text-xl font-semibold tabular-nums text-absent-text sm:mt-1 sm:text-2xl">
                    {rsvpStats.declined}
                  </p>
                  <p className="mt-0.5 truncate text-[10.5px] text-mute sm:text-[11px]">
                    Konfirmasi tidak hadir
                  </p>
                </div>

                <div className="card p-3 sm:p-4">
                  <p className="text-[11px] font-semibold text-mute sm:text-xs">Belum Konfirmasi</p>
                  <p className="mt-0.5 font-display text-xl font-semibold tabular-nums text-ink sm:mt-1 sm:text-2xl">
                    {rsvpStats.pending}
                  </p>
                  <p className="mt-0.5 truncate text-[10.5px] text-mute sm:text-[11px]">
                    {stagedPayload.length > 0
                      ? `${stagedPayload.length} draf belum dikirim`
                      : latestStatusText}
                  </p>
                </div>
              </section>
            ) : (
              <section
                aria-label="Ringkasan daftar tamu"
                className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-4"
              >
                <div className="card p-3 sm:p-4">
                  <p className="text-[11px] font-semibold text-mute sm:text-xs">Tamu Live</p>
                  <p className="mt-0.5 font-display text-xl font-semibold tabular-nums text-ink sm:mt-1 sm:text-2xl">
                    {totalLiveGuests}
                  </p>
                  <p className="mt-0.5 truncate text-[10.5px] text-mute sm:text-[11px]">Tersinkron dengan WO</p>
                </div>

                <div className="card p-3 sm:p-4">
                  <p className="text-[11px] font-semibold text-mute sm:text-xs">Total Orang</p>
                  <p className="mt-0.5 font-display text-xl font-semibold tabular-nums text-primary-text sm:mt-1 sm:text-2xl">
                    {totalPeople}
                  </p>
                  <p className="mt-0.5 truncate text-[10.5px] text-mute sm:text-[11px]">Termasuk draf aktif</p>
                </div>

                <div className="card p-3 sm:p-4">
                  <p className="text-[11px] font-semibold text-mute sm:text-xs">Draf Belum Dikirim</p>
                  <p
                    className={`mt-0.5 font-display text-xl font-semibold tabular-nums sm:mt-1 sm:text-2xl ${
                      stagedPayload.length > 0 ? 'text-warn-text' : 'text-ink'
                    }`}
                  >
                    {stagedPayload.length}
                  </p>
                  <p className="mt-0.5 truncate text-[10.5px] text-mute sm:text-[11px]">
                    {stagedPayload.length > 0 ? 'Siap diajukan ke WO' : 'Semua tersimpan'}
                  </p>
                </div>

                <div className="card p-3 sm:p-4">
                  <p className="text-[11px] font-semibold text-mute sm:text-xs">Pengajuan Terakhir</p>
                  <p className={`mt-1 text-xs font-bold leading-snug sm:mt-1.5 sm:text-sm ${latestStatusTone}`}>
                    {latestStatusText}
                  </p>
                  <p className="mt-0.5 truncate text-[10.5px] text-mute sm:text-[11px]">
                    {latestMergeRequest ? formatWhen(latestMergeRequest.createdAt) : 'Belum ada pengajuan'}
                  </p>
                </div>
              </section>
            )}

            {/* Panel Kirim Pengajuan Merge ke WO */}
            <section
              className={`card p-3.5 sm:p-5 ${
                stagedPayload.length > 0 ? 'border-primary-solid/45 bg-primary-bg/25' : ''
              }`}
            >
              <div className="flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
                <div className="min-w-0 flex-1 space-y-2">
                  <div>
                    <h2 className="font-display text-base font-semibold text-ink sm:text-lg">
                      Ajukan Perubahan ke Daftar Tamu WO
                    </h2>
                    <p className="mt-0.5 text-xs leading-relaxed text-mute">
                      {invitationOnly
                        ? 'Tambah nama tamu, ubah detail, atau ajukan hapus tamu lalu kirim pengajuan agar WO menerbitkan tautan undangan personalnya.'
                        : 'Tambah baris baru, ubah detail, atau ajukan hapus tamu yang sudah ada, lalu kirim pengajuan agar WO meninjau dan menggabungkan ke daftar resmi Hari-H.'}
                    </p>
                    {stagedDeleteGuests.length > 0 && (
                      <p className="mt-1 inline-flex items-center gap-1.5 rounded-full bg-absent-bg px-2.5 py-0.5 text-[11px] font-bold text-absent-text tabular-nums">
                        <Trash2 size={12} aria-hidden />
                        <span>
                          {stagedDeleteGuests.length} tamu ditandai untuk dihapus (butuh persetujuan merge WO)
                        </span>
                      </p>
                    )}
                  </div>
                  <input
                    type="text"
                    maxLength={300}
                    value={mergeNote}
                    onChange={(e) => setMergeNote(e.target.value)}
                    placeholder="Catatan singkat untuk WO (opsional), mis. Keluarga pihak pria batch 1"
                    className="field !min-h-[44px] text-base sm:text-sm"
                  />
                </div>

                <div className="flex shrink-0 flex-col gap-2 sm:flex-row sm:flex-wrap sm:items-center">
                  {stagedPayload.length > 0 && (
                    <button
                      type="button"
                      disabled={submittingMerge}
                      onClick={() => {
                        setNewRows([])
                        setEditedLiveById({})
                        setDeletedLiveIds({})
                        toast('Draf perubahan dibatalkan')
                      }}
                      className="btn-soft !min-h-[44px] w-full !px-4 text-xs font-bold sm:w-auto"
                    >
                      Batalkan Draf
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={stagedPayload.length === 0 || submittingMerge}
                    onClick={handleSubmitMerge}
                    className="btn-primary !min-h-[46px] w-full !px-5 text-sm font-bold sm:w-auto"
                  >
                    {submittingMerge ? (
                      <Loader2 size={16} className="animate-spin" aria-hidden />
                    ) : (
                      <Send size={16} aria-hidden />
                    )}
                    <span>
                      {submittingMerge
                        ? 'Mengirim…'
                        : stagedPayload.length > 0
                          ? `Kirim Pengajuan Merge (${stagedPayload.length})`
                          : 'Kirim Pengajuan Merge ke WO'}
                    </span>
                  </button>
                </div>
              </div>
            </section>

            {/* Tabel Tamu Notion-Style */}
            <NotionGuestTable
              tableVariant="couple-guests"
              rows={tableRows}
              categories={categoryNames}
              tiers={tierNames}
              categoryColors={categoryColors}
              tierColors={tierColors}
              defaultTier={defaultTierName}
              eventName={displayTitle}
              hideTierColumn={invitationOnly}
              enableBulkSelection
              selectedRowIds={selectedRowIds}
              onSelectedRowIdsChange={setSelectedRowIds}
              renderBulkBar={({ selectedIds, clearSelection }) => {
                const validIds = extractSelectedGuestIds(selectedIds, validGuestIdSet)
                if (validIds.length === 0) return null
                return (
                  <div
                    role="region"
                    aria-label="Aksi massal tamu terpilih"
                    className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-primary-solid/40 bg-primary-bg/45 px-3.5 py-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="inline-flex items-center gap-1.5 text-xs font-bold tabular-nums text-primary-text sm:text-sm">
                        <Check size={14} aria-hidden />
                        <span>{validIds.length} tamu dipilih</span>
                      </span>
                      <span aria-hidden className="h-4 w-px bg-primary-solid/25" />
                      <button
                        type="button"
                        onClick={clearSelection}
                        className="inline-flex min-h-[32px] items-center gap-1 rounded-lg px-2 text-xs font-semibold text-mute transition-colors hover:bg-surface/80 hover:text-ink"
                      >
                        <X size={13} aria-hidden />
                        <span>Hapus Pilihan</span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      <SelectDropdown<'' | GuestSessionScope>
                        variant="pill"
                        compact
                        noTruncate
                        ariaLabel={`Ubah sesi untuk ${validIds.length} tamu terpilih`}
                        placeholder="Ubah Sesi"
                        leadingIcon={
                          <CalendarClock size={13} className="text-primary-text" aria-hidden />
                        }
                        value=""
                        disabled={submittingMerge}
                        options={COUPLE_BULK_SESSION_OPTIONS}
                        onChange={(next) => {
                          if (next) handleBulkStageSessionScope(selectedIds, next)
                        }}
                      />
                    </div>
                  </div>
                )
              }}
              statusColumnLabel={invitationOnly ? 'RSVP & Undangan' : 'Status'}
              emptyTitle="Daftar tamu masih kosong"
              emptyHint='Klik "+ Tambah Baris", tempel dari Excel/Google Sheets, atau impor berkas .xlsx/.csv.'
              onUpdateRow={handleUpdateTableRow}
              onAddBlankRow={handleAddBlankRow}
              onAppendRows={handleAppendRows}
              onDeleteRow={handleDeleteRow}
              onRevertRow={handleRevertRow}
              renderRowAction={
                invitationOnly
                  ? (row) => {
                      if (!row.id.startsWith('live:') || row.deleteMarked) return null
                      const guest = liveGuestById.get(row.id.slice(5))
                      if (!guest) return null
                      const rsvpBadge =
                        guest.rsvpStatus === 'attending'
                          ? {
                              label: `Hadir (${guest.rsvpPax ?? guest.peopleInvited})`,
                              cls: 'bg-primary-bg text-primary-text',
                            }
                          : guest.rsvpStatus === 'declined'
                            ? { label: 'Berhalangan', cls: 'bg-absent-bg text-absent-text' }
                            : { label: 'Belum RSVP', cls: 'bg-subtle text-mute' }
                      const waMessage = guest.inviteToken
                        ? renderWaInviteMessage(
                            workspace.event.waInviteTemplate,
                            {
                              title: guest.title,
                              name: guest.name,
                              inviteToken: guest.inviteToken,
                              tableName: null,
                              sessionScope: guest.sessionScope,
                            },
                            { name: workspace.event.name, slug: eventVanitySlug },
                          )
                        : ''
                      const waHref = guest.inviteToken
                        ? buildWhatsAppInviteUrl(guest.phoneWa, waMessage).url
                        : null
                      const isCopied = copiedInviteGuestId === guest.id

                      return (
                        <div className="inline-flex items-center gap-1">
                          <span
                            className={`inline-flex items-center whitespace-nowrap rounded-[3px] px-1.5 py-0.5 text-[10.5px] font-semibold tabular-nums ${rsvpBadge.cls}`}
                          >
                            {rsvpBadge.label}
                          </span>
                          {guest.inviteToken && (
                            <>
                              <button
                                type="button"
                                onClick={() => void handleCopyGuestInviteLink(guest)}
                                title="Salin link undangan personal"
                                aria-label={`Salin link undangan ${fullName(guest)}`}
                                className={`flex h-7 w-7 items-center justify-center rounded-[3px] border transition-colors ${
                                  isCopied
                                    ? 'border-primary-solid/40 bg-primary-bg text-primary-text'
                                    : 'border-line bg-canvas text-mute hover:bg-subtle hover:text-ink'
                                }`}
                              >
                                {isCopied ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
                              </button>
                              {waHref && (
                                <a
                                  href={waHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  title="Kirim undangan via WhatsApp"
                                  aria-label={`Kirim undangan WhatsApp ke ${fullName(guest)}`}
                                  className="flex h-7 w-7 items-center justify-center rounded-[3px] bg-primary-bg text-primary-text transition-colors hover:brightness-95"
                                >
                                  <Send size={12} aria-hidden />
                                </a>
                              )}
                            </>
                          )}
                        </div>
                      )
                    }
                  : undefined
              }
            />

            {/* Riwayat Pengajuan Merge */}
            {workspace.mergeRequests.length > 0 && (
              <section className="card p-5">
                <div className="mb-3 flex items-center justify-between gap-2">
                  <h2 className="font-display text-lg font-semibold text-ink">
                    Riwayat Pengajuan ke WO
                  </h2>
                  <span className="text-xs font-semibold tabular-nums text-mute">
                    {workspace.mergeRequests.length} pengajuan
                  </span>
                </div>
                <div className="divide-y divide-line">
                  {workspace.mergeRequests.slice(0, 10).map((req) => (
                    <div
                      key={req.id}
                      className="flex flex-wrap items-center justify-between gap-2.5 py-3 first:pt-0 last:pb-0"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-sm font-bold text-ink tabular-nums">
                            {req.rows.length} baris tamu
                          </span>
                          <span
                            className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                              req.status === 'merged'
                                ? 'bg-primary-bg text-primary-text'
                                : req.status === 'rejected'
                                  ? 'bg-absent-bg text-absent-text'
                                  : 'bg-warn-bg text-warn-text'
                            }`}
                          >
                            {req.status === 'merged' ? (
                              <CheckCircle2 size={12} aria-hidden />
                            ) : req.status === 'rejected' ? (
                              <XCircle size={12} aria-hidden />
                            ) : (
                              <Clock size={12} aria-hidden />
                            )}
                            <span>
                              {req.status === 'merged'
                                ? 'Sudah Digabung'
                                : req.status === 'rejected'
                                  ? 'Ditolak WO'
                                  : 'Menunggu Konfirmasi WO'}
                            </span>
                          </span>
                        </div>
                        {req.note && (
                          <p className="mt-0.5 break-words text-xs text-mute">Catatan: {req.note}</p>
                        )}
                        {req.status === 'merged' && req.mergeSummary && (
                          <p className="mt-0.5 text-xs font-medium text-primary-text tabular-nums">
                            +{req.mergeSummary.inserted ?? 0} tamu baru · {req.mergeSummary.updated ?? 0} diperbarui
                            {(req.mergeSummary.deleted ?? 0) > 0
                              ? ` · ${req.mergeSummary.deleted} dihapus`
                              : ''}{' '}
                            · {req.mergeSummary.skipped ?? 0} dilewati
                          </p>
                        )}
                        {req.status === 'rejected' && req.mergeSummary?.reason && (
                          <p className="mt-0.5 break-words text-xs font-medium text-absent-text">
                            Alasan WO: {req.mergeSummary.reason}
                          </p>
                        )}
                      </div>
                      <span className="shrink-0 text-xs tabular-nums text-mute">
                        {formatWhen(req.createdAt)}
                      </span>
                    </div>
                  ))}
                </div>
              </section>
            )}
          </div>
        )}

        {/* ======================== TAB 2: UCAPAN & DOA (THREAD) ======================== */}
        {tab === 'ucapan' && invitationEnabled && (
          <CoupleWishesFeed
            wishes={workspace.wishes}
            guests={workspace.guests}
            coupleDisplayName={displayTitle}
            savingReplyId={savingReplyId}
            onSaveReply={handleSaveWishReply}
          />
        )}

        {/* ======================== TAB 3: GALERI PENGUNJUNG ======================== */}
        {tab === 'galeri' && albumEnabled && (
          <div className="screen-in space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-semibold text-ink">
                  Galeri Foto Pengunjung
                </h2>
                <p className="mt-0.5 text-sm text-mute">
                  {workspace.albumPhotos.length} momen yang diunggah tamu dan telah disetujui WO.
                </p>
              </div>
              {workspace.albumConfig?.slug && workspace.event.moduleFlags.album && (
                <a
                  href={`/a/${workspace.albumConfig.slug}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="btn-soft !min-h-[42px] !px-4 text-xs font-bold"
                >
                  <span>Buka Album Publik</span>
                  <ExternalLink size={14} aria-hidden />
                </a>
              )}
            </div>

            {workspace.albumPhotos.length === 0 ? (
              <div className="card px-6 py-12 text-center">
                <span className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-subtle text-mute">
                  <Camera size={22} aria-hidden />
                </span>
                <p className="mt-3 font-display text-xl font-semibold text-ink">
                  Belum ada foto pengunjung
                </p>
                <p className="mx-auto mt-1 max-w-md text-sm text-mute">
                  Foto momen dari tamu yang memindai QR Album Acara dan disetujui WO akan otomatis terkumpul di galeri ini.
                </p>
              </div>
            ) : (
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
                {workspace.albumPhotos.map((photo, index) => {
                  const thumb = safeAssetUrl(photo.thumbPath) || safeAssetUrl(photo.storagePath)
                  const isDownloading = downloadingPhotoId === photo.id
                  return (
                    <article
                      key={photo.id}
                      className="card group flex flex-col overflow-hidden"
                    >
                      <button
                        type="button"
                        onClick={() => setLightboxIndex(index)}
                        aria-label={`Lihat foto oleh ${photo.participantName}`}
                        className="relative aspect-[4/5] w-full overflow-hidden bg-subtle text-left"
                      >
                        {thumb ? (
                          <img
                            src={thumb}
                            alt={`Foto oleh ${photo.participantName}`}
                            loading="lazy"
                            decoding="async"
                            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-[1.03]"
                          />
                        ) : (
                          <span className="flex h-full w-full items-center justify-center text-xs text-mute">
                            Foto
                          </span>
                        )}
                      </button>

                      <div className="flex items-center justify-between gap-2 px-3 py-2.5">
                        <div className="min-w-0">
                          <p className="truncate text-xs font-bold text-ink">
                            {photo.participantName}
                          </p>
                          <p className="truncate text-[11px] tabular-nums text-mute">
                            {formatWhen(photo.createdAt)}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={isDownloading}
                          onClick={() => void handleDownloadVisitorPhoto(photo, index)}
                          aria-label={`Unduh foto dari ${photo.participantName}`}
                          title="Unduh foto"
                          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-ink transition-[transform,background-color] duration-150 hover:bg-subtle active:scale-[0.95] disabled:opacity-45"
                        >
                          {isDownloading ? (
                            <Loader2 size={14} className="animate-spin" aria-hidden />
                          ) : (
                            <Download size={14} aria-hidden />
                          )}
                        </button>
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </div>
        )}

        {/* ======================== TAB 5: ALBUM & FOTO ======================== */}
        {tab === 'foto' && (welcomeEnabled || albumEnabled) && (
          <div className="screen-in mx-auto max-w-6xl space-y-5">
            {/* 1. Foto Mempelai (Latar Layar Sapa TV) — hanya tampil saat Welcome Screen aktif */}
            {welcomeEnabled && (
            <section className="card space-y-4 p-5 sm:p-6">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="font-display text-2xl font-semibold text-ink">
                      Foto Mempelai (Latar Layar Sapa TV)
                    </h2>
                    <span className="rounded-full bg-subtle px-2.5 py-0.5 text-[11px] font-bold tabular-nums text-mute">
                      {backdrops.length} / {MAX_BACKDROP_PHOTOS} foto
                    </span>
                  </div>
                  <p className="mt-1 text-sm text-mute">
                    Unggah 1–{MAX_BACKDROP_PHOTOS} foto prewedding atau potret berdua (disarankan lanskap 16:9). Foto tampil langsung di Layar Sapa TV Hari-H.
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs font-semibold text-mute">Ganti slide</span>
                  <div
                    role="radiogroup"
                    aria-label="Interval slideshow foto mempelai"
                    className="inline-flex items-center gap-1 rounded-xl border border-line bg-subtle p-1"
                  >
                    {SLIDESHOW_PRESETS.map((sec) => {
                      const active = slideshowSeconds === sec
                      return (
                        <button
                          key={sec}
                          type="button"
                          role="radio"
                          aria-checked={active}
                          disabled={photoBusy}
                          onClick={() => void handleSlideshowInterval(sec)}
                          className={`min-h-[34px] rounded-lg px-2.5 text-xs font-bold tabular-nums transition-[transform,background-color,color] duration-150 active:scale-[0.97] disabled:opacity-50 ${
                            active
                              ? 'bg-surface text-primary-text shadow-soft'
                              : 'text-mute hover:text-ink'
                          }`}
                        >
                          {sec}d
                        </button>
                      )
                    })}
                  </div>
                </div>
              </div>

              <input
                ref={backdropFileRef}
                type="file"
                accept="image/*"
                multiple
                className="sr-only"
                disabled={photoBusy || remainingSlots === 0}
                onChange={(e) => void handleUploadBackdrops(e.target.files)}
              />

              {backdrops.length > 0 && (
                <div className="grid grid-cols-1 gap-3 min-[480px]:grid-cols-2 lg:grid-cols-4">
                  {backdrops.map((rawUrl, index) => {
                    const displayUrl = resolveWelcomeBackdropUrl(rawUrl)
                    return (
                      <div
                        key={`${rawUrl}-${index}`}
                        className="overflow-hidden rounded-2xl border border-line bg-canvas"
                      >
                        <div className="relative aspect-[16/9] w-full overflow-hidden bg-subtle">
                          {displayUrl ? (
                            <img
                              src={displayUrl}
                              alt={`Foto mempelai ${index + 1}`}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          ) : (
                            <span className="flex h-full w-full items-center justify-center text-xs text-mute">
                              Foto {index + 1}
                            </span>
                          )}
                          <span className="absolute left-2 top-2 inline-flex h-6 min-w-[24px] items-center justify-center rounded-full bg-surface/90 px-2 text-[11px] font-bold tabular-nums text-ink ring-1 ring-line">
                            {index + 1}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-1 border-t border-line bg-surface px-2 py-1.5">
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              disabled={index === 0 || photoBusy}
                              onClick={() => void handleReorderBackdrop(index, -1)}
                              aria-label={`Geser foto ${index + 1} ke kiri`}
                              className="flex h-10 w-10 items-center justify-center rounded-xl text-mute hover:bg-subtle hover:text-ink disabled:opacity-30 sm:h-8 sm:w-8 sm:rounded-lg"
                            >
                              <ChevronLeft size={16} aria-hidden />
                            </button>
                            <button
                              type="button"
                              disabled={index === backdrops.length - 1 || photoBusy}
                              onClick={() => void handleReorderBackdrop(index, 1)}
                              aria-label={`Geser foto ${index + 1} ke kanan`}
                              className="flex h-10 w-10 items-center justify-center rounded-xl text-mute hover:bg-subtle hover:text-ink disabled:opacity-30 sm:h-8 sm:w-8 sm:rounded-lg"
                            >
                              <ChevronRight size={16} aria-hidden />
                            </button>
                          </div>
                          <button
                            type="button"
                            disabled={photoBusy}
                            onClick={() => void handleRemoveBackdrop(index)}
                            aria-label={`Hapus foto mempelai ${index + 1}`}
                            className="flex h-10 w-10 items-center justify-center rounded-xl text-mute hover:bg-absent-bg hover:text-absent-text disabled:opacity-40 sm:h-8 sm:w-8 sm:rounded-lg"
                          >
                            <Trash2 size={15} aria-hidden />
                          </button>
                        </div>
                      </div>
                    )
                  })}
                </div>
              )}

              {remainingSlots > 0 && (
                <div
                  onDragOver={(e) => {
                    e.preventDefault()
                    if (!photoBusy) setDragActive(true)
                  }}
                  onDragLeave={() => setDragActive(false)}
                  onDrop={handleBackdropDrop}
                  className={`rounded-2xl border border-dashed p-4 text-center transition-[border-color,background-color] duration-150 sm:p-5 ${
                    dragActive
                      ? 'border-primary-solid bg-primary-bg/45'
                      : 'border-line bg-canvas hover:border-[var(--border-hover)]'
                  }`}
                >
                  <div className="flex flex-col items-center justify-between gap-3 sm:flex-row">
                    <div className="text-center sm:text-left">
                      <p className="text-sm font-semibold text-ink">
                        {photoBusy
                          ? `Mengunggah ${uploadingCount} foto mempelai…`
                          : 'Unggah Foto Mempelai'}
                      </p>
                      <p className="mt-0.5 text-xs text-mute">
                        Tersisa {remainingSlots} slot · JPG/PNG/WebP otomatis dioptimalkan untuk layar TV.
                      </p>
                    </div>
                    <button
                      type="button"
                      disabled={photoBusy}
                      onClick={() => backdropFileRef.current?.click()}
                      className="btn-primary !min-h-[44px] w-full shrink-0 !px-4 text-xs font-bold sm:w-auto"
                    >
                      {photoBusy ? (
                        <Loader2 size={15} className="animate-spin" aria-hidden />
                      ) : (
                        <Upload size={15} aria-hidden />
                      )}
                      <span>{photoBusy ? 'Mengunggah…' : 'Pilih Foto'}</span>
                    </button>
                  </div>
                </div>
              )}

              {photoError && (
                <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-text">
                  {photoError}
                </p>
              )}
            </section>
            )}

            {/* 2. Foto Sampul Undangan & Album — hanya tampil saat Live Album aktif */}
            {albumEnabled && workspace.albumConfig && (
              <section className="card space-y-4 p-4 sm:p-6">
                <div className="flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between">
                  <div>
                    <h2 className="font-display text-lg font-semibold text-ink sm:text-xl">
                      Foto Sampul Album &amp; Acara
                    </h2>
                    <p className="mt-0.5 text-xs text-mute sm:text-sm">
                      Tampil sebagai sampul utama halaman Album Acara dan cadangan latar Layar Sapa TV.
                    </p>
                  </div>
                  <input
                    ref={coverFileRef}
                    type="file"
                    accept="image/*"
                    className="sr-only"
                    disabled={coverBusy}
                    onChange={(e) => void handleUploadCover(e.target.files?.[0])}
                  />
                  <div className="flex items-center gap-2">
                    {coverUrl && (
                      <button
                        type="button"
                        disabled={coverBusy}
                        onClick={() => void handleRemoveCover()}
                        className="btn-soft !min-h-[42px] flex-1 !px-3 text-xs font-bold text-absent-text sm:flex-none"
                      >
                        <Trash2 size={14} aria-hidden /> Hapus
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={coverBusy}
                      onClick={() => coverFileRef.current?.click()}
                      className="btn-soft !min-h-[42px] flex-1 !px-4 text-xs font-bold sm:flex-none"
                    >
                      {coverBusy ? (
                        <Loader2 size={14} className="animate-spin" aria-hidden />
                      ) : (
                        <Upload size={14} aria-hidden />
                      )}
                      <span>{coverUrl ? 'Ganti Sampul' : 'Unggah Sampul'}</span>
                    </button>
                  </div>
                </div>

                {coverUrl ? (
                  <div className="overflow-hidden rounded-2xl border border-line bg-subtle">
                    <img
                      src={coverUrl}
                      alt="Foto sampul acara"
                      className="max-h-72 w-full object-cover"
                    />
                  </div>
                ) : (
                  <div className="rounded-2xl border border-dashed border-line bg-canvas px-4 py-8 text-center text-xs text-mute">
                    Belum ada foto sampul khusus. Unggah potret favorit Anda di atas.
                  </div>
                )}
              </section>
            )}
          </div>
        )}
      </main>

      {/* Bilah Aksi Mengambang khusus HP saat ada draf perubahan tamu siap dikirim */}
      {hasMobileDockedMergeBar && (
        <div className="fixed inset-x-0 bottom-[calc(3.85rem+env(safe-area-inset-bottom))] z-20 border-t border-primary-solid/35 bg-surface px-3.5 py-2.5 shadow-soft md:hidden">
          <div className="mx-auto flex max-w-6xl items-center justify-between gap-2.5">
            <div className="min-w-0">
              <p className="truncate text-xs font-bold text-ink tabular-nums">
                {stagedPayload.length} perubahan tamu
              </p>
              <p className="truncate text-[11px] text-mute">Siap diajukan ke WO</p>
            </div>
            <button
              type="button"
              disabled={submittingMerge}
              onClick={handleSubmitMerge}
              className="btn-primary !min-h-[42px] shrink-0 !px-4 text-xs font-bold"
            >
              {submittingMerge ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : (
                <Send size={14} aria-hidden />
              )}
              <span>{submittingMerge ? 'Mengirim…' : 'Kirim ke WO'}</span>
            </button>
          </div>
        </div>
      )}

      {/* Bilah Navigasi Bawah khusus Mobile / Potret (< md) — modul nonaktif disembunyikan */}
      <nav
        aria-label="Navigasi bawah Portal Pengantin"
        className="fixed inset-x-0 bottom-0 z-30 border-t border-line bg-surface pb-[max(0.35rem,env(safe-area-inset-bottom))] md:hidden"
      >
        <div className={`grid ${MOBILE_NAV_GRID_CLASSES[visibleTabs.length] ?? 'grid-cols-4'}`}>
          {visibleTabs.map((item) => {
            const active = tab === item.id
            const badgeCount =
              item.id === 'tamu' && stagedPayload.length > 0
                ? stagedPayload.length
                : item.id === 'ucapan'
                  ? workspace.wishes.length
                  : item.id === 'galeri'
                    ? workspace.albumPhotos.length
                    : null

            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  if (item.id === 'studio') {
                    setStudioOpen(true)
                  } else {
                    setTab(item.id)
                  }
                }}
                aria-current={active ? 'page' : undefined}
                className={`relative flex min-h-[58px] flex-col items-center justify-center gap-1 px-1 pt-1.5 text-[11px] font-bold transition-[transform,color] duration-150 active:scale-[0.96] ${
                  active ? 'text-primary-text' : 'text-mute'
                }`}
              >
                {active && (
                  <span
                    aria-hidden
                    className="absolute top-0 h-[3px] w-8 rounded-b-full bg-primary-solid"
                  />
                )}
                <span className="relative">
                  <item.Icon size={20} />
                  {badgeCount !== null && badgeCount > 0 && (
                    <span
                      className={`absolute -right-2.5 -top-1.5 inline-flex min-w-[17px] items-center justify-center rounded-full px-1 py-0.5 text-[9.5px] font-bold tabular-nums leading-none ${
                        item.id === 'tamu'
                          ? 'bg-warn-bg text-warn-text ring-1 ring-surface'
                          : 'bg-primary-bg text-primary-text ring-1 ring-surface'
                      }`}
                    >
                      {badgeCount > 99 ? '99+' : badgeCount}
                    </span>
                  )}
                </span>
                <span className="truncate">{item.shortLabel}</span>
              </button>
            )
          })}
        </div>
      </nav>

      {/* Gerbang 1: Konfirmasi sebelum menandai tamu live untuk diajukan hapus */}
      {confirmStageDeleteGuest && (
        <Modal
          title="Ajukan Penghapusan Tamu?"
          onClose={() => setConfirmStageDeleteGuest(null)}
          footer={
            <div className="flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                className="btn-soft"
                onClick={() => setConfirmStageDeleteGuest(null)}
                autoFocus
              >
                Batal
              </button>
              <button
                type="button"
                className="btn-absent"
                onClick={confirmStageDeleteLiveGuest}
              >
                <Trash2 size={16} aria-hidden /> Tandai untuk Dihapus
              </button>
            </div>
          }
        >
          <div className="space-y-3 text-sm leading-relaxed text-ink">
            <p>
              Anda akan menandai{' '}
              <strong className="text-ink">{fullName(confirmStageDeleteGuest)}</strong> (
              {confirmStageDeleteGuest.peopleInvited} orang
              {confirmStageDeleteGuest.category ? ` · ${confirmStageDeleteGuest.category}` : ''})
              untuk dihapus dari daftar tamu.
            </p>
            <p className="rounded-xl border border-line bg-canvas p-3 text-xs leading-relaxed text-mute">
              Tamu ini <strong className="text-ink">belum langsung terhapus</strong>. Anda tetap perlu
              menekan <strong className="text-ink">Kirim Pengajuan Merge ke WO</strong> dan menunggu
              konfirmasi WO agar perubahan diterapkan ke daftar resmi Hari-H.
            </p>
          </div>
        </Modal>
      )}

      {/* Gerbang 2: Konfirmasi final sebelum mengirim pengajuan merge yang berisi penghapusan */}
      {confirmSubmitDeleteOpen && stagedDeleteGuests.length > 0 && (
        <Modal
          title={`Kirim Pengajuan Merge (${stagedDeleteGuests.length} Hapus Tamu)?`}
          onClose={() => !submittingMerge && setConfirmSubmitDeleteOpen(false)}
          dismissOnBackdrop={!submittingMerge}
          footer={
            <div className="flex flex-wrap justify-end gap-2.5">
              <button
                type="button"
                className="btn-soft"
                onClick={() => setConfirmSubmitDeleteOpen(false)}
                disabled={submittingMerge}
                autoFocus
              >
                Batal
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={() => void executeSubmitMerge()}
                disabled={submittingMerge}
              >
                {submittingMerge ? (
                  <Loader2 size={16} className="animate-spin" aria-hidden />
                ) : (
                  <Send size={16} aria-hidden />
                )}
                <span>
                  {submittingMerge ? 'Mengirim…' : `Ya, Kirim Pengajuan (${stagedPayload.length})`}
                </span>
              </button>
            </div>
          }
        >
          <div className="space-y-3 text-sm leading-relaxed text-ink">
            <p>
              Pengajuan ini memuat permintaan <strong className="text-absent-text">penghapusan</strong>{' '}
              untuk {stagedDeleteGuests.length} tamu berikut:
            </p>
            <ul className="max-h-48 space-y-1.5 overflow-y-auto rounded-xl border border-line bg-canvas p-3 text-xs">
              {stagedDeleteGuests.map((g) => (
                <li key={g.id} className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-ink">{fullName(g)}</span>
                  <span className="text-mute tabular-nums">{g.peopleInvited} org</span>
                </li>
              ))}
            </ul>
            <p className="text-xs text-mute">
              WO akan meninjau terlebih dahulu sebelum menghapus tamu tersebut dari daftar resmi acara.
            </p>
          </div>
        </Modal>
      )}

      {/* Modal Ubah PIN mandiri oleh Pengantin */}
      {pinModalOpen && (
        <Modal
          title="Ubah PIN Masuk"
          onClose={() => !pinBusy && setPinModalOpen(false)}
          dismissOnBackdrop={!pinBusy}
        >
          <form onSubmit={handleSaveNewPin} className="space-y-4">
            <p className="text-xs leading-relaxed text-mute">
              Ganti PIN sementara dari Wedding Organizer dengan PIN pribadi 6 digit angka pilihan Anda.
            </p>

            <div>
              <label className="label" htmlFor="couple-self-new-pin">
                PIN Baru (6 digit angka)
              </label>
              <div className="relative">
                <input
                  id="couple-self-new-pin"
                  type={showNewPin ? 'text' : 'password'}
                  inputMode="numeric"
                  maxLength={6}
                  autoComplete="new-password"
                  value={newPin}
                  onChange={(e) => {
                    setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                    if (pinError) setPinError(null)
                  }}
                  placeholder="Contoh: 482915"
                  disabled={pinBusy}
                  required
                  className="field !pr-11 tracking-widest tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => setShowNewPin((v) => !v)}
                  aria-label={showNewPin ? 'Sembunyikan PIN' : 'Tampilkan PIN'}
                  className="absolute right-2 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-xl text-mute hover:bg-subtle hover:text-ink"
                >
                  {showNewPin ? <EyeOff size={16} aria-hidden /> : <Eye size={16} aria-hidden />}
                </button>
              </div>
            </div>

            <div>
              <label className="label" htmlFor="couple-self-confirm-pin">
                Ulangi PIN Baru
              </label>
              <input
                id="couple-self-confirm-pin"
                type={showNewPin ? 'text' : 'password'}
                inputMode="numeric"
                maxLength={6}
                autoComplete="new-password"
                value={confirmNewPin}
                onChange={(e) => {
                  setConfirmNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))
                  if (pinError) setPinError(null)
                }}
                placeholder="Ketik ulang 6 digit PIN baru"
                disabled={pinBusy}
                required
                className="field tracking-widest tabular-nums"
              />
            </div>

            {pinError && (
              <p role="alert" className="rounded-xl bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-text">
                {pinError}
              </p>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                disabled={pinBusy}
                onClick={() => setPinModalOpen(false)}
                className="btn-soft !min-h-[42px] !px-4 text-xs font-bold"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={pinBusy || newPin.length !== 6 || confirmNewPin.length !== 6}
                className="btn-primary !min-h-[42px] !px-4 text-xs font-bold"
              >
                {pinBusy ? <Loader2 size={15} className="animate-spin" aria-hidden /> : <KeyRound size={15} aria-hidden />}
                <span>{pinBusy ? 'Menyimpan…' : 'Simpan PIN Baru'}</span>
              </button>
            </div>
          </form>
        </Modal>
      )}

      {/* Lightbox Galeri Pengunjung */}
      <AlbumLightbox
        open={lightboxIndex !== null}
        photos={workspace.albumPhotos}
        currentIndex={lightboxIndex ?? 0}
        slug={workspace.albumConfig?.slug || portalSlug}
        currentParticipantId={null}
        onChangeIndex={(next) => setLightboxIndex(next)}
        onClose={() => setLightboxIndex(null)}
        onDeletePhoto={async () => false}
      />
    </div>
  )
}
