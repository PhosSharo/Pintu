/**
 * Pemanggil Template Undangan Digital NERO secara Lazy-Loaded.
 *
 * Setiap template dikompilasi ke chunk JS terpisah oleh Vite sehingga tamu hanya
 * mengunduh 1 template aktif yang dipakai acaranya.
 */
import { Suspense, lazy } from 'react'
import './invitation.css'
import type { InvitationTemplateId } from './schema'
import type { InvitationTemplateProps } from './widgets'

const IvoryEditorialTemplate = lazy(() => import('./templates/IvoryEditorialTemplate'))
const SageBotanikaTemplate = lazy(() => import('./templates/SageBotanikaTemplate'))
const KeratonNoir25dTemplate = lazy(() => import('./templates/KeratonNoir25dTemplate'))

export interface InvitationRendererProps extends InvitationTemplateProps {
  templateId: InvitationTemplateId
}

function TemplateLoadingFallback({ templateId }: { templateId: InvitationTemplateId }) {
  const dark = templateId === 'keraton-noir-25d'
  return (
    <div
      className="flex min-h-[100dvh] w-full items-center justify-center p-6"
      style={{
        backgroundColor: dark ? '#0D1512' : '#FAF7F4',
        color: dark ? '#C9A45C' : '#5B544F',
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
  ...rest
}: InvitationRendererProps) {
  return (
    <Suspense fallback={<TemplateLoadingFallback templateId={templateId} />}>
      {templateId === 'sage-botanika' ? (
        <SageBotanikaTemplate {...rest} />
      ) : templateId === 'keraton-noir-25d' ? (
        <KeratonNoir25dTemplate {...rest} />
      ) : (
        <IvoryEditorialTemplate {...rest} />
      )}
    </Suspense>
  )
}
