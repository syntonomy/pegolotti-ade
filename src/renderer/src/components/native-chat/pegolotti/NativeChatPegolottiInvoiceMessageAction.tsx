import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useRef, useState } from 'react'
import { Button } from '@/components/ui/button'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useHostBots } from '@/lib/bot-catalog'
import { useAppStore } from '@/store'
import { AGENT_SESSION_ATTACHMENTS_DIR_NAME } from '../../../../../shared/agent-session/agent-session-attachments'
import { isOrcaSessionId } from '../../../../../shared/agent-session/identity/orca-session-address'
import { agentJournalSubmissionKey } from '../../../../../shared/agent-session/journal/agent-session-journal-item-key'
import { botOfHomeWorkspace } from '../../../../../shared/bots/bot-homes'
import { isPegolottiInvoicesAssistant } from '../../../../../shared/bots/pegolotti-supplier-access'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../../shared/execution-host/execution-host'
import type { NativeChatMessage } from '../../../../../shared/native-chat/native-chat-types'
import type {
  InvoiceChatImportCandidate,
  InvoiceChatImportMessage,
  InvoiceChatImportTarget
} from '../../../../../shared/pegolotti-invoice-chat-import'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'
import { NativeChatPegolottiInvoiceImportCard } from './NativeChatPegolottiInvoiceImportCard'
import { useTranslate } from '@/i18n/use-translate'

type PegolottiApi = NonNullable<Window['api']['pegolotti']>

export function mayShowInvoiceChatImportAction(
  message: NativeChatMessage,
  markdown: string
): boolean {
  // A hint for rendering only. No attachment reference from the transcript is sent to Main.
  return (
    message.role === 'user' &&
    message.journalItemRevision !== undefined &&
    message.id.startsWith('orca:') &&
    !message.from &&
    !message.asker &&
    !message.typedByOther &&
    !message.deliveryState &&
    !message.queued &&
    !message.unsent &&
    !message.stoppedBeforeStart &&
    markdown.includes(AGENT_SESSION_ATTACHMENTS_DIR_NAME) &&
    /\.pdf(?=["'\s]|$)/iu.test(markdown)
  )
}

export function NativeChatPegolottiInvoiceMessageAction({
  itemId,
  expectedRevision
}: Pick<InvoiceChatImportMessage, 'itemId' | 'expectedRevision'>): React.JSX.Element | null {
  const owner = useNativeChatVisualOwner()
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const bots = useHostBots(LOCAL_EXECUTION_HOST_ID)
  const bot = botOfHomeWorkspace(bots, owner?.worktreeId)
  const api = typeof window === 'undefined' ? undefined : window.api?.pegolotti
  if (
    !profileId ||
    !owner ||
    owner.target.kind !== 'local' ||
    !isOrcaSessionId(owner.sessionId) ||
    bot?.pegolottiManagedRole !== 'invoices' ||
    !isPegolottiInvoicesAssistant(bot) ||
    bot.agent !== 'codex' ||
    bot.paused ||
    !api?.invoiceChatImport?.invoiceChatImportFromMessage
  ) {
    return null
  }
  const message = {
    profileId,
    workspaceId: owner.worktreeId,
    sessionId: owner.sessionId,
    itemId,
    expectedRevision
  }
  return <InvoiceMessageImport key={JSON.stringify(message)} message={message} api={api} />
}

function InvoiceMessageImport({
  message,
  api
}: {
  message: InvoiceChatImportMessage
  api: PegolottiApi
}): React.JSX.Element | null {
  const t = useTranslate()
  const mounted = useMountedRef()
  const inFlight = useRef(false)
  const [checking, setChecking] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [prepared, setPrepared] = useState<{
    source: InvoiceChatImportCandidate
    targets: InvoiceChatImportTarget[]
  }>()
  const actions = api.invoiceChatImport
  const resolve = actions?.invoiceChatImportFromMessage
  if (!actions || !resolve) {
    return null
  }
  const current = () => {
    const state = useAppStore.getState()
    return (
      mounted.current &&
      !state.orcaProfileSwitching &&
      state.activeOrcaProfileId === message.profileId
    )
  }
  async function prepare() {
    if (inFlight.current || !current() || !actions || !resolve) {
      return
    }
    inFlight.current = true
    setChecking(true)
    setUnavailable(false)
    return await finishPegolottiAction(
      async () => {
        try {
          const source = await resolve(message)
          if (!current()) {
            return
          }
          if (
            !source ||
            source.profileId !== message.profileId ||
            source.workspaceId !== message.workspaceId ||
            source.sessionId !== message.sessionId ||
            source.expectedRevision !== message.expectedRevision ||
            agentJournalSubmissionKey(source.clientMessageId) !== message.itemId
          ) {
            setUnavailable(true)
            return
          }
          const targets = await actions.invoiceChatImportTargets(source)
          if (current()) {
            setPrepared({ source, targets })
          }
        } catch {
          if (current()) {
            setUnavailable(true)
          }
        }
      },
      () => {
        inFlight.current = false
        if (mounted.current) {
          setChecking(false)
        }
      }
    )
  }

  if (prepared) {
    return (
      <div className="max-w-full">
        <NativeChatPegolottiInvoiceImportCard
          source={prepared.source}
          actions={actions}
          initialTargets={prepared.targets}
          api={api}
        />
      </div>
    )
  }
  return (
    <div className="flex max-w-full flex-col items-end gap-1">
      <Button
        type="button"
        variant="ghost"
        size="xs"
        disabled={checking}
        onClick={() => void prepare()}
      >
        {t('pegolotti.invoices.29c1d367683a', 'Prepare attached PDF import')}
      </Button>
      {unavailable && (
        <p className="text-xs text-chat-foreground-faint" role="status">
          {t(
            'pegolotti.invoices.b796371c9af8',
            'No attached PDFs could be verified for this message.'
          )}
        </p>
      )}
    </div>
  )
}
