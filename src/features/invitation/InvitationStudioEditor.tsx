/**
 * NERO Digital Invitation Studio Workbench — dipakai bersama oleh Panel Admin & Portal Pengantin.
 *
 * Arsitektur Workbench 2-Tampilan (full-bleed edge-to-edge di dalam tab khusus `Studio Undangan`):
 * - Bilah Atas Tunggal (`h-14 shrink-0 border-b`):
 *   - Kiri: Switcher mode (`Katalog Tema` | `Editor Kanvas`) + nama tema aktif + indikator belum tersimpan.
 *   - Tengah (saat `Editor Kanvas`): SATU grup kontrol segaris (`Edit | Pratinjau` + pemisah + `Ponsel | Lanskap`).
 *   - Kanan: Kuota foto ringkas (`X/Y foto`), `Live ↗`, `Reset`, dan CTA `Simpan & Publikasikan`.
 * - View 1 (`Katalog Tema`): Galeri 3-kolom bergaya Viding dengan pratinjau langsung, harga per tema, & modal pembelian hybrid Console + WhatsApp.
 * - View 2 (`Editor Kanvas`):
 *   - Sidebar Inspektor Kiri fluid (`w-[300px] xl:w-[320px] 2xl:w-[360px] shrink-0 h-full border-r`) yang TIDAK PERNAH menyusut saat `Lanskap` aktif, berisi 3 tab (`Gaya` | `Seksi` | `Konten`).
 *     Di tablet/seluler (< 1024px) Inspektor menjadi laci geser (tombol `Sunting`) agar kanvas tetap penuh.
 *   - Panggung Kanvas Kanan luas berlatar titik arsitektural (`.studio-canvas-stage`):
 *     - `Ponsel`: mockup ponsel `390px` terpusat dengan bilah status terpisah + gulir internal halus.
 *     - `Lanskap`: mockup peramban desktop `1280 × 760` dengan penskalaan otomatis GPU `transform: scale(...)` via `ResizeObserver`.
 *     - Tombol ikon `Pratinjau Layar Penuh` senyap di sudut kanan bawah panggung.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  LayoutGrid,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  Monitor,
  Palette,
  RotateCcw,
  ShoppingBag,
  SlidersHorizontal,
  Smartphone,
  Trash2,
  Upload,
  X,
} from 'lucide-react'
import type { EventRecord, EventWish } from '../../data/types'
import {
  fetchEventInvitationEntitlements,
  fetchEventTemplateRequests,
  fetchInvitationTemplateCatalog,
  requestInvitationTemplatePurchase,
  saveInvitationStudio,
} from '../../data/couplePortal'
import { uploadStudioMedia } from '../../lib/mediaStorage'
import { publicInvitationUrl } from '../../lib/inviteToken'
import { useToast } from '../../components/ui'
import InvitationRenderer from './InvitationRenderer'
import StudioInspector, { StudioMusicPanel } from './StudioInspector'
import { TemplateCatalogView, TemplatePurchaseModal } from './TemplateCatalogView'
import {
  DEFAULT_INVITATION_ENTITLEMENTS,
  DEFAULT_TEMPLATE_CATALOG,
  FONT_PAIRING_OPTIONS,
  formatIdrPrice,
  getTemplateMeta,
  hydrateInvitationConfig,
  isTemplateAllowed,
  resolveTemplateAccess,
  resolveTemplateId,
  SECTION_LABELS,
  serializeInvitationConfig,
  STUDIO_SAMPLE_GUEST,
  STUDIO_SAMPLE_WISHES,
  syncInvitationConfigWithEvent,
  TEMPLATE_SHOWCASE_MEDIA,
  validateInvitationAgainstEntitlements,
  type InvitationEntitlements,
  type InvitationSectionId,
  type InvitationStudioConfig,
  type InvitationTemplateCatalogEntry,
  type InvitationTemplateId,
  type InvitationTemplateRequest,
  type StudioEditableTarget,
} from './schema'

type StudioViewMode = 'catalog' | 'canvas'
type LeftInspectorTab = 'gaya' | 'seksi' | 'konten'
type PreviewViewportMode = 'mobile' | 'landscape'

const VIRTUAL_DESKTOP_W = 1280
const VIRTUAL_DESKTOP_H = 760
const VIRTUAL_PHONE_W = 404
const VIRTUAL_PHONE_H = 700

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
  onSaved,
}: InvitationStudioEditorProps) {
  const toast = useToast()

  const [entitlements, setEntitlements] = useState<InvitationEntitlements>(
    DEFAULT_INVITATION_ENTITLEMENTS,
  )
  const [entitlementsLoading, setEntitlementsLoading] = useState(true)
  const [catalog, setCatalog] = useState<
    Record<InvitationTemplateId, InvitationTemplateCatalogEntry>
  >(() => ({ ...DEFAULT_TEMPLATE_CATALOG }))
  const [purchaseWaNumber, setPurchaseWaNumber] = useState('')
  const [templateRequests, setTemplateRequests] = useState<InvitationTemplateRequest[]>([])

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

  const [savedSnapshotKey, setSavedSnapshotKey] = useState<string>(() =>
    JSON.stringify({
      t: initialTemplate,
      c: serializeInvitationConfig(buildInitialConfig(initialTemplate)),
    }),
  )

  const [viewMode, setViewMode] = useState<StudioViewMode>('canvas')
  const [leftTab, setLeftTab] = useState<LeftInspectorTab>('gaya')
  // Tablet & seluler (< lg): Inspektor sebagai laci geser (canvas penuh sisi penuh).
  const [drawerOpen, setDrawerOpen] = useState(false)
  const [canvasMode, setCanvasMode] = useState<'edit' | 'guest'>('edit')
  const [previewViewport, setPreviewViewport] = useState<PreviewViewportMode>('mobile')
  const [fullPreviewViewport, setFullPreviewViewport] = useState<'auto' | 'mobile' | 'desktop'>(
    'auto',
  )
  const [guestPreviewKey, setGuestPreviewKey] = useState(0)
  const [selectedTarget, setSelectedTarget] = useState<StudioEditableTarget | null>(null)
  const [fullPreviewOpen, setFullPreviewOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedJustNow, setSavedJustNow] = useState(false)
  const [resetArmed, setResetArmed] = useState(false)
  const [assetUploadingKey, setAssetUploadingKey] = useState<string | null>(null)
  const [desktopBackdropUploading, setDesktopBackdropUploading] = useState(false)

  // Modal pembelian tema hybrid
  const [purchaseTargetId, setPurchaseTargetId] = useState<InvitationTemplateId | null>(null)
  const [purchaseSubmitting, setPurchaseSubmitting] = useState(false)

  // Penskalaan responsif panggung kanvas (ResizeObserver + GPU transform)
  const stageBoxRef = useRef<HTMLDivElement>(null)
  const [stageSize, setStageSize] = useState({ width: 0, height: 0 })

  // Observasi langsung node panggung kanvas lewat callback ref agar ResizeObserver
  // selalu memasang ulang saat panggung dipasang (mis. setelah laci ditutup / sidebar menyempit).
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

  // Tutup laci Inspektor di tablet/seluler dengan Escape.
  useEffect(() => {
    if (!drawerOpen) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setDrawerOpen(false)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [drawerOpen])

  // Tutup laci otomatis saat layar melebar ke laptop/desktop (>= 1024px).
  useEffect(() => {
    if (typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia('(min-width: 1024px)')
    const onChange = (e: MediaQueryListEvent) => {
      if (e.matches) setDrawerOpen(false)
    }
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [])

  // Kunci gulir halaman saat laci Inspektor terbuka agar latar belakang tidak ikut bergulir.
  useEffect(() => {
    if (!drawerOpen) return
    const prev = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    return () => {
      document.body.style.overflow = prev
    }
  }, [drawerOpen])

  // Amati ukuran panggung kanvas secara real-time untuk penskalaan Lanskap & Ponsel.
  // `stageNode` berubah setiap kali panggung dipasang ulang (laci ditutup, sidebar menyempit).
  useEffect(() => {
    const node = stageNode
    if (!node || typeof ResizeObserver === 'undefined') return
    const update = () => {
      const rect = node.getBoundingClientRect()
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
  }, [stageNode, viewMode, previewViewport])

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
      setSavedSnapshotKey(
        JSON.stringify({ t: nextTpl, c: serializeInvitationConfig(hydrated) }),
      )
      setSavedJustNow(false)
      setResetArmed(false)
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
          setSavedSnapshotKey(
            JSON.stringify({ t: templateId, c: serializeInvitationConfig(nextHydrated) }),
          )
        }
        return nextHydrated
      })
      prevEventRef.current = { id: event.id, name: event.name, date: event.date }
    }
  }, [event.id, event.name, event.date, event.invitationTemplate, event.invitationConfig, event.welcomeBackdropUrls, templateId])

  // Muat hak akses tema, katalog harga, nomor WA NERO, & status permintaan pembelian acara
  const loadCatalogAndAccess = useCallback(async (targetEventId: string) => {
    setEntitlementsLoading(true)
    const [entRes, catRes, reqRes] = await Promise.all([
      fetchEventInvitationEntitlements(targetEventId),
      fetchInvitationTemplateCatalog(),
      fetchEventTemplateRequests(targetEventId),
    ])
    setEntitlementsLoading(false)
    if (entRes.ok) setEntitlements(entRes.data)
    if (catRes.ok) {
      setCatalog(catRes.data.catalog)
      setPurchaseWaNumber(catRes.data.purchaseWhatsappNumber)
    }
    if (reqRes.ok) setTemplateRequests(reqRes.data)
  }, [])

  useEffect(() => {
    let alive = true
    setEntitlementsLoading(true)
    void Promise.all([
      fetchEventInvitationEntitlements(event.id),
      fetchInvitationTemplateCatalog(),
      fetchEventTemplateRequests(event.id),
    ]).then(([entRes, catRes, reqRes]) => {
      if (!alive) return
      setEntitlementsLoading(false)
      if (entRes.ok) setEntitlements(entRes.data)
      if (catRes.ok) {
        setCatalog(catRes.data.catalog)
        setPurchaseWaNumber(catRes.data.purchaseWhatsappNumber)
      }
      if (reqRes.ok) setTemplateRequests(reqRes.data)
    })
    return () => {
      alive = false
    }
  }, [event.id, event.allowedInvitationTemplates])

  const currentSerialized = useMemo(() => serializeInvitationConfig(config), [config])
  const currentSnapshotKey = useMemo(
    () => JSON.stringify({ t: templateId, c: currentSerialized }),
    [templateId, currentSerialized],
  )
  const dirty = currentSnapshotKey !== savedSnapshotKey
  dirtyRef.current = dirty

  const validation = useMemo(
    () =>
      validateInvitationAgainstEntitlements({
        templateId,
        config,
        entitlements,
      }),
    [templateId, config, entitlements],
  )

  const activeTemplateMeta = getTemplateMeta(templateId)
  const activeAccess = useMemo(
    () =>
      resolveTemplateAccess({
        templateId,
        allowedTemplates: entitlements.allowedTemplates,
        catalog,
        requests: templateRequests,
      }),
    [templateId, entitlements.allowedTemplates, catalog, templateRequests],
  )
  const isCurrentTemplateLocked = !activeAccess.unlocked

  const previewGuest = useMemo(() => {
    if (!sampleGuest) return STUDIO_SAMPLE_GUEST
    return {
      id: sampleGuest.id,
      title: sampleGuest.title,
      name: sampleGuest.name,
      peopleInvited: sampleGuest.peopleInvited,
      inviteToken: sampleGuest.inviteToken,
      rsvpStatus: 'attending' as const,
      rsvpPax: sampleGuest.peopleInvited,
      rsvpNote: null,
      rsvpAt: null,
      tableName: sampleGuest.tableName ?? null,
    }
  }, [sampleGuest])

  const previewWishes = useMemo(
    () => (approvedWishes && approvedWishes.length > 0 ? approvedWishes : STUDIO_SAMPLE_WISHES),
    [approvedWishes],
  )

  const albumHref = albumSlug ? `/a/${encodeURIComponent(albumSlug)}` : '/a/album-acara'

  const updateConfig = (updater: (prev: InvitationStudioConfig) => InvitationStudioConfig) => {
    setSavedJustNow(false)
    setConfig(updater)
  }

  const handleSelectTemplate = (nextId: InvitationTemplateId) => {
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

  const handleToggleSection = (id: InvitationSectionId) => {
    updateConfig((prev) => ({
      ...prev,
      sections: prev.sections.map((s) => (s.id === id ? { ...s, visible: !s.visible } : s)),
    }))
  }

  const handleCanvasSelectTarget = (target: StudioEditableTarget) => {
    setSelectedTarget(target)
    setLeftTab('konten')
    // Di tablet/seluler, ketuk seksi pada kanvas langsung membuka laci Inspektor.
    if (typeof window !== 'undefined' && window.matchMedia && !window.matchMedia('(min-width: 1024px)').matches) {
      setDrawerOpen(true)
    }
  }

  const handleSave = async () => {
    if (!canEdit || saving) return
    if (!validation.ok) {
      toast(validation.message)
      return
    }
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
    setSavedSnapshotKey(currentSnapshotKey)
    setSavedJustNow(true)
    onSaved?.({
      invitationTemplate: res.data.invitationTemplate,
      invitationConfig: res.data.invitationConfig,
    })
    toast('Undangan digital disimpan & dipublikasikan')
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
    const allowedFallback = isTemplateAllowed(templateId, entitlements.allowedTemplates)
      ? templateId
      : entitlements.allowedTemplates[0] ?? 'ivory-editorial'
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
    toast('Kanvas dikembalikan ke setelan bawaan (klik Simpan untuk menerbitkan)')
  }

  const handleUploadDesktopBackdrop = async (file?: File) => {
    if (!file || desktopBackdropUploading || !canEdit) return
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

  const handleSubmitPurchaseRequest = async (targetTpl: InvitationTemplateId, note: string) => {
    setPurchaseSubmitting(true)
    const res = await requestInvitationTemplatePurchase({
      eventId: event.id,
      templateId: targetTpl,
      note,
    })
    setPurchaseSubmitting(false)
    if (!res.ok) {
      return { ok: false, message: res.message }
    }
    setTemplateRequests((prev) => {
      const filtered = prev.filter((r) => r.id !== res.data.request.id)
      return [res.data.request, ...filtered]
    })
    toast(
      res.data.alreadyPending
        ? 'Permintaan pembelian tema diperbarui'
        : 'Permintaan pembelian tema terkirim ke tim NERO',
    )
    void loadCatalogAndAccess(event.id)
    return { ok: true, request: res.data.request }
  }

  const canPublish = canEdit && validation.ok && dirty && !saving

  // Hitung faktor skala GPU untuk Lanskap (1280×760) & Ponsel (404×700)
  const landscapeScale = useMemo(() => {
    if (stageSize.width <= 0 || stageSize.height <= 0) return 0.6
    const availW = Math.max(240, stageSize.width - 40)
    const availH = Math.max(220, stageSize.height - 40)
    return Math.max(0.25, Math.min(1, availW / VIRTUAL_DESKTOP_W, availH / VIRTUAL_DESKTOP_H))
  }, [stageSize.width, stageSize.height])

  const phoneScale = useMemo(() => {
    if (stageSize.width <= 0 || stageSize.height <= 0) return 1
    const availW = Math.max(240, stageSize.width - 32)
    const availH = Math.max(320, stageSize.height - 32)
    const raw = Math.min(1, availW / VIRTUAL_PHONE_W, availH / VIRTUAL_PHONE_H)
    return raw >= 0.985 ? 1 : Math.max(0.55, raw)
  }, [stageSize.width, stageSize.height])

  const purchasePendingReq = useMemo(() => {
    if (!purchaseTargetId) return null
    return (
      templateRequests.find(
        (r) => r.templateId === purchaseTargetId && r.status === 'pending',
      ) ?? null
    )
  }, [purchaseTargetId, templateRequests])

  const activeMedia = TEMPLATE_SHOWCASE_MEDIA[templateId]

  // Isi tab Inspektor (Gaya | Seksi | Konten) — dipakai bersama di sidebar laptop & laci tablet.
  const inspectorBody = (
    <>
        {/* 1. TAB GAYA (Ringkas, tanpa kartu poster template) */}
        {leftTab === 'gaya' && (
          <div className="space-y-4">
            {/* Baris 1-baris Tema Aktif + Ganti Tema -> Katalog Tema */}
            <div className="flex items-center justify-between gap-2.5 rounded-2xl border border-line bg-canvas p-3">
              <div className="flex min-w-0 items-center gap-2.5">
                <img
                  src={activeMedia.thumbnail}
                  alt={activeTemplateMeta.name}
                  className="h-11 w-9 shrink-0 rounded-lg object-cover ring-1 ring-line"
                />
                <div className="min-w-0">
                  <p className="text-[11px] font-medium text-mute">Tema aktif</p>
                  <p className="truncate text-xs font-bold text-ink">
                    {activeTemplateMeta.name}
                  </p>
                  <p className="truncate text-[10.5px] text-mute">
                    {activeTemplateMeta.craftTag}
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setViewMode('catalog')}
                className="btn-soft !min-h-[34px] shrink-0 !px-2.5 text-xs font-bold"
              >
                Ganti Tema
              </button>
            </div>

            {/* Aksen Warna Terkurasi */}
            <div className="space-y-2.5 rounded-2xl border border-line bg-canvas p-3.5">
              <p className="text-xs font-bold text-ink">Warna Aksen</p>
              <div className="grid grid-cols-2 gap-1.5">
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
                      className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl border px-2.5 text-left text-xs font-semibold transition-[border-color,background-color] duration-150 ${
                        active
                          ? 'border-primary-solid bg-surface text-ink shadow-soft'
                          : 'border-line bg-surface/65 text-mute hover:text-ink'
                      }`}
                    >
                      <span
                        className="h-3.5 w-3.5 shrink-0 rounded-full border border-black/15"
                        style={{ backgroundColor: preset.hex }}
                        aria-hidden
                      />
                      <span className="truncate">{preset.label}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Karakter Tipografi */}
            <div className="space-y-2 rounded-2xl border border-line bg-canvas p-3.5">
              <p className="text-xs font-bold text-ink">Karakter Tipografi</p>
              <div className="space-y-1.5">
                {FONT_PAIRING_OPTIONS.map((opt) => {
                  const active = config.style.fontPairing === opt.id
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
                      className={`flex w-full flex-col rounded-xl border px-3 py-2 text-left transition-[border-color,background-color] duration-150 ${
                        active
                          ? 'border-primary-solid bg-primary-bg/45 text-primary-text'
                          : 'border-line bg-surface text-ink hover:bg-subtle'
                      }`}
                    >
                      <span className="text-xs font-bold">{opt.label}</span>
                      <span className="text-[11px] opacity-80">{opt.hint}</span>
                    </button>
                  )
                })}
              </div>
            </div>

            {/* Nuansa Foto Sampul */}
            <div className="space-y-2 rounded-2xl border border-line bg-canvas p-3.5">
              <p className="text-xs font-bold text-ink">Nuansa Foto Sampul</p>
              <div className="grid grid-cols-3 gap-1.5">
                {(
                  [
                    { id: 'soft', label: 'Lembut' },
                    { id: 'dramatic', label: 'Dramatis' },
                    { id: 'light', label: 'Terang' },
                  ] as const
                ).map((scrim) => (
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
                    className={`min-h-[36px] rounded-xl border text-xs font-bold transition-[border-color,background-color] duration-150 ${
                      config.style.coverScrim === scrim.id
                        ? 'border-primary-solid bg-primary-bg text-primary-text'
                        : 'border-line bg-surface text-mute hover:text-ink'
                    }`}
                  >
                    {scrim.label}
                  </button>
                ))}
              </div>
              <p className="text-[11px] leading-relaxed text-mute">
                Sesuaikan kontras teks sampul dengan pencahayaan foto utama Anda.
              </p>
            </div>

            {/* Foto Latar Desktop / Lanskap */}
            <div className="space-y-2.5 rounded-2xl border border-line bg-canvas p-3.5">
              <div className="flex flex-wrap items-start justify-between gap-2">
                <div className="min-w-0 flex-1">
                  <span className="flex items-center gap-1.5 text-xs font-bold text-ink">
                    <Monitor size={13} className="text-primary-text" aria-hidden />
                    Foto Latar Lanskap
                  </span>
                  <p className="mt-0.5 text-[11px] text-mute">
                    Opsional · memakai galeri/bawaan bila kosong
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
                <div className="flex items-center gap-1.5">
                  {config.desktopBackdropUrl && (
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() =>
                        updateConfig((p) => ({ ...p, desktopBackdropUrl: '' }))
                      }
                      aria-label="Hapus foto latar desktop"
                      className="btn-soft !min-h-[34px] !px-2 text-[11px] text-absent-text"
                    >
                      <Trash2 size={12} aria-hidden />
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={!canEdit || desktopBackdropUploading}
                    onClick={() => desktopBackdropInputRef.current?.click()}
                    className="btn-soft !min-h-[34px] !px-2.5 text-[11px] font-bold"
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

            {/* Musik Latar */}
            <StudioMusicPanel
              eventId={event.id}
              music={config.music}
              disabled={!canEdit}
              onChange={updateConfig}
              onNotify={toast}
            />

            {/* Aset Lapisan Kustom (khusus Keraton Royal) */}
            {activeTemplateMeta.supports25dAssets && (
              <details className="rounded-2xl border border-line bg-canvas p-3.5">
                <summary className="cursor-pointer text-xs font-bold text-ink">
                  Aset Lapisan Kustom (Opsional)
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
                      { key: 'motionOverlayUrl', label: 'Lapisan Gerak (WebM/MP4)', accept: 'video/webm,video/mp4' },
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

        {/* 2. TAB SEKSI (Urutkan & Tampilkan/Sembunyikan) */}
        {leftTab === 'seksi' && (
          <div className="space-y-2">
            <button
              type="button"
              onClick={() => {
                setSelectedTarget('cover')
                setLeftTab('konten')
              }}
              className={`flex w-full items-center justify-between gap-2 rounded-2xl border px-3 py-2.5 text-left transition-colors ${
                selectedTarget === 'cover'
                  ? 'border-primary-solid bg-primary-bg/40'
                  : 'border-line bg-canvas hover:bg-subtle/60'
              }`}
            >
              <div className="min-w-0">
                <p className="text-xs font-bold text-ink">Sampul Pembuka</p>
                <p className="truncate text-[11px] text-mute">
                  Nama tamu personal &amp; tombol Buka Undangan
                </p>
              </div>
              <span className="shrink-0 rounded-full bg-primary-bg px-2 py-0.5 text-[10px] font-bold text-primary-text">
                Utama
              </span>
            </button>

            {config.sections.map((sec, idx) => {
              const meta = SECTION_LABELS[sec.id]
              const selected = selectedTarget === sec.id
              return (
                <div
                  key={sec.id}
                  className={`flex items-center justify-between gap-1.5 rounded-2xl border px-3 py-2 ${
                    selected
                      ? 'border-primary-solid bg-primary-bg/30'
                      : 'border-line bg-canvas'
                  } ${!sec.visible ? 'opacity-65' : ''}`}
                >
                  <button
                    type="button"
                    onClick={() => {
                      setSelectedTarget(sec.id)
                      setLeftTab('konten')
                    }}
                    className="min-w-0 flex-1 text-left"
                  >
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate text-xs font-bold text-ink">{meta.label}</p>
                      {sec.id === 'gallery' && (
                        <span className="rounded-full bg-subtle px-1.5 py-0.5 text-[10px] font-bold tabular-nums text-mute">
                          {config.gallery.photos.length}/{entitlements.maxInvitationPhotos}
                        </span>
                      )}
                    </div>
                    <p className="mt-0.5 truncate text-[10.5px] text-mute">
                      {meta.description}
                    </p>
                  </button>

                  <div className="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      disabled={!canEdit || idx === 0}
                      onClick={() => handleMoveSection(sec.id, -1)}
                      aria-label={`Naikkan ${meta.label}`}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface text-mute hover:text-ink disabled:opacity-30"
                    >
                      <ArrowUp size={13} aria-hidden />
                    </button>
                    <button
                      type="button"
                      disabled={!canEdit || idx === config.sections.length - 1}
                      onClick={() => handleMoveSection(sec.id, 1)}
                      aria-label={`Turunkan ${meta.label}`}
                      className="flex h-7 w-7 items-center justify-center rounded-lg border border-line bg-surface text-mute hover:text-ink disabled:opacity-30"
                    >
                      <ArrowDown size={13} aria-hidden />
                    </button>
                    <button
                      type="button"
                      disabled={!canEdit}
                      onClick={() => handleToggleSection(sec.id)}
                      aria-label={
                        sec.visible
                          ? `Sembunyikan ${meta.label}`
                          : `Tampilkan ${meta.label}`
                      }
                      className={`flex h-7 w-7 items-center justify-center rounded-lg border ${
                        sec.visible
                          ? 'border-primary-solid/35 bg-primary-bg text-primary-text'
                          : 'border-line bg-surface text-mute'
                      }`}
                    >
                      {sec.visible ? (
                        <Eye size={13} aria-hidden />
                      ) : (
                        <EyeOff size={13} aria-hidden />
                      )}
                    </button>
                  </div>
                </div>
              )
            })}
          </div>
        )}

        {/* 3. TAB KONTEN (Inspektor Kontekstual) */}
        {leftTab === 'konten' && (
          <StudioInspector
            eventId={event.id}
            eventName={event.name}
            eventDate={event.date}
            target={selectedTarget ?? 'cover'}
            config={config}
            entitlements={entitlements}
            disabled={!canEdit}
            onChange={updateConfig}
            onSelectTarget={setSelectedTarget}
            onNotify={toast}
          />
        )}
    </>
  )

  // Isi panggung kanvas (mockup Ponsel / Lanskap + tombol pratinjau layar penuh).
  const stageContent = (
    <>
        {previewViewport === 'mobile' ? (
          /* Ponsel 390px: pas di tengah panggung, skala otomatis hanya bila layar pendek */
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
              <div className="flex h-full flex-col overflow-hidden rounded-[37px] bg-[#0B0C0C]">
                {/* Dedicated Non-Overlapping Status Bar */}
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

                {/* Viewport Ponsel Bergulir */}
                <div
                  ref={phoneViewportRef}
                  className="relative min-h-0 flex-1 overflow-y-auto overflow-x-hidden [overscroll-behavior:contain]"
                >
                  <InvitationRenderer
                    key={`mob-${templateId}-${canvasMode}-${guestPreviewKey}`}
                    templateId={templateId}
                    viewportMode="mobile"
                    config={config}
                    guest={previewGuest}
                    eventName={event.name}
                    albumHref={albumHref}
                    videoMode={entitlements.videoMode}
                    wishes={previewWishes}
                    editMode={canvasMode === 'edit'}
                    previewInStudio
                    scrollContainerRef={phoneViewportRef}
                    forceOpened={canvasMode === 'edit'}
                    selectedTarget={selectedTarget}
                    onSelectTarget={handleCanvasSelectTarget}
                    onMoveSection={handleMoveSection}
                    onToggleSection={handleToggleSection}
                  />
                </div>
              </div>
            </div>
          </div>
        ) : (
          /* Lanskap: Virtual Browser Desktop 1280 × 760 diskalakan presisi via ResizeObserver + GPU transform */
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
              {/* Browser Chrome Top Bar (36px, non-overlapping) */}
              <div
                aria-hidden
                className="flex h-9 shrink-0 select-none items-center justify-between border-b border-white/10 bg-[#141517] px-4"
              >
                <div className="flex items-center gap-1.5">
                  <span className="h-2.5 w-2.5 rounded-full bg-white/25" />
                  <span className="h-2.5 w-2.5 rounded-full bg-white/25" />
                  <span className="h-2.5 w-2.5 rounded-full bg-white/25" />
                </div>
                <span className="rounded-md bg-white/10 px-3.5 py-0.5 font-mono text-[11px] text-white/75">
                  nero.id/i/{previewGuest.inviteToken}
                </span>
                <span className="w-10" />
              </div>

              <div className="min-h-0 flex-1">
                <InvitationRenderer
                  key={`desk-${templateId}-${canvasMode}-${guestPreviewKey}`}
                  templateId={templateId}
                  viewportMode="desktop"
                  fillContainer
                  config={config}
                  guest={previewGuest}
                  eventName={event.name}
                  albumHref={albumHref}
                  videoMode={entitlements.videoMode}
                  wishes={previewWishes}
                  editMode={canvasMode === 'edit'}
                  previewInStudio
                  forceOpened={canvasMode === 'edit'}
                  selectedTarget={selectedTarget}
                  onSelectTarget={handleCanvasSelectTarget}
                  onMoveSection={handleMoveSection}
                  onToggleSection={handleToggleSection}
                />
              </div>
            </div>
          </div>
        )}

        {/* Discreet Corner Icon Button: Pratinjau Layar Penuh */}
        <button
          type="button"
          onClick={() => {
            setFullPreviewViewport(previewViewport === 'landscape' ? 'desktop' : 'mobile')
            setFullPreviewOpen(true)
          }}
          aria-label="Pratinjau Layar Penuh"
          title="Pratinjau Layar Penuh"
          className="absolute bottom-3.5 right-3.5 z-20 flex h-10 w-10 items-center justify-center rounded-xl border border-line bg-surface text-ink shadow-soft transition-[transform,background-color] duration-150 hover:bg-subtle active:scale-[0.95]"
        >
          <Maximize2 size={16} aria-hidden />
        </button>
    </>
  )


  return (
    <section
      aria-label="Studio Undangan Digital"
      className="flex h-full min-h-0 w-full flex-1 flex-col overflow-hidden bg-canvas"
    >
      {/* ==================== A. UNIFIED SINGLE-ROW TOP STUDIO BAR ==================== */}
      <div className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-line bg-surface px-2.5 py-1.5 sm:px-3.5">
        {/* Kiri: Switcher Mode (Katalog Tema | Editor Kanvas) + Nama Tema Aktif + Status Simpan */}
        <div className="flex min-w-0 items-center gap-2.5">
          <div
            role="tablist"
            aria-label="Mode Studio Undangan"
            className="inline-flex shrink-0 rounded-xl border border-line bg-subtle p-0.5"
          >
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'catalog'}
              onClick={() => setViewMode('catalog')}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
                viewMode === 'catalog'
                  ? 'bg-surface text-primary-text shadow-soft'
                  : 'text-mute hover:text-ink'
              }`}
            >
              <LayoutGrid size={13} aria-hidden />
              <span>Katalog Tema</span>
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={viewMode === 'canvas'}
              onClick={() => setViewMode('canvas')}
              className={`inline-flex min-h-[34px] items-center gap-1.5 rounded-[10px] px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
                viewMode === 'canvas'
                  ? 'bg-surface text-primary-text shadow-soft'
                  : 'text-mute hover:text-ink'
              }`}
            >
              <SlidersHorizontal size={13} aria-hidden />
              <span>Editor Kanvas</span>
            </button>
          </div>

          <div className="hidden min-w-0 items-center gap-2 lg:flex">
            <span className="max-w-[11rem] truncate text-xs font-bold text-ink xl:max-w-[16rem]">
              {activeTemplateMeta.name}
            </span>
            {dirty ? (
              <span className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-warn-bg px-2 py-0.5 text-[11px] font-bold text-warn-text">
                <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-warn-text" />
                <span>Belum disimpan</span>
              </span>
            ) : savedJustNow ? (
              <span className="inline-flex shrink-0 items-center gap-1 rounded-full bg-primary-bg px-2 py-0.5 text-[11px] font-bold text-primary-text">
                <Check size={11} aria-hidden />
                <span>Terbit</span>
              </span>
            ) : null}
          </div>
        </div>

        {/* Tengah (saat Editor Kanvas): SATU grup kontrol segaris (Edit | Pratinjau | Ponsel | Lanskap) */}
        {viewMode === 'canvas' && (
          <div className="hidden items-center rounded-xl border border-line bg-subtle p-0.5 md:inline-flex">
            <div role="group" aria-label="Mode interaksi kanvas" className="inline-flex items-center">
              <button
                type="button"
                aria-pressed={canvasMode === 'edit'}
                onClick={() => setCanvasMode('edit')}
                className={`min-h-[32px] rounded-[9px] px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
                  canvasMode === 'edit'
                    ? 'bg-surface text-ink shadow-soft'
                    : 'text-mute hover:text-ink'
                }`}
              >
                Edit
              </button>
              <button
                type="button"
                aria-pressed={canvasMode === 'guest'}
                onClick={() => {
                  setCanvasMode('guest')
                  setGuestPreviewKey((k) => k + 1)
                }}
                className={`min-h-[32px] rounded-[9px] px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
                  canvasMode === 'guest'
                    ? 'bg-surface text-ink shadow-soft'
                    : 'text-mute hover:text-ink'
                }`}
              >
                Pratinjau
              </button>
            </div>

            <span aria-hidden className="mx-1 h-4 w-px bg-line" />

            <div role="group" aria-label="Ukuran layar pratinjau" className="inline-flex items-center">
              <button
                type="button"
                aria-pressed={previewViewport === 'mobile'}
                onClick={() => setPreviewViewport('mobile')}
                className={`inline-flex min-h-[32px] items-center gap-1 rounded-[9px] px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
                  previewViewport === 'mobile'
                    ? 'bg-surface text-primary-text shadow-soft'
                    : 'text-mute hover:text-ink'
                }`}
              >
                <Smartphone size={12} aria-hidden />
                <span>Ponsel</span>
              </button>
              <button
                type="button"
                aria-pressed={previewViewport === 'landscape'}
                onClick={() => setPreviewViewport('landscape')}
                className={`inline-flex min-h-[32px] items-center gap-1 rounded-[9px] px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
                  previewViewport === 'landscape'
                    ? 'bg-surface text-primary-text shadow-soft'
                    : 'text-mute hover:text-ink'
                }`}
              >
                <Monitor size={12} aria-hidden />
                <span>Lanskap</span>
              </button>
            </div>
          </div>
        )}

        {/* Kanan: Kuota foto ringkas, Live ↗, Reset, & CTA Simpan & Publikasikan */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {!entitlementsLoading && (
            <span className="hidden rounded-full bg-subtle px-2.5 py-1 text-[11px] font-semibold tabular-nums text-mute xl:inline-flex">
              {config.gallery.photos.length}/{entitlements.maxInvitationPhotos} foto
            </span>
          )}

          {sampleGuest?.inviteToken && event.moduleFlags.invitation && (
            <a
              href={publicInvitationUrl(sampleGuest.inviteToken)}
              target="_blank"
              rel="noopener noreferrer"
              className="btn-soft !min-h-[36px] !px-2.5 text-xs font-bold"
              title="Buka halaman undangan publik"
            >
              <span>Live</span>
              <ExternalLink size={12} aria-hidden />
            </a>
          )}

          {canEdit && (
            <button
              type="button"
              disabled={saving}
              onClick={handleResetDefaults}
              className={`!min-h-[36px] !px-2.5 text-xs font-bold ${
                resetArmed ? 'btn-danger' : 'btn-soft'
              }`}
              title="Kembalikan ke setelan bawaan"
            >
              <RotateCcw size={13} aria-hidden />
              <span className="hidden sm:inline">{resetArmed ? 'Reset?' : 'Reset'}</span>
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              disabled={!canPublish}
              onClick={() => void handleSave()}
              className="btn-primary !min-h-[36px] !px-3.5 text-xs font-bold"
            >
              {saving ? (
                <Loader2 size={14} className="animate-spin" aria-hidden />
              ) : isCurrentTemplateLocked ? (
                <Lock size={13} aria-hidden />
              ) : (
                <Check size={14} aria-hidden />
              )}
              <span>{saving ? 'Menyimpan…' : 'Simpan & Publikasikan'}</span>
            </button>
          )}
        </div>
      </div>

      {/* ==================== B. VIEW 1 — KATALOG TEMA ==================== */}
      {viewMode === 'catalog' ? (
        <TemplateCatalogView
          activeTemplateId={templateId}
          allowedTemplates={entitlements.allowedTemplates}
          catalog={catalog}
          requests={templateRequests}
          coupleTitle={config.cover.title}
          dateLabel={config.cover.dateLabel}
          canEdit={canEdit}
          onUseTemplate={(nextId) => {
            handleSelectTemplate(nextId)
            setCanvasMode('edit')
            setViewMode('canvas')
            setDrawerOpen(false)
          }}
          onPreviewTemplate={(nextId) => {
            handleSelectTemplate(nextId)
            setCanvasMode('guest')
            setGuestPreviewKey((k) => k + 1)
            setViewMode('canvas')
            setDrawerOpen(false)
          }}
          onRequestPurchase={(nextId) => {
            setPurchaseTargetId(nextId)
          }}
        />
      ) : (
        /* ==================== C. VIEW 2 — EDITOR KANVAS ==================== */
        <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
          {/* Bar Peringatan Kuota / Tema Berbayar Terkunci (tetap tipis, bukan overlay di atas kanvas) */}
          {!validation.ok && (
            <div
              role="status"
              className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-line bg-warn-bg/85 px-4 py-2 text-xs font-semibold text-warn-text"
            >
              <span className="flex min-w-0 items-center gap-2">
                <Lock size={13} className="shrink-0" aria-hidden />
                <span className="truncate">
                  {isCurrentTemplateLocked
                    ? `Pratinjau ${activeTemplateMeta.name} (${formatIdrPrice(activeAccess.priceIdr)}) — publikasi terkunci sampai tema dibuka.`
                    : validation.message}
                </span>
              </span>
              {isCurrentTemplateLocked && (
                <div className="flex shrink-0 items-center gap-1.5">
                  {canEdit && (
                    <button
                      type="button"
                      onClick={() => setPurchaseTargetId(templateId)}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-lg bg-primary-solid px-2.5 text-[11px] font-bold text-white transition-transform duration-150 active:scale-[0.97]"
                    >
                      <ShoppingBag size={12} aria-hidden />
                      <span>
                        {activeAccess.status === 'pending'
                          ? 'Konfirmasi WA'
                          : `Ajukan Pembelian (${formatIdrPrice(activeAccess.priceIdr)})`}
                      </span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() =>
                      handleSelectTemplate(entitlements.allowedTemplates[0] ?? 'ivory-editorial')
                    }
                    className="inline-flex min-h-[30px] items-center rounded-lg bg-surface px-2.5 text-[11px] font-bold text-ink ring-1 ring-line"
                  >
                    Kembali ke Tema Aktif
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Bilah ringkas tablet/seluler (< lg): buka laci Inspektor + quick Edit/Pratinjau */}
          <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line bg-surface px-3 py-2 lg:hidden">
            <button
              type="button"
              onClick={() => setDrawerOpen(true)}
              aria-expanded={drawerOpen}
              aria-controls="studio-inspector-drawer"
              className="inline-flex min-h-[38px] items-center gap-1.5 rounded-xl border border-line bg-canvas px-3 text-xs font-bold text-ink transition-transform duration-150 active:scale-[0.97]"
            >
              <SlidersHorizontal size={14} aria-hidden />
              <span>Sunting</span>
            </button>

            <div className="flex flex-wrap items-center gap-1.5">
              <div className="inline-flex rounded-xl bg-subtle p-0.5">
                <button
                  type="button"
                  aria-pressed={canvasMode === 'edit'}
                  onClick={() => setCanvasMode('edit')}
                  className={`min-h-[32px] rounded-[9px] px-3 text-xs font-bold transition-[background-color,color] duration-150 ${
                    canvasMode === 'edit' ? 'bg-surface text-ink shadow-soft' : 'text-mute'
                  }`}
                >
                  Edit
                </button>
                <button
                  type="button"
                  aria-pressed={canvasMode === 'guest'}
                  onClick={() => {
                    setCanvasMode('guest')
                    setGuestPreviewKey((k) => k + 1)
                  }}
                  className={`min-h-[32px] rounded-[9px] px-3 text-xs font-bold transition-[background-color,color] duration-150 ${
                    canvasMode === 'guest' ? 'bg-surface text-ink shadow-soft' : 'text-mute'
                  }`}
                >
                  Pratinjau
                </button>
              </div>

              <div className="inline-flex rounded-xl bg-subtle p-0.5 md:hidden">
                <button
                  type="button"
                  aria-pressed={previewViewport === 'mobile'}
                  onClick={() => setPreviewViewport('mobile')}
                  className={`inline-flex min-h-[32px] items-center gap-1 rounded-[9px] px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
                    previewViewport === 'mobile'
                      ? 'bg-surface text-primary-text shadow-soft'
                      : 'text-mute'
                  }`}
                >
                  <Smartphone size={12} aria-hidden />
                  <span>Ponsel</span>
                </button>
                <button
                  type="button"
                  aria-pressed={previewViewport === 'landscape'}
                  onClick={() => setPreviewViewport('landscape')}
                  className={`inline-flex min-h-[32px] items-center gap-1 rounded-[9px] px-2.5 text-xs font-bold transition-[background-color,color] duration-150 ${
                    previewViewport === 'landscape'
                      ? 'bg-surface text-primary-text shadow-soft'
                      : 'text-mute'
                  }`}
                >
                  <Monitor size={12} aria-hidden />
                  <span>Lanskap</span>
                </button>
              </div>
            </div>
          </div>

          {/* SPLIT WORKBENCH — Laptop/Desktop: Inspektor fluid + panggung kanvas.
              Tablet/seluler (< lg): kanvas penuh + laci geser Inspektor. */}
          <div className="flex min-h-0 flex-1 flex-col overflow-hidden lg:flex-row">
            {/* LEFT INSPECTOR SIDEBAR (laptop/desktop >= lg, fluid width) */}
            <aside
              aria-label="Inspektor Studio Undangan"
              className="hidden h-full min-h-0 w-[300px] shrink-0 flex-col border-r border-line bg-surface lg:flex lg:w-[300px] xl:w-[320px] 2xl:w-[360px]"
            >
              {/* Sticky 3-Tab Bar: Gaya | Seksi | Konten */}
              <div className="shrink-0 border-b border-line px-3 py-2.5">
                <div
                  role="tablist"
                  aria-label="Tab inspektor"
                  className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-subtle p-0.5"
                >
                  {(
                    [
                      { id: 'gaya', label: 'Gaya', Icon: Palette },
                      { id: 'seksi', label: 'Seksi', Icon: Layers },
                      { id: 'konten', label: 'Konten', Icon: SlidersHorizontal },
                    ] as const
                  ).map(({ id, label, Icon }) => {
                    const active = leftTab === id
                    return (
                      <button
                        key={id}
                        type="button"
                        role="tab"
                        aria-selected={active}
                        onClick={() => setLeftTab(id)}
                        className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-[10px] px-2 text-xs font-bold transition-[background-color,color] duration-150 ${
                          active
                            ? 'bg-surface text-primary-text shadow-soft'
                            : 'text-mute hover:text-ink'
                        }`}
                      >
                        <Icon size={13} aria-hidden />
                        <span>{label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Scrollable Inspector Content (hanya panel ini yang bergulir) */}
              <div className="min-h-0 flex-1 overflow-y-auto p-4 [overscroll-behavior:contain]">
                {inspectorBody}
              </div>
            </aside>

            {/* RIGHT EXPANSIVE DOT-GRID CANVAS STAGE — penuh di semua ukuran layar */}
            <div
              ref={attachStageBox}
              className="studio-canvas-stage relative flex min-h-0 min-w-0 flex-1 items-center justify-center overflow-hidden p-4"
            >
              {stageContent}
            </div>
          </div>

          {/* LACI INSPEKTOR (tablet & seluler < lg): slide-over kanan, kanvas tetap penuh */}
          {drawerOpen && (
            <div
              id="studio-inspector-drawer"
              className="fixed inset-0 z-[70] flex lg:hidden"
              role="dialog"
              aria-modal="true"
              aria-label="Laci Inspektor Studio"
            >
              <div
                className="animate-fade absolute inset-0 bg-[var(--scrim-backdrop)]"
                onClick={() => setDrawerOpen(false)}
                aria-hidden
              />
              <aside
                aria-label="Inspektor Studio Undangan"
                className="relative ml-auto flex h-full w-[min(24rem,92vw)] flex-col border-l border-line bg-surface shadow-soft"
              >
                <div className="flex shrink-0 items-center justify-between gap-2 border-b border-line px-3 py-2">
                  <span className="text-sm font-bold text-ink">Inspektor</span>
                  <button
                    type="button"
                    onClick={() => setDrawerOpen(false)}
                    aria-label="Tutup laci Inspektor"
                    className="flex h-9 w-9 items-center justify-center rounded-xl border border-line bg-canvas text-mute transition-colors hover:bg-subtle hover:text-ink"
                  >
                    <X size={17} aria-hidden />
                  </button>
                </div>
                <div className="shrink-0 border-b border-line px-3 py-2.5">
                  <div
                    role="tablist"
                    aria-label="Tab inspektor"
                    className="grid grid-cols-3 gap-1 rounded-xl border border-line bg-subtle p-0.5"
                  >
                    {(
                      [
                        { id: 'gaya', label: 'Gaya', Icon: Palette },
                        { id: 'seksi', label: 'Seksi', Icon: Layers },
                        { id: 'konten', label: 'Konten', Icon: SlidersHorizontal },
                      ] as const
                    ).map(({ id, label, Icon }) => {
                      const active = leftTab === id
                      return (
                        <button
                          key={id}
                          type="button"
                          role="tab"
                          aria-selected={active}
                          onClick={() => setLeftTab(id)}
                          className={`inline-flex min-h-[36px] items-center justify-center gap-1.5 rounded-[10px] px-2 text-xs font-bold transition-[background-color,color] duration-150 ${
                            active
                              ? 'bg-surface text-primary-text shadow-soft'
                              : 'text-mute hover:text-ink'
                          }`}
                        >
                          <Icon size={13} aria-hidden />
                          <span>{label}</span>
                        </button>
                      )
                    })}
                  </div>
                </div>
                <div className="min-h-0 flex-1 overflow-y-auto p-4 [overscroll-behavior:contain]">
                  {inspectorBody}
                </div>
              </aside>
            </div>
          )}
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
                Pratinjau Layar Penuh — {activeTemplateMeta.name}
              </span>
              {isCurrentTemplateLocked && (
                <span className="rounded-full bg-warn-bg px-2.5 py-0.5 text-[11px] font-bold text-warn-text">
                  Pratinjau · {formatIdrPrice(activeAccess.priceIdr)}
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
                  <Smartphone size={13} aria-hidden /> Ponsel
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
                  <Monitor size={13} aria-hidden /> Lanskap
                </button>
              </div>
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
              key={`full-${templateId}-${fullPreviewViewport}`}
              templateId={templateId}
              viewportMode={fullPreviewViewport}
              fillContainer
              config={config}
              guest={previewGuest}
              eventName={event.name}
              albumHref={albumHref}
              videoMode={entitlements.videoMode}
              wishes={previewWishes}
              editMode={false}
              previewInStudio={false}
              scrollContainerRef={fullPreviewScrollRef}
              forceOpened={false}
            />
          </div>
        </div>
      )}

      {/* ==================== MODAL PERMINTAAN PEMBELIAN TEMA ==================== */}
      <TemplatePurchaseModal
        open={purchaseTargetId !== null}
        templateId={purchaseTargetId}
        eventName={event.name}
        catalog={catalog}
        existingPendingRequest={purchasePendingReq}
        whatsappNumber={purchaseWaNumber}
        submitting={purchaseSubmitting}
        onClose={() => setPurchaseTargetId(null)}
        onSubmit={handleSubmitPurchaseRequest}
        onNotify={toast}
      />
    </section>
  )
}
