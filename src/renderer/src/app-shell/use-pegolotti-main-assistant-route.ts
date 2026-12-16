import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type Dispatch,
  type SetStateAction
} from 'react'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { readBots } from '@/lib/bot-catalog'
import { selectFocusedChatTab } from '@/lib/focused-chat-workers'
import { useAppStore } from '@/store'
import type { Bot } from '../../../shared/bot-types'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
import { pegolottiSupplierAgentSupplierId } from '../../../shared/bots/pegolotti-supplier-access'
import { pegolottiConversationKind } from '../../../shared/pegolotti-conversations'
import { openPegolottiAssistantChat } from '@/lib/pegolotti-assistant-chat'
import type { PegolottiVisibleRoute, ProductPage } from './pegolotti-navigation-intent'
import {
  allowsPegolottiCommercialRoute,
  type PegolottiCommercialAccess
} from './use-pegolotti-commercial-modules'
import { useOpenMainAssistant } from './use-open-main-assistant'

function activeAssistantScope(state: ReturnType<typeof useAppStore.getState>): string | null {
  if (!state.activeOrcaProfileId || state.orcaProfileSwitching || state.activeView !== 'terminal') {
    return null
  }
  return JSON.stringify([
    state.activeOrcaProfileId,
    state.activeWorktreeId,
    selectFocusedChatTab(state, state.activeWorktreeId)?.entityId
  ])
}

/** A conversation's profile tabs; the first shows until the person or its agent opens another. */
function conversationProfileTabs(bot: Bot): PegolottiVisibleRoute[] {
  const supplierId = pegolottiSupplierAgentSupplierId(bot)
  const record = (profileTab: 'overview' | 'conditions' | 'settings'): PegolottiVisibleRoute => ({
    surface: 'suppliers',
    extensionsOrigin: null,
    supplierFocus: { destination: 'suppliers', supplierId, profileTab }
  })
  const page = (destination: 'catalogue' | 'orders' | 'prices'): PegolottiVisibleRoute => ({
    surface: destination,
    extensionsOrigin: null,
    supplierFocus: { destination, supplierId }
  })
  return supplierId
    ? [
        record('overview'),
        page('catalogue'),
        page('orders'),
        record('conditions'),
        page('prices'),
        record('settings')
      ]
    : (['store', 'preparation', 'orders'] as const).map((surface) => ({
        surface,
        extensionsOrigin: null
      }))
}

export function usePegolottiMainAssistantRoute(
  mainAssistantPageOpen: boolean,
  setVisibleRoute: Dispatch<SetStateAction<PegolottiVisibleRoute>>,
  commercialAccess?: PegolottiCommercialAccess,
  conversations = false
) {
  const [workArea, setWorkArea] = useState<{ scope: string; route: PegolottiVisibleRoute }>()
  const attemptedProfile = useRef<string | null>(null)
  const { openAssistant, assistantOpening } = useOpenMainAssistant()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const switching = useAppStore((state) => state.orcaProfileSwitching)
  const ready = useAppStore((state) => state.persistedUIReady)
  const worktreeId = useAppStore((state) =>
    mainAssistantPageOpen && !switching && state.activeView === 'terminal'
      ? state.activeWorktreeId
      : null
  )
  const activeScope = useAppStore(activeAssistantScope)
  const bot = useBotForWorkspace(worktreeId)
  // The conversations interface hosts every listed agent where the main assistant alone used to sit.
  const hosted = Boolean(
    bot &&
    (bot.pegolottiManagedRole === 'main-assistant' ||
      (conversations && pegolottiConversationKind(bot)))
  )
  const sessionId = useAppStore((state) =>
    hosted ? selectFocusedChatTab(state, worktreeId)?.entityId : undefined
  )

  const showMainAssistantPage = useCallback((): void => {
    useAppStore.getState().setActiveView('terminal')
    setVisibleRoute((current) =>
      current.surface === 'assistant' ? current : { surface: 'assistant', extensionsOrigin: null }
    )
  }, [setVisibleRoute])
  const revealActiveMainAssistant = useCallback((): boolean => {
    const { activeWorktreeId } = useAppStore.getState()
    if (
      botOfHomeWorkspace(readBots(), activeWorktreeId)?.pegolottiManagedRole !== 'main-assistant'
    ) {
      return false
    }
    showMainAssistantPage()
    return true
  }, [showMainAssistantPage])
  const selectMainAssistant = useCallback(
    (draft?: string): void => {
      const state = useAppStore.getState()
      if (!state.activeOrcaProfileId || state.orcaProfileSwitching) {
        return
      }
      const mainCurrent = revealActiveMainAssistant()
      if (!mainCurrent) {
        showMainAssistantPage()
      }
      attemptedProfile.current = state.activeOrcaProfileId
      if (
        draft ||
        (!assistantOpening &&
          (!mainCurrent || !selectFocusedChatTab(state, state.activeWorktreeId)))
      ) {
        openAssistant(draft)
      }
    },
    [assistantOpening, openAssistant, revealActiveMainAssistant, showMainAssistantPage]
  )

  useEffect(() => {
    if (
      mainAssistantPageOpen &&
      ready &&
      profileId &&
      !switching &&
      attemptedProfile.current !== profileId
    ) {
      selectMainAssistant()
    }
  }, [mainAssistantPageOpen, profileId, ready, selectMainAssistant, switching])

  const conversationTabs = useMemo(
    () =>
      mainAssistantPageOpen && conversations && bot && hosted
        ? conversationProfileTabs(bot).filter(({ surface }) =>
            allowsPegolottiCommercialRoute(surface, commercialAccess)
          )
        : undefined,
    [mainAssistantPageOpen, conversations, bot, hosted, commercialAccess]
  )
  // Pegolotti's own conversation opens on what its agents did, not on a screen.
  const followUp = Boolean(conversationTabs && bot?.pegolottiManagedRole === 'main-assistant')
  const showConversationFollowUp = useCallback((): void => setWorkArea(undefined), [])
  const openConversation = useCallback(
    (conversationBot: Bot): void => {
      if (conversationBot.pegolottiManagedRole === 'main-assistant') {
        selectMainAssistant()
        return
      }
      showMainAssistantPage()
      void openPegolottiAssistantChat(conversationBot, undefined, { resumeConversation: true })
    },
    [selectMainAssistant, showMainAssistantPage]
  )

  const showAssistantWorkArea = useCallback(
    (route: PegolottiVisibleRoute): void => {
      const scope = activeAssistantScope(useAppStore.getState())
      if (scope && allowsPegolottiCommercialRoute(route.surface, commercialAccess)) {
        setWorkArea({ scope, route })
      }
    },
    [commercialAccess]
  )
  const openAssistantWorkArea = useCallback(
    (page: ProductPage): void => {
      showAssistantWorkArea({ surface: page, extensionsOrigin: null })
    },
    [showAssistantWorkArea]
  )
  const openDiscoveryWatch = useCallback(
    async (productId: string): Promise<void> => {
      const api = window.api.pegolotti
      const watchProfileId = useAppStore.getState().activeOrcaProfileId
      if (!api || !watchProfileId) {
        return
      }
      const discoveryBot = await api.supplierDiscovery.prepareAssistant()
      showMainAssistantPage()
      await openPegolottiAssistantChat(discoveryBot, undefined, { resumeConversation: true })
      // The work area belongs to the chat in front, so it opens once that chat is.
      showAssistantWorkArea({
        surface: 'supplier-discovery',
        extensionsOrigin: null,
        discoveryFocus: { profileId: watchProfileId, productId }
      })
    },
    [showAssistantWorkArea, showMainAssistantPage]
  )
  const setAssistantWorldOpen = useCallback((worldOpen: boolean): void => {
    const scope = activeAssistantScope(useAppStore.getState())
    setWorkArea((current) =>
      current && current.scope === scope
        ? { scope, route: { ...current.route, worldOpen } }
        : current
    )
  }, [])

  return {
    selectMainAssistant,
    revealActiveMainAssistant,
    showAssistantWorkArea,
    openAssistantWorkArea,
    setAssistantWorldOpen,
    mainAssistantOpening: assistantOpening,
    openConversation,
    mainAssistantConversation:
      mainAssistantPageOpen && bot && hosted
        ? { botId: bot.id, hostId: bot.hostId, sessionId }
        : undefined,
    conversationTabs,
    openConversationTab: showAssistantWorkArea,
    conversationFollowUp: followUp,
    showConversationFollowUp,
    openDiscoveryWatch,
    assistantWorkArea:
      mainAssistantPageOpen &&
      workArea &&
      workArea.scope === activeScope &&
      allowsPegolottiCommercialRoute(workArea.route.surface, commercialAccess)
        ? workArea.route
        : followUp
          ? undefined
          : mainAssistantPageOpen && conversations && bot && hosted
            ? conversationTabs?.[0]
            : undefined
  }
}
