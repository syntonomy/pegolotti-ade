import { useEffect } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import { useAppStore } from '@/store'
import type { AgentType } from '../../../../shared/agent-status/contracts/agent-status-types'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { AgentJournalSubmission } from '../../../../shared/agent-session/journal/agent-session-journal-types'
import {
  isAgentSessionAiSharingFailureKind,
  readWholeAgentSessionFailureFact
} from '../../../../shared/agent-session/failures/agent-session-failure'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import { usePegolottiConversationStatus } from './pegolotti-assistant-status-context'

export function usePegolottiAssistantSendGate({
  agent,
  target,
  sessionId,
  tabId,
  workspaceId,
  submissions
}: {
  agent: AgentType
  target: RuntimeClientTarget
  sessionId: string
  tabId: string
  workspaceId?: string
  submissions: readonly AgentJournalSubmission[]
}): string | null {
  const t = useTranslate()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const hostId = useAppStore(
    (state) =>
      (workspaceId
        ? (state.unifiedTabsByWorktree[workspaceId]?.find((tab) => tab.id === tabId)
            ?.executionHostId ?? getKnownExecutionHostIdForWorktree(state, workspaceId))
        : null) ?? getRuntimeTargetHostId(target)
  )
  const assistant = usePegolottiConversationStatus(
    profileId ? { profileId, agent, hostId, sessionId, workspaceId } : null
  )
  const refresh = assistant?.refresh
  const lastRefusal = submissions.findLast((submission) =>
    isAgentSessionAiSharingFailureKind(readWholeAgentSessionFailureFact(submission.rejection)?.kind)
  )?.clientMessageId
  useEffect(() => {
    if (lastRefusal) {
      refresh?.()
    }
  }, [lastRefusal, refresh, sessionId])
  if (!assistant?.scope) {
    return null
  }
  if (hostId !== LOCAL_EXECUTION_HOST_ID) {
    return null
  }
  if (assistant.checking || assistant.saving) {
    return t(
      'pegolotti.assistantSetup.checkingBlocked',
      'Wait for the provider check before sending.'
    )
  }
  if (assistant.failed || !assistant.status?.canAuthorize) {
    return t(
      'pegolotti.assistantSetup.unresolvedBlocked',
      'Check the provider before sending a message.'
    )
  }
  if (!assistant.status.allowed) {
    return t('pegolotti.assistantSetup.blocked', 'Allow sharing before sending a message.')
  }
  return null
}
