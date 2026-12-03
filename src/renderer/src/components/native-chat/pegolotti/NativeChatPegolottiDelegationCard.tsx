import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useState } from 'react'
import { ArrowRight, Workflow } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import {
  PegolottiInvoiceDelegationAction,
  pegolottiDelegationStatus
} from '@/components/pegolotti/PegolottiInvoiceDelegationAction'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardHeader } from '@/components/ui/card'
import { useMountedRef } from '@/hooks/useMountedRef'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import { useAppStore } from '@/store'
import { isOrcaSessionId } from '../../../../../shared/agent-session/identity/orca-session-address'
import type { PegolottiNativeDelegationStatus } from '../../../../../shared/pegolotti-invoice-delegation-link'
import { pegolottiSupplierName } from '../../../../../shared/pegolotti'
import type {
  PegolottiCatalogueDelegationChatResult,
  PegolottiInvoiceDelegationChatResult,
  PegolottiOrderDelegationChatResult,
  PegolottiPurchasingDelegationChatResult,
  PegolottiStockDelegationChatResult
} from '../../../../../shared/pegolotti-supplier-chat'
import { useNativeChatVisualOwner } from '../media/visuals/native-chat-visual-owner'

import { useTranslate } from '@/i18n/use-translate'

export function NativeChatPegolottiDelegationCard({
  result
}: {
  result:
    | PegolottiCatalogueDelegationChatResult
    | PegolottiInvoiceDelegationChatResult
    | PegolottiOrderDelegationChatResult
    | PegolottiPurchasingDelegationChatResult
    | PegolottiStockDelegationChatResult
}): React.JSX.Element {
  const t = useTranslate()
  const presentation = {
    'basket-delegation': {
      role: 'Agent Achats',
      title: t('pegolotti.assistants.56358cd6e4e1', 'Order preparation calculation'),
      evidence: 'Ouvrir la préparation'
    },
    'catalogue-delegation': {
      role: 'Agent Fournisseurs',
      title: t('pegolotti.assistants.003002c51dcd', 'Catalogue search'),
      evidence: 'Voir le catalogue'
    },
    'order-delegation': {
      role: 'Agent Commandes',
      title: t('pegolotti.assistants.627111c5d9c0', 'Order tracking'),
      evidence: 'Voir les commandes'
    },
    'invoice-delegation': {
      role: 'Agent Factures',
      title: t('pegolotti.assistants.5b954d956478', 'Invoice tracking'),
      evidence: 'Voir les factures'
    },
    'stock-delegation': {
      role: 'Agent Stocks',
      title: t('pegolotti.assistants.9ad4d9cac6c8', 'Stock tracking'),
      evidence: 'Voir le stock de l’article'
    }
  }
  const owner = useNativeChatVisualOwner()
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const switchingProfile = useAppStore((state) => state.orcaProfileSwitching)
  const expertMode = useAppStore((state) => state.settings?.pegolottiExpertMode === true)
  const mounted = useMountedRef()
  const [opening, setOpening] = useState(false)
  const [unavailable, setUnavailable] = useState(false)
  const [observed, setObserved] = useState<{
    id: string
    profileId: string
    data: PegolottiNativeDelegationStatus
  }>()
  const labels = presentation[result.kind]
  const recipient = result.recipientName ?? labels.role
  const delegator = result.delegatorName ?? 'Assistant Pegolotti'
  const subject =
    'supplierId' in result
      ? (result.supplierName ?? pegolottiSupplierName(result.supplierId))
      : result.kind === 'stock-delegation'
        ? result.productName
        : undefined
  const title = subject ? `${labels.title} · ${subject}` : labels.title
  const activeProfile = !switchingProfile && (!result.profileId || result.profileId === profileId)
  const exactProfileId = result.kind === 'invoice-delegation' ? result.profileId : undefined
  const senderSessionId = owner?.target.kind === 'local' ? owner.sessionId : undefined
  const { dispatchId, runId, taskId, kind, recipientSessionId } = result
  const live =
    activeProfile && observed && observed.profileId === profileId && observed.id === dispatchId
      ? observed.data
      : undefined
  const { hasIssue, label: status } = pegolottiDelegationStatus(live ?? result)

  useEffect(() => {
    const read = window.api?.pegolotti?.nativeDelegationStatus
    if (
      !read ||
      !activeProfile ||
      !profileId ||
      !dispatchId ||
      !senderSessionId ||
      !isOrcaSessionId(senderSessionId)
    ) {
      return
    }
    const scope = {
      profileId,
      senderSessionId,
      dispatchId,
      runId,
      taskId,
      kind,
      recipientSessionId
    }
    let active = true
    let timer: ReturnType<typeof setTimeout> | undefined
    const load = async () => {
      const data = await read(scope).catch(() => null)
      if (!active || !data) {
        return
      }
      setObserved({ id: dispatchId, profileId, data })
      if (data.dispatchStatus === 'pending' || data.dispatchStatus === 'dispatched') {
        timer = setTimeout(() => void load(), 5000)
      }
    }
    void load()
    return () => {
      active = false
      clearTimeout(timer)
    }
  }, [
    activeProfile,
    dispatchId,
    kind,
    profileId,
    recipientSessionId,
    runId,
    senderSessionId,
    taskId
  ])

  async function openConversation(): Promise<void> {
    if (opening || !activeProfile || owner?.target.kind !== 'local') {
      return
    }
    setOpening(true)
    setUnavailable(false)
    await finishPegolottiAction(
      async () => {
        try {
          await openPegolottiConversation({
            profileId,
            sessionId: result.recipientSessionId,
            worktreeId: live?.worktreeId,
            target: owner.target,
            displayName: recipient
          })
        } catch {
          if (mounted.current) {
            setUnavailable(true)
          }
        }
      },
      () => {
        if (mounted.current) {
          setOpening(false)
        }
      }
    )
  }

  function openEvidence(): void {
    const current = useAppStore.getState()
    if (!profileId || current.orcaProfileSwitching || current.activeOrcaProfileId !== profileId) {
      return
    }
    if (result.kind === 'basket-delegation') {
      requestPegolottiNavigation({
        destination: 'preparation',
        basketDraftChange: { kind: 'basket-draft-open', profileId, revision: result.draftRevision }
      })
    } else if (result.kind === 'order-delegation') {
      requestPegolottiNavigation({
        destination: 'orders',
        supplierId: result.supplierId,
        orderFocus: result.orderId ? { id: result.orderId, profileId } : undefined
      })
    } else if (result.kind === 'catalogue-delegation') {
      requestPegolottiNavigation({ destination: 'catalogue', supplierId: result.supplierId })
    } else if (result.kind === 'stock-delegation') {
      requestPegolottiNavigation({
        destination: 'store',
        focus: { profileId, productId: result.productId }
      })
    } else {
      requestPegolottiNavigation({ destination: 'invoices', supplierId: result.supplierId })
    }
  }

  return (
    <Card className="gap-0 border-border py-0 shadow-none">
      <CardHeader className="flex flex-wrap items-center gap-2.5 border-b border-border px-4 py-3 [.border-b]:pb-3">
        <span className="grid size-8 shrink-0 place-items-center rounded-md bg-muted text-muted-foreground">
          <Workflow aria-hidden="true" className="size-4" />
        </span>
        <h2 className="min-w-0 grow text-sm font-semibold">{title}</h2>
        <Badge variant={hasIssue ? 'warning' : 'secondary'}>{status}</Badge>
      </CardHeader>
      <CardContent className="space-y-2 px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <p className="break-all text-xs text-muted-foreground">
            {delegator} → {recipient}
          </p>
          {result.dispatchId &&
            activeProfile &&
            owner?.target.kind === 'local' &&
            (exactProfileId ? (
              <PegolottiInvoiceDelegationAction
                key={result.dispatchId}
                profileId={exactProfileId}
                runId={result.runId}
                taskId={result.taskId}
                dispatchId={result.dispatchId}
                senderSessionId={owner.sessionId}
                recipientSessionId={result.recipientSessionId}
                recipientName={recipient}
              />
            ) : (
              <Button
                variant="outline"
                size="xs"
                disabled={opening}
                onClick={() => void openConversation()}
              >
                {t('pegolotti.assistants.b778090cda51', 'Open conversation')}{' '}
                <ArrowRight aria-hidden="true" />
              </Button>
            ))}
        </div>
        {live?.result && (
          <p
            aria-live="polite"
            className="rounded-md bg-muted px-3 py-2 text-sm whitespace-pre-wrap wrap-anywhere"
          >
            {live.result}
          </p>
        )}
        {activeProfile && owner?.target.kind === 'local' && (
          <Button type="button" size="xs" variant="ghost" onClick={openEvidence}>
            {labels.evidence}
            <ArrowRight aria-hidden="true" />
          </Button>
        )}
        {unavailable && (
          <p role="status" className="text-xs text-muted-foreground">
            {t('pegolotti.assistants.c29362129e0b', 'The conversation is unavailable.')}
          </p>
        )}
        {expertMode && (
          <details className="text-xs text-muted-foreground">
            <summary className="cursor-pointer">
              {t('pegolotti.assistants.a512fec47049', 'Task references')}
            </summary>
            <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 break-all">
              <dt>{t('pegolotti.assistants.7f72b9eef9fd', 'Execution')}</dt>
              <dd>{result.runId}</dd>
              <dt>{t('pegolotti.assistants.0863b716bbd7', 'Task')}</dt>
              <dd>{result.taskId}</dd>
              {result.dispatchId && (
                <>
                  <dt>{t('pegolotti.assistants.293c090d3a4f', 'Assignment')}</dt>
                  <dd>
                    {result.dispatchId} · {live?.dispatchStatus ?? result.dispatchStatus}
                  </dd>
                </>
              )}
            </dl>
          </details>
        )}
      </CardContent>
    </Card>
  )
}
