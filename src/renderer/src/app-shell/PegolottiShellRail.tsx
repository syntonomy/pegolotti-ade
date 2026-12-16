import { PegolottiConversationList } from '@/components/pegolotti/conversations/PegolottiConversationList'
import { PegolottiNavigation } from '@/components/pegolotti/shell/PegolottiNavigation'
import { allowsPegolottiCommercialRoute } from './use-pegolotti-commercial-modules'
import type { AppChromeLayout } from './chrome/use-app-chrome-layout'
import type { PegolottiNavigation as Navigation } from './pegolotti-surface-props'

/** The left column: the conversation list once the owner opted in, else the page navigation. */
export function PegolottiShellRail({
  navigation,
  conversations,
  expertMode,
  nativeView
}: {
  navigation: Navigation
  conversations: boolean
  expertMode: boolean
  nativeView: AppChromeLayout['activeView']
}): React.JSX.Element {
  const { navigate, createAgent } = navigation
  if (conversations) {
    return (
      <PegolottiConversationList
        activeBotId={navigation.mainAssistantConversation?.botId}
        page={navigation.mainAssistantPageOpen ? null : navigation.page}
        settingsOpen={navigation.settingsPageOpen}
        showStore={allowsPegolottiCommercialRoute('store', navigation.commercialAccess)}
        onOpen={navigation.openConversation}
        onOpenWatch={(productId) => void navigation.openDiscoveryWatch(productId)}
        onCreateAgent={createAgent}
        onNavigate={navigate}
      />
    )
  }
  return (
    <PegolottiNavigation
      active={
        navigation.settingsPageOpen
          ? 'settings'
          : navigation.mainAssistantPageOpen
            ? 'assistant'
            : (navigation.page ?? (nativeView === 'terminal' ? 'workspaces' : nativeView))
      }
      expertMode={expertMode}
      commercialAccess={navigation.commercialAccess}
      onNavigate={navigate}
      onCreateAgent={createAgent}
      onOpenSettings={() => navigate('settings')}
    />
  )
}
