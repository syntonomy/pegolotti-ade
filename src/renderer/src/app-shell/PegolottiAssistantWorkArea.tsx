import { useState } from 'react'
import { cn } from '@/lib/class-names'
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue
} from '@/components/ui/select'
import { PegolottiFollowUp } from '@/components/pegolotti/conversations/PegolottiFollowUp'
import { useAppStore } from '@/store'
import {
  getPegolottiBusinessPage,
  PEGOLOTTI_BUSINESS_PAGES
} from '../../../shared/pegolotti-business-modules'
import type { PegolottiVisibleRoute } from './pegolotti-navigation-intent'
import type { PegolottiNavigation, PegolottiSurfaceProps } from './pegolotti-surface-props'
import { PegolottiWorkspaceViews } from './PegolottiWorkspaceViews'
import { allowsPegolottiCommercialRoute } from './use-pegolotti-commercial-modules'
import { usePegolottiAssistantViewResults } from './use-pegolotti-assistant-view-results'
import { useTranslate } from '@/i18n/use-translate'
import { pegolottiBusinessPageTitles } from '@/lib/pegolotti-business-page-titles'

const keepConversation = () => {}
const TAB_CLASS =
  'shrink-0 border-b-[3px] px-0.5 pt-5 pb-4 text-[13.5px] font-semibold outline-none focus-visible:ring-2 focus-visible:ring-ring'

/** Which part of a supplier's record a profile tab shows; undefined for a whole page. */
function profilePart(route: PegolottiVisibleRoute | undefined): string | undefined {
  const focus = route?.supplierFocus
  return focus?.destination === 'suppliers' && focus.supplierId
    ? (focus.profileTab ?? 'overview')
    : undefined
}

export function PegolottiAssistantWorkArea({
  api,
  navigation
}: {
  api: PegolottiSurfaceProps['api']
  navigation: PegolottiNavigation
}): React.JSX.Element {
  const t = useTranslate()
  const pageTitles = pegolottiBusinessPageTitles(t)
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
      aria-label={t('pegolotti.assistants.4eecdf9d94d0', 'Workspace')}
      className="flex min-h-0 min-w-0 flex-1 flex-col bg-background"
    >
      <div
        className={cn(
          'flex shrink-0 items-center justify-between gap-2 border-b border-border bg-card px-4',
          !navigation.conversationTabs && 'py-3'
        )}
      >
        {navigation.conversationTabs ? (
          <div role="tablist" className="flex min-w-0 items-center gap-4 overflow-x-auto">
            {navigation.conversationFollowUp && (
              <button
                type="button"
                role="tab"
                aria-selected={!screen}
                className={cn(
                  TAB_CLASS,
                  screen
                    ? 'border-transparent text-muted-foreground hover:text-foreground'
                    : 'border-[var(--pegolotti-yellow)] text-foreground'
                )}
                onClick={navigation.showConversationFollowUp}
              >
                {t('pegolotti.conversations.followUp.tab', 'Follow-up')}
              </button>
            )}
            {navigation.conversationTabs.map((tab) => {
              const page = getPegolottiBusinessPage(tab.surface)
              const part = profilePart(tab)
              const selected = area?.surface === tab.surface && profilePart(area) === part
              return page ? (
                <button
                  key={`${page.route}:${part ?? ''}`}
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  className={cn(
                    TAB_CLASS,
                    selected
                      ? 'border-[var(--pegolotti-yellow)] text-foreground'
                      : 'border-transparent text-muted-foreground hover:text-foreground'
                  )}
                  onClick={() => navigation.openConversationTab(tab)}
                >
                  {part === 'overview'
                    ? t('pegolotti.conversations.home', 'Home')
                    : part === 'conditions'
                      ? t('pegolotti.suppliers.d522dc65b47f', 'Terms')
                      : part === 'settings'
                        ? t('pegolotti.conversations.info', 'Info')
                        : pageTitles[page.route]}
                </button>
              ) : null
            })}
          </div>
        ) : (
          <span className="text-sm font-medium">
            {t('pegolotti.assistants.4eecdf9d94d0', 'Workspace')}
          </span>
        )}
        {!navigation.conversationTabs?.some(profilePart) && (
          <Select
            value={screen?.route ?? ''}
            onValueChange={(route) => {
              const choice = getPegolottiBusinessPage(route)
              if (choice) {
                navigation.openAssistantWorkArea(choice.route)
              }
            }}
          >
            <SelectTrigger
              aria-label={t('pegolotti.assistants.d66cc6f198ac', 'Choose a screen')}
              size="sm"
              className="max-w-full"
            >
              <SelectValue
                placeholder={t('pegolotti.assistants.d66cc6f198ac', 'Choose a screen')}
              />
            </SelectTrigger>
            <SelectContent>
              {PEGOLOTTI_BUSINESS_PAGES.filter(({ route }) => available(route)).map(({ route }) => (
                <SelectItem key={route} value={route}>
                  {pageTitles[route]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        )}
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
        ) : navigation.conversationFollowUp ? (
          <PegolottiFollowUp
            onOpen={navigation.openConversation}
            onOpenWatch={(productId) => void navigation.openDiscoveryWatch(productId)}
          />
        ) : (
          <p className="m-auto max-w-sm px-6 text-center text-sm text-muted-foreground">
            {t(
              'pegolotti.assistants.f520b4eef5ec',
              'Choose a screen or ask the assistant to open one.'
            )}
          </p>
        )}
      </div>
    </section>
  )
}
