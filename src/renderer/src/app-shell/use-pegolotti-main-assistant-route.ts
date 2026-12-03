import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from 'react'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { readBots } from '@/lib/bot-catalog'
import { selectFocusedChatTab } from '@/lib/focused-chat-workers'
import { useAppStore } from '@/store'
import { botOfHomeWorkspace } from '../../../shared/bots/bot-homes'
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

export function usePegolottiMainAssistantRoute(
  mainAssistantPageOpen: boolean,
  setVisibleRoute: Dispatch<SetStateAction<PegolottiVisibleRoute>>,
  commercialAccess?: PegolottiCommercialAccess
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
  const sessionId = useAppStore((state) =>
    bot?.pegolottiManagedRole === 'main-assistant'
      ? selectFocusedChatTab(state, worktreeId)?.entityId
      : undefined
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
    mainAssistantConversation:
      mainAssistantPageOpen && bot?.pegolottiManagedRole === 'main-assistant'
        ? { botId: bot.id, hostId: bot.hostId, sessionId }
        : undefined,
    assistantWorkArea:
      mainAssistantPageOpen &&
      workArea &&
      workArea.scope === activeScope &&
      allowsPegolottiCommercialRoute(workArea.route.surface, commercialAccess)
        ? workArea.route
        : undefined
  }
}
