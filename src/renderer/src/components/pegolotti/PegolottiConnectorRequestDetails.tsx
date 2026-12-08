import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useRef, useState } from 'react'
import { MessageSquare, RefreshCw, X } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { useMountedGuard } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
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

export function PegolottiConnectorRequestDetails({
  entry,
  api,
  onChanged,
  onActionStart,
  onOpenChat
}: {
  entry: PegolottiConnectorRequestOverview
  api: Api
  onChanged: (overview: PegolottiConnectorRequestsOverview) => void
  onActionStart: () => void
  onOpenChat: () => void
}): React.JSX.Element {
  const t = useTranslate()
  const mounted = useMountedGuard()
  const [busy, setBusy] = useState<'cancel' | 'retry' | null>(null)
  const mutating = useRef(false)
  const generation = useRef(0)
  const [error, setError] = useState(false)
  const state = pegolottiConnectorRequestState(entry, t)
  const profileId = entry.card.profileId
  const current = () => {
    const active = useAppStore.getState()
    return active.activeOrcaProfileId === profileId && !active.orcaProfileSwitching
  }
  async function changeRequest(action: 'cancel' | 'retry'): Promise<void> {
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
          {error && (
            <p role="alert" className="text-sm text-destructive">
              {t(
                'pegolotti.connectorRequests.updateFailedRefresh',
                'The request could not be updated. Refresh its status and try again.'
              )}
            </p>
          )}
          <div className="flex flex-wrap items-center gap-2">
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
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  if (current() && entry.conversation) {
                    void openPegolottiConversation({
                      ...entry.conversation,
                      profileId,
                      target: { kind: 'local' },
                      displayName: entry.card.name,
                      onOpened: onOpenChat
                    })
                  }
                }}
              >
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
