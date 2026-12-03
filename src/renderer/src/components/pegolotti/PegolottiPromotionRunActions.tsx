import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useEffect, useRef, useState } from 'react'
import {
  AUTOMATIONS_CHANGED_EVENT,
  automationsChangedWindowDetail
} from '@/components/automations/events/automations-changed-window-event'
import {
  listRecentAutomationRunsForTarget,
  runAutomationNowForTarget
} from '@/components/automations/hosts/automation-host-client'
import {
  findLocalSupplierAutomation,
  openSupplierAutomation
} from '@/components/automations/open-supplier-automation'
import { Button } from '@/components/ui/button'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import {
  isFinalAutomationRunStatus,
  type AutomationRun
} from '../../../../shared/automations/history/automation-run'
import { LOCAL_EXECUTION_HOST_ID } from '../../../../shared/execution-host/execution-host'
import type { PegolottiLiveSupplierId } from '../../../../shared/pegolotti'
import { useTranslate } from '@/i18n/use-translate'

const local = { kind: 'local' } as const

const runStatus = {
  pending: 'Relevé en attente.',
  dispatching: 'Relevé en cours.',
  dispatched: 'Relevé en cours.',
  completed: 'Relevé terminé.',
  skipped_needs_interactive_auth: 'Reconnexion au fournisseur nécessaire.',
  skipped_precheck: 'Les conditions de lancement sont à vérifier.',
  skipped_missed: 'Ce passage a été manqué.',
  skipped_unavailable: 'Relevé indisponible pour ce passage.',
  dispatch_failed: 'Le relevé a été interrompu.'
} satisfies Record<AutomationRun['status'], string>

type TrackedRun = Pick<AutomationRun, 'id' | 'automationId' | 'status'>

function profileIsCurrent(profileId: string): boolean {
  const store = useAppStore.getState()
  return !store.orcaProfileSwitching && store.activeOrcaProfileId === profileId
}

export function PegolottiPromotionRunActions({
  supplierId,
  profileId,
  lastRunId
}: {
  supplierId: PegolottiLiveSupplierId
  profileId: string
  lastRunId?: string
}) {
  const t = useTranslate()
  const mounted = useMountedRef()
  const pending = useRef(false)
  const [starting, setStarting] = useState(false)
  const [run, setRun] = useState<TrackedRun | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!run || isFinalAutomationRunStatus(run.status)) {
      return
    }
    const { automationId, id } = run
    let active = true
    let revision = 0
    const update = async () => {
      const current = (revision += 1)
      const runs = await listRecentAutomationRunsForTarget(local, automationId, 5).catch(() => null)
      const latest = runs?.find((entry) => entry.id === id && entry.automationId === automationId)
      if (active && current === revision && latest && profileIsCurrent(profileId)) {
        setRun((previous) => (previous?.status === latest.status ? previous : latest))
      }
    }
    const change = (event: Event) => {
      const { environmentId, reason, selector } = automationsChangedWindowDetail(event)
      if (!environmentId && (!selector || selector.kind === 'self') && reason !== 'usage') {
        void update()
      }
    }
    window.addEventListener(AUTOMATIONS_CHANGED_EVENT, change)
    void update()
    return () => {
      active = false
      window.removeEventListener(AUTOMATIONS_CHANGED_EVENT, change)
    }
  }, [profileId, run])

  async function start() {
    if (pending.current || !profileIsCurrent(profileId)) {
      return
    }
    const current = () => mounted.current && profileIsCurrent(profileId)
    pending.current = true
    setStarting(true)
    setError(null)
    return await finishPegolottiAction(
      async () => {
        try {
          const automation = await findLocalSupplierAutomation(supplierId, 'promotions')
          if (!current()) {
            return
          }
          if (
            !automation ||
            (automation.runContext?.hostId &&
              automation.runContext.hostId !== LOCAL_EXECUTION_HOST_ID)
          ) {
            setError('Aucun relevé de promotions n’est configuré pour ce fournisseur.')
            return
          }
          const started = await runAutomationNowForTarget(automation, local)
          if (current()) {
            if (started.automationId !== automation.id) {
              setError('Ce passage ne correspond pas au relevé de ce fournisseur.')
            } else {
              setRun(started)
            }
          }
        } catch {
          if (current()) {
            setError('Impossible de demander le relevé des promotions.')
          }
        }
      },
      () => {
        pending.current = false
        if (current()) {
          setStarting(false)
        }
      }
    )
  }

  function followRun(runId: string): void {
    const focus = { profileId, runId }
    void openSupplierAutomation(
      supplierId,
      'promotions',
      run ? { ...focus, automationId: run.automationId } : focus
    ).then((opened) => {
      if (!opened && mounted.current && profileIsCurrent(profileId)) {
        setError('Ce relevé n’est plus disponible dans les automatisations.')
      }
    })
  }

  const busy = starting || Boolean(run && !isFinalAutomationRunStatus(run.status))
  const visibleRunId = run?.id ?? lastRunId
  return (
    <div className="flex flex-col items-start gap-1.5">
      <div className="flex flex-wrap items-center gap-2">
        <Button
          type="button"
          variant="outline"
          size="sm"
          disabled={busy}
          onClick={() => void start()}
        >
          {busy && <LoadingSpinner />}
          {busy
            ? t('pegolotti.promotions.d2b69e554f6f', 'Collection requested…')
            : t('pegolotti.promotions.3f4d58c7f833', 'Collect now')}
        </Button>
        {visibleRunId && (
          <Button type="button" variant="ghost" size="sm" onClick={() => followRun(visibleRunId)}>
            {run
              ? t('pegolotti.promotions.5e092cdfdbc8', 'View this collection')
              : t('pegolotti.promotions.d5e135d4403a', 'View latest collection')}
          </Button>
        )}
      </div>
      {run && (
        <p role="status" className="text-xs text-muted-foreground">
          {runStatus[run.status]}
        </p>
      )}
      {error && (
        <p role="alert" className="text-xs text-destructive">
          {error}
        </p>
      )}
    </div>
  )
}
