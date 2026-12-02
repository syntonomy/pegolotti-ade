import { useCallback, type Dispatch, type SetStateAction } from 'react'
import { useBotForWorkspace } from '@/components/bots/bot-workspace'
import { selectFocusedChatTab } from '@/lib/focused-chat-workers'
import { useAppStore } from '@/store'
import { PEGOLOTTI_PRODUCTS_TEMPLATE } from '../../../shared/bots/bot-template-catalog/pegolotti'
import {
  isProductPage,
  type PegolottiVisibleRoute,
  type ProductPage
} from './pegolotti-navigation-intent'

export function usePegolottiContextualAssistant(
  dock: PegolottiVisibleRoute['assistantDock'],
  onProductPage: boolean,
  setVisibleRoute: Dispatch<SetStateAction<PegolottiVisibleRoute>>,
  revealActiveMainAssistant: () => boolean
) {
  const worktreeId = useAppStore((state) => {
    if (
      !dock ||
      state.orcaProfileSwitching ||
      state.activeView !== 'terminal' ||
      dock.worktreeId !== state.activeWorktreeId ||
      dock.profileId !== state.activeOrcaProfileId
    ) {
      return null
    }
    return state.activeWorktreeId
  })
  const assistant = useBotForWorkspace(worktreeId)
  const businessAssistantOpen = Boolean(
    worktreeId &&
    dock?.visible &&
    onProductPage &&
    assistant?.pegolottiManagedRole !== 'main-assistant'
  )
  const sessionId = useAppStore((state) =>
    businessAssistantOpen && assistant
      ? selectFocusedChatTab(state, worktreeId)?.entityId
      : undefined
  )

  const openBusinessAssistant = useCallback(
    (surface?: ProductPage): void => {
      const store = useAppStore.getState()
      if (
        !store.activeWorktreeId ||
        !store.activeOrcaProfileId ||
        store.orcaProfileSwitching ||
        revealActiveMainAssistant()
      ) {
        return
      }
      const assistantDock = {
        worktreeId: store.activeWorktreeId,
        profileId: store.activeOrcaProfileId,
        visible: true
      }
      store.setActiveView('terminal')
      setVisibleRoute((current) => {
        if (surface && isProductPage(surface) && current.surface !== surface) {
          return { surface, extensionsOrigin: null, assistantDock }
        }
        return isProductPage(current.surface)
          ? { ...current, assistantDock }
          : {
              surface: current.surface === 'assistant' ? 'agents' : 'store',
              extensionsOrigin: null,
              assistantDock
            }
      })
    },
    [revealActiveMainAssistant, setVisibleRoute]
  )
  const closeBusinessAssistant = useCallback((): void => {
    setVisibleRoute((current) =>
      current.assistantDock
        ? { ...current, assistantDock: { ...current.assistantDock, visible: false } }
        : current
    )
  }, [setVisibleRoute])
  const clearBusinessAssistant = useCallback((): void => {
    setVisibleRoute((current) => ({ ...current, assistantDock: undefined }))
  }, [setVisibleRoute])

  return {
    businessAssistantOpen,
    assistantRole:
      assistant?.pegolottiManagedRole ??
      (assistant?.templateId === PEGOLOTTI_PRODUCTS_TEMPLATE ? ('products' as const) : undefined),
    assistantConversation:
      businessAssistantOpen && assistant
        ? { botId: assistant.id, hostId: assistant.hostId, sessionId }
        : undefined,
    openBusinessAssistant,
    closeBusinessAssistant,
    clearBusinessAssistant
  }
}
