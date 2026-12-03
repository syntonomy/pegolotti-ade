import { toast } from 'sonner'
import {
  requestPegolottiNavigation,
  type ProductPage
} from '@/app-shell/pegolotti-navigation-intent'
import { executionHostIdForStructuredTarget } from '@/runtime/native-chat/session-ownership/structured-agent-session-owner'
import { useAppStore } from '@/store'
import {
  formatOrcaSessionAddress,
  isOrcaSessionId
} from '../../../../../shared/agent-session/identity/orca-session-address'
import type { RuntimeClientTarget } from '../../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import { openDesktopStructuredSession } from './activate-ai-vault-structured-session'
import { translate } from '@/i18n/i18n'

export async function openPegolottiConversation({
  profileId,
  sessionId,
  worktreeId,
  target,
  displayName,
  surface,
  onOpened
}: {
  profileId: string | null
  sessionId: string
  worktreeId?: string
  target: RuntimeClientTarget
  displayName: string
  surface?: ProductPage
  onOpened?: () => void
}): Promise<void> {
  const isCurrent = () => {
    const state = useAppStore.getState()
    return state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  }
  const unavailable = () =>
    toast.error(
      translate('pegolotti.assistants.6b0f33c99e80', 'This conversation is no longer available.')
    )
  if (!isCurrent()) {
    return
  }
  if (!isOrcaSessionId(sessionId)) {
    unavailable()
    return
  }
  try {
    await openDesktopStructuredSession(
      {
        kind: 'sender',
        party: {
          address: formatOrcaSessionAddress(sessionId),
          orcaSessionId: sessionId,
          terminalHandle: null
        },
        messageIds: [],
        displayName,
        requireExactSession: worktreeId ? { worktreeId } : true
      },
      target,
      undefined,
      undefined,
      { unavailable, gone: unavailable, hostCannotOpen: unavailable, notLocated: unavailable },
      {
        current: isCurrent,
        onOpened: ({ target: opened }) => {
          if (
            isCurrent() &&
            useAppStore.getState().activeWorkspaceExecutionHostId ===
              executionHostIdForStructuredTarget(target)
          ) {
            const revealed = requestPegolottiNavigation({
              destination: 'active-conversation',
              worktreeId: opened.worktreeId,
              profileId,
              ...(surface && { surface })
            })
            if (revealed) {
              onOpened?.()
            }
          }
        }
      }
    )
  } catch {
    if (isCurrent()) {
      unavailable()
    }
  }
}
