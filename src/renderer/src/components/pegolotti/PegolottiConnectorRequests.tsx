import { useCallback, useEffect, useRef, useState } from 'react'
import { MessageSquare, RefreshCw } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import type { PegolottiConnectorRequestsOverview } from '../../../../shared/pegolotti-connector-requests'
import { PegolottiConnectorRequest } from './PegolottiConnectorRequest'
import { pegolottiConnectorRejectionMessage } from './pegolotti-candidate-status'

type Api = NonNullable<Window['api']['pegolotti']>

export function PegolottiConnectorRequests({
  api,
  revision,
  onSaved,
  onOpenChat
}: {
  api: Api
  revision: number
  onSaved: () => void
  onOpenChat: () => void
}) {
  const t = useTranslate()
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const [result, setResult] = useState<PegolottiConnectorRequestsOverview | null>(null)
  const [failed, setFailed] = useState(false)
  const generation = useRef(0)
  const refresh = useCallback(async () => {
    const request = ++generation.current
    const isCurrent = () => {
      const state = useAppStore.getState()
      return (
        request === generation.current &&
        state.activeOrcaProfileId === profileId &&
        !state.orcaProfileSwitching
      )
    }
    if (!profileId) {
      return
    }
    try {
      const loaded = await api.connectorRequests()
      if (isCurrent() && loaded.profileId === profileId) {
        setResult(loaded)
        setFailed(false)
      }
    } catch {
      if (isCurrent()) {
        setFailed(true)
      }
    }
  }, [api, profileId])
  const invalidate = useCallback(() => {
    generation.current++
  }, [])
  useEffect(() => {
    void refresh()
    const changed = () => void refresh()
    const stop = window.api.runtime?.onOrchestrationSessionWorkersChanged?.(changed)
    window.addEventListener('focus', changed)
    return () => {
      invalidate()
      stop?.()
      window.removeEventListener('focus', changed)
    }
  }, [invalidate, refresh, revision])
  const requests = result?.profileId === profileId ? result.requests : []
  if (!requests.length && !failed) {
    return null
  }
  const labels = {
    pending: t('pegolotti.connectorRequests.pending', 'Waiting to start'),
    ready: t('pegolotti.connectorRequests.ready', 'Ready to start'),
    dispatched: t('pegolotti.connectorRequests.dispatched', 'In progress'),
    completed: t('pegolotti.connectorRequests.completed', 'Agent work completed'),
    failed: t('pegolotti.connectorRequests.failed', 'Failed'),
    blocked: t('pegolotti.connectorRequests.blocked', 'Blocked')
  }
  return (
    <section className="space-y-3 rounded-lg border border-border p-4">
      <h2 className="text-sm font-semibold">
        {t('pegolotti.connectorRequests.title', 'Supplier connection requests')}
      </h2>
      {failed && (
        <div className="flex flex-wrap items-center gap-2">
          <p role="alert" className="text-sm text-destructive">
            {t(
              'pegolotti.connectorRequests.unavailable',
              'Connection requests could not be loaded.'
            )}
          </p>
          <Button type="button" size="sm" variant="outline" onClick={() => void refresh()}>
            <RefreshCw aria-hidden="true" /> {t('pegolotti.setup.retry', 'Try again')}
          </Button>
        </div>
      )}
      <ul className="divide-y divide-border">
        {requests.map((entry) => (
          <li key={entry.card.task.taskId} className="space-y-2 py-3 first:pt-0 last:pb-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-sm font-medium">{entry.card.name}</h3>
              <Badge
                variant={
                  ['failed', 'blocked'].includes(entry.card.task.status) ? 'warning' : 'outline'
                }
              >
                {labels[entry.card.task.status]}
              </Badge>
            </div>
            {entry.failure && (
              <p className="text-sm text-muted-foreground">
                {pegolottiConnectorRejectionMessage(entry.failure) ??
                  (entry.failure === 'worker-failed'
                    ? t(
                        'pegolotti.connectorRequests.workerFailed',
                        'The agent could not complete this attempt. Open its conversation for details.'
                      )
                    : entry.failure)}
              </p>
            )}
            <div className="flex flex-wrap gap-2">
              {api.requestConnector && (
                <PegolottiConnectorRequest
                  initial={entry.card}
                  initialOpen={false}
                  triggerLabel={t('pegolotti.connectorRequests.follow', 'Track request')}
                  request={api.requestConnector}
                  inspect={api.inspectConnectorCandidate}
                  onSaved={onSaved}
                  onOpenChat={onOpenChat}
                />
              )}
              {entry.conversation && (
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  onClick={() => {
                    if (entry.conversation) {
                      void openPegolottiConversation({
                        ...entry.conversation,
                        profileId,
                        target: { kind: 'local' },
                        displayName: 'Agent Connecteurs',
                        onOpened: onOpenChat
                      })
                    }
                  }}
                >
                  <MessageSquare aria-hidden="true" />
                  {t('pegolotti.maintenance.778b081cc601', 'View conversation')}
                </Button>
              )}
            </div>
          </li>
        ))}
      </ul>
      {result?.profileId === profileId && result.truncated && (
        <p className="text-sm text-muted-foreground">
          {t(
            'pegolotti.connectorRequests.truncated',
            'Only recent requests are shown. Older attempts remain in team history.'
          )}
        </p>
      )}
    </section>
  )
}
