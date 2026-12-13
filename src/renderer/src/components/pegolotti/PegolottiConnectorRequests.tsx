import { useCallback, useEffect, useRef, useState, type ComponentProps } from 'react'
import { RefreshCw } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useAppStore } from '@/store'
import { useTranslate } from '@/i18n/use-translate'
import { openPegolottiConversation } from '@/lib/agent-session/open/open-pegolotti-conversation'
import type {
  PegolottiConnectorRequestOverview,
  PegolottiConnectorRequestsOverview
} from '../../../../shared/pegolotti-connector-requests'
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
} & Omit<
  ComponentProps<typeof PegolottiSuppliers>,
  'requests' | 'renderRequestDetails' | 'onOpenRequestConversation'
>) {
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
    const stop = window.api?.runtime?.onOrchestrationSessionWorkersChanged?.(changed)
    const stopLogs = api.onLogsChange?.(changed)
    const visible = () => {
      if (document.visibilityState === 'visible') {
        changed()
      }
    }
    window.addEventListener('focus', changed)
    document.addEventListener('visibilitychange', visible)
    return () => {
      invalidate()
      stop?.()
      stopLogs?.()
      window.removeEventListener('focus', changed)
      document.removeEventListener('visibilitychange', visible)
    }
  }, [api, invalidate, refresh, revision])
  const requests =
    result?.profileId === profileId
      ? result.requests.filter(
          (entry) => entry.card.profileId === profileId && entry.target.profileId === profileId
        )
      : []
  const openRequestConversation = (entry: PegolottiConnectorRequestOverview) => {
    const active = useAppStore.getState()
    if (
      entry.conversation &&
      entry.card.profileId === active.activeOrcaProfileId &&
      entry.target.profileId === active.activeOrcaProfileId &&
      !active.orcaProfileSwitching
    ) {
      void openPegolottiConversation({
        ...entry.conversation,
        profileId: entry.card.profileId,
        target: { kind: 'local' },
        displayName: entry.card.name,
        onOpened: onOpenChat
      })
    }
  }
  const active = requests.some(
    (request) =>
      request.state !== 'cancelled' &&
      (['pending', 'ready', 'dispatched'].includes(request.state) ||
        request.activationPending ||
        request.workflow?.steps.some((step) => step.state === 'running') ||
        (request.workflow?.recovery &&
          ['scheduled', 'running'].includes(request.workflow.recovery.state)) ||
        request.progress?.historyPending)
  )
  useEffect(() => {
    if (!active) {
      return
    }
    let stopped = false
    let timer: ReturnType<typeof setTimeout>
    const update = async () => {
      if (document.visibilityState === 'visible') {
        await refresh()
      }
      if (!stopped) {
        timer = setTimeout(() => void update(), 3000)
      }
    }
    timer = setTimeout(() => void update(), 3000)
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [active, refresh])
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
      {!failed && profileId && result?.profileId !== profileId && (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoadingSpinner className="size-4" />{' '}
          {t('pegolotti.connectorRequests.loading', 'Loading connection requests…')}
        </p>
      )}
      <PegolottiSuppliers
        {...supplierList}
        requests={requests}
        onOpenRequestConversation={openRequestConversation}
        renderRequestDetails={(entry, onActionStart) => (
          <PegolottiConnectorRequestDetails
            key={entry.card.task.taskId}
            entry={entry}
            api={api}
            onOpenConversation={() => openRequestConversation(entry)}
            onActionStart={onActionStart}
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
