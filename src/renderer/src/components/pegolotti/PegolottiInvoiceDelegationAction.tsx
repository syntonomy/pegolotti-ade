import { useState } from 'react'
import { ArrowRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useMountedRef } from '@/hooks/useMountedRef'
import { targetBotLinkItem } from '@/lib/agent-session/open/bot-link-item-target'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { useAppStore } from '@/store'
import { isOrcaSessionId } from '../../../../shared/agent-session/identity/orca-session-address'
import type { PegolottiInvoiceDelegationLinkRequest } from '../../../../shared/pegolotti-invoice-delegation-link'
import type { PegolottiInvoiceDelegationChatResult } from '../../../../shared/pegolotti-supplier-chat'

const taskLabels = {
  pending: 'En attente',
  ready: 'Prête à être confiée',
  dispatched: 'Confiée à l’agent',
  completed: 'Tâche terminée',
  failed: 'Tâche en échec',
  blocked: 'Tâche bloquée'
} satisfies Record<PegolottiInvoiceDelegationChatResult['taskStatus'], string>

export function pegolottiDelegationStatus({
  taskStatus,
  dispatchStatus
}: Pick<PegolottiInvoiceDelegationChatResult, 'taskStatus' | 'dispatchStatus'>) {
  const interrupted = dispatchStatus === 'failed' || dispatchStatus === 'circuit_broken'
  return {
    hasIssue: taskStatus === 'failed' || taskStatus === 'blocked' || interrupted,
    label:
      taskStatus === 'dispatched' && interrupted
        ? 'Affectation interrompue'
        : taskLabels[taskStatus]
  }
}

export function PegolottiInvoiceDelegationAction({
  profileId,
  runId,
  taskId,
  dispatchId,
  senderSessionId,
  recipientSessionId,
  recipientName,
  onOpened
}: Omit<PegolottiInvoiceDelegationLinkRequest, 'senderSessionId'> & {
  senderSessionId: string
  recipientSessionId: string
  recipientName: string
  onOpened?: () => void
}) {
  const canOpen = useAppStore(
    (state) => state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  )
  const mounted = useMountedRef()
  const [opening, setOpening] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  if (!canOpen) {
    return null
  }

  const current = () => {
    const state = useAppStore.getState()
    return mounted.current && state.activeOrcaProfileId === profileId && !state.orcaProfileSwitching
  }

  async function follow(): Promise<void> {
    if (opening || !current() || !isOrcaSessionId(senderSessionId)) {
      return
    }
    setOpening(true)
    setUnavailable(false)
    try {
      const link = await window.api?.pegolotti?.invoiceDelegationLink({
        profileId,
        runId,
        taskId,
        dispatchId,
        senderSessionId
      })
      if (!current()) {
        return
      }
      if (!link || link.sessionId !== recipientSessionId) {
        setUnavailable(true)
        return
      }
      await openPegolottiConversation({
        profileId,
        sessionId: link.sessionId,
        worktreeId: link.worktreeId,
        target: { kind: 'local' },
        displayName: recipientName,
        onOpened: () => {
          targetBotLinkItem(link.sessionId, link.itemId)
          onOpened?.()
        }
      })
    } catch {
      if (current()) {
        setUnavailable(true)
      }
    } finally {
      if (mounted.current) {
        setOpening(false)
      }
    }
  }

  return (
    <div className="min-w-0 space-y-1">
      <Button variant="outline" size="xs" disabled={opening} onClick={() => void follow()}>
        Ouvrir la tâche <ArrowRight aria-hidden="true" />
      </Button>
      {unavailable && (
        <p role="status" className="text-xs text-muted-foreground">
          Le message de cette tâche est indisponible.
        </p>
      )}
    </div>
  )
}
