import { useCallback, useMemo } from 'react'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { getKnownExecutionHostIdForWorktree } from '@/lib/workspace/ownership/worktree-runtime-owner'
import { getRuntimeTargetHostId } from '@/runtime/rpc/targets/runtime-client-target'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { RuntimeClientTarget } from '../../../../shared/remote-runtime/host-catalog/runtime-client-target'
import type { NativeChatSignIn } from '../native-chat/host-access/native-chat-host-setup'
import { usePegolottiAssistantStatusContext } from './pegolotti-assistant-status-context'

export function openPegolottiCodexAccounts(profileId: string | null): void {
  const state = useAppStore.getState()
  if (
    !profileId ||
    state.activeOrcaProfileId !== profileId ||
    state.orcaProfileSwitching ||
    !window.api?.pegolotti
  ) {
    return
  }
  state.openSettingsTarget({ pane: 'accounts', repoId: null, sectionId: 'accounts-codex' })
  requestPegolottiNavigation({ destination: 'settings' })
}

export function usePegolottiCodexAccountSetup(
  input: {
    agent: string
    target: RuntimeClientTarget
    worktreeId: string | null
    sessionId: string
  },
  defaultSignIn: NativeChatSignIn | null
) {
  const t = useTranslate()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const hostId = useAppStore(
    (state) =>
      getKnownExecutionHostIdForWorktree(state, input.worktreeId) ??
      getRuntimeTargetHostId(input.target)
  )
  const assistant = usePegolottiAssistantStatusContext()
  const enabled =
    Boolean(window.api?.pegolotti) &&
    input.agent === 'codex' &&
    input.target.kind === 'local' &&
    hostId === LOCAL_EXECUTION_HOST_ID
  const open = useCallback(() => openPegolottiCodexAccounts(profileId), [profileId])
  const signIn = useMemo<NativeChatSignIn | null>(
    () =>
      enabled
        ? {
            ...defaultSignIn,
            signingIn: defaultSignIn?.signingIn ?? false,
            signIn: open,
            loginCommand: undefined,
            label: t('pegolotti.assistantSetup.configureAccount', 'Manage account'),
            description: t('pegolotti.assistantSetup.chatgptAccount', 'ChatGPT account')
          }
        : null,
    [enabled, defaultSignIn, open, t]
  )
  const inPanel =
    enabled &&
    assistant?.localCodex === true &&
    assistant.scope?.sessionId === input.sessionId &&
    (assistant.scope.workspaceId ?? null) === input.worktreeId
  return { signIn, inPanel }
}
