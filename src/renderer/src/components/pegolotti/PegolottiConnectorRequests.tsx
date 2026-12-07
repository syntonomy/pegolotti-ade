import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiConnectorRequestsOverview } from '../../../../shared/pegolotti-connector-requests'
import { PegolottiConnectorRequestDetails } from './PegolottiConnectorRequestDetails'
import { PegolottiSuppliers } from './PegolottiSuppliers'

type Api = NonNullable<Window['api']['pegolotti']>

export function PegolottiConnectorRequests({
  api,
  revision,
  onOpenChat,
  ...supplierList
}: {
  api: Api
  revision: number
  onOpenChat: () => void
} & Omit<ComponentProps<typeof PegolottiSuppliers>, 'requests' | 'renderRequestDetails'>) {
  const t = useTranslate()
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const [result, setResult] = useState<PegolottiConnectorRequestsOverview | null>(null)
  const [failed, setFailed] = useState(false)
  const [actionSelection, setActionSelection] = useState<{
    taskId: string
    revision: number
  } | null>(null)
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
  return (
    <>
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
      <PegolottiSuppliers
        {...supplierList}
        key={actionSelection?.revision}
        initialRequest={actionSelection?.taskId ?? supplierList.initialRequest}
        initialFilter={actionSelection ? 'all' : supplierList.initialFilter}
        initialQuery={actionSelection ? '' : supplierList.initialQuery}
        requests={requests}
        renderRequestDetails={(entry) => (
          <PegolottiConnectorRequestDetails
            key={`${entry.card.task.taskId}:${entry.target.dispatchId ?? ''}`}
            entry={entry}
            api={api}
            onOpenChat={onOpenChat}
            onChanged={(loaded) => {
              const active = useAppStore.getState()
              if (
                loaded.profileId === profileId &&
                active.activeOrcaProfileId === profileId &&
                !active.orcaProfileSwitching
              ) {
                generation.current++
                setResult(loaded)
                setFailed(false)
                setActionSelection((previous) => ({
                  taskId: entry.card.task.taskId,
                  revision: (previous?.revision ?? 0) + 1
                }))
              }
            }}
          />
        )}
      />
      {result?.profileId === profileId && result.truncated && (
        <p className="text-sm text-muted-foreground">
          {t(
            'pegolotti.connectorRequests.truncated',
            'Only recent requests are shown. Older attempts remain in team history.'
          )}
        </p>
      )}
    </>
  )
}
