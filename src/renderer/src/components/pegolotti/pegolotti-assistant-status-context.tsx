import { createContext, useContext, type ReactNode } from 'react'
import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'
import type { PegolottiAiSharingScope } from '../../../../shared/pegolotti-ai-sharing'
import { folderWorkspaceKey } from '../../../../shared/workspace/identity/workspace-scope'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import {
  pegolottiAssistantScopeKey,
  usePegolottiAssistantStatus,
  type PegolottiAssistantStatus
} from './use-pegolotti-assistant-status'

const PegolottiAssistantStatusContext = createContext<PegolottiAssistantStatus | null>(null)

export function PegolottiAssistantStatusProvider({
  bot,
  profileId,
  workspaceId: requestedWorkspaceId,
  children
}: {
  bot: Bot | null
  profileId: string | null
  workspaceId?: string
  children: ReactNode
}) {
  const workspaceId =
    requestedWorkspaceId ?? (bot ? folderWorkspaceKey(bot.folderWorkspaceId) : undefined)
  const activeTab = useAppStore((state) => {
    if (!workspaceId) {
      return undefined
    }
    const groups = state.groupsByWorktree[workspaceId] ?? []
    const group =
      groups.find((item) => item.id === state.activeGroupIdByWorktree[workspaceId]) ?? groups[0]
    return state.unifiedTabsByWorktree[workspaceId]?.find((tab) => tab.id === group?.activeTabId)
  })
  const chatTab = activeTab?.contentType === 'agent-session' ? activeTab : null
  const agent = chatTab?.agentSessionAgent ?? bot?.agent
  const scope: PegolottiAiSharingScope | null =
    profileId && agent
      ? {
          profileId,
          agent,
          hostId: chatTab?.executionHostId ?? bot?.hostId ?? LOCAL_EXECUTION_HOST_ID,
          sessionId: chatTab?.entityId ?? bot?.chatSessionId ?? undefined,
          workspaceId
        }
      : null
  const status = usePegolottiAssistantStatus(scope)
  return (
    <PegolottiAssistantStatusContext.Provider value={profileId ? status : null}>
      {children}
    </PegolottiAssistantStatusContext.Provider>
  )
}

export function usePegolottiAssistantStatusContext() {
  return useContext(PegolottiAssistantStatusContext)
}

export function usePegolottiConversationStatus(scope: PegolottiAiSharingScope | null) {
  const context = usePegolottiAssistantStatusContext()
  const shared = context?.scopeKey === pegolottiAssistantScopeKey(scope)
  const ownStatus = usePegolottiAssistantStatus(context && !shared ? scope : null)
  return context ? (shared ? context : ownStatus) : null
}
