import { LayoutPanelTop, MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { cn } from '@/lib/class-names'
import { PegolottiAssistantWorkArea } from './PegolottiAssistantWorkArea'
import type { PegolottiNavigation, PegolottiSurfaceProps } from './pegolotti-surface-props'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiMainAssistantPaneSwitch({
  showingInterface,
  onChange
}: {
  showingInterface: boolean
  onChange: (showInterface: boolean) => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <div
      role="group"
      aria-label={t('pegolotti.assistants.9514b88a14ec', 'Pegolotti Assistant view')}
      className="flex shrink-0 gap-1 border-b border-border bg-card px-3 py-2"
    >
      <Button
        type="button"
        size="sm"
        variant={showingInterface ? 'ghost' : 'secondary'}
        aria-pressed={!showingInterface}
        onClick={() => onChange(false)}
      >
        <MessageCircle aria-hidden="true" />
        {t('pegolotti.assistants.2c7223c5f3bf', 'Conversation')}
      </Button>
      <Button
        type="button"
        size="sm"
        variant={showingInterface ? 'secondary' : 'ghost'}
        aria-pressed={showingInterface}
        onClick={() => onChange(true)}
      >
        <LayoutPanelTop aria-hidden="true" />
        {t('pegolotti.assistants.31f5f6bb5bc2', 'Workspace')}
      </Button>
    </div>
  )
}

function PegolottiMainAssistantLoading({
  opening,
  onOpen
}: {
  opening: boolean
  onOpen: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <section className="flex min-w-0 flex-[2] flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-lg font-semibold">
        {t('pegolotti.assistants.91fa7e3470b4', 'Pegolotti assistant')}
      </h1>
      {opening ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <LoadingSpinner /> {t('pegolotti.assistants.b643152c33f2', 'Opening conversation…')}
        </p>
      ) : (
        <Button type="button" variant="outline" onClick={onOpen}>
          {t('pegolotti.assistants.a10ba3cd5939', 'Open conversation')}
        </Button>
      )}
    </section>
  )
}

export function PegolottiMainAssistantPanels({
  api,
  navigation,
  compact,
  interfaceOnly
}: {
  api: PegolottiSurfaceProps['api']
  navigation: PegolottiNavigation
  compact: boolean
  interfaceOnly: boolean
}): React.JSX.Element {
  return (
    <>
      {!navigation.mainAssistantConversation && !interfaceOnly && (
        <PegolottiMainAssistantLoading
          opening={navigation.mainAssistantOpening}
          onOpen={() => navigation.navigate('assistant')}
        />
      )}
      <div
        className={cn(
          'flex min-h-0 min-w-0 flex-[3] flex-col overflow-hidden',
          compact && !interfaceOnly && 'hidden'
        )}
        data-pegolotti-main-assistant-work-area=""
      >
        <PegolottiAssistantWorkArea api={api} navigation={navigation} />
      </div>
    </>
  )
}
