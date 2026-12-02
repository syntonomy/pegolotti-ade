import { LayoutPanelTop, MessageCircle } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { cn } from '@/lib/class-names'
import { PegolottiAssistantWorkArea } from './PegolottiAssistantWorkArea'
import type { PegolottiNavigation, PegolottiSurfaceProps } from './pegolotti-surface-props'

export function PegolottiMainAssistantPaneSwitch({
  showingInterface,
  onChange
}: {
  showingInterface: boolean
  onChange: (showInterface: boolean) => void
}): React.JSX.Element {
  return (
    <div
      role="group"
      aria-label="Vue de l’Assistant Pegolotti"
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
        Conversation
      </Button>
      <Button
        type="button"
        size="sm"
        variant={showingInterface ? 'secondary' : 'ghost'}
        aria-pressed={showingInterface}
        onClick={() => onChange(true)}
      >
        <LayoutPanelTop aria-hidden="true" />
        Espace de travail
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
  return (
    <section className="flex min-w-0 flex-[2] flex-col items-center justify-center gap-3 p-6 text-center">
      <h1 className="text-lg font-semibold">Assistant Pegolotti</h1>
      {opening ? (
        <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
          <LoadingSpinner /> Ouverture de la conversation…
        </p>
      ) : (
        <Button type="button" variant="outline" onClick={onOpen}>
          Ouvrir la conversation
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
