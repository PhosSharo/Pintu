/**
 * NERO Digital Invitation Studio Workbench — dipakai bersama oleh Panel Admin & Portal Pengantin
 * dalam layar penuh mandiri (`100vw × 100dvh`, tanpa bilah samping Admin maupun header Portal).
 *
 * Arsitektur 3-Zona Katsudoto-Inspired:
 * - Kiri Jauh (Zone A): Rel Ikon Vertikal Ramping (`w-[72px]`) berisi 4 pilar tenang:
 *   `Desain` | `Sampul` | `Konten` | `Susunan`, di bawah tombol kembali `← Atur Tampilan` / `← Kembali`.
 * - Panel Editor (Zone B): Panel fokus (`w-[360px] xl:w-[410px]`) dengan Header atas (atau
 *   breadcrumb `← Kembali · Informasi Mempelai`), area formulir bergulir mandiri, dan
 *   Bilah Aksi Bawah lengket (`Reset` + CTA pil `Simpan Perubahan` / `Ajukan Pembelian`).
 * - Panggung Pratinjau Kanan (Zone C): Bilah URL mengambang (`Salin` & `Buka ↗`), baris
 *   pengalih perangkat & mode terpusat (`Ponsel | Lanskap · Edit | Pratinjau · Layar Penuh`),
 *   dan mockup berskala otomatis GPU `transform: scale(...)` via `ResizeObserver` di atas
 *   kanvas titik arsitektural (Terang & Gelap).
 * - Tablet & Seluler (`< 1024px`): Pengalih atas bersih (`Sunting | Pratinjau`).
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowLeft,
  ArrowUp,
  BookOpen,
  CalendarClock,
  Check,
  ChevronRight,
  Copy,
  Eye,
  ExternalLink,
  FileText,
  Gift,
  GripVertical,
  Heart,
  History,
  Images,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  Monitor,
  Palette,
  Play,
  RefreshCw,
  RotateCcw,
  Smartphone,
  Sparkles,
  Trash2,
  Upload,
  Users,
  X,
} from 'lucide-react'
import type { EventRecord, EventWish, RsvpStatus } from '../../data/types'
import type { PublicRsvpDecision } from '../../data/public-invitation'
import {
  createInvitationRevision,
  fetchEventInvitationEntitlements,
  fetchInvitationRevisions,
  saveInvitationStudio,
} from '../../data/couplePortal'
import { uploadStudioMedia } from '../../lib/mediaStorage'
import { buildGuestInvitationUrl, resolveEventVanitySlug } from '../../lib/invitationUrl'
import { formatDate } from '../../lib/format'
import { accountLabel, useAuth } from '../../lib/session'
import { ThemeToggleButton } from '../../components/ThemeToggle'
import { useToast } from '../../components/ui'
import InvitationRenderer from './InvitationRenderer'
import InvitationPreloader from './InvitationPreloader'
import StudioInspector, { StudioMusicPanel } from './StudioInspector'
import {
  applyInvitationVariant,
  DEFAULT_INVITATION_ENTITLEMENTS,
  DEFAULT_INVITATION_VARIANT_ID,
  FONT_PAIRING_OPTIONS,
  getTemplateMeta,
  hydrateInvitationConfig,
  INVITATION_TEMPLATES,
  normalizeEventDateIso,
  resolvePreloaderConfig,
  resolveSplitInvitationVariants,
  resolveTemplateId,
  SECTION_LABELS,
  serializeInvitationConfig,
  STUDIO_SAMPLE_GUEST,
  STUDIO_SAMPLE_WISHES,
  syncInvitationConfigWithEvent,
  TEMPLATE_SHOWCASE_MEDIA,
  THEME_TIER_LABELS,
  validateInvitationAgainstEntitlements,
  type InvitationEntitlements,
  type InvitationSectionId,
  type InvitationStudioConfig,
  type InvitationTemplateId,
  type InvitationTemplateMeta,
  type StudioEditableTarget,
} from './schema'
import {
  DEFAULT_REVISION_LABEL,
  executeRestoreInvitationRevision,
  extractTemplateFromSnapshot,
  formatRevisionTimestamp,
  hasInvitationConfigChanged,
  PRE_RESTORE_REVISION_LABEL,
  prependRevisionCapped,
  stripRevisionSnapshotMeta,
  type InvitationRevision,
} from './revisions'
import {
  canAccessThemeTier,
  countInvitationAssets,
  resolveEventEntitlements,
} from '../../lib/entitlements'

type RailTab = 'desain' | 'sampul' | 'konten' | 'susunan'
type DesignSubTab = 'template' | 'warna' | 'tipografi'
type ContentGroupId = 'couple' | 'schedule' | 'story' | 'media' | 'gift'
type PreviewViewportMode = 'mobile' | 'desktop'
type CanvasViewMode = 'cover' | 'body'
type MobilePane = 'edit' | 'preview'

const VIRTUAL_DESKTOP_W = 1280
const VIRTUAL_DESKTOP_H = 760
const VIRTUAL_PHONE_W = 404
const VIRTUAL_PHONE_H = 700

const RAIL_ITEMS: readonly {
  id: RailTab
  label: string
  Icon: React.ComponentType<{ size?: number; className?: string }>
}[] = [
  { id: 'desain', label: 'Desain', Icon: Palette },
  { id: 'sampul', label: 'Sampul', Icon: BookOpen },
  { id: 'konten', label: 'Konten', Icon: FileText },
  { id: 'susunan', label: 'Susunan', Icon: Layers },
]

const CONTENT_GROUPS: readonly {
  id: ContentGroupId
  title: string
  subtitle: string
  Icon: React.ComponentType<{ size?: number; className?: string }>
  defaultTarget: StudioEditableTarget
  subTabs?: readonly { id: StudioEditableTarget | 'album-qr'; label: string }[]
}[] = [
  {
    id: 'couple',
    title: 'Informasi Mempelai',
    subtitle: 'Urutan nama, foto profil, gelar & orang tua',
    Icon: Users,
    defaultTarget: 'couple',
  },
  {
    id: 'schedule',
    title: 'Jadwal & Peta',
    subtitle: 'Akad, resepsi, peta lokasi & hitung mundur',
    Icon: CalendarClock,
    defaultTarget: 'schedules',
    subTabs: [
      { id: 'schedules', label: 'Jadwal & Peta' },
      { id: 'countdown', label: 'Hitung Mundur' },
    ],
  },
  {
    id: 'story',
    title: 'Kutipan & Kisah',
    subtitle: 'Ayat pembuka & linimasa perjalanan cinta',
    Icon: Heart,
    defaultTarget: 'quote',
    subTabs: [
      { id: 'quote', label: 'Kutipan' },
      { id: 'story', label: 'Kisah Cinta' },
    ],
  },
  {
    id: 'media',
    title: 'Galeri, Video & Album',
    subtitle: 'Foto prewedding, film pernikahan, album & QR',
    Icon: Images,
    defaultTarget: 'gallery',
    subTabs: [
      { id: 'gallery', label: 'Galeri' },
      { id: 'video', label: 'Video' },
      { id: 'album-qr', label: 'Album & QR' },
    ],
  },
  {
    id: 'gift',
    title: 'Tanda Kasih & Ucapan',
    subtitle: 'Rekening bank, QRIS, kado & buku ucapan',
    Icon: Gift,
    defaultTarget: 'gift',
    subTabs: [
      { id: 'gift', label: 'Tanda Kasih' },
      { id: 'wishes', label: 'Ucapan' },
    ],
  },
]

function targetToContentGroup(target: StudioEditableTarget): {
  group: ContentGroupId
  subTab: StudioEditableTarget | 'album-qr'
} {
  switch (target) {
    case 'couple':
      return { group: 'couple', subTab: 'couple' }
    case 'schedules':
    case 'countdown':
      return { group: 'schedule', subTab: target }
    case 'quote':
    case 'story':
      return { group: 'story', subTab: target }
    case 'gallery':
    case 'video':
      return { group: 'media', subTab: target }
    case 'album':
    case 'qr':
      return { group: 'media', subTab: 'album-qr' }
    case 'gift':
    case 'wishes':
      return { group: 'gift', subTab: target }
    default:
      return { group: 'couple', subTab: 'couple' }
  }
}

/* -------------------- Minimal Phone-Bezel Template Card -------------------- */

function TemplatePhoneCard({
  tpl,
  coupleTitle,
  dateLabel,
  isActive,
  unlocked,
  onSelect,
}: {
  tpl: InvitationTemplateMeta
  coupleTitle: string
  dateLabel: string
  isActive: boolean
  unlocked: boolean
  onSelect: () => void
}) {
  const media = TEMPLATE_SHOWCASE_MEDIA[tpl.id]
  const isRoyal = tpl.id === 'keraton-noir-25d'
  const isPalembang = tpl.id === 'palembang-papercut'
  const cleanTitle = coupleTitle.trim() || 'Adinda & Raka'
  const tierLabel = THEME_TIER_LABELS[tpl.tier]

  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={isActive}
      className={`group relative flex flex-col overflow-hidden rounded-2xl border text-left transition-[border-color,transform] duration-150 active:scale-[0.985] ${
        isActive
          ? 'border-primary-solid bg-surface ring-2 ring-primary-solid/20'
          : 'border-line bg-surface hover:border-[var(--border-hover)]'
      }`}
    >
      {/* Top Status & Tier Pill */}
      <div className="pointer-events-none absolute inset-x-2 top-2 z-20 flex items-center justify-between gap-1">
        {isActive ? (
          <span className="inline-flex items-center gap-1 rounded-full bg-primary-solid px-2 py-0.5 text-[10px] font-bold text-white shadow-soft">
            <Check size={10} aria-hidden />
            <span>Dipilih</span>
          </span>
        ) : (
          <span />
        )}

        {!unlocked ? (
          <span
            className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[9.5px] font-bold shadow-soft ${
              tpl.tier === 'exclusive'
                ? 'border border-amber-400/60 bg-amber-50 text-amber-900 dark:bg-amber-950/90 dark:text-amber-200'
                : 'border border-sky-400/60 bg-sky-50 text-sky-900 dark:bg-sky-950/90 dark:text-sky-200'
            }`}
          >
            <Lock size={9} aria-hidden />
            <span>{tierLabel}</span>
          </span>
        ) : tpl.tier !== 'standard' ? (
          <span className="inline-flex items-center rounded-full border border-line bg-surface/95 px-2 py-0.5 text-[9.5px] font-semibold text-mute shadow-soft">
            {tierLabel}
          </span>
        ) : null}
      </div>

      {/* Mini Phone Bezel Stage */}
      <div className="flex w-full items-center justify-center bg-canvas px-3 pb-3 pt-7">
        <div className="relative aspect-[9/17] w-full max-w-[114px] overflow-hidden rounded-[18px] border-[3.5px] border-[#1A1B1E] bg-[#0B0C0C] shadow-soft">
          {/* Dynamic island notch */}
          <span
            aria-hidden
            className="pointer-events-none absolute left-1/2 top-1.5 z-30 h-[6px] w-[28px] -translate-x-1/2 rounded-full bg-[#111214]"
          />

          {/* Live Art-Directed Cover */}
          <div
            className="relative h-full w-full overflow-hidden"
            style={{ backgroundColor: isPalembang ? '#3A1316' : tpl.swatches.canvas }}
          >
            <img
              src={media.thumbnail}
              alt={tpl.name}
              loading="lazy"
              className="h-full w-full object-cover object-[50%_32%] transition-transform duration-500 [transition-timing-function:var(--ease-out)] group-hover:scale-[1.04]"
            />

            {isPalembang ? (
              <>
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background:
                      'linear-gradient(180deg, rgb(44 13 16 / 0.52) 0%, rgb(44 13 16 / 0.1) 42%, rgb(48 15 18 / 0.9) 86%, #F2EBD9 100%)',
                  }}
                />
                <img
                  src="/templates/palembang-papercut/02-top-arch.webp"
                  alt=""
                  loading="lazy"
                  className="pointer-events-none absolute -left-[4%] -top-1 z-10 w-[108%] max-w-none object-contain"
                />
                <img
                  src="/templates/palembang-papercut/05-bottom-limas.webp"
                  alt=""
                  loading="lazy"
                  className="pointer-events-none absolute -left-[2%] bottom-0 z-10 w-[104%] max-w-none object-contain"
                />
                <div className="absolute inset-x-2 bottom-[22%] z-20 text-center text-[#FAF3E6]">
                  <p
                    className="line-clamp-2 text-[11px] leading-tight"
                    style={{
                      fontFamily: "'Playfair Display', Georgia, serif",
                      fontWeight: 600,
                    }}
                  >
                    {cleanTitle}
                  </p>
                  {dateLabel && (
                    <p className="mt-0.5 truncate text-[7px] tracking-wider text-[#E5C682]">
                      {dateLabel}
                    </p>
                  )}
                </div>
              </>
            ) : (
              <>
                <div
                  aria-hidden
                  className="pointer-events-none absolute inset-0"
                  style={{
                    background: isRoyal
                      ? 'linear-gradient(180deg, rgb(9 11 10 / 0.56) 0%, rgb(9 11 10 / 0.12) 42%, rgb(9 11 10 / 0.94) 100%)'
                      : 'linear-gradient(180deg, rgb(20 18 16 / 0.36) 0%, rgb(20 18 16 / 0.08) 44%, rgb(15 14 12 / 0.88) 100%)',
                  }}
                />
                {isRoyal && (
                  <span
                    aria-hidden
                    className="pointer-events-none absolute inset-1.5 border"
                    style={{ borderColor: 'rgb(216 183 121 / 0.42)' }}
                  />
                )}
                <div
                  className={`absolute inset-x-2 z-20 text-[#F8F5F0] ${
                    isRoyal ? 'top-5 text-center' : 'bottom-2.5 text-left'
                  }`}
                >
                  <p
                    className="text-[6px] font-bold uppercase tracking-[0.2em]"
                    style={{ color: isRoyal ? '#D8B779' : '#E6D6B8' }}
                  >
                    {isRoyal ? 'The Wedding of' : 'Wedding Issue'}
                  </p>
                  <p
                    className="mt-0.5 line-clamp-2 text-[11px] leading-[1.08]"
                    style={{ fontFamily: "'Bodoni Moda', Georgia, serif" }}
                  >
                    {cleanTitle}
                  </p>
                  {dateLabel && (
                    <p className="mt-0.5 truncate text-[6.5px] text-white/75">{dateLabel}</p>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Template Name Footer */}
      <div className="border-t border-line bg-surface px-3 py-2.5">
        <p className="truncate text-xs font-bold text-ink">{tpl.name}</p>
        <p className="mt-0.5 truncate text-[10.5px] text-mute">{tpl.craftTag}</p>
      </div>
    </button>
  )
}

/* ========================= MAIN STUDIO WORKBENCH ========================= */

export interface InvitationStudioEditorProps {
  event: EventRecord
  albumSlug?: string | null
  sampleGuest?: {
    id: string
    title: string | null
    name: string
    peopleInvited: number
    inviteToken: string
    tableName?: string | null
  } | null
  approvedWishes?: EventWish[]
  canEdit?: boolean
  /** Callback kembali ke Admin atau Portal Pengantin saat tombol kiri-atas ditekan. */
  onExit?: () => void
  /** Label tombol kembali di sudut kiri-atas (default: `Atur Tampilan`). */
  exitLabel?: string
  /** Callback opsional saat perubahan berhasil disimpan ke server. */
  onSaved?: (saved: {
    invitationTemplate: InvitationTemplateId
    invitationConfig: EventRecord['invitationConfig']
  }) => void
}

export default function InvitationStudioEditor({
  event,
  albumSlug,
  sampleGuest,
  approvedWishes,
  canEdit = true,
  onExit,
  exitLabel = 'NERO Studio',
  onSaved,
}: InvitationStudioEditorProps) {
  const toast = useToast()
  const { session, claims } = useAuth()
  const actorLabel = useMemo(
    () => (claims.role === 'couple' ? 'Pengantin' : accountLabel(session, 'Admin')),
    [claims.role, session],
  )

  const [entitlements, setEntitlements] = useState<InvitationEntitlements>(
    DEFAULT_INVITATION_ENTITLEMENTS,
  )
  const [entitlementsLoading, setEntitlementsLoading] = useState(true)

  const initialTemplate: InvitationTemplateId = resolveTemplateId(event.invitationTemplate)

  const buildInitialConfig = (tpl: InvitationTemplateId) =>
    hydrateInvitationConfig(event.invitationConfig, {
      eventName: event.name,
      eventDate: event.date,
      welcomeBackdropUrls: event.welcomeBackdropUrls,
      templateId: tpl,
    })

  const [templateId, setTemplateId] = useState<InvitationTemplateId>(initialTemplate)
  const [config, setConfig] = useState<InvitationStudioConfig>(() =>
    buildInitialConfig(initialTemplate),
  )

  const savedBaselineRef = useRef<{
    templateId: InvitationTemplateId
    config: EventRecord['invitationConfig']
  }>({
    templateId: initialTemplate,
    config: serializeInvitationConfig(buildInitialConfig(initialTemplate)),
  })

  const [savedSnapshotKey, setSavedSnapshotKey] = useState<string>(() =>
    JSON.stringify({
      t: initialTemplate,
      c: serializeInvitationConfig(buildInitialConfig(initialTemplate)),
    }),
  )

  // 3-Zone Workbench Navigation State
  const [railTab, setRailTab] = useState<RailTab>('desain')
  const [designSubTab, setDesignSubTab] = useState<DesignSubTab>('template')
  const [contentGroup, setContentGroup] = useState<ContentGroupId | null>(null)
  const [contentSubTab, setContentSubTab] = useState<StudioEditableTarget | 'album-qr'>('couple')
  const [mobilePane, setMobilePane] = useState<MobilePane>('edit')

  // Split Invitation (`Versi Undangan`) active preview variant
  const [activeVariantId, setActiveVariantId] = useState<string>(DEFAULT_INVITATION_VARIANT_ID)

  // Preview & Interactive Stage State — Sampul | Isi Undangan + Mobile | Desktop + Test Loading
  const [canvasView, setCanvasView] = useState<CanvasViewMode>('cover')
  const [previewViewport, setPreviewViewport] = useState<PreviewViewportMode>('mobile')
  const [fullPreviewViewport, setFullPreviewViewport] = useState<'auto' | 'mobile' | 'desktop'>(
    'auto',
  )
  const [guestPreviewKey, setGuestPreviewKey] = useState(0)
  const [fullPreviewKey, setFullPreviewKey] = useState(0)
  const [previewOpened, setPreviewOpened] = useState(false)
  const [preloaderReplayKey, setPreloaderReplayKey] = useState(0)
  const [preloaderTesting, setPreloaderTesting] = useState(false)
  const [previewRsvp, setPreviewRsvp] = useState<{
    status: RsvpStatus
    pax: number | null
    note: string | null
  }>({ status: 'pending', pax: null, note: null })
  const [selectedTarget, setSelectedTarget] = useState<StudioEditableTarget | null>(null)
  const [fullPreviewOpen, setFullPreviewOpen] = useState(false)
  const [copiedUrl, setCopiedUrl] = useState(false)

  // Riwayat Versi (Version History) State
  const [historyOpen, setHistoryOpen] = useState(false)
  const [revisions, setRevisions] = useState<InvitationRevision[]>([])
  const [revisionsLoading, setRevisionsLoading] = useState(false)
  const [revisionsError, setRevisionsError] = useState<string | null>(null)
  const [previewingRevision, setPreviewingRevision] = useState<InvitationRevision | null>(null)
  const [restoringRevisionId, setRestoringRevisionId] = useState<string | null>(null)

  // Drag & Drop State for `Susunan`
  const [draggingSectionId, setDraggingSectionId] = useState<InvitationSectionId | null>(null)
  const [dragOverSectionId, setDragOverSectionId] = useState<InvitationSectionId | null>(null)

  // Save / Reset / Upload State
  const [saving, setSaving] = useState(false)
  const [savedJustNow, setSavedJustNow] = useState(false)
  const [resetArmed, setResetArmed] = useState(false)
  const [assetUploadingKey, setAssetUploadingKey] = useState<string | null>(null)
  const [desktopBackdropUploading, setDesktopBackdropUploading] = useState(false)

  // Auto-Scale ResizeObserver for Right Stage
  const stageBoxRef = useRef<HTMLDivElement>(null)
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })
  const [stageNode, setStageNode] = useState<HTMLDivElement | null>(null)
  const attachStageBox = useCallback((node: HTMLDivElement | null) => {
    stageBoxRef.current = node
    setStageNode(node)
  }, [])

  const desktopBackdropInputRef = useRef<HTMLInputElement>(null)
  const phoneViewportRef = useRef<HTMLDivElement>(null)
  const fullPreviewScrollRef = useRef<HTMLDivElement>(null)
  const resetTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  const prevEventRef = useRef({
    id: event.id,
    name: event.name,
    date: event.date,
  })
  const dirtyRef = useRef(false)

  useEffect(() => () => clearTimeout(resetTimerRef.current), [])

  // ResizeObserver untuk penskalaan otomatis GPU Ponsel & Lanskap tanpa terpotong
  useEffect(() => {
    const node = stageNode
    if (!node || typeof ResizeObserver === 'undefined') return
    const update = () => {
      const rect = node.getBoundingClientRect()
      if (rect.width <= 0 || rect.height <= 0) return
      setStageSize((prev) =>
        Math.abs(prev.width - rect.width) < 1 && Math.abs(prev.height - rect.height) < 1
          ? prev
          : { width: rect.width, height: rect.height },
      )
    }
    update()
    const observer = new ResizeObserver(update)
    observer.observe(node)
    return () => observer.disconnect()
  }, [stageNode, previewViewport, mobilePane])

  // Sinkronkan penuh ketika berpindah acara, ATAU sinkronkan cerdas saat Admin mengubah nama/tanggal acara aktif
  useEffect(() => {
    const prev = prevEventRef.current
    const switchedEvent = prev.id !== event.id
    const identityChanged = prev.name !== event.name || prev.date !== event.date

    if (switchedEvent) {
      const nextTpl: InvitationTemplateId = resolveTemplateId(event.invitationTemplate)
      const hydrated = hydrateInvitationConfig(event.invitationConfig, {
        eventName: event.name,
        eventDate: event.date,
        welcomeBackdropUrls: event.welcomeBackdropUrls,
        templateId: nextTpl,
      })
      setTemplateId(nextTpl)
      setConfig(hydrated)
      const serializedHydrated = serializeInvitationConfig(hydrated)
      savedBaselineRef.current = { templateId: nextTpl, config: serializedHydrated }
      setSavedSnapshotKey(JSON.stringify({ t: nextTpl, c: serializedHydrated }))
      setSavedJustNow(false)
      setResetArmed(false)
      setActiveVariantId(DEFAULT_INVITATION_VARIANT_ID)
      setPreviewingRevision(null)
      setRevisions([])
      setRevisionsError(null)
      setHistoryOpen(false)
      setPreloaderTesting(false)
      prevEventRef.current = { id: event.id, name: event.name, date: event.date }
      return
    }

    if (identityChanged) {
      setConfig((curr) => {
        const syncedRaw = syncInvitationConfigWithEvent(serializeInvitationConfig(curr), {
          prevEventName: prev.name,
          prevEventDate: prev.date,
          nextEventName: event.name,
          nextEventDate: event.date,
          welcomeBackdropUrls: event.welcomeBackdropUrls,
          templateId,
        })
        const nextHydrated = hydrateInvitationConfig(syncedRaw, {
          eventName: event.name,
          eventDate: event.date,
          welcomeBackdropUrls: event.welcomeBackdropUrls,
          templateId,
        })
        if (!dirtyRef.current) {
          const serializedNext = serializeInvitationConfig(nextHydrated)
          savedBaselineRef.current = { templateId, config: serializedNext }
          setSavedSnapshotKey(JSON.stringify({ t: templateId, c: serializedNext }))
        }
        return nextHydrated
      })
      prevEventRef.current = { id: event.id, name: event.name, date: event.date }
    }
  }, [
    event.id,
    event.name,
    event.date,
    event.invitationTemplate,
    event.invitationConfig,
    event.welcomeBackdropUrls,
    templateId,
  ])

  // Muat hak akses tema & kapasitas media dari server
  useEffect(() => {
    let alive = true
    setEntitlementsLoading(true)
    void fetchEventInvitationEntitlements(event.id).then((entRes) => {
      if (!alive) return
      setEntitlementsLoading(false)
      if (entRes.ok) setEntitlements(entRes.data)
    })
    return () => {
      alive = false
    }
  }, [event.id, event.allowedInvitationTemplates])

  const loadRevisions = useCallback(async () => {
    setRevisionsLoading(true)
    setRevisionsError(null)
    const res = await fetchInvitationRevisions(event.id)
    setRevisionsLoading(false)
    if (!res.ok) {
      setRevisionsError(res.message)
      return
    }
    setRevisions(res.data)
  }, [event.id])

  useEffect(() => {
    if (!historyOpen) return
    void loadRevisions()
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !restoringRevisionId) setHistoryOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [historyOpen, loadRevisions, restoringRevisionId])

  const currentSerialized = useMemo(() => serializeInvitationConfig(config), [config])
  const currentSnapshotKey = useMemo(
    () => JSON.stringify({ t: templateId, c: currentSerialized }),
    [templateId, currentSerialized],
  )
  const dirty = currentSnapshotKey !== savedSnapshotKey
  dirtyRef.current = dirty

  const eventEntitlements = useMemo(
    () =>
      resolveEventEntitlements({
        packagePreset: event.packagePreset,
        entitlements: event.entitlements,
      }),
    [event.packagePreset, event.entitlements],
  )

  const currentAssetCount = useMemo(() => countInvitationAssets(config), [config])
  const maxAssets = eventEntitlements.max_assets
  const assetLimitReached = maxAssets !== null && currentAssetCount >= maxAssets
  const assetCounterLabel =
    maxAssets === null
      ? `${currentAssetCount} Aset · Unlimited`
      : `${currentAssetCount} / ${maxAssets} Aset`

  const effectiveStudioEntitlements: InvitationEntitlements = useMemo(
    () => ({
      ...entitlements,
      allowedTemplates: INVITATION_TEMPLATES.filter((t) =>
        canAccessThemeTier(eventEntitlements.theme_tier, t.tier),
      ).map((t) => t.id),
      maxInvitationPhotos: maxAssets ?? 9999,
      // Fitur Video & Musik Kustom SELALU terbuka di semua tier selama `invitation: true`
      videoMode: eventEntitlements.invitation ? 'embed_and_upload' : 'none',
    }),
    [entitlements, eventEntitlements.invitation, eventEntitlements.theme_tier, maxAssets],
  )

  const validation = useMemo(
    () =>
      validateInvitationAgainstEntitlements({
        templateId,
        config,
        entitlements: effectiveStudioEntitlements,
        eventEntitlements,
      }),
    [templateId, config, effectiveStudioEntitlements, eventEntitlements],
  )

  const activeTemplateMeta = getTemplateMeta(templateId)
  const isCurrentTemplateLocked = !canAccessThemeTier(
    eventEntitlements.theme_tier,
    activeTemplateMeta.tier,
  )
  const activeTemplateRequiredTierLabel = THEME_TIER_LABELS[activeTemplateMeta.tier]
  const lockedTemplateUpgradePrompt = `Tema ini tersedia di paket ${activeTemplateRequiredTierLabel} — hubungi admin NERO untuk upgrade.`

  const previewedHistoryData = useMemo(() => {
    if (!previewingRevision) return null
    const revTpl = extractTemplateFromSnapshot(
      previewingRevision.configSnapshot,
      previewingRevision.templateId ?? templateId,
    )
    const revCfg = hydrateInvitationConfig(
      stripRevisionSnapshotMeta(previewingRevision.configSnapshot),
      {
        eventName: event.name,
        eventDate: event.date,
        welcomeBackdropUrls: event.welcomeBackdropUrls,
        templateId: revTpl,
      },
    )
    return { templateId: revTpl, config: revCfg }
  }, [previewingRevision, templateId, event.name, event.date, event.welcomeBackdropUrls])

  const activeCanvasTemplateId = previewedHistoryData?.templateId ?? templateId
  const activeDisplayConfig = previewedHistoryData?.config ?? config

  const splitVariants = useMemo(
    () => resolveSplitInvitationVariants(activeDisplayConfig),
    [activeDisplayConfig],
  )
  const activeVariantMeta = useMemo(
    () => splitVariants.find((v) => v.id === activeVariantId) ?? splitVariants[0],
    [splitVariants, activeVariantId],
  )

  useEffect(() => {
    if (!splitVariants.some((v) => v.id === activeVariantId)) {
      setActiveVariantId(DEFAULT_INVITATION_VARIANT_ID)
    }
  }, [splitVariants, activeVariantId])

  const effectivePreviewConfig = useMemo(
    () => applyInvitationVariant(activeDisplayConfig, { variantId: activeVariantMeta.id }),
    [activeDisplayConfig, activeVariantMeta.id],
  )

  const effectiveCanvasView: CanvasViewMode =
    canvasView === 'body' || previewOpened ? 'body' : 'cover'
  const canvasEditMode = !previewingRevision && canvasView === 'body'

  const previewGuest = useMemo(() => {
    const base = sampleGuest
      ? {
          id: sampleGuest.id,
          title: sampleGuest.title,
          name: sampleGuest.name,
          peopleInvited: sampleGuest.peopleInvited,
          inviteToken: sampleGuest.inviteToken,
          tableName: sampleGuest.tableName ?? null,
        }
      : {
          id: STUDIO_SAMPLE_GUEST.id,
          title: STUDIO_SAMPLE_GUEST.title,
          name: STUDIO_SAMPLE_GUEST.name,
          peopleInvited: STUDIO_SAMPLE_GUEST.peopleInvited,
          inviteToken: STUDIO_SAMPLE_GUEST.inviteToken,
          tableName: STUDIO_SAMPLE_GUEST.tableName,
        }
    return {
      ...base,
      name: activeVariantMeta.sampleGuestName ?? base.name,
      tableName: activeVariantMeta.sampleTableName ?? base.tableName,
      sessionScope: activeVariantMeta.sessionScope,
      rsvpStatus: previewRsvp.status,
      rsvpPax: previewRsvp.pax,
      rsvpNote: previewRsvp.note,
      rsvpAt: null,
    }
  }, [sampleGuest, previewRsvp, activeVariantMeta])

  const handlePreviewRsvp = useCallback(
    async (input: { status: PublicRsvpDecision; pax?: number | null; note?: string | null }) => {
      setPreviewRsvp({
        status: input.status,
        pax: input.status === 'attending' ? Math.max(1, input.pax ?? 1) : null,
        note: input.status === 'declined' ? (input.note?.trim() || null) : null,
      })
      toast(
        input.status === 'declined'
          ? 'Simulasi pemberitahuan berhalangan ditampilkan di pratinjau'
          : 'Simulasi konfirmasi hadir ditampilkan di pratinjau',
      )
      return { ok: true as const }
    },
    [toast],
  )

  const [previewExtraWishes, setPreviewExtraWishes] = useState<EventWish[]>([])
  const previewWishes = useMemo(
    () => [
      ...previewExtraWishes,
      ...(approvedWishes && approvedWishes.length > 0 ? approvedWishes : STUDIO_SAMPLE_WISHES),
    ],
    [approvedWishes, previewExtraWishes],
  )

  const handlePreviewWish = useCallback(
    async (input: { authorName: string; message: string }) => {
      const nextWish: EventWish = {
        id: `preview-wish-${Date.now()}`,
        eventId: event.id,
        guestId: null,
        authorName: input.authorName,
        message: input.message,
        moderationStatus: 'approved',
        moderatedAt: null,
        coupleReply: null,
        coupleRepliedAt: null,
        createdAt: new Date().toISOString(),
      }
      setPreviewExtraWishes((prev) => [nextWish, ...prev])
      toast('Simulasi ucapan ditampilkan di pratinjau')
      return { ok: true as const }
    },
    [event.id, toast],
  )

  const albumHref =
    eventEntitlements.album && albumSlug ? `/a/${encodeURIComponent(albumSlug)}` : null

  const eventVanitySlug = useMemo(() => resolveEventVanitySlug(event), [event])
  const liveInviteUrl = useMemo(() => {
    if (!sampleGuest?.inviteToken) return null
    return buildGuestInvitationUrl({
      token: sampleGuest.inviteToken,
      eventSlug: eventVanitySlug,
      guestName: sampleGuest.name,
    })
  }, [sampleGuest?.inviteToken, sampleGuest?.name, eventVanitySlug])

  const displayInviteUrl = useMemo(() => {
    if (liveInviteUrl) return liveInviteUrl
    return buildGuestInvitationUrl({
      token: previewGuest.inviteToken,
      eventSlug: eventVanitySlug,
      guestName: previewGuest.name,
    })
  }, [liveInviteUrl, previewGuest.inviteToken, previewGuest.name, eventVanitySlug])

  const desktopAddressBarLabel = useMemo(
    () => displayInviteUrl.replace(/^https?:\/\//i, ''),
    [displayInviteUrl],
  )

  const liveEventDateIso = normalizeEventDateIso(event.date)
  const liveEventDateBadge = liveEventDateIso ? formatDate(liveEventDateIso) : null

  const updateConfig = (updater: (prev: InvitationStudioConfig) => InvitationStudioConfig) => {
    if (previewingRevision) setPreviewingRevision(null)
    setSavedJustNow(false)
    setConfig(updater)
  }

  const switchToCoverView = useCallback(() => {
    setCanvasView('cover')
    setPreviewOpened(false)
    setGuestPreviewKey((k) => k + 1)
    if (phoneViewportRef.current) {
      phoneViewportRef.current.scrollTop = 0
    }
  }, [])

  const switchToBodyView = useCallback(() => {
    setPreloaderTesting(false)
    setCanvasView('body')
    setPreviewOpened(true)
  }, [])

  const handleTestPreloader = useCallback(() => {
    const preloader = resolvePreloaderConfig(effectivePreviewConfig.preloader)
    if (preloader.style === 'off') {
      toast('Layar Loading sedang nonaktif — pilih gaya di tab Sampul untuk mengujinya')
      setRailTab('sampul')
      return
    }
    setCanvasView('cover')
    setPreviewOpened(false)
    setGuestPreviewKey((k) => k + 1)
    if (phoneViewportRef.current) {
      phoneViewportRef.current.scrollTop = 0
    }
    setPreloaderReplayKey((k) => k + 1)
    setPreloaderTesting(true)
    setMobilePane('preview')
  }, [effectivePreviewConfig.preloader, toast])

  const handleSelectTemplate = (nextId: InvitationTemplateId) => {
    if (previewingRevision) setPreviewingRevision(null)
    const nextMeta = getTemplateMeta(nextId)
    setTemplateId(nextId)
    setSavedJustNow(false)
    const prevMeta = getTemplateMeta(templateId)
    if (
      config.style.accentColor.toLowerCase() === prevMeta.defaultAccent.toLowerCase() ||
      prevMeta.accentPresets.some(
        (p) => p.hex.toLowerCase() === config.style.accentColor.toLowerCase(),
      )
    ) {
      setConfig((prev) => ({
        ...prev,
        style: { ...prev.style, accentColor: nextMeta.defaultAccent },
      }))
    }
    // Selalu putar ulang pratinjau animasi pembuka ketika tema diklik
    switchToCoverView()
  }

  const handleMoveSection = (id: InvitationSectionId, dir: -1 | 1) => {
    updateConfig((prev) => {
      const idx = prev.sections.findIndex((s) => s.id === id)
      const targetIdx = idx + dir
      if (idx < 0 || targetIdx < 0 || targetIdx >= prev.sections.length) return prev
      const next = prev.sections.slice()
      const [moved] = next.splice(idx, 1)
      next.splice(targetIdx, 0, moved)
      return { ...prev, sections: next }
    })
  }

  const handleReorderSectionTo = (fromId: InvitationSectionId, toId: InvitationSectionId) => {
    if (fromId === toId) return
    updateConfig((prev) => {
      const fromIdx = prev.sections.findIndex((s) => s.id === fromId)
      const toIdx = prev.sections.findIndex((s) => s.id === toId)
      if (fromIdx < 0 || toIdx < 0) return prev
      const next = prev.sections.slice()
      const [moved] = next.splice(fromIdx, 1)
      next.splice(toIdx, 0, moved)
      return { ...prev, sections: next }
    })
  }

  const handleToggleSection = (id: InvitationSectionId) => {
    updateConfig((prev) => ({
      ...prev,
      sections: prev.sections.map((s) => (s.id === id ? { ...s, visible: !s.visible } : s)),
    }))
  }

  const handleCanvasSelectTarget = (target: StudioEditableTarget) => {
    setSelectedTarget(target)
    if (target === 'cover') {
      setRailTab('sampul')
      setMobilePane('edit')
      return
    }
    if (target === 'music') {
      setRailTab('desain')
      setDesignSubTab('tipografi')
      setMobilePane('edit')
      return
    }
    const mapped = targetToContentGroup(target)
    setRailTab('konten')
    setContentGroup(mapped.group)
    setContentSubTab(mapped.subTab)
    setMobilePane('edit')
  }

  const handleCopyInviteUrl = async () => {
    try {
      await navigator.clipboard.writeText(displayInviteUrl)
      setCopiedUrl(true)
      toast('Tautan undangan disalin')
      window.setTimeout(() => setCopiedUrl(false), 2000)
    } catch {
      toast('Gagal menyalin tautan undangan')
    }
  }

  const handleSave = async () => {
    if (!canEdit || saving) return
    if (!validation.ok) {
      toast(validation.message)
      return
    }
    const configChanged = hasInvitationConfigChanged(savedBaselineRef.current, {
      templateId,
      config: currentSerialized,
    })
    setSaving(true)
    const res = await saveInvitationStudio({
      eventId: event.id,
      invitationTemplate: templateId,
      invitationConfig: currentSerialized,
    })
    setSaving(false)
    if (!res.ok) {
      toast(res.message)
      return
    }
    const savedKey = JSON.stringify({
      t: res.data.invitationTemplate,
      c: res.data.invitationConfig,
    })
    savedBaselineRef.current = {
      templateId: res.data.invitationTemplate,
      config: res.data.invitationConfig,
    }
    setSavedSnapshotKey(savedKey)
    setSavedJustNow(true)
    setPreviewingRevision(null)
    onSaved?.({
      invitationTemplate: res.data.invitationTemplate,
      invitationConfig: res.data.invitationConfig,
    })
    toast('Perubahan undangan disimpan & diterbitkan')

    // Auto-snapshot ke `invitation_revisions` hanya bila konfigurasi benar-benar berubah
    if (configChanged) {
      void createInvitationRevision({
        eventId: event.id,
        templateId: res.data.invitationTemplate,
        config: res.data.invitationConfig,
        label: DEFAULT_REVISION_LABEL,
        createdBy: actorLabel,
      }).then((revRes) => {
        if (revRes.ok) {
          setRevisions((prev) => prependRevisionCapped(prev, revRes.data))
        }
      })
    }
  }

  const handleRestoreRevision = async (rev: InvitationRevision) => {
    if (!canEdit || restoringRevisionId) return
    setRestoringRevisionId(rev.id)
    const res = await executeRestoreInvitationRevision({
      eventId: event.id,
      currentLiveTemplateId: savedBaselineRef.current.templateId,
      currentLiveConfig: savedBaselineRef.current.config,
      targetRevision: rev,
      allowedTemplates: effectiveStudioEntitlements.allowedTemplates,
      createdBy: actorLabel,
      createSnapshot: createInvitationRevision,
      saveLive: saveInvitationStudio,
    })
    setRestoringRevisionId(null)

    if (!res.ok) {
      toast(res.message)
      return
    }

    const hydratedRestored = hydrateInvitationConfig(res.restoredConfig, {
      eventName: event.name,
      eventDate: event.date,
      welcomeBackdropUrls: event.welcomeBackdropUrls,
      templateId: res.restoredTemplateId,
    })
    const serializedRestored = serializeInvitationConfig(hydratedRestored)

    setTemplateId(res.restoredTemplateId)
    setConfig(hydratedRestored)
    savedBaselineRef.current = {
      templateId: res.restoredTemplateId,
      config: serializedRestored,
    }
    setSavedSnapshotKey(
      JSON.stringify({ t: res.restoredTemplateId, c: serializedRestored }),
    )
    setSavedJustNow(true)
    setPreviewingRevision(null)
    setHistoryOpen(false)
    if (res.preRestoreRevision) {
      setRevisions((prev) => prependRevisionCapped(prev, res.preRestoreRevision!))
    }
    onSaved?.({
      invitationTemplate: res.restoredTemplateId,
      invitationConfig: res.restoredConfig,
    })
    toast('Versi undangan berhasil dipulihkan & diterbitkan')
  }

  const handleResetDefaults = () => {
    if (!resetArmed) {
      setResetArmed(true)
      clearTimeout(resetTimerRef.current)
      resetTimerRef.current = setTimeout(() => setResetArmed(false), 5000)
      return
    }
    clearTimeout(resetTimerRef.current)
    setResetArmed(false)
    const allowedFallback = canAccessThemeTier(
      eventEntitlements.theme_tier,
      getTemplateMeta(templateId).tier,
    )
      ? templateId
      : effectiveStudioEntitlements.allowedTemplates[0] ?? 'ivory-editorial'
    const fresh = hydrateInvitationConfig(
      {},
      {
        eventName: event.name,
        eventDate: event.date,
        welcomeBackdropUrls: event.welcomeBackdropUrls,
        templateId: allowedFallback,
      },
    )
    setTemplateId(allowedFallback)
    setConfig(fresh)
    setSavedJustNow(false)
    toast('Kanvas dikembalikan ke setelan bawaan (klik Simpan Perubahan untuk menerbitkan)')
  }

  const handleUploadDesktopBackdrop = async (file?: File) => {
    if (!file || desktopBackdropUploading || !canEdit) return
    if (!config.desktopBackdropUrl && assetLimitReached) {
      toast(`Batas aset undangan (${maxAssets} aset) sudah penuh. Hapus media lain atau upgrade paket.`)
      return
    }
    setDesktopBackdropUploading(true)
    try {
      const uploaded = await uploadStudioMedia({
        eventId: event.id,
        purpose: 'invitation_cover',
        file,
      })
      updateConfig((p) => ({ ...p, desktopBackdropUrl: uploaded.publicUrl }))
      toast('Foto latar desktop/lanskap berhasil diunggah')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengunggah foto latar desktop.')
    } finally {
      setDesktopBackdropUploading(false)
      if (desktopBackdropInputRef.current) desktopBackdropInputRef.current.value = ''
    }
  }

  const handleUploadCustomAsset = async (
    key: keyof InvitationStudioConfig['customAssets'],
    file?: File,
  ) => {
    if (!file || assetUploadingKey || !canEdit) return
    if (!config.customAssets[key] && assetLimitReached) {
      toast(`Batas aset undangan (${maxAssets} aset) sudah penuh. Hapus media lain atau upgrade paket.`)
      return
    }
    setAssetUploadingKey(key)
    try {
      const uploaded = await uploadStudioMedia({
        eventId: event.id,
        purpose: 'invitation_asset',
        file,
      })
      updateConfig((p) => ({
        ...p,
        customAssets: { ...p.customAssets, [key]: uploaded.publicUrl },
      }))
      toast('Aset lapisan 2.5D berhasil diunggah')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengunggah aset lapisan.')
    } finally {
      setAssetUploadingKey(null)
    }
  }

  const canPublish = canEdit && validation.ok && dirty && !saving

  // Hitung faktor skala GPU untuk Lanskap (1280×760) & Ponsel (404×700)
  const landscapeScale = useMemo(() => {
    if (stageSize.width <= 0 || stageSize.height <= 0) return 0.56
    const availW = Math.max(220, stageSize.width - 36)
    const availH = Math.max(200, stageSize.height - 28)
    return Math.max(0.24, Math.min(1, availW / VIRTUAL_DESKTOP_W, availH / VIRTUAL_DESKTOP_H))
  }, [stageSize.width, stageSize.height])

  const phoneScale = useMemo(() => {
    if (stageSize.width <= 0 || stageSize.height <= 0) return 0.9
    const availW = Math.max(220, stageSize.width - 28)
    const availH = Math.max(280, stageSize.height - 24)
    const raw = Math.min(1, availW / VIRTUAL_PHONE_W, availH / VIRTUAL_PHONE_H)
    return raw >= 0.985 ? 1 : Math.max(0.5, raw)
  }, [stageSize.width, stageSize.height])

  const activeContentGroupMeta = useMemo(
    () => (contentGroup ? CONTENT_GROUPS.find((g) => g.id === contentGroup) ?? null : null),
    [contentGroup],
  )

  const panelHeaderTitle = useMemo(() => {
    if (railTab === 'desain') return 'Desain'
    if (railTab === 'sampul') return 'Sampul'
    if (railTab === 'susunan') return 'Susunan'
    return activeContentGroupMeta ? activeContentGroupMeta.title : 'Konten'
  }, [railTab, activeContentGroupMeta])

  const handleSelectRailTab = (next: RailTab) => {
    setRailTab(next)
    if (next === 'konten') {
      setContentGroup(null)
    }
    if (next === 'sampul' && effectiveCanvasView === 'body') {
      switchToCoverView()
    }
  }

  return (
    <section
      aria-label="NERO Studio"
      className="flex h-dvh w-full min-h-0 flex-col overflow-hidden bg-canvas text-ink"
    >
      {/* ==================== MOBILE / TABLET (< 1024px) TOP SWITCHER BAR ==================== */}
      <header className="flex h-14 shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3 lg:hidden">
        <button
          type="button"
          onClick={onExit}
          disabled={!onExit}
          aria-label={exitLabel && exitLabel !== 'NERO Studio' ? `Kembali (${exitLabel})` : 'Kembali'}
          className="inline-flex min-h-[40px] min-w-0 items-center gap-2 rounded-xl px-2 text-left text-ink transition-colors hover:bg-subtle active:scale-[0.98] disabled:opacity-50"
        >
          <ArrowLeft size={17} className="shrink-0" aria-hidden />
          <span className="truncate font-display text-base font-semibold">NERO Studio</span>
        </button>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={() => setHistoryOpen(true)}
            aria-label="Riwayat Versi"
            title="Riwayat Versi"
            className={`inline-flex h-9 w-9 items-center justify-center rounded-xl border transition-[background-color,color,transform] duration-150 active:scale-[0.96] ${
              previewingRevision
                ? 'border-warn-text/45 bg-warn-bg text-warn-text'
                : 'border-line bg-canvas text-ink hover:bg-subtle'
            }`}
          >
            <History size={16} aria-hidden />
          </button>
          <div
            role="tablist"
            aria-label="Mode layar studio"
            className="inline-flex rounded-xl border border-line bg-subtle p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mobilePane === 'edit'}
              onClick={() => setMobilePane('edit')}
              className={`min-h-[34px] rounded-[9px] px-3 text-xs font-bold transition-[background-color,color] duration-150 ${
                mobilePane === 'edit' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute'
              }`}
            >
              Sunting
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mobilePane === 'preview'}
              onClick={() => {
                setMobilePane('preview')
              }}
              className={`min-h-[34px] rounded-[9px] px-3 text-xs font-bold transition-[background-color,color] duration-150 ${
                mobilePane === 'preview' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute'
              }`}
            >
              Pratinjau
            </button>
          </div>
          <ThemeToggleButton variant="icon" />
        </div>
      </header>

      {/* ==================== 3-ZONE KATSUDOTO-INSPIRED WORKBENCH ==================== */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* LEFT WORKBENCH (Desktop: Rail 72px + Editor Panel 360/410px; Mobile: full-width when Sunting) */}
        <div
          className={`h-full min-h-0 flex-col border-line bg-surface lg:shrink-0 lg:border-r ${
            mobilePane === 'edit' ? 'flex w-full lg:w-auto' : 'hidden lg:flex'
          }`}
        >
          {/* Desktop Top-Left Exit Header (`← NERO Studio` + `Riwayat Versi`) */}
          <div className="hidden h-14 shrink-0 items-center justify-between gap-2 border-b border-line px-3.5 lg:flex">
            <button
              type="button"
              onClick={onExit}
              disabled={!onExit}
              title={exitLabel && exitLabel !== 'NERO Studio' ? `Kembali ke ${exitLabel}` : 'Kembali'}
              className="inline-flex min-h-[40px] min-w-0 items-center gap-2.5 rounded-xl px-1.5 text-left text-ink transition-[background-color,transform] duration-150 hover:bg-subtle active:scale-[0.98] disabled:cursor-default disabled:hover:bg-transparent"
            >
              <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl border border-line bg-canvas text-ink">
                <ArrowLeft size={15} aria-hidden />
              </span>
              <span className="truncate font-display text-[17px] font-semibold leading-tight">
                NERO Studio
              </span>
            </button>

            <div className="flex shrink-0 items-center gap-1.5">
              <button
                type="button"
                onClick={() => setHistoryOpen(true)}
                className={`inline-flex h-8 items-center gap-1.5 rounded-xl border px-2.5 text-[11px] font-bold transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] ${
                  previewingRevision
                    ? 'border-warn-text/45 bg-warn-bg text-warn-text'
                    : 'border-line bg-canvas text-ink hover:bg-subtle'
                }`}
              >
                <History size={13} aria-hidden />
                <span>Riwayat Versi</span>
              </button>
              <ThemeToggleButton variant="icon" />
            </div>
          </div>

          {/* Mobile Compact Horizontal 4-Tab Bar (< sm) */}
          <nav
            aria-label="Navigasi studio"
            className="grid shrink-0 grid-cols-4 gap-1 border-b border-line bg-canvas/60 px-2.5 py-2 sm:hidden"
          >
            {RAIL_ITEMS.map(({ id, label, Icon }) => {
              const active = railTab === id
              return (
                <button
                  key={id}
                  type="button"
                  onClick={() => handleSelectRailTab(id)}
                  aria-current={active ? 'page' : undefined}
                  className={`flex min-h-[42px] flex-col items-center justify-center gap-0.5 rounded-xl px-1 text-[11px] font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                    active ? 'bg-primary-bg text-primary-text' : 'text-mute hover:text-ink'
                  }`}
                >
                  <Icon size={16} />
                  <span>{label}</span>
                </button>
              )
            })}
          </nav>

          {/* Inner Split: A. Slim Vertical Icon Rail (72px) + B. Clean Editor Panel (360/410px) */}
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {/* A. FAR-LEFT SLIM VERTICAL ICON RAIL */}
            <aside
              aria-label="Pilar Studio"
              className="hidden w-[72px] shrink-0 flex-col items-center gap-2 border-r border-line bg-canvas/55 py-3 sm:flex"
            >
              {RAIL_ITEMS.map(({ id, label, Icon }) => {
                const active = railTab === id
                return (
                  <button
                    key={id}
                    type="button"
                    onClick={() => handleSelectRailTab(id)}
                    aria-current={active ? 'page' : undefined}
                    className={`relative flex w-[58px] flex-col items-center justify-center gap-1 rounded-xl py-2.5 text-[11px] font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.96] ${
                      active
                        ? 'bg-primary-bg text-primary-text shadow-soft'
                        : 'text-mute hover:bg-subtle hover:text-ink'
                    }`}
                  >
                    {active && (
                      <span
                        aria-hidden
                        className="absolute inset-y-2 left-0 w-[3px] rounded-r-full bg-primary-solid"
                      />
                    )}
                    <Icon size={19} />
                    <span className="leading-none">{label}</span>
                  </button>
                )
              })}
            </aside>

            {/* B. ADJACENT CLEAN EDITOR PANEL */}
            <div className="flex h-full min-h-0 min-w-0 flex-1 flex-col bg-surface lg:w-[360px] lg:flex-none xl:w-[410px]">
              {/* Top-of-Panel `Versi Undangan` Switcher (Split Invitation) */}
              <div className="shrink-0 border-b border-line bg-canvas/70 px-4 py-2.5">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[10.5px] font-bold uppercase tracking-[0.14em] text-mute">
                    Versi Undangan
                  </span>
                  {!activeVariantMeta.isDefault ? (
                    <span className="truncate rounded-full bg-primary-bg px-2 py-0.5 text-[10px] font-bold text-primary-text">
                      {activeVariantMeta.label}
                    </span>
                  ) : !entitlementsLoading ? (
                    <span
                      className={`rounded-full px-2 py-0.5 text-[10px] font-semibold tabular-nums ${
                        assetLimitReached ? 'bg-warn-bg text-warn-text' : 'bg-subtle text-mute'
                      }`}
                    >
                      {assetCounterLabel}
                    </span>
                  ) : null}
                </div>

                <div
                  role="tablist"
                  aria-label="Versi Undangan (Split Invitation)"
                  className="mt-2 flex flex-wrap gap-1.5"
                >
                  {splitVariants.map((variant) => {
                    const active = activeVariantMeta.id === variant.id
                    return (
                      <button
                        key={variant.id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setActiveVariantId(variant.id)}
                        className={`inline-flex min-h-[30px] items-center rounded-full border px-2.5 text-[11px] font-bold transition-[background-color,border-color,color,transform] duration-150 active:scale-[0.97] ${
                          active
                            ? 'border-primary-solid bg-primary-solid text-white shadow-soft'
                            : 'border-line bg-surface text-mute hover:border-[var(--border-hover)] hover:text-ink'
                        }`}
                      >
                        {variant.label}
                      </button>
                    )
                  })}
                </div>

                {!activeVariantMeta.isDefault && (
                  <p className="mt-1.5 text-[10.5px] leading-snug text-mute">
                    {activeVariantMeta.description}
                  </p>
                )}
              </div>

              {/* Panel Top Header */}
              <div className="shrink-0 border-b border-line px-5 py-3">
                <div className="flex items-center justify-between gap-2">
                  {railTab === 'konten' && activeContentGroupMeta ? (
                    <button
                      type="button"
                      onClick={() => setContentGroup(null)}
                      className="inline-flex min-h-[32px] min-w-0 items-center gap-1.5 rounded-lg pr-2 text-left text-sm font-bold text-ink transition-colors hover:text-primary-text"
                    >
                      <ArrowLeft size={15} className="shrink-0 text-mute" aria-hidden />
                      <span className="shrink-0 text-mute">Kembali</span>
                      <span className="text-mute" aria-hidden>
                        ·
                      </span>
                      <span className="truncate text-ink">{activeContentGroupMeta.title}</span>
                    </button>
                  ) : (
                    <div className="flex min-w-0 items-center gap-2">
                      <h2 className="truncate font-display text-[17px] font-semibold text-ink">
                        {panelHeaderTitle}
                      </h2>
                      {railTab === 'sampul' && liveEventDateBadge && (
                        <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary-bg/75 px-2 py-0.5 text-[10px] font-semibold text-primary-text">
                          <span className="h-1.5 w-1.5 rounded-full bg-primary-solid" aria-hidden />
                          <span>Sinkron</span>
                        </span>
                      )}
                    </div>
                  )}

                  {/* Subtle Unsaved Dot / Saved Cue */}
                  <div className="flex shrink-0 items-center gap-1.5">
                    {dirty ? (
                      <span
                        title="Ada perubahan belum disimpan"
                        className="inline-flex items-center gap-1.5 rounded-full bg-warn-bg px-2 py-0.5 text-[10.5px] font-semibold text-warn-text"
                      >
                        <span className="h-1.5 w-1.5 rounded-full bg-warn-text" aria-hidden />
                        <span>Draf</span>
                      </span>
                    ) : savedJustNow ? (
                      <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2 py-0.5 text-[10.5px] font-semibold text-primary-text">
                        <Check size={11} aria-hidden />
                        <span>Tersimpan</span>
                      </span>
                    ) : null}
                  </div>
                </div>

                {/* Desain Sub-Pills: Template | Warna | Tipografi */}
                {railTab === 'desain' && (
                  <div
                    role="tablist"
                    aria-label="Sub-bagian desain"
                    className="mt-3 grid grid-cols-3 gap-1 rounded-full border border-line bg-canvas p-1"
                  >
                    {(
                      [
                        { id: 'template', label: 'Template' },
                        { id: 'warna', label: 'Warna' },
                        { id: 'tipografi', label: 'Tipografi' },
                      ] as const
                    ).map((pill) => {
                      const active = designSubTab === pill.id
                      return (
                        <button
                          key={pill.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setDesignSubTab(pill.id)}
                          className={`min-h-[34px] rounded-full px-2 text-xs font-bold transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                            active
                              ? 'bg-primary-solid text-white shadow-soft'
                              : 'text-mute hover:text-ink'
                          }`}
                        >
                          {pill.label}
                        </button>
                      )
                    })}
                  </div>
                )}

                {/* Sub-Pills for Multi-Section Content Groups */}
                {railTab === 'konten' && activeContentGroupMeta?.subTabs && (
                  <div
                    role="tablist"
                    aria-label={`Bagian ${activeContentGroupMeta.title}`}
                    className="mt-3 flex gap-1 rounded-full border border-line bg-canvas p-1"
                  >
                    {activeContentGroupMeta.subTabs.map((sub) => {
                      const active = contentSubTab === sub.id
                      return (
                        <button
                          key={sub.id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setContentSubTab(sub.id)}
                          className={`min-h-[32px] flex-1 rounded-full px-2.5 text-xs font-bold transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                            active
                              ? 'bg-surface text-primary-text shadow-soft'
                              : 'text-mute hover:text-ink'
                          }`}
                        >
                          {sub.label}
                        </button>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Scrollable Editor Body */}
              <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4 [overscroll-behavior:contain]">
                {/* ==================== 1. DESAIN ==================== */}
                {railTab === 'desain' && (
                  <>
                    {/* 1A. DESAIN -> TEMPLATE */}
                    {designSubTab === 'template' && (
                      <div className="space-y-4">
                        <p className="text-xs leading-relaxed text-mute">
                          Ketuk tema untuk langsung melihat pratinjau undangan Anda di sisi kanan.
                        </p>

                        <div className="grid grid-cols-2 gap-3">
                          {INVITATION_TEMPLATES.map((tpl) => {
                            const unlocked = canAccessThemeTier(
                              eventEntitlements.theme_tier,
                              tpl.tier,
                            )
                            return (
                              <TemplatePhoneCard
                                key={tpl.id}
                                tpl={tpl}
                                coupleTitle={config.cover.title}
                                dateLabel={config.cover.dateLabel}
                                isActive={templateId === tpl.id}
                                unlocked={unlocked}
                                onSelect={() => handleSelectTemplate(tpl.id)}
                              />
                            )
                          })}
                        </div>

                        {/* Inline Upgrade Prompt when previewing a higher-tier locked theme */}
                        {isCurrentTemplateLocked && (
                          <div className="space-y-3 rounded-2xl border border-warn-text/30 bg-warn-bg/65 p-4">
                            <div className="flex items-start gap-2.5">
                              <Lock size={15} className="mt-0.5 shrink-0 text-warn-text" aria-hidden />
                              <div className="min-w-0">
                                <div className="flex flex-wrap items-center gap-1.5">
                                  <p className="text-xs font-bold text-ink">
                                    {activeTemplateMeta.name}
                                  </p>
                                  <span className="rounded-full bg-surface px-2 py-0.5 text-[10px] font-bold text-warn-text ring-1 ring-warn-text/25">
                                    {activeTemplateRequiredTierLabel}
                                  </span>
                                </div>
                                <p className="mt-1 text-[11.5px] leading-relaxed text-warn-text">
                                  {lockedTemplateUpgradePrompt}
                                </p>
                              </div>
                            </div>

                            <div className="flex flex-wrap items-center gap-2">
                              <button
                                type="button"
                                onClick={() =>
                                  handleSelectTemplate(
                                    effectiveStudioEntitlements.allowedTemplates[0] ?? 'ivory-editorial',
                                  )
                                }
                                className="btn-soft !min-h-[38px] flex-1 !rounded-full text-xs font-bold"
                              >
                                Kembali ke Tema Aktif
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    )}

                    {/* 1B. DESAIN -> WARNA (+ Nuansa Foto & Latar Desktop) */}
                    {designSubTab === 'warna' && (
                      <div className="space-y-5">
                        {/* Aksen Warna */}
                        <div className="space-y-2">
                          <p className="text-xs font-bold text-ink">Warna Aksen</p>
                          <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-canvas">
                            {activeTemplateMeta.accentPresets.map((preset) => {
                              const active =
                                config.style.accentColor.toLowerCase() === preset.hex.toLowerCase()
                              return (
                                <button
                                  key={preset.id}
                                  type="button"
                                  disabled={!canEdit}
                                  onClick={() =>
                                    updateConfig((p) => ({
                                      ...p,
                                      style: { ...p.style, accentColor: preset.hex },
                                    }))
                                  }
                                  className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3.5 text-left transition-colors hover:bg-subtle/70"
                                >
                                  <span className="flex min-w-0 items-center gap-3">
                                    <span
                                      aria-hidden
                                      className="h-6 w-6 shrink-0 rounded-full border border-black/15 shadow-soft"
                                      style={{ backgroundColor: preset.hex }}
                                    />
                                    <span className="truncate text-xs font-semibold text-ink">
                                      {preset.label}
                                    </span>
                                  </span>
                                  <span
                                    className={`inline-flex h-6 min-w-[24px] items-center justify-center rounded-full px-2 text-[10.5px] font-bold ${
                                      active
                                        ? 'bg-primary-solid text-white'
                                        : 'border border-line bg-surface text-mute'
                                    }`}
                                  >
                                    {active ? <Check size={12} aria-hidden /> : 'Pilih'}
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        </div>

                        {/* Nuansa Foto Sampul */}
                        <div className="space-y-2">
                          <p className="text-xs font-bold text-ink">Nuansa Foto Sampul</p>
                          <div className="grid grid-cols-3 gap-1.5 rounded-xl border border-line bg-canvas p-1">
                            {(
                              [
                                { id: 'light', label: 'Terang' },
                                { id: 'soft', label: 'Lembut' },
                                { id: 'dramatic', label: 'Dramatis' },
                              ] as const
                            ).map((scrim) => {
                              const active = config.style.coverScrim === scrim.id
                              return (
                                <button
                                  key={scrim.id}
                                  type="button"
                                  disabled={!canEdit}
                                  onClick={() =>
                                    updateConfig((p) => ({
                                      ...p,
                                      style: { ...p.style, coverScrim: scrim.id },
                                    }))
                                  }
                                  className={`min-h-[36px] rounded-lg text-xs font-bold transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                                    active
                                      ? 'bg-surface text-primary-text shadow-soft'
                                      : 'text-mute hover:text-ink'
                                  }`}
                                >
                                  {scrim.label}
                                </button>
                              )
                            })}
                          </div>
                          <p className="text-[11px] leading-relaxed text-mute">
                            Sesuaikan kontras teks sampul dengan pencahayaan foto utama Anda.
                          </p>
                        </div>

                        {/* Foto Latar Desktop / Lanskap */}
                        <div className="space-y-2.5 rounded-2xl border border-line bg-canvas p-3.5">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p className="text-xs font-bold text-ink">Latar Desktop / Lanskap</p>
                              <p className="mt-0.5 text-[11px] text-mute">
                                Opsional · otomatis memakai foto galeri bila kosong
                              </p>
                            </div>
                            <input
                              ref={desktopBackdropInputRef}
                              type="file"
                              accept="image/*"
                              className="sr-only"
                              disabled={!canEdit || desktopBackdropUploading}
                              onChange={(e) => void handleUploadDesktopBackdrop(e.target.files?.[0])}
                            />
                            <div className="flex shrink-0 items-center gap-1.5">
                              {config.desktopBackdropUrl && (
                                <button
                                  type="button"
                                  disabled={!canEdit}
                                  onClick={() =>
                                    updateConfig((p) => ({ ...p, desktopBackdropUrl: '' }))
                                  }
                                  aria-label="Hapus foto latar desktop"
                                  className="btn-soft !min-h-[34px] !px-2 text-xs text-absent-text"
                                >
                                  <Trash2 size={12} aria-hidden />
                                </button>
                              )}
                              <button
                                type="button"
                                disabled={!canEdit || desktopBackdropUploading}
                                onClick={() => desktopBackdropInputRef.current?.click()}
                                className="btn-soft !min-h-[34px] !px-2.5 text-xs font-bold"
                              >
                                {desktopBackdropUploading ? (
                                  <Loader2 size={12} className="animate-spin" aria-hidden />
                                ) : (
                                  <Upload size={12} aria-hidden />
                                )}
                                <span>{config.desktopBackdropUrl ? 'Ganti' : 'Unggah'}</span>
                              </button>
                            </div>
                          </div>
                          {config.desktopBackdropUrl && (
                            <img
                              src={config.desktopBackdropUrl}
                              alt="Pratinjau foto latar desktop"
                              className="aspect-video w-full rounded-xl object-cover"
                            />
                          )}
                        </div>

                        {/* Aset Lapisan Kustom (khusus Keraton Royal) */}
                        {activeTemplateMeta.supports25dAssets && (
                          <details className="rounded-2xl border border-line bg-canvas p-3.5">
                            <summary className="cursor-pointer text-xs font-bold text-ink">
                              Aset Lapisan Kustom 2.5D (Opsional)
                            </summary>
                            <p className="mt-1.5 text-[11px] leading-relaxed text-mute">
                              Biarkan kosong untuk memakai arsitektur emas bawaan.
                            </p>
                            <div className="mt-3 space-y-2.5">
                              {(
                                [
                                  { key: 'bgTextureUrl', label: 'Latar Belakang', accept: 'image/*' },
                                  { key: 'topArchUrl', label: 'Bingkai Lengkung Atas', accept: 'image/*' },
                                  { key: 'sideLeftUrl', label: 'Ornamen Samping Kiri', accept: 'image/*' },
                                  { key: 'sideRightUrl', label: 'Ornamen Samping Kanan', accept: 'image/*' },
                                  { key: 'bottomOrnamentUrl', label: 'Ornamen Bawah', accept: 'image/*' },
                                  {
                                    key: 'motionOverlayUrl',
                                    label: 'Lapisan Gerak (WebM/MP4)',
                                    accept: 'video/webm,video/mp4',
                                  },
                                ] as const
                              ).map((layer) => (
                                <div key={layer.key} className="space-y-1">
                                  <label className="block text-[11px] font-semibold text-mute">
                                    {layer.label}
                                  </label>
                                  <div className="flex items-center gap-1.5">
                                    <input
                                      className="field !min-h-[36px] flex-1 text-xs"
                                      disabled={!canEdit}
                                      value={config.customAssets[layer.key]}
                                      placeholder="https://... atau unggah"
                                      onChange={(e) =>
                                        updateConfig((p) => ({
                                          ...p,
                                          customAssets: {
                                            ...p.customAssets,
                                            [layer.key]: e.target.value,
                                          },
                                        }))
                                      }
                                    />
                                    <label className="btn-soft !min-h-[36px] cursor-pointer !px-2.5 text-xs">
                                      <input
                                        type="file"
                                        accept={layer.accept}
                                        className="sr-only"
                                        disabled={!canEdit || assetUploadingKey !== null}
                                        onChange={(e) =>
                                          void handleUploadCustomAsset(layer.key, e.target.files?.[0])
                                        }
                                      />
                                      {assetUploadingKey === layer.key ? (
                                        <Loader2 size={12} className="animate-spin" aria-hidden />
                                      ) : (
                                        <Upload size={12} aria-hidden />
                                      )}
                                    </label>
                                  </div>
                                </div>
                              ))}
                            </div>
                          </details>
                        )}
                      </div>
                    )}

                    {/* 1C. DESAIN -> TIPOGRAFI (+ Musik Latar) */}
                    {designSubTab === 'tipografi' && (
                      <div className="space-y-5">
                        <div className="space-y-2">
                          <p className="text-xs font-bold text-ink">Pasangan Huruf</p>
                          <div className="divide-y divide-line overflow-hidden rounded-2xl border border-line bg-canvas">
                            {FONT_PAIRING_OPTIONS.map((opt) => {
                              const active = config.style.fontPairing === opt.id
                              const previewFont =
                                opt.id === 'modern-sans'
                                  ? "'Plus Jakarta Sans Variable', system-ui, sans-serif"
                                  : opt.id === 'romantic-soft'
                                    ? "'Cormorant Garamond', Georgia, serif"
                                    : "'Bodoni Moda', Georgia, serif"
                              return (
                                <button
                                  key={opt.id}
                                  type="button"
                                  disabled={!canEdit}
                                  onClick={() =>
                                    updateConfig((p) => ({
                                      ...p,
                                      style: { ...p.style, fontPairing: opt.id },
                                    }))
                                  }
                                  className={`flex w-full items-center justify-between gap-3 px-3.5 py-3 text-left transition-colors ${
                                    active ? 'bg-primary-bg/35' : 'hover:bg-subtle/70'
                                  }`}
                                >
                                  <div className="min-w-0">
                                    <p
                                      className="truncate text-lg leading-snug text-ink"
                                      style={{ fontFamily: previewFont }}
                                    >
                                      {config.cover.title.trim() || 'Adinda & Raka'}
                                    </p>
                                    <p className="mt-0.5 text-xs font-semibold text-ink">
                                      {opt.label}
                                    </p>
                                    <p className="text-[11px] text-mute">{opt.hint}</p>
                                  </div>
                                  <span
                                    className={`inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-full ${
                                      active
                                        ? 'bg-primary-solid text-white'
                                        : 'border border-line bg-surface text-transparent'
                                    }`}
                                  >
                                    <Check size={12} aria-hidden />
                                  </span>
                                </button>
                              )
                            })}
                          </div>
                        </div>

                        <StudioMusicPanel
                          eventId={event.id}
                          music={config.music}
                          disabled={!canEdit}
                          assetLimitReached={!config.music.audioUrl && assetLimitReached}
                          maxAssets={maxAssets}
                          onChange={updateConfig}
                          onNotify={toast}
                        />
                      </div>
                    )}
                  </>
                )}

                {/* ==================== 2. SAMPUL ==================== */}
                {railTab === 'sampul' && (
                  <StudioInspector
                    eventId={event.id}
                    eventName={event.name}
                    eventDate={event.date}
                    target="cover"
                    config={config}
                    entitlements={effectiveStudioEntitlements}
                    eventEntitlements={eventEntitlements}
                    currentAssetCount={currentAssetCount}
                    disabled={!canEdit}
                    hideSectionNav
                    onChange={updateConfig}
                    onSelectTarget={handleCanvasSelectTarget}
                    onNotify={toast}
                    onTestPreloader={handleTestPreloader}
                  />
                )}

                {/* ==================== 3. KONTEN (5-Group Drill-Down) ==================== */}
                {railTab === 'konten' && !contentGroup && (
                  <div className="space-y-2.5">
                    <p className="pb-1 text-xs leading-relaxed text-mute">
                      Pilih bagian yang ingin disunting, atau ketuk langsung area undangan pada pratinjau di sebelah kanan.
                    </p>
                    {CONTENT_GROUPS.map((group) => {
                      const extraCue =
                        group.id === 'media'
                          ? assetCounterLabel
                          : group.id === 'gift' && !eventEntitlements.digital_gift
                            ? 'Signature'
                            : null
                      return (
                        <button
                          key={group.id}
                          type="button"
                          onClick={() => {
                            setContentGroup(group.id)
                            setContentSubTab(group.defaultTarget)
                            setSelectedTarget(group.defaultTarget)
                            if (effectiveCanvasView === 'cover') {
                              switchToBodyView()
                            }
                          }}
                          className="group flex min-h-[64px] w-full items-center gap-3.5 rounded-2xl border border-line bg-canvas px-3.5 py-3 text-left transition-[border-color,background-color,transform] duration-150 hover:border-[var(--border-hover)] hover:bg-subtle/60 active:scale-[0.99]"
                        >
                          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-line bg-surface text-primary-text">
                            <group.Icon size={18} />
                          </span>
                          <span className="min-w-0 flex-1">
                            <span className="flex items-center gap-2">
                              <span className="truncate text-sm font-bold text-ink">
                                {group.title}
                              </span>
                              {extraCue && (
                                <span className="shrink-0 rounded-full bg-subtle px-2 py-0.5 text-[10px] font-bold tabular-nums text-mute">
                                  {extraCue}
                                </span>
                              )}
                            </span>
                            <span className="mt-0.5 block truncate text-[11.5px] text-mute">
                              {group.subtitle}
                            </span>
                          </span>
                          <ChevronRight
                            size={16}
                            aria-hidden
                            className="shrink-0 text-mute transition-transform duration-150 group-hover:translate-x-0.5 group-hover:text-ink"
                          />
                        </button>
                      )
                    })}
                  </div>
                )}

                {railTab === 'konten' && contentGroup && (
                  <div className="space-y-5">
                    {contentSubTab === 'album-qr' ? (
                      <>
                        {eventEntitlements.album && (
                          <div className="space-y-3">
                            <h3 className="text-xs font-bold text-ink">Album Acara</h3>
                            <StudioInspector
                              eventId={event.id}
                              eventName={event.name}
                              eventDate={event.date}
                              target="album"
                              config={config}
                              entitlements={effectiveStudioEntitlements}
                              eventEntitlements={eventEntitlements}
                              currentAssetCount={currentAssetCount}
                              disabled={!canEdit}
                              hideSectionNav
                              onChange={updateConfig}
                              onSelectTarget={handleCanvasSelectTarget}
                              onNotify={toast}
                            />
                          </div>
                        )}
                        {eventEntitlements.album && <div className="h-px bg-line" aria-hidden />}
                        <div className="space-y-3">
                          <h3 className="text-xs font-bold text-ink">
                            {eventEntitlements.guestbook
                              ? 'Kartu Akses QR Hari-H & RSVP'
                              : 'Konfirmasi Kehadiran (Online RSVP)'}
                          </h3>
                          <StudioInspector
                            eventId={event.id}
                            eventName={event.name}
                            eventDate={event.date}
                            target="qr"
                            config={config}
                            entitlements={effectiveStudioEntitlements}
                            eventEntitlements={eventEntitlements}
                            currentAssetCount={currentAssetCount}
                            disabled={!canEdit}
                            hideSectionNav
                            onChange={updateConfig}
                            onSelectTarget={handleCanvasSelectTarget}
                            onNotify={toast}
                          />
                        </div>
                      </>
                    ) : (
                      <StudioInspector
                        eventId={event.id}
                        eventName={event.name}
                        eventDate={event.date}
                        target={contentSubTab}
                        config={config}
                        entitlements={effectiveStudioEntitlements}
                        eventEntitlements={eventEntitlements}
                        currentAssetCount={currentAssetCount}
                        disabled={!canEdit}
                        hideSectionNav
                        onChange={updateConfig}
                        onSelectTarget={handleCanvasSelectTarget}
                        onNotify={toast}
                      />
                    )}
                  </div>
                )}

                {/* ==================== 4. SUSUNAN (Drag/Reorder + Show/Hide) ==================== */}
                {railTab === 'susunan' && (
                  <div className="space-y-2">
                    <p className="pb-1 text-xs leading-relaxed text-mute">
                      Seret baris atau gunakan panah untuk mengatur urutan bagian undangan.
                    </p>

                    <button
                      type="button"
                      onClick={() => setRailTab('sampul')}
                      className="flex w-full items-center justify-between gap-2 rounded-2xl border border-line bg-canvas px-3.5 py-2.5 text-left transition-colors hover:bg-subtle/60"
                    >
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-ink">Sampul Pembuka</p>
                        <p className="truncate text-[11px] text-mute">
                          Halaman depan &amp; tombol Buka Undangan
                        </p>
                      </div>
                      <span className="shrink-0 rounded-full bg-primary-bg px-2.5 py-0.5 text-[10.5px] font-bold text-primary-text">
                        Utama
                      </span>
                    </button>

                    {config.sections.map((sec, idx) => {
                      const meta = SECTION_LABELS[sec.id]
                      const isDragging = draggingSectionId === sec.id
                      const isDropTarget =
                        dragOverSectionId === sec.id &&
                        draggingSectionId !== null &&
                        draggingSectionId !== sec.id

                      return (
                        <div
                          key={sec.id}
                          draggable={canEdit}
                          onDragStart={(e) => {
                            if (!canEdit) return
                            setDraggingSectionId(sec.id)
                            e.dataTransfer.effectAllowed = 'move'
                            e.dataTransfer.setData('text/plain', sec.id)
                          }}
                          onDragOver={(e) => {
                            if (!canEdit || !draggingSectionId) return
                            e.preventDefault()
                            e.dataTransfer.dropEffect = 'move'
                            if (dragOverSectionId !== sec.id) setDragOverSectionId(sec.id)
                          }}
                          onDragLeave={() => {
                            if (dragOverSectionId === sec.id) setDragOverSectionId(null)
                          }}
                          onDrop={(e) => {
                            e.preventDefault()
                            const fromId =
                              draggingSectionId ||
                              (e.dataTransfer.getData('text/plain') as InvitationSectionId)
                            if (fromId) handleReorderSectionTo(fromId, sec.id)
                            setDraggingSectionId(null)
                            setDragOverSectionId(null)
                          }}
                          onDragEnd={() => {
                            setDraggingSectionId(null)
                            setDragOverSectionId(null)
                          }}
                          className={`flex items-center gap-2 rounded-2xl border px-2.5 py-2 transition-[border-color,background-color,opacity] duration-150 ${
                            isDropTarget
                              ? 'border-primary-solid bg-primary-bg/40'
                              : 'border-line bg-canvas'
                          } ${isDragging ? 'opacity-45' : !sec.visible ? 'opacity-65' : ''}`}
                        >
                          <span
                            aria-hidden
                            className={`flex h-7 w-5 shrink-0 items-center justify-center text-mute ${
                              canEdit ? 'cursor-grab active:cursor-grabbing' : 'opacity-40'
                            }`}
                          >
                            <GripVertical size={14} />
                          </span>

                          <button
                            type="button"
                            onClick={() => handleCanvasSelectTarget(sec.id)}
                            className="min-w-0 flex-1 text-left"
                          >
                            <span className="flex items-center gap-1.5">
                              <span className="truncate text-xs font-bold text-ink">
                                {sec.id === 'qr' && !eventEntitlements.guestbook
                                  ? 'Konfirmasi Kehadiran (RSVP)'
                                  : meta.label}
                              </span>
                              {sec.id === 'gallery' && (
                                <span className="rounded-full bg-subtle px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-mute">
                                  {assetCounterLabel}
                                </span>
                              )}
                              {sec.id === 'gift' && !eventEntitlements.digital_gift && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-sky-50 px-1.5 py-0.5 text-[9.5px] font-bold text-sky-800 dark:bg-sky-950/70 dark:text-sky-200">
                                  <Lock size={9} aria-hidden />
                                  Signature
                                </span>
                              )}
                              {sec.id === 'album' && !eventEntitlements.album && (
                                <span className="inline-flex items-center gap-0.5 rounded-full bg-amber-50 px-1.5 py-0.5 text-[9.5px] font-bold text-amber-900 dark:bg-amber-950/70 dark:text-amber-200">
                                  <Lock size={9} aria-hidden />
                                  Exclusive
                                </span>
                              )}
                            </span>
                            <span className="mt-0.5 block truncate text-[10.5px] text-mute">
                              {meta.description}
                            </span>
                          </button>

                          <div className="flex shrink-0 items-center gap-1">
                            <button
                              type="button"
                              disabled={!canEdit || idx === 0}
                              onClick={() => handleMoveSection(sec.id, -1)}
                              aria-label={`Naikkan ${meta.label}`}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface text-mute transition-colors hover:text-ink disabled:opacity-30"
                            >
                              <ArrowUp size={12} aria-hidden />
                            </button>
                            <button
                              type="button"
                              disabled={!canEdit || idx === config.sections.length - 1}
                              onClick={() => handleMoveSection(sec.id, 1)}
                              aria-label={`Turunkan ${meta.label}`}
                              className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface text-mute transition-colors hover:text-ink disabled:opacity-30"
                            >
                              <ArrowDown size={12} aria-hidden />
                            </button>
                            <button
                              type="button"
                              role="switch"
                              aria-checked={sec.visible}
                              disabled={!canEdit}
                              onClick={() => handleToggleSection(sec.id)}
                              aria-label={
                                sec.visible
                                  ? `Sembunyikan ${meta.label}`
                                  : `Tampilkan ${meta.label}`
                              }
                              className={`relative inline-flex h-6 w-10 shrink-0 items-center rounded-full border px-0.5 transition-[background-color,border-color] duration-150 ${
                                sec.visible
                                  ? 'border-primary-solid bg-primary-solid'
                                  : 'border-line bg-[var(--switch-off)]'
                              }`}
                            >
                              <span
                                aria-hidden
                                className={`h-4 w-4 rounded-full bg-white shadow-soft transition-transform duration-150 ${
                                  sec.visible ? 'translate-x-4' : 'translate-x-0'
                                }`}
                              />
                            </button>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}
              </div>

              {/* Sticky Bottom Action Bar */}
              {canEdit && (
                <div className="flex shrink-0 items-center justify-between gap-2.5 border-t border-line bg-surface px-5 py-3">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={handleResetDefaults}
                    className={`!min-h-[42px] shrink-0 !rounded-full !px-3.5 text-xs font-bold ${
                      resetArmed ? 'btn-danger' : 'btn-ghost'
                    }`}
                    title="Kembalikan ke setelan bawaan"
                  >
                    <RotateCcw size={13} aria-hidden />
                    <span>{resetArmed ? 'Reset?' : 'Reset'}</span>
                  </button>

                  {isCurrentTemplateLocked ? (
                    <button
                      type="button"
                      disabled
                      title={lockedTemplateUpgradePrompt}
                      className="btn-soft !min-h-[44px] flex-1 cursor-not-allowed !rounded-full !px-4 text-xs font-bold opacity-75"
                    >
                      <Lock size={13} aria-hidden />
                      <span className="truncate">Tema {activeTemplateRequiredTierLabel} Terkunci</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      disabled={!canPublish}
                      onClick={() => void handleSave()}
                      className="btn-primary !min-h-[44px] flex-1 !rounded-full !px-5 text-xs font-bold"
                    >
                      {saving ? (
                        <Loader2 size={14} className="animate-spin" aria-hidden />
                      ) : (
                        <Check size={14} aria-hidden />
                      )}
                      <span>{saving ? 'Menyimpan…' : 'Simpan Perubahan'}</span>
                    </button>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* ==================== C. RIGHT EXPANSIVE PREVIEW STAGE ==================== */}
        <div
          className={`studio-canvas-stage min-h-0 min-w-0 flex-1 flex-col overflow-hidden ${
            mobilePane === 'preview' ? 'flex' : 'hidden lg:flex'
          }`}
        >
          {/* Floating Top Preview URL Bar */}
          <div className="flex shrink-0 justify-center px-4 pb-1.5 pt-3.5">
            <div className="flex w-full max-w-[540px] items-center gap-1.5 rounded-full border border-line bg-surface py-1 pl-2 pr-1.5 shadow-soft">
              <span className="hidden shrink-0 rounded-full bg-subtle px-2.5 py-1 text-[11px] font-semibold text-ink sm:inline-flex">
                Undangan
              </span>
              <span
                title={displayInviteUrl}
                className="min-w-0 flex-1 truncate px-2 font-mono text-xs text-mute"
              >
                {displayInviteUrl}
              </span>
              <button
                type="button"
                onClick={() => void handleCopyInviteUrl()}
                className="inline-flex h-8 shrink-0 items-center gap-1.5 rounded-full border border-line bg-canvas px-3 text-[11px] font-semibold text-ink transition-[background-color,transform] duration-150 hover:bg-subtle active:scale-[0.97]"
              >
                {copiedUrl ? <Check size={12} aria-hidden /> : <Copy size={12} aria-hidden />}
                <span>{copiedUrl ? 'Tersalin' : 'Salin'}</span>
              </button>
              {liveInviteUrl && event.moduleFlags.invitation ? (
                <a
                  href={liveInviteUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-primary-bg px-3 text-[11px] font-bold text-primary-text transition-[filter,transform] duration-150 hover:brightness-95 active:scale-[0.97]"
                >
                  <span>Buka</span>
                  <ExternalLink size={11} aria-hidden />
                </a>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setFullPreviewViewport(previewViewport === 'desktop' ? 'desktop' : 'mobile')
                    setFullPreviewKey((k) => k + 1)
                    setFullPreviewOpen(true)
                  }}
                  className="inline-flex h-8 shrink-0 items-center gap-1 rounded-full bg-primary-bg px-3 text-[11px] font-bold text-primary-text transition-[filter,transform] duration-150 hover:brightness-95 active:scale-[0.97]"
                >
                  <span>Buka</span>
                  <ExternalLink size={11} aria-hidden />
                </button>
              )}
            </div>
          </div>

          {/* Floating Canvas Preview Toolbar: Sampul | Isi Undangan · Mobile | Desktop · Test Loading · Fullscreen */}
          <div className="flex shrink-0 flex-wrap items-center justify-center gap-2 px-4 py-1.5">
            <div className="inline-flex flex-wrap items-center justify-center gap-0.5 rounded-xl border border-line bg-surface p-1 shadow-soft">
              {/* Sampul | Isi Undangan Segmented Toggle */}
              <div
                role="tablist"
                aria-label="Bagian kanvas pratinjau"
                className="inline-flex items-center gap-0.5"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveCanvasView === 'cover'}
                  onClick={switchToCoverView}
                  className={`h-8 rounded-lg px-2.5 text-xs font-bold transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                    effectiveCanvasView === 'cover'
                      ? 'bg-primary-solid text-white shadow-soft'
                      : 'text-mute hover:bg-subtle hover:text-ink'
                  }`}
                >
                  Sampul
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={effectiveCanvasView === 'body'}
                  onClick={switchToBodyView}
                  className={`h-8 rounded-lg px-2.5 text-xs font-bold transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                    effectiveCanvasView === 'body'
                      ? 'bg-primary-solid text-white shadow-soft'
                      : 'text-mute hover:bg-subtle hover:text-ink'
                  }`}
                >
                  Isi Undangan
                </button>
              </div>

              <span aria-hidden className="mx-1.5 h-4 w-px bg-line" />

              {/* Mobile (390px) | Desktop Viewport Switcher */}
              <div
                role="group"
                aria-label="Ukuran layar pratinjau"
                className="inline-flex items-center gap-0.5"
              >
                <button
                  type="button"
                  aria-pressed={previewViewport === 'mobile'}
                  onClick={() => setPreviewViewport('mobile')}
                  title="Tampilan Mobile (390px)"
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                    previewViewport === 'mobile'
                      ? 'bg-primary-bg text-primary-text'
                      : 'text-mute hover:bg-subtle hover:text-ink'
                  }`}
                >
                  <Smartphone size={14} aria-hidden />
                  <span>Mobile</span>
                </button>
                <button
                  type="button"
                  aria-pressed={previewViewport === 'desktop'}
                  onClick={() => setPreviewViewport('desktop')}
                  title="Tampilan Desktop"
                  className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.97] ${
                    previewViewport === 'desktop'
                      ? 'bg-primary-bg text-primary-text'
                      : 'text-mute hover:bg-subtle hover:text-ink'
                  }`}
                >
                  <Monitor size={14} aria-hidden />
                  <span>Desktop</span>
                </button>
              </div>

              <span aria-hidden className="mx-1.5 h-4 w-px bg-line" />

              {/* Quick Test Loading Icon Button */}
              <button
                type="button"
                onClick={handleTestPreloader}
                aria-label="Test Loading"
                title="Test Loading (Putar ulang preloader)"
                className={`inline-flex h-8 items-center gap-1.5 rounded-lg px-2.5 text-xs font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.96] ${
                  preloaderTesting
                    ? 'bg-primary-bg text-primary-text'
                    : 'text-mute hover:bg-subtle hover:text-ink'
                }`}
              >
                <Sparkles size={13} aria-hidden />
                <span className="hidden xl:inline">Test Loading</span>
              </button>

              <span aria-hidden className="mx-1 h-4 w-px bg-line" />

              <button
                type="button"
                onClick={() => {
                  setFullPreviewViewport(previewViewport === 'desktop' ? 'desktop' : 'mobile')
                  setFullPreviewKey((k) => k + 1)
                  setFullPreviewOpen(true)
                }}
                aria-label="Layar Penuh"
                title="Layar Penuh"
                className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-mute transition-[background-color,color,transform] duration-150 hover:bg-subtle hover:text-ink active:scale-[0.96]"
              >
                <Maximize2 size={13} aria-hidden />
              </button>
            </div>
          </div>

          {/* Non-Destructive Read-Only Banner when Viewing a Saved Revision */}
          {previewingRevision && (
            <div className="flex shrink-0 justify-center px-4 pb-1">
              <div
                role="status"
                className="flex max-w-full flex-wrap items-center justify-center gap-2 rounded-2xl border border-warn-text/35 bg-warn-bg px-3.5 py-1.5 text-xs font-semibold text-warn-text shadow-soft"
              >
                <span className="inline-flex items-center gap-1.5">
                  <Eye size={13} className="shrink-0" aria-hidden />
                  <span>
                    Pratinjau Riwayat · {formatRevisionTimestamp(previewingRevision.createdAt)} (
                    {previewingRevision.label})
                  </span>
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => setPreviewingRevision(null)}
                    className="rounded-full bg-surface px-2.5 py-0.5 text-[11px] font-bold text-ink ring-1 ring-line transition-colors hover:bg-subtle"
                  >
                    Keluar Pratinjau
                  </button>
                  {canEdit && (
                    <button
                      type="button"
                      disabled={restoringRevisionId !== null}
                      onClick={() => void handleRestoreRevision(previewingRevision)}
                      className="inline-flex items-center gap-1 rounded-full bg-primary-solid px-2.5 py-0.5 text-[11px] font-bold text-white transition-opacity hover:opacity-95 disabled:opacity-50"
                    >
                      {restoringRevisionId === previewingRevision.id ? (
                        <Loader2 size={11} className="animate-spin" aria-hidden />
                      ) : (
                        <RotateCcw size={11} aria-hidden />
                      )}
                      <span>Pulihkan</span>
                    </button>
                  )}
                </div>
              </div>
            </div>
          )}

          {/* Subtle Non-Overlapping Notice when Quota Exceeded or Higher-Tier Theme Previewed */}
          {!previewingRevision && !validation.ok && (
            <div className="flex shrink-0 justify-center px-4 pb-1">
              <div
                role="status"
                className="inline-flex max-w-full items-center gap-2 rounded-full border border-line bg-warn-bg px-3.5 py-1 text-[11px] font-semibold text-warn-text shadow-soft"
              >
                <Lock size={12} className="shrink-0" aria-hidden />
                <span className="truncate">
                  {isCurrentTemplateLocked
                    ? lockedTemplateUpgradePrompt
                    : validation.message}
                </span>
                {isCurrentTemplateLocked && (
                  <button
                    type="button"
                    onClick={() =>
                      handleSelectTemplate(
                        effectiveStudioEntitlements.allowedTemplates[0] ?? 'ivory-editorial',
                      )
                    }
                    className="shrink-0 rounded-full bg-surface px-2 py-0.5 text-[10.5px] font-bold text-ink ring-1 ring-line"
                  >
                    Batal
                  </button>
                )}
              </div>
            </div>
          )}

          {/* Auto-Scaled Mockup Stage */}
          <div
            ref={attachStageBox}
            className="relative flex min-h-0 flex-1 items-center justify-center overflow-hidden p-3 sm:p-4"
          >
            {previewViewport === 'mobile' ? (
              <div
                style={{
                  width: `${Math.round(VIRTUAL_PHONE_W * phoneScale)}px`,
                  height: `${Math.round(VIRTUAL_PHONE_H * phoneScale)}px`,
                }}
                className="relative shrink-0"
              >
                <div
                  style={{
                    width: `${VIRTUAL_PHONE_W}px`,
                    height: `${VIRTUAL_PHONE_H}px`,
                    transform: phoneScale < 1 ? `scale(${phoneScale})` : undefined,
                    transformOrigin: 'top left',
                  }}
                  className="rounded-[44px] border border-white/10 bg-[#141517] p-[7px] shadow-[0_24px_56px_-16px_rgb(0_0_0/0.42)]"
                >
                  <div className="relative flex h-full flex-col overflow-hidden rounded-[37px] bg-[#0B0C0C]">
                    <div
                      aria-hidden
                      className="flex h-9 shrink-0 select-none items-center justify-between border-b border-white/10 bg-[#0B0C0C] px-5"
                    >
                      <span className="font-mono text-[10px] font-semibold tracking-wider text-white/75">
                        09.41
                      </span>
                      <span className="h-[18px] w-[78px] rounded-full bg-[#191B1E] ring-1 ring-white/10" />
                      <span className="flex items-center gap-1">
                        <span className="h-2 w-0.5 rounded-full bg-white/55" />
                        <span className="h-2.5 w-0.5 rounded-full bg-white/75" />
                        <span className="h-2.5 w-4 rounded-sm border border-white/60 p-[1px]">
                          <span className="block h-full w-full rounded-[1px] bg-white/80" />
                        </span>
                      </span>
                    </div>

                    <div className="relative min-h-0 flex-1 overflow-hidden">
                      <div
                        ref={phoneViewportRef}
                        className={`relative h-full w-full overflow-x-hidden [overscroll-behavior:contain] ${
                          effectiveCanvasView === 'body'
                            ? 'overflow-y-auto'
                            : 'overflow-y-hidden'
                        }`}
                      >
                        <InvitationRenderer
                          key={`mob-${activeCanvasTemplateId}-${canvasView}-${activeVariantMeta.id}-${guestPreviewKey}`}
                          templateId={activeCanvasTemplateId}
                          viewportMode="mobile"
                          config={effectivePreviewConfig}
                          guest={previewGuest}
                          eventName={event.name}
                          eventSlug={eventVanitySlug}
                          albumHref={albumHref}
                          videoMode={effectiveStudioEntitlements.videoMode}
                          eventEntitlements={eventEntitlements}
                          wishes={previewWishes}
                          onSubmitWish={handlePreviewWish}
                          onSubmitRsvp={handlePreviewRsvp}
                          editMode={canvasEditMode}
                          previewInStudio
                          scrollContainerRef={phoneViewportRef}
                          forceOpened={canvasView === 'body'}
                          onOpenedChange={setPreviewOpened}
                          selectedTarget={selectedTarget}
                          onSelectTarget={handleCanvasSelectTarget}
                          onMoveSection={handleMoveSection}
                          onToggleSection={handleToggleSection}
                        />
                      </div>

                      {preloaderTesting && (
                        <InvitationPreloader
                          key={`mob-pre-${preloaderReplayKey}`}
                          templateId={activeCanvasTemplateId}
                          config={effectivePreviewConfig}
                          contained
                          compact
                          onComplete={() => setPreloaderTesting(false)}
                        />
                      )}
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              <div
                style={{
                  width: `${Math.round(VIRTUAL_DESKTOP_W * landscapeScale)}px`,
                  height: `${Math.round(VIRTUAL_DESKTOP_H * landscapeScale)}px`,
                }}
                className="relative shrink-0"
              >
                <div
                  style={{
                    width: `${VIRTUAL_DESKTOP_W}px`,
                    height: `${VIRTUAL_DESKTOP_H}px`,
                    transform: `scale(${landscapeScale})`,
                    transformOrigin: 'top left',
                  }}
                  className="flex flex-col overflow-hidden rounded-2xl border border-line bg-[#141517] shadow-[0_26px_64px_-18px_rgb(0_0_0/0.38)]"
                >
                  <div
                    aria-hidden
                    className="flex h-9 shrink-0 select-none items-center justify-between border-b border-white/10 bg-[#141517] px-4"
                  >
                    <div className="flex items-center gap-1.5">
                      <span className="h-2.5 w-2.5 rounded-full bg-white/25" />
                      <span className="h-2.5 w-2.5 rounded-full bg-white/25" />
                      <span className="h-2.5 w-2.5 rounded-full bg-white/25" />
                    </div>
                    <span className="max-w-[560px] truncate rounded-md bg-white/10 px-3.5 py-0.5 font-mono text-[11px] text-white/75">
                      {desktopAddressBarLabel}
                    </span>
                    <span className="w-10" />
                  </div>

                  <div className="relative min-h-0 flex-1 overflow-hidden">
                    <InvitationRenderer
                      key={`desk-${activeCanvasTemplateId}-${canvasView}-${activeVariantMeta.id}-${guestPreviewKey}`}
                      templateId={activeCanvasTemplateId}
                      viewportMode="desktop"
                      fillContainer
                      config={effectivePreviewConfig}
                      guest={previewGuest}
                      eventName={event.name}
                      eventSlug={eventVanitySlug}
                      albumHref={albumHref}
                      videoMode={effectiveStudioEntitlements.videoMode}
                      eventEntitlements={eventEntitlements}
                      wishes={previewWishes}
                      onSubmitWish={handlePreviewWish}
                      onSubmitRsvp={handlePreviewRsvp}
                      editMode={canvasEditMode}
                      previewInStudio
                      forceOpened={canvasView === 'body'}
                      onOpenedChange={setPreviewOpened}
                      selectedTarget={selectedTarget}
                      onSelectTarget={handleCanvasSelectTarget}
                      onMoveSection={handleMoveSection}
                      onToggleSection={handleToggleSection}
                    />

                    {preloaderTesting && (
                      <InvitationPreloader
                        key={`desk-pre-${preloaderReplayKey}`}
                        templateId={activeCanvasTemplateId}
                        config={effectivePreviewConfig}
                        contained
                        onComplete={() => setPreloaderTesting(false)}
                      />
                    )}
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* ==================== DRAWER RIWAYAT VERSI (VERSION HISTORY) ==================== */}
      {historyOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="studio-history-title"
          className="fixed inset-0 z-[75] flex justify-end"
        >
          <div
            className="animate-fade absolute inset-0 bg-[var(--scrim-backdrop)]"
            onClick={() => !restoringRevisionId && setHistoryOpen(false)}
            aria-hidden
          />
          <aside className="relative z-10 flex h-full w-full max-w-md flex-col border-l border-line bg-surface shadow-soft">
            <div className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-4">
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <History size={16} className="shrink-0 text-primary-text" aria-hidden />
                  <h2
                    id="studio-history-title"
                    className="font-display text-lg font-semibold text-ink"
                  >
                    Riwayat Versi
                  </h2>
                </div>
                <p className="mt-0.5 text-xs text-mute">
                  Menyimpan otomatis hingga 15 versi terakhir. Pilih <strong className="text-ink">Lihat</strong> untuk pratinjau aman atau <strong className="text-ink">Pulihkan</strong>.
                </p>
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button
                  type="button"
                  disabled={revisionsLoading}
                  onClick={() => void loadRevisions()}
                  aria-label="Muat ulang riwayat versi"
                  title="Muat ulang"
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-canvas text-mute transition-colors hover:bg-subtle hover:text-ink disabled:opacity-45"
                >
                  <RefreshCw size={14} className={revisionsLoading ? 'animate-spin' : ''} aria-hidden />
                </button>
                <button
                  type="button"
                  disabled={restoringRevisionId !== null}
                  onClick={() => setHistoryOpen(false)}
                  aria-label="Tutup Riwayat Versi"
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-canvas text-mute transition-colors hover:bg-subtle hover:text-ink disabled:opacity-45"
                >
                  <X size={16} aria-hidden />
                </button>
              </div>
            </div>

            <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3.5 [overscroll-behavior:contain]">
              {revisionsError && (
                <div
                  role="alert"
                  className="mb-3 rounded-xl bg-warn-bg px-3.5 py-2.5 text-xs font-semibold text-warn-text"
                >
                  {revisionsError}
                </div>
              )}

              {revisionsLoading ? (
                <div className="space-y-2.5" aria-busy="true">
                  {[0, 1, 2, 3].map((i) => (
                    <div key={i} className="skeleton h-20 rounded-2xl border border-line" />
                  ))}
                </div>
              ) : revisions.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-line bg-canvas px-5 py-10 text-center">
                  <History size={24} className="mx-auto text-mute/70" aria-hidden />
                  <p className="mt-2.5 text-sm font-bold text-ink">Belum ada riwayat tersimpan</p>
                  <p className="mt-1 text-xs leading-relaxed text-mute">
                    Setiap kali Anda menekan <strong className="text-ink">Simpan Perubahan</strong>, snapshot versi akan tercatat otomatis di sini.
                  </p>
                </div>
              ) : (
                <ul className="space-y-2.5">
                  {revisions.map((rev, idx) => {
                    const isViewing = previewingRevision?.id === rev.id
                    const isRestoringThis = restoringRevisionId === rev.id
                    const isPreRestore = rev.label === PRE_RESTORE_REVISION_LABEL
                    const revTplMeta = rev.templateId ? getTemplateMeta(rev.templateId) : null

                    return (
                      <li
                        key={rev.id}
                        className={`rounded-2xl border p-3.5 transition-colors ${
                          isViewing
                            ? 'border-warn-text/45 bg-warn-bg/35'
                            : 'border-line bg-canvas'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-xs font-bold tabular-nums text-ink">
                                {formatRevisionTimestamp(rev.createdAt)}
                              </span>
                              <span
                                className={`inline-flex items-center rounded-full px-2 py-0.5 text-[10px] font-bold ${
                                  isPreRestore
                                    ? 'bg-warn-bg text-warn-text'
                                    : idx === 0
                                      ? 'bg-primary-bg text-primary-text'
                                      : 'bg-subtle text-mute'
                                }`}
                              >
                                {rev.label}
                              </span>
                            </div>
                            <p className="mt-1 truncate text-[11px] text-mute">
                              {[revTplMeta?.name, rev.createdBy].filter(Boolean).join(' · ') ||
                                'Snapshot NERO Studio'}
                            </p>
                          </div>
                        </div>

                        <div className="mt-3 flex items-center gap-2">
                          <button
                            type="button"
                            disabled={restoringRevisionId !== null}
                            onClick={() => {
                              if (isViewing) {
                                setPreviewingRevision(null)
                              } else {
                                setPreviewingRevision(rev)
                                setMobilePane('preview')
                              }
                            }}
                            className={`!min-h-[34px] flex-1 !rounded-xl !px-3 text-xs font-bold ${
                              isViewing ? 'btn-tint' : 'btn-soft'
                            }`}
                          >
                            <Eye size={13} aria-hidden />
                            <span>{isViewing ? 'Keluar Pratinjau' : 'Lihat'}</span>
                          </button>

                          {canEdit && (
                            <button
                              type="button"
                              disabled={restoringRevisionId !== null}
                              onClick={() => void handleRestoreRevision(rev)}
                              className="btn-primary !min-h-[34px] flex-1 !rounded-xl !px-3 text-xs font-bold"
                            >
                              {isRestoringThis ? (
                                <Loader2 size={13} className="animate-spin" aria-hidden />
                              ) : (
                                <RotateCcw size={13} aria-hidden />
                              )}
                              <span>{isRestoringThis ? 'Memulihkan…' : 'Pulihkan'}</span>
                            </button>
                          )}
                        </div>
                      </li>
                    )
                  })}
                </ul>
              )}
            </div>
          </aside>
        </div>
      )}

      {/* ==================== MODAL PRATINJAU LAYAR PENUH ==================== */}
      {fullPreviewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau Layar Penuh Undangan Digital"
          className="fixed inset-0 z-[80] flex flex-col bg-canvas"
        >
          <div className="relative z-[70] flex shrink-0 flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2.5">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-ink">
                Pratinjau Layar Penuh — {getTemplateMeta(activeCanvasTemplateId).name}
              </span>
              {!activeVariantMeta.isDefault && (
                <span className="rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-bold text-primary-text">
                  Versi: {activeVariantMeta.label}
                </span>
              )}
              {isCurrentTemplateLocked && !previewingRevision && (
                <span className="rounded-full bg-warn-bg px-2.5 py-0.5 text-[11px] font-bold text-warn-text">
                  Pratinjau · {activeTemplateRequiredTierLabel}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <div
                role="group"
                aria-label="Mode tampilan pratinjau penuh"
                className="hidden rounded-xl border border-line bg-subtle p-0.5 sm:inline-flex"
              >
                <button
                  type="button"
                  onClick={() => setFullPreviewViewport('mobile')}
                  className={`inline-flex min-h-[32px] items-center gap-1 rounded-[9px] px-2.5 text-xs font-bold ${
                    fullPreviewViewport === 'mobile'
                      ? 'bg-surface text-primary-text shadow-soft'
                      : 'text-mute hover:text-ink'
                  }`}
                >
                  <Smartphone size={13} aria-hidden /> Mobile
                </button>
                <button
                  type="button"
                  onClick={() => setFullPreviewViewport('desktop')}
                  className={`inline-flex min-h-[32px] items-center gap-1 rounded-[9px] px-2.5 text-xs font-bold ${
                    fullPreviewViewport !== 'mobile'
                      ? 'bg-surface text-primary-text shadow-soft'
                      : 'text-mute hover:text-ink'
                  }`}
                >
                  <Monitor size={13} aria-hidden /> Desktop
                </button>
              </div>
              <button
                type="button"
                onClick={() => setFullPreviewKey((k) => k + 1)}
                aria-label="Putar ulang animasi pratinjau penuh"
                title="Putar ulang animasi"
                className="btn-soft !min-h-[38px] !px-3 text-xs font-bold"
              >
                <Play size={13} aria-hidden />
                <span className="hidden sm:inline">Putar Ulang</span>
              </button>
              <button
                type="button"
                onClick={() => setFullPreviewOpen(false)}
                className="btn-soft !min-h-[38px] !px-3.5 text-xs font-bold"
              >
                <X size={15} aria-hidden /> Tutup Pratinjau
              </button>
            </div>
          </div>
          <div
            ref={fullPreviewScrollRef}
            className={`relative min-h-0 flex-1 ${
              fullPreviewViewport === 'mobile' ? 'overflow-y-auto' : 'overflow-hidden'
            }`}
          >
            <InvitationRenderer
              key={`full-${activeCanvasTemplateId}-${activeVariantMeta.id}-${fullPreviewViewport}-${fullPreviewKey}`}
              templateId={activeCanvasTemplateId}
              viewportMode={fullPreviewViewport}
              fillContainer
              config={effectivePreviewConfig}
              guest={previewGuest}
              eventName={event.name}
              eventSlug={eventVanitySlug}
              albumHref={albumHref}
              videoMode={effectiveStudioEntitlements.videoMode}
              eventEntitlements={eventEntitlements}
              wishes={previewWishes}
              onSubmitWish={handlePreviewWish}
              onSubmitRsvp={handlePreviewRsvp}
              editMode={false}
              previewInStudio={false}
              scrollContainerRef={fullPreviewScrollRef}
              forceOpened={false}
            />
          </div>
        </div>
      )}
    </section>
  )
}
