/**
 * Pemanggil Template Undangan Digital NERO secara Lazy-Loaded + Panggung Desktop Split-Screen.
 *
 * - Setiap template (`Ivory Editorial`, `Keraton Royal`) dikompilasi ke chunk JS terpisah oleh Vite
 *   sehingga tamu hanya mengunduh 1 template aktif yang dipakai acaranya.
 * - ID legacy (`sage-botanika` atau tak dikenal) otomatis jatuh aman ke `ivory-editorial`.
 * - Pada layar desktop / tablet lanskap lebar (`>= 900px`, atau saat `viewportMode="desktop"`),
 *   undangan otomatis dibungkus `InvitationDesktopStage` (gaya Viding split-screen) dengan
 *   kolom kanan bergulir mandiri & satu pengendali audio terpadu.
 */
import { Suspense, lazy, useEffect, useRef, useState } from 'react'
import './invitation.css'
import { resolveTemplateId, type InvitationTemplateId } from './schema'
import { useInvitationAudio, type InvitationTemplateProps } from './widgets'

const InvitationDesktopStage = lazy(() => import('./InvitationDesktopStage'))
const IvoryEditorialTemplate = lazy(() => import('./templates/IvoryEditorialTemplate'))
const KeratonNoir25dTemplate = lazy(() => import('./templates/KeratonNoir25dTemplate'))
const PalembangPapercutTemplate = lazy(() => import('./templates/PalembangPapercutTemplate'))

const DESKTOP_STAGE_MEDIA = '(min-width: 900px)'

function useIsWideViewport(enabled: boolean): boolean {
  const [matches, setMatches] = useState<boolean>(() => {
    if (!enabled || typeof window === 'undefined' || !window.matchMedia) return false
    return window.matchMedia(DESKTOP_STAGE_MEDIA).matches
  })

  useEffect(() => {
    if (!enabled || typeof window === 'undefined' || !window.matchMedia) return
    const mq = window.matchMedia(DESKTOP_STAGE_MEDIA)
    setMatches(mq.matches)
    const onChange = (e: MediaQueryListEvent) => setMatches(e.matches)
    mq.addEventListener?.('change', onChange)
    return () => mq.removeEventListener?.('change', onChange)
  }, [enabled])

  return enabled && matches
}

export interface InvitationRendererProps extends InvitationTemplateProps {
  templateId: InvitationTemplateId | string
  /**
   * - `'auto'` (bawaan): mobile full-bleed di `< 900px`, Viding split-screen di `>= 900px`.
   * - `'mobile'`: paksa tampilan ponsel (mis. pratinjau Ponsel di Studio).
   * - `'desktop'`: paksa tampilan split-screen lanskap (mis. pratinjau Lanskap di Studio).
   */
  viewportMode?: 'auto' | 'mobile' | 'desktop'
  /** Bila true, panggung desktop mengisi tinggi kontainer induk (`h-full`) alih-alih `h-[100dvh]`. */
  fillContainer?: boolean
}

function TemplateLoadingFallback({
  templateId,
  contained,
}: {
  templateId: InvitationTemplateId
  contained?: boolean
}) {
  const dark = templateId === 'keraton-noir-25d'
  const palembang = templateId === 'palembang-papercut'
  return (
    <div
      className={`flex w-full items-center justify-center p-6 ${
        contained ? 'min-h-full' : 'min-h-[100dvh]'
      }`}
      style={{
        backgroundColor: dark ? '#090B0A' : palembang ? '#F2EBD9' : '#FAF7F4',
        color: dark ? '#D8B779' : palembang ? '#541B1E' : '#5B544F',
      }}
      role="status"
      aria-busy="true"
    >
      <p className="font-display text-base italic">Menyiapkan undangan…</p>
    </div>
  )
}

export default function InvitationRenderer({
  templateId,
  viewportMode = 'auto',
  fillContainer = false,
  config,
  editMode = false,
  previewInStudio = false,
  forceOpened = false,
  scrollContainerRef,
  audioController,
  onOpenedChange,
  ...rest
}: InvitationRendererProps) {
  const resolvedTemplateId = resolveTemplateId(templateId)
  const isWideViewport = useIsWideViewport(viewportMode === 'auto')
  const useDesktopStage =
    viewportMode === 'desktop' || (viewportMode === 'auto' && isWideViewport)

  const sharedAudio = useInvitationAudio(
    config.music.audioUrl,
    config.music.enabled,
    audioController,
  )

  const [openedInStage, setOpenedInStage] = useState(Boolean(forceOpened || editMode))
  const desktopScrollRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    if (forceOpened || editMode) {
      setOpenedInStage(true)
    }
  }, [forceOpened, editMode])

  const handleOpenedChange = (nextOpened: boolean) => {
    setOpenedInStage(nextOpened)
    onOpenedChange?.(nextOpened)
  }

  const effectiveOpened = Boolean(forceOpened || editMode || openedInStage)
  const activeScrollRef = useDesktopStage ? desktopScrollRef : scrollContainerRef

  const templateNode = (
    <Suspense
      fallback={
        <TemplateLoadingFallback
          templateId={resolvedTemplateId}
          contained={useDesktopStage || previewInStudio}
        />
      }
    >
      {resolvedTemplateId === 'palembang-papercut' ? (
        <PalembangPapercutTemplate
          {...rest}
          config={config}
          editMode={editMode}
          previewInStudio={previewInStudio}
          isDesktopStage={useDesktopStage}
          audioController={sharedAudio}
          onOpenedChange={handleOpenedChange}
          forceOpened={forceOpened}
          scrollContainerRef={activeScrollRef}
        />
      ) : resolvedTemplateId === 'keraton-noir-25d' ? (
        <KeratonNoir25dTemplate
          {...rest}
          config={config}
          editMode={editMode}
          previewInStudio={previewInStudio}
          isDesktopStage={useDesktopStage}
          audioController={sharedAudio}
          onOpenedChange={handleOpenedChange}
          forceOpened={forceOpened}
          scrollContainerRef={activeScrollRef}
        />
      ) : (
        <IvoryEditorialTemplate
          {...rest}
          config={config}
          editMode={editMode}
          previewInStudio={previewInStudio}
          isDesktopStage={useDesktopStage}
          audioController={sharedAudio}
          onOpenedChange={handleOpenedChange}
          forceOpened={forceOpened}
          scrollContainerRef={activeScrollRef}
        />
      )}
    </Suspense>
  )

  if (!useDesktopStage) {
    return templateNode
  }

  return (
    <Suspense
      fallback={
        <TemplateLoadingFallback templateId={resolvedTemplateId} contained={previewInStudio} />
      }
    >
      <InvitationDesktopStage
        templateId={resolvedTemplateId}
        config={config}
        audio={sharedAudio}
        isOpened={effectiveOpened}
        editMode={editMode}
        previewInStudio={previewInStudio}
        fillContainer={fillContainer}
        scrollContainerRef={desktopScrollRef}
      >
        {templateNode}
      </InvitationDesktopStage>
    </Suspense>
  )
}
