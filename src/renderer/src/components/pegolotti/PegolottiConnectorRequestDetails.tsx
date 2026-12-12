import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useRef, useState } from 'react'
import { CircleCheck, MessageSquare, RefreshCw, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useMountedGuard } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { connectorWorkflowHasCartRestorationLock } from '../../../../shared/pegolotti-connector-workflow'
import type {
  PegolottiConnectorRequestOverview,
  PegolottiConnectorRequestsOverview
} from '../../../../shared/pegolotti-connector-requests'
import { PegolottiConnectorPortal } from './PegolottiConnectorPortal'
import { pegolottiConnectorRequestState } from './pegolotti-connector-request-state'
import { pegolottiConnectorRejectionMessage } from './pegolotti-candidate-status'
import { PegolottiConnectorWorkflow } from './PegolottiConnectorWorkflow'
import { NativeChatTaskList } from '../native-chat/tools/tasks/NativeChatTaskList'

type Api = NonNullable<Window['api']['pegolotti']>
type Action = 'cancel' | 'retry' | 'confirm-cart'

export function PegolottiConnectorRequestDetails({
  entry,
  api,
  onChanged,
  onActionStart,
  onOpenConversation
}: {
  entry: PegolottiConnectorRequestOverview
  api: Api
  onChanged: (overview: PegolottiConnectorRequestsOverview) => void
  onActionStart: () => void
  onOpenConversation: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const mounted = useMountedGuard()
  const [busy, setBusy] = useState<Action | null>(null)
  const mutating = useRef(false)
  const generation = useRef(0)
  const [error, setError] = useState(false)
  const state = pegolottiConnectorRequestState(entry, t)
  const profileId = entry.card.profileId
  const current = () => {
    const active = useAppStore.getState()
    return active.activeOrcaProfileId === profileId && !active.orcaProfileSwitching
  }
  async function changeRequest(action: Action): Promise<void> {
    if (mutating.current || !current()) {
      return
    }
    mutating.current = true
    const request = ++generation.current
    const isCurrent = () => request === generation.current && mounted() && current()
    setBusy(action)
    setError(false)
    onActionStart()
    await finishPegolottiAction(
      async () => {
        try {
          let result = await (action === 'cancel'
            ? api.cancelConnectorRequest(entry.target)
            : action === 'confirm-cart'
              ? api.confirmConnectorCartChecked(entry.target)
              : api.retryConnectorRequest(entry.target))
          if (!isCurrent()) {
            return
          }
          if (action === 'retry') {
            onChanged(result)
            mutating.current = false
            setBusy(null)
            if (!entry.repair) {
              await api.openConnectorPortal(entry.target.taskId)
            }
            if (!isCurrent()) {
              return
            }
            result = await api.connectorRequests()
          }
          if (isCurrent()) {
            onChanged(result)
          }
        } catch {
          if (isCurrent()) {
            setError(true)
            const latest = await api.connectorRequests().catch(() => undefined)
            if (latest && isCurrent()) {
              onChanged(latest)
            }
          }
        }
      },
      () => {
        if (request === generation.current) {
          mutating.current = false
          if (mounted()) {
            setBusy(null)
          }
        }
      }
    )
  }
  const awaitsCartCheck =
    entry.state !== 'cancelled' &&
    entry.state !== 'completed' &&
    connectorWorkflowHasCartRestorationLock(entry.workflow)
  const failure =
    entry.failure &&
    (pegolottiConnectorRejectionMessage(entry.failure) ??
      (entry.failure === 'worker-failed'
        ? t(
            'pegolotti.connectorRequests.workerFailed',
            'The agent could not complete this attempt. Open its conversation for details.'
          )
        : entry.failure))
  return (
    <Card size="sm" className="min-w-0">
      <CardContent>
        <div className="space-y-4">
          <header className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0 space-y-1">
              <h2 className="font-semibold wrap-anywhere">{entry.card.name}</h2>
              <p className="text-sm wrap-anywhere text-muted-foreground">{entry.portal}</p>
            </div>
            <Badge variant={state.variant}>{state.label}</Badge>
          </header>
          {failure && !entry.workflow && (
            <p role="status" className="text-sm wrap-anywhere text-muted-foreground">
              {failure}
            </p>
          )}
          {entry.state !== 'cancelled' && entry.progress?.agentPlan && (
            <NativeChatTaskList
              list={entry.progress.agentPlan}
              title={t('pegolotti.connectorWorkflow.agentPlan', "Agent's plan")}
            />
          )}
          {entry.state !== 'cancelled' && (
            <PegolottiConnectorWorkflow
              workflow={entry.workflow}
              hasPreviousProgress={Boolean(entry.progress)}
            />
          )}
          {!entry.repair && entry.state !== 'cancelled' && entry.state !== 'completed' && (
            <PegolottiConnectorPortal taskId={entry.card.task.taskId} />
          )}
          {awaitsCartCheck && (
            <p className="text-sm text-muted-foreground">
              {t(
                'pegolotti.connectorRequests.cartCheckHint',
                "Open the supplier's pending orders and cart. If nothing left by Pegolotti remains there (an empty pending order or a test quantity), confirm below so the work resumes."
              )}
            </p>
          )}
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t(
                'pegolotti.connectorRequests.updateFailedRefresh',
                'The request could not be updated. Refresh its status and try again.'
              )}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
            {awaitsCartCheck && (
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(busy)}
                onClick={() => void changeRequest('confirm-cart')}
              >
                <CircleCheck aria-hidden="true" />
                {busy === 'confirm-cart'
                  ? t('pegolotti.connectorRequests.cartCheckConfirming', 'Recording…')
                  : t(
                      'pegolotti.connectorRequests.cartCheckConfirm',
                      'I checked the supplier cart, it is clean'
                    )}
              </Button>
            )}
            {entry.canRetry && (
              <Button
                type="button"
                variant="outline"
                disabled={Boolean(busy)}
                onClick={() => void changeRequest('retry')}
              >
                <RefreshCw aria-hidden="true" />
                {busy === 'retry'
                  ? t('pegolotti.connectorRequests.retrying', 'Restarting…')
                  : t('pegolotti.connectorRequests.retry', 'Retry')}
              </Button>
            )}
            {entry.conversation && (
              <Button type="button" variant="ghost" onClick={onOpenConversation}>
                <MessageSquare aria-hidden="true" />
                {t('pegolotti.maintenance.778b081cc601', 'View conversation')}
              </Button>
            )}
            {entry.canCancel && (
              <Button
                type="button"
                variant="ghost"
                disabled={Boolean(busy)}
                onClick={() => void changeRequest('cancel')}
              >
                <X aria-hidden="true" />
                {busy === 'cancel'
                  ? t('pegolotti.connectorRequests.cancelling', 'Cancelling…')
                  : t('pegolotti.connectorRequests.cancel', 'Cancel')}
              </Button>
            )}
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
