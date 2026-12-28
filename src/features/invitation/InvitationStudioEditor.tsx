/**
 * NERO Live-Canvas Invitation Studio Editor — dipakai bersama oleh Panel Admin & Portal Pengantin.
 *
 * Fitur utama:
 * - Split-screen Desktop & Tablet:
 *   - Panel Kiri: Pemilih Template (`Basic` / `Premium`, template terkunci tetap dapat
 *     dipratinjau langsung di kanvas sebagai upsell, tombol simpan terkunci dengan pesan jelas),
 *     Urutan & Visibilitas Seksi, serta Inspektor Properti Kontekstual + meter kuota `X / Y foto`.
 *   - Panel Kanan: Kanvas Ponsel Interaktif `390px` dengan `Mode Edit Kanvas` (klik seksi untuk
 *     memilih + aksi cepat `Naik`, `Turun`, `Sembunyikan`) & `Pratinjau Tamu` 1-ketuk.
 * - Bilah atas: indikator belum tersimpan, `Pratinjau Penuh`, `Reset Bawaan`, dan `Simpan & Publikasikan`.
 * - Dukungan penuh Tema Terang & Gelap NERO (chrome studio mengikuti tema NERO, sementara kanvas
 *   ponsel selalu merender palet terkurasi milik template undangan).
 */
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Check,
  Crown,
  ExternalLink,
  Eye,
  EyeOff,
  Layers,
  Loader2,
  Lock,
  Maximize2,
  Music,
  Palette,
  RotateCcw,
  SlidersHorizontal,
  Smartphone,
  Sparkles,
  Upload,
  X,
} from 'lucide-react'
import type { EventRecord, EventWish } from '../../data/types'
import {
  fetchEventInvitationEntitlements,
  saveInvitationStudio,
} from '../../data/couplePortal'
import { uploadStudioMedia } from '../../lib/mediaStorage'
import { publicInvitationUrl } from '../../lib/inviteToken'
import { useToast } from '../../components/ui'
import InvitationRenderer from './InvitationRenderer'
import StudioInspector from './StudioInspector'
import {
  DEFAULT_INVITATION_ENTITLEMENTS,
  FONT_PAIRING_OPTIONS,
  getTemplateMeta,
  hydrateInvitationConfig,
  INVITATION_TEMPLATES,
  isTemplateAllowed,
  isValidTemplateId,
  SECTION_LABELS,
  serializeInvitationConfig,
  STUDIO_SAMPLE_GUEST,
  STUDIO_SAMPLE_WISHES,
  validateInvitationAgainstEntitlements,
  type InvitationEntitlements,
  type InvitationSectionId,
  type InvitationStudioConfig,
  type InvitationTemplateId,
  type StudioEditableTarget,
} from './schema'

type LeftStudioPanel = 'tema' | 'seksi' | 'konten'
type MobileStudioView = 'editor' | 'canvas'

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

  const initialTemplate: InvitationTemplateId = isValidTemplateId(event.invitationTemplate)
    ? event.invitationTemplate
    : 'ivory-editorial'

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

  // Baseline terakhir yang tersimpan di server (untuk deteksi dirty yang akurat)
  const [savedSnapshotKey, setSavedSnapshotKey] = useState<string>(() =>
    JSON.stringify({
      t: initialTemplate,
      c: serializeInvitationConfig(buildInitialConfig(initialTemplate)),
    }),
  )

  const [leftTab, setLeftTab] = useState<LeftStudioPanel>('tema')
  const [mobileView, setMobileView] = useState<MobileStudioView>('editor')
  const [canvasMode, setCanvasMode] = useState<'edit' | 'guest'>('edit')
  const [guestPreviewKey, setGuestPreviewKey] = useState(0)
  const [selectedTarget, setSelectedTarget] = useState<StudioEditableTarget>('cover')
  const [fullPreviewOpen, setFullPreviewOpen] = useState(false)
  const [saving, setSaving] = useState(false)
  const [savedJustNow, setSavedJustNow] = useState(false)
  const [resetArmed, setResetArmed] = useState(false)
  const [assetUploadingKey, setAssetUploadingKey] = useState<string | null>(null)
  const [musicUploading, setMusicUploading] = useState(false)
  const musicInputRef = useRef<HTMLInputElement>(null)
  const resetTimerRef = useRef<ReturnType<typeof setTimeout>>(undefined)

  useEffect(() => () => clearTimeout(resetTimerRef.current), [])

  // Sinkronkan ketika berpindah acara
  useEffect(() => {
    const nextTpl: InvitationTemplateId = isValidTemplateId(event.invitationTemplate)
      ? event.invitationTemplate
      : 'ivory-editorial'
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
  }, [event.id]) // eslint-disable-line react-hooks/exhaustive-deps

  // Muat hak paket template & kuota media efektif dari server
  useEffect(() => {
    let alive = true
    setEntitlementsLoading(true)
    void fetchEventInvitationEntitlements(event.id).then((res) => {
      if (!alive) return
      setEntitlementsLoading(false)
      if (res.ok) setEntitlements(res.data)
    })
    return () => {
      alive = false
    }
  }, [event.id])

  const currentSerialized = useMemo(() => serializeInvitationConfig(config), [config])
  const currentSnapshotKey = useMemo(
    () => JSON.stringify({ t: templateId, c: currentSerialized }),
    [templateId, currentSerialized],
  )
  const dirty = currentSnapshotKey !== savedSnapshotKey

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
  const isCurrentTemplateLocked = !isTemplateAllowed(templateId, entitlements.allowedTemplates)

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
    // Selaraskan warna aksen bawaan template bila masih memakai warna bawaan template sebelumnya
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
    if (mobileView === 'canvas') setMobileView('editor')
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

  const handleUploadMusic = async (file?: File) => {
    if (!file || musicUploading || !canEdit) return
    setMusicUploading(true)
    try {
      const uploaded = await uploadStudioMedia({
        eventId: event.id,
        purpose: 'invitation_audio',
        file,
      })
      const cleanName = file.name.replace(/\.mp3$/i, '').slice(0, 60)
      updateConfig((p) => ({
        ...p,
        music: {
          ...p.music,
          enabled: true,
          title: p.music.title || cleanName || 'Musik Latar Pernikahan',
          audioUrl: uploaded.publicUrl,
        },
      }))
      toast('Musik latar MP3 berhasil diunggah')
    } catch (err) {
      toast(err instanceof Error ? err.message : 'Gagal mengunggah musik latar.')
    } finally {
      setMusicUploading(false)
      if (musicInputRef.current) musicInputRef.current.value = ''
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

  const canPublish = canEdit && validation.ok && dirty && !saving

  return (
    <section className="card min-w-0 overflow-hidden">
      {/* ==================== TOP STUDIO BAR ==================== */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-surface px-4 py-3.5 sm:px-5">
        <div className="flex min-w-0 items-center gap-3">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-2xl bg-primary-bg text-primary-text">
            <Sparkles size={19} aria-hidden />
          </span>
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h2 className="font-display text-lg font-semibold text-ink sm:text-xl">
                Studio Undangan Digital
              </h2>
              <span
                className={`inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-[11px] font-bold ${
                  activeTemplateMeta.tier === 'premium'
                    ? 'bg-vip-bg text-vip-text'
                    : 'bg-subtle text-mute'
                }`}
              >
                {activeTemplateMeta.tier === 'premium' && <Crown size={11} aria-hidden />}
                {activeTemplateMeta.name}
              </span>
              {dirty ? (
                <span className="rounded-full bg-warn-bg px-2.5 py-0.5 text-[11px] font-bold text-warn-text">
                  Belum disimpan
                </span>
              ) : savedJustNow ? (
                <span className="inline-flex items-center gap-1 rounded-full bg-primary-bg px-2.5 py-0.5 text-[11px] font-bold text-primary-text">
                  <Check size={12} aria-hidden /> Terbit
                </span>
              ) : null}
            </div>
            <p className="mt-0.5 text-xs text-mute">
              Ketuk bagian mana pun di ponsel pratinjau untuk menyunting secara langsung.
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setFullPreviewOpen(true)}
            className="btn-soft !min-h-[40px] !px-3.5 text-xs font-bold"
          >
            <Maximize2 size={14} aria-hidden /> Pratinjau Penuh
          </button>

          {canEdit && (
            <button
              type="button"
              disabled={saving}
              onClick={handleResetDefaults}
              className={`!min-h-[40px] !px-3.5 text-xs font-bold ${
                resetArmed ? 'btn-danger' : 'btn-soft'
              }`}
            >
              <RotateCcw size={14} aria-hidden />
              <span>{resetArmed ? 'Ketuk Lagi: Reset?' : 'Reset Bawaan'}</span>
            </button>
          )}

          {canEdit && (
            <button
              type="button"
              disabled={!canPublish}
              onClick={() => void handleSave()}
              className="btn-primary !min-h-[40px] !px-4 text-xs font-bold"
            >
              {saving ? (
                <Loader2 size={15} className="animate-spin" aria-hidden />
              ) : isCurrentTemplateLocked ? (
                <Lock size={14} aria-hidden />
              ) : (
                <Check size={15} aria-hidden />
              )}
              <span>{saving ? 'Menyimpan…' : 'Simpan & Publikasikan'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Peringatan Paket Terkunci (Hook Upsell) / Validasi Kuota */}
      {!validation.ok && (
        <div
          role="status"
          className="flex flex-wrap items-center justify-between gap-2 border-b border-line bg-warn-bg/80 px-4 py-2.5 text-xs font-semibold text-warn-text sm:px-5"
        >
          <span className="flex items-center gap-2">
            <Lock size={14} className="shrink-0" aria-hidden />
            <span>{validation.message}</span>
          </span>
          {isCurrentTemplateLocked && (
            <button
              type="button"
              onClick={() =>
                handleSelectTemplate(entitlements.allowedTemplates[0] ?? 'ivory-editorial')
              }
              className="rounded-lg bg-surface px-2.5 py-1 text-[11px] font-bold text-ink ring-1 ring-line"
            >
              Kembali ke Template Aktif
            </button>
          )}
        </div>
      )}

      {/* Switcher Mobile/Tablet Sempit (< xl): Editor vs Kanvas Ponsel */}
      <div className="flex items-center justify-between gap-2 border-b border-line bg-canvas px-4 py-2 xl:hidden">
        <div className="inline-flex rounded-xl bg-subtle p-1">
          <button
            type="button"
            onClick={() => setMobileView('editor')}
            className={`min-h-[36px] rounded-lg px-3.5 text-xs font-bold ${
              mobileView === 'editor' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute'
            }`}
          >
            Panel Editor
          </button>
          <button
            type="button"
            onClick={() => setMobileView('canvas')}
            className={`inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-3.5 text-xs font-bold ${
              mobileView === 'canvas' ? 'bg-surface text-primary-text shadow-soft' : 'text-mute'
            }`}
          >
            <Smartphone size={13} aria-hidden /> Kanvas Ponsel
          </button>
        </div>

        <span className="text-[11px] font-semibold tabular-nums text-mute">
          {config.gallery.photos.length}/{entitlements.maxInvitationPhotos} foto
        </span>
      </div>

      {/* ==================== SPLIT-SCREEN STUDIO BODY ==================== */}
      <div className="grid grid-cols-1 xl:grid-cols-[minmax(0,1fr)_424px]">
        {/* PANEL KIRI: Tema, Seksi, & Inspektor Kontekstual */}
        <div
          className={`min-w-0 border-line p-4 sm:p-5 xl:border-r ${
            mobileView === 'canvas' ? 'hidden xl:block' : 'block'
          }`}
        >
          {/* Tab Panel Kiri */}
          <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
            <div
              className="inline-flex rounded-2xl border border-line bg-subtle p-1"
              role="tablist"
              aria-label="Panel kontrol studio"
            >
              {(
                [
                  { id: 'tema', label: 'Tema & Gaya', Icon: Palette },
                  { id: 'seksi', label: 'Susunan Seksi', Icon: Layers },
                  { id: 'konten', label: 'Inspektor', Icon: SlidersHorizontal },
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
                    className={`inline-flex min-h-[38px] items-center gap-1.5 rounded-xl px-3 text-xs font-bold transition-colors ${
                      active
                        ? 'bg-surface text-primary-text shadow-soft'
                        : 'text-mute hover:text-ink'
                    }`}
                  >
                    <Icon size={14} aria-hidden />
                    <span>{label}</span>
                  </button>
                )
              })}
            </div>

            {!entitlementsLoading && (
              <span className="rounded-full bg-subtle px-2.5 py-1 text-[11px] font-semibold tabular-nums text-mute">
                Kuota: {config.gallery.photos.length}/{entitlements.maxInvitationPhotos} foto
              </span>
            )}
          </div>

          {/* 1. TAB TEMA & GAYA */}
          {leftTab === 'tema' && (
            <div className="space-y-5">
              {/* Pemilih 3 Template */}
              <div className="space-y-2.5">
                <p className="text-xs font-bold uppercase tracking-[0.14em] text-mute">
                  Pilih Template Undangan
                </p>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 xl:grid-cols-1 2xl:grid-cols-3">
                  {INVITATION_TEMPLATES.map((tpl) => {
                    const selected = templateId === tpl.id
                    const allowed = isTemplateAllowed(tpl.id, entitlements.allowedTemplates)
                    return (
                      <button
                        key={tpl.id}
                        type="button"
                        onClick={() => handleSelectTemplate(tpl.id)}
                        className={`flex flex-col rounded-2xl border p-3.5 text-left transition-[transform,border-color,background-color] duration-150 active:scale-[0.98] ${
                          selected
                            ? 'border-primary-solid bg-primary-bg/35 ring-1 ring-primary-solid/35'
                            : 'border-line bg-canvas hover:border-[var(--border-hover)]'
                        }`}
                      >
                        {/* Miniatur palet visual */}
                        <div
                          className="relative mb-3 flex h-20 w-full flex-col justify-between overflow-hidden rounded-xl border p-2.5"
                          style={{
                            backgroundColor: tpl.swatches.canvas,
                            borderColor: tpl.swatches.accent,
                          }}
                        >
                          <div className="flex items-center justify-between gap-1">
                            <span
                              className="rounded-full px-2 py-0.5 text-[10px] font-bold"
                              style={{
                                backgroundColor: tpl.tier === 'premium' ? tpl.swatches.accent : tpl.swatches.surface,
                                color: tpl.tier === 'premium' ? '#111613' : tpl.swatches.ink,
                              }}
                            >
                              {tpl.tier === 'premium' ? 'Premium 2.5D' : 'Basic'}
                            </span>
                            {!allowed && (
                              <span className="inline-flex items-center gap-0.5 rounded-full bg-black/70 px-1.5 py-0.5 text-[10px] font-bold text-white">
                                <Lock size={10} aria-hidden /> Pratinjau
                              </span>
                            )}
                          </div>
                          <p
                            className="font-display text-sm font-semibold leading-tight"
                            style={{ color: tpl.swatches.ink }}
                          >
                            {tpl.name}
                          </p>
                        </div>

                        <p className="text-xs font-bold text-ink">{tpl.tagline}</p>
                        <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-mute">
                          {tpl.description}
                        </p>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Aksen Warna Terkurasi */}
              <div className="rounded-2xl border border-line bg-canvas p-4 space-y-3">
                <p className="text-xs font-bold text-ink">Warna Aksen Terkurasi ({activeTemplateMeta.name})</p>
                <div className="flex flex-wrap gap-2">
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
                        className={`inline-flex min-h-[38px] items-center gap-2 rounded-xl border px-3 text-xs font-semibold ${
                          active
                            ? 'border-primary-solid bg-surface text-ink shadow-soft'
                            : 'border-line bg-surface/60 text-mute hover:text-ink'
                        }`}
                      >
                        <span
                          className="h-4 w-4 shrink-0 rounded-full border border-black/15"
                          style={{ backgroundColor: preset.hex }}
                          aria-hidden
                        />
                        <span>{preset.label}</span>
                      </button>
                    )
                  })}
                </div>
              </div>

              {/* Pasangan Tipografi & Mood Sampul */}
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                <div className="rounded-2xl border border-line bg-canvas p-4 space-y-2.5">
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
                          className={`flex w-full flex-col rounded-xl border px-3 py-2 text-left ${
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

                <div className="space-y-3.5">
                  <div className="rounded-2xl border border-line bg-canvas p-4 space-y-2.5">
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
                          className={`min-h-[38px] rounded-xl border text-xs font-bold ${
                            config.style.coverScrim === scrim.id
                              ? 'border-primary-solid bg-primary-bg text-primary-text'
                              : 'border-line bg-surface text-mute hover:text-ink'
                          }`}
                        >
                          {scrim.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Musik Latar Ringkas */}
                  <div className="rounded-2xl border border-line bg-canvas p-4 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-1.5 text-xs font-bold text-ink">
                        <Music size={14} className="text-primary-text" aria-hidden /> Musik Latar
                      </span>
                      <input
                        ref={musicInputRef}
                        type="file"
                        accept="audio/mpeg,.mp3"
                        className="sr-only"
                        disabled={!canEdit || musicUploading}
                        onChange={(e) => void handleUploadMusic(e.target.files?.[0])}
                      />
                      <button
                        type="button"
                        disabled={!canEdit || musicUploading}
                        onClick={() => musicInputRef.current?.click()}
                        className="btn-soft !min-h-[34px] !px-2.5 text-[11px] font-bold"
                      >
                        {musicUploading ? (
                          <Loader2 size={12} className="animate-spin" aria-hidden />
                        ) : (
                          <Upload size={12} aria-hidden />
                        )}
                        <span>{config.music.audioUrl ? 'Ganti MP3' : 'Unggah MP3'}</span>
                      </button>
                    </div>
                    {config.music.audioUrl ? (
                      <div className="space-y-2">
                        <input
                          className="field !min-h-[38px] text-xs"
                          disabled={!canEdit}
                          value={config.music.title}
                          placeholder="Judul lagu"
                          onChange={(e) =>
                            updateConfig((p) => ({
                              ...p,
                              music: { ...p.music, title: e.target.value },
                            }))
                          }
                        />
                        <div className="flex items-center justify-between text-[11px]">
                          <label className="inline-flex items-center gap-1.5 font-semibold text-mute">
                            <input
                              type="checkbox"
                              checked={config.music.autoplayOnOpen}
                              disabled={!canEdit}
                              onChange={(e) =>
                                updateConfig((p) => ({
                                  ...p,
                                  music: { ...p.music, autoplayOnOpen: e.target.checked },
                                }))
                              }
                              className="h-3.5 w-3.5 accent-[#4E8A6E]"
                            />
                            Putar saat “Buka Undangan”
                          </label>
                          <button
                            type="button"
                            disabled={!canEdit}
                            onClick={() =>
                              updateConfig((p) => ({
                                ...p,
                                music: { ...p.music, enabled: false, audioUrl: '' },
                              }))
                            }
                            className="font-semibold text-absent-text"
                          >
                            Hapus
                          </button>
                        </div>
                      </div>
                    ) : (
                      <p className="text-[11px] text-mute">
                        Opsional · Format MP3 (maks 8 MB), otomatis terbuka aman di iOS Safari saat tamu mengetuk Buka Undangan.
                      </p>
                    )}
                  </div>
                </div>
              </div>

              {/* Aset Lapisan 2.5D Kustom (Khusus Keraton Royal 2.5D) */}
              {activeTemplateMeta.supports25dAssets && (
                <details className="rounded-2xl border border-line bg-canvas p-4">
                  <summary className="cursor-pointer text-xs font-bold text-ink">
                    Aset Lapisan 2.5D Kustom (Opsional · Override `.webp` / `.webm`)
                  </summary>
                  <p className="mt-1.5 text-[11px] leading-relaxed text-mute">
                    Biarkan kosong untuk memakai arsitektur emas bawaan atau aset drop-in di{' '}
                    <code className="font-mono">public/templates/keraton-noir-25d/</code>.
                  </p>
                  <div className="mt-3 grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                    {(
                      [
                        { key: 'bgTextureUrl', label: 'Latar Belakang (bg-texture.webp)', accept: 'image/*' },
                        { key: 'topArchUrl', label: 'Bingkai Lengkung Atas (top-arch.webp)', accept: 'image/*' },
                        { key: 'sideLeftUrl', label: 'Ornamen Samping Kiri (side-left.webp)', accept: 'image/*' },
                        { key: 'sideRightUrl', label: 'Ornamen Samping Kanan (side-right.webp)', accept: 'image/*' },
                        { key: 'bottomOrnamentUrl', label: 'Ornamen Bawah (bottom-ornament.webp)', accept: 'image/*' },
                        { key: 'motionOverlayUrl', label: 'Lapisan Gerak (motion-overlay.webm)', accept: 'video/webm,video/mp4' },
                      ] as const
                    ).map((layer) => (
                      <div key={layer.key} className="space-y-1">
                        <label className="block text-[11px] font-semibold text-mute">
                          {layer.label}
                        </label>
                        <div className="flex items-center gap-1.5">
                          <input
                            className="field !min-h-[38px] flex-1 text-xs"
                            disabled={!canEdit}
                            value={config.customAssets[layer.key]}
                            placeholder="https://... atau unggah"
                            onChange={(e) =>
                              updateConfig((p) => ({
                                ...p,
                                customAssets: { ...p.customAssets, [layer.key]: e.target.value },
                              }))
                            }
                          />
                          <label className="btn-soft !min-h-[38px] cursor-pointer !px-2.5 text-xs">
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
                              <Loader2 size={13} className="animate-spin" aria-hidden />
                            ) : (
                              <Upload size={13} aria-hidden />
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

          {/* 2. TAB SUSUNAN & VISIBILITAS SEKSI */}
          {leftTab === 'seksi' && (
            <div className="space-y-2.5">
              {/* Sampul Pembuka (tetap di puncak) */}
              <button
                type="button"
                onClick={() => {
                  setSelectedTarget('cover')
                  setLeftTab('konten')
                }}
                className={`flex w-full items-center justify-between gap-3 rounded-2xl border px-3.5 py-3 text-left ${
                  selectedTarget === 'cover'
                    ? 'border-primary-solid bg-primary-bg/40'
                    : 'border-line bg-canvas hover:bg-subtle/60'
                }`}
              >
                <div className="min-w-0">
                  <p className="text-xs font-bold text-ink">Sampul Pembuka</p>
                  <p className="text-[11px] text-mute">
                    Selalu berada di awal · Nama tamu personal &amp; tombol Buka Undangan
                  </p>
                </div>
                <span className="shrink-0 rounded-full bg-primary-bg px-2.5 py-0.5 text-[10px] font-bold text-primary-text">
                  Utama
                </span>
              </button>

              {config.sections.map((sec, idx) => {
                const meta = SECTION_LABELS[sec.id]
                const selected = selectedTarget === sec.id
                return (
                  <div
                    key={sec.id}
                    className={`flex items-center justify-between gap-2 rounded-2xl border px-3.5 py-2.5 ${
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
                        <p className="text-xs font-bold text-ink">{meta.label}</p>
                        {sec.id === 'gallery' && (
                          <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] font-bold tabular-nums text-mute">
                            {config.gallery.photos.length}/{entitlements.maxInvitationPhotos}
                          </span>
                        )}
                        {sec.id === 'video' && (
                          <span className="rounded-full bg-subtle px-2 py-0.5 text-[10px] font-bold text-mute">
                            {entitlements.videoMode === 'none'
                              ? 'Nonaktif'
                              : entitlements.videoMode === 'embed_and_upload'
                                ? 'Embed + Unggah'
                                : 'Embed'}
                          </span>
                        )}
                      </div>
                      <p className="mt-0.5 truncate text-[11px] text-mute">{meta.description}</p>
                    </button>

                    <div className="flex shrink-0 items-center gap-1">
                      <button
                        type="button"
                        disabled={!canEdit || idx === 0}
                        onClick={() => handleMoveSection(sec.id, -1)}
                        aria-label={`Naikkan ${meta.label}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-mute hover:text-ink disabled:opacity-30"
                      >
                        <ArrowUp size={14} aria-hidden />
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit || idx === config.sections.length - 1}
                        onClick={() => handleMoveSection(sec.id, 1)}
                        aria-label={`Turunkan ${meta.label}`}
                        className="flex h-8 w-8 items-center justify-center rounded-lg border border-line bg-surface text-mute hover:text-ink disabled:opacity-30"
                      >
                        <ArrowDown size={14} aria-hidden />
                      </button>
                      <button
                        type="button"
                        disabled={!canEdit}
                        onClick={() => handleToggleSection(sec.id)}
                        aria-label={sec.visible ? `Sembunyikan ${meta.label}` : `Tampilkan ${meta.label}`}
                        className={`flex h-8 w-8 items-center justify-center rounded-lg border ${
                          sec.visible
                            ? 'border-primary-solid/35 bg-primary-bg text-primary-text'
                            : 'border-line bg-surface text-mute'
                        }`}
                      >
                        {sec.visible ? <Eye size={14} aria-hidden /> : <EyeOff size={14} aria-hidden />}
                      </button>
                    </div>
                  </div>
                )
              })}
            </div>
          )}

          {/* 3. TAB INSPEKTOR KONTEN */}
          {leftTab === 'konten' && (
            <StudioInspector
              eventId={event.id}
              target={selectedTarget}
              config={config}
              entitlements={entitlements}
              disabled={!canEdit}
              onChange={updateConfig}
              onSelectTarget={setSelectedTarget}
              onNotify={toast}
            />
          )}
        </div>

        {/* ==================== PANEL KANAN: KANVAS PONSEL INTERAKTIF 390px ==================== */}
        <div
          className={`flex flex-col items-center bg-subtle/45 p-4 sm:p-5 ${
            mobileView === 'editor' ? 'hidden xl:flex' : 'flex'
          }`}
        >
          <div className="w-full max-w-[390px] xl:sticky xl:top-3">
            {/* Kontrol Mode Kanvas: Edit Kanvas vs Pratinjau Tamu */}
            <div className="mb-3 flex items-center justify-between gap-2">
              <div className="inline-flex rounded-xl border border-line bg-surface p-1 shadow-soft">
                <button
                  type="button"
                  onClick={() => setCanvasMode('edit')}
                  className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-bold ${
                    canvasMode === 'edit'
                      ? 'bg-primary-solid text-white'
                      : 'text-mute hover:text-ink'
                  }`}
                >
                  Mode Edit Kanvas
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setCanvasMode('guest')
                    setGuestPreviewKey((k) => k + 1)
                  }}
                  className={`min-h-[34px] rounded-lg px-2.5 text-[11px] font-bold ${
                    canvasMode === 'guest'
                      ? 'bg-primary-solid text-white'
                      : 'text-mute hover:text-ink'
                  }`}
                >
                  Pratinjau Tamu
                </button>
              </div>

              {sampleGuest?.inviteToken && event.moduleFlags.invitation && (
                <a
                  href={publicInvitationUrl(sampleGuest.inviteToken)}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex min-h-[34px] items-center gap-1 rounded-xl border border-line bg-surface px-2.5 text-[11px] font-bold text-primary-text hover:bg-primary-bg"
                >
                  <span>Live</span>
                  <ExternalLink size={11} aria-hidden />
                </a>
              )}
            </div>

            {/* Frame Ponsel 390px */}
            <div className="mx-auto w-full max-w-[390px] overflow-hidden rounded-[36px] border-[6px] border-[#1F1D1B] bg-[#1F1D1B] shadow-soft">
              {/* Notch bar */}
              <div className="flex h-6 items-center justify-center bg-[#1F1D1B]" aria-hidden>
                <span className="h-1.5 w-20 rounded-full bg-white/20" />
              </div>

              {/* Viewport Ponsel Bergulir */}
              <div className="relative h-[680px] w-full overflow-y-auto overflow-x-hidden [overscroll-behavior:contain]">
                <InvitationRenderer
                  key={`${templateId}-${canvasMode}-${guestPreviewKey}`}
                  templateId={templateId}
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

            <p className="mt-2.5 text-center text-[11px] text-mute">
              {canvasMode === 'edit'
                ? 'Ketuk seksi di layar ponsel untuk memilih & mengatur posisi.'
                : 'Pratinjau interaktif persis seperti yang dilihat tamu di ponsel.'}
            </p>
          </div>
        </div>
      </div>

      {/* ==================== MODAL PRATINJAU PENUH ==================== */}
      {fullPreviewOpen && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label="Pratinjau Penuh Undangan Digital"
          className="fixed inset-0 z-[80] flex flex-col bg-canvas"
        >
          <div className="flex shrink-0 items-center justify-between gap-3 border-b border-line bg-surface px-4 py-2.5">
            <div className="flex items-center gap-2">
              <span className="text-sm font-bold text-ink">Pratinjau Penuh — {activeTemplateMeta.name}</span>
              {isCurrentTemplateLocked && (
                <span className="rounded-full bg-warn-bg px-2.5 py-0.5 text-[11px] font-bold text-warn-text">
                  Pratinjau Paket Premium
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={() => setFullPreviewOpen(false)}
              className="btn-soft !min-h-[38px] !px-3.5 text-xs font-bold"
            >
              <X size={15} aria-hidden /> Tutup Pratinjau
            </button>
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto">
            <InvitationRenderer
              key={`full-${templateId}`}
              templateId={templateId}
              config={config}
              guest={previewGuest}
              eventName={event.name}
              albumHref={albumHref}
              videoMode={entitlements.videoMode}
              wishes={previewWishes}
              editMode={false}
              previewInStudio={false}
              forceOpened={false}
            />
          </div>
        </div>
      )}
    </section>
  )
}
