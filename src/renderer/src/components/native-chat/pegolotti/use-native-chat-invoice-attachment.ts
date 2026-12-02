import type { RefObject } from 'react'
import { useHostBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { botOfHomeWorkspace } from '../../../../../shared/bots/bot-homes'
import { isPegolottiInvoicesAssistant } from '../../../../../shared/bots/pegolotti-supplier-access'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import { isOrcaSessionId } from '../../../../../shared/agent-session/identity/orca-session-address'
import type { NativeChatComposerInput } from '../composer/editor/native-chat-composer-input'
import { promptInvoiceAttachmentGrantIds } from '../composer/editor/native-chat-prompt-document'
import type { NativeChatStructuredComposerTransport } from '../composer/submit/native-chat-structured-composer-transport'
import { readNativeChatComposerDraft } from '../drafts/native-chat-composer-draft-store'

export function useNativeChatInvoiceAttachment({
  transport,
  draftScopeKey,
  input,
  setNotice
}: {
  transport: NativeChatStructuredComposerTransport | undefined
  draftScopeKey: string
  input?: RefObject<NativeChatComposerInput | null>
  setNotice: (notice: string | null) => void
}): (() => void) | undefined {
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const bots = useHostBots(LOCAL_EXECUTION_HOST_ID)
  const workspaceId = transport?.worktreeId
  const bot = botOfHomeWorkspace(bots, workspaceId)
  const pick =
    typeof window === 'undefined' ? undefined : window.api?.pegolotti?.pickInvoiceChatAttachment
  if (
    !profileId ||
    !input ||
    !workspaceId ||
    !pick ||
    transport?.runtime !== 'local' ||
    transport.sessionPending ||
    bot?.pegolottiManagedRole !== 'invoices' ||
    !isPegolottiInvoicesAssistant(bot) ||
    bot.agent !== 'codex' ||
    bot.paused ||
    !isOrcaSessionId(transport.sessionId)
  ) {
    return undefined
  }
  const sessionId = transport.sessionId
  return () => {
    const current = transport.capturePresentation()
    const field = input.current
    const isCurrent = () =>
      current() &&
      !!field &&
      input.current === field &&
      !field.disabled &&
      useAppStore.getState().activeOrcaProfileId === profileId &&
      !useAppStore.getState().orcaProfileSwitching
    const alreadyAttached = () =>
      promptInvoiceAttachmentGrantIds(readNativeChatComposerDraft(draftScopeKey).document)
        .length !== 0
    if (!isCurrent() || !field?.insertFileReferences) {
      return
    }
    if (alreadyAttached()) {
      setNotice('Retirez le PDF joint avant d’en choisir un autre.')
      return
    }
    void pick({ profileId, workspaceId, sessionId }).then(
      (attachment) => {
        if (attachment && isCurrent() && !alreadyAttached()) {
          field.insertFileReferences?.([attachment.path], attachment.grantId)
          setNotice(null)
        }
      },
      () => {
        if (isCurrent()) {
          setNotice('Impossible de joindre ce document. Choisissez un PDF de 10 Mo maximum.')
        }
      }
    )
  }
}
