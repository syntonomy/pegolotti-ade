import { useState } from 'react'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { useAppStore } from '@/store'
import {
  getPegolottiBusinessPage,
  PEGOLOTTI_BUSINESS_PAGES
} from '../../../shared/pegolotti-business-modules'
import type { PegolottiNavigation, PegolottiSurfaceProps } from './pegolotti-surface-props'
import { PegolottiWorkspaceViews } from './PegolottiWorkspaceViews'
import { allowsPegolottiCommercialRoute } from './use-pegolotti-commercial-modules'
import { usePegolottiAssistantViewResults } from './use-pegolotti-assistant-view-results'

const keepConversation = () => {}

export function PegolottiAssistantWorkArea({
  api,
  navigation
}: {
  api: PegolottiSurfaceProps['api']
  navigation: PegolottiNavigation
}): React.JSX.Element {
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const conversation = navigation.mainAssistantConversation
  usePegolottiAssistantViewResults(profileId, conversation?.hostId, conversation?.sessionId)
  const [detailContainer, setDetailContainer] = useState<HTMLDivElement | null>(null)
  const area = navigation.assistantWorkArea
  const available = (route: unknown) =>
    allowsPegolottiCommercialRoute(route, navigation.commercialAccess)
  const current = getPegolottiBusinessPage(area?.surface)
  const screen = current && available(current.route) ? current : undefined
  const workspace: PegolottiNavigation = {
    ...navigation,
    worldOpen: Boolean(area?.worldOpen),
    assistantRole: 'main-assistant',
    assistantConversation: conversation,
    businessAssistantOpen: false,
    openBusinessAssistant: keepConversation,
    clearBusinessAssistant: keepConversation,
    closeBusinessAssistant: keepConversation,
    mobileFocusRequest: area?.mobileFocusRequest,
    supplierImportsRequest: area?.supplierImportsRequest,
    supplierFocus: area?.supplierFocus,
    screenFilters: area?.screenFilters,
    incidentWork: area?.incidentWork,
    logSupplier: area?.logSupplier,
    storeFocus: area?.storeFocus,
    basketReceipt: area?.basketReceipt,
    basketDraftChange: area?.basketDraftChange,
    stockFocus: area?.stockFocus,
    treasuryProposal: area?.treasuryProposal,
    recipeFocus: area?.recipeFocus,
    discoveryFocus: area?.discoveryFocus,
    navigate: (route) => {
      const page = getPegolottiBusinessPage(route)
      if (page) {
        navigation.openAssistantWorkArea(page.route)
      } else {
        navigation.navigate(route)
      }
    }
  }

  return (
    <section
      aria-label="Espace de travail"
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      <div className="flex shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-4 py-3">
        <span className="text-sm font-medium">Espace de travail</span>
        <Select
          value={screen?.route ?? ''}
          onValueChange={(route) => {
            const choice = getPegolottiBusinessPage(route)
            if (choice) {
              navigation.openAssistantWorkArea(choice.route)
            }
          }}
        >
          <SelectTrigger aria-label="Choisir un écran" size="sm" className="max-w-full">
            <SelectValue placeholder="Choisir un écran" />
          </SelectTrigger>
          <SelectContent>
            {PEGOLOTTI_BUSINESS_PAGES.filter(({ route }) => available(route)).map(
              ({ route, title }) => (
                <SelectItem key={route} value={route}>
                  {title}
                </SelectItem>
              )
            )}
          </SelectContent>
        </Select>
      </div>
      <div
        ref={setDetailContainer}
        className="relative isolate flex min-h-0 min-w-0 flex-1 flex-col"
      >
        {screen ? (
          <PegolottiWorkspaceViews
            api={api}
            page={screen.route}
            navigation={workspace}
            expertMode={false}
            assistantDetailContainer={detailContainer}
          />
        ) : (
          <p className="m-auto max-w-sm px-6 text-center text-sm text-muted-foreground">
            Choisis un écran ou demande à l’assistant d’en ouvrir un.
          </p>
        )}
      </div>
    </section>
  )
}
