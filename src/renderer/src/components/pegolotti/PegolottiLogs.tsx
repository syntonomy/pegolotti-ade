import { useEffect, useMemo, useState } from 'react'
import { ScrollText } from 'lucide-react'
import { usePegolottiExpertMode } from '@/app-shell/use-pegolotti-expert-mode'
import type { PegolottiIncidentFocus } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useAppStore } from '@/store'
import { isPegolottiLiveSupplierId, pegolottiSupplierName } from '../../../../shared/pegolotti'
import type { PegolottiOrchestratedWork } from '../../../../shared/pegolotti-orchestrated-work'
import {
  PEGOLOTTI_LOG_OPERATIONS,
  PEGOLOTTI_LOG_PAGE_SIZE,
  PEGOLOTTI_LOG_PERIOD_DAYS,
  type PegolottiLog,
  type PegolottiLogFilters,
  type PegolottiMaintenanceSettings
} from '../../../../shared/pegolotti-logs'
import { categoryLabels, operationLabels } from './pegolotti-log-copy'
import { PegolottiLogEntry } from './PegolottiLogEntry'
import { PegolottiMaintenanceMetrics } from './PegolottiMaintenanceMetrics'
import { usePegolottiSupplierDirectory } from './use-pegolotti-supplier-directory'
import { usePegolottiLogPage } from './use-pegolotti-log-page'
import {
  subscribeToPegolottiOrchestratedWork,
  useFocusedPegolottiIncident
} from './world/orchestrated-work-feed'
import { RecordSelect } from './PegolottiRecordView'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import {
  PegolottiMaintenanceControls,
  type PegolottiLogMaintenanceApi
} from './PegolottiLogMaintenance'

type LogsApi = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'logs' | 'onLogsChange' | 'supplierDirectory'
> &
  Partial<Pick<NonNullable<Window['api']['pegolotti']>, 'onSupplierChange'>> &
  PegolottiLogMaintenanceApi
export function PegolottiLogs({
  api,
  incidentWork,
  initialFilters
}: {
  api: LogsApi
  incidentWork?: PegolottiIncidentFocus
  initialFilters?: Pick<PegolottiLogFilters, 'supplierId' | 'operation' | 'category' | 'periodDays'>
}): React.JSX.Element {
  const suppliers = usePegolottiSupplierDirectory(api)
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const [filters, setFilters] = useState<PegolottiLogFilters>(initialFilters ?? {})
  const [reload, setReload] = useState(0)
  const [loadedSettings, setLoadedSettings] = useState<{
    profileId: string
    settings: PegolottiMaintenanceSettings
  }>()
  const { expertMode } = usePegolottiExpertMode()
  const queriedFilters = useMemo(
    () => (expertMode ? { ...filters, includeMaintenanceMetrics: true } : filters),
    [expertMode, filters]
  )
  const offset = filters.offset ?? 0
  const settings = loadedSettings?.profileId === profileId ? loadedSettings.settings : null
  const configured = Boolean(settings?.coordinator)
  const { page, error, newer } = usePegolottiLogPage(
    api,
    profileId,
    queriedFilters,
    reload,
    configured
  )
  const logFocus = incidentWork && 'id' in incidentWork ? incidentWork : undefined
  const focusedIncident = useFocusedPegolottiIncident(
    incidentWork && 'dispatchId' in incidentWork ? incidentWork : undefined
  )
  const focusFilters = useMemo(() => ({ id: logFocus?.id }), [logFocus?.id])
  const focusActive = logFocus && logFocus.profileId === profileId
  const focusedPage = usePegolottiLogPage(
    api,
    focusActive ? profileId : null,
    focusFilters,
    reload,
    configured
  )
  const focused = focusActive ? focusedPage.page?.items[0] : focusedIncident
  const showingFocus = focusActive || incidentWork?.profileId === profileId
  const items = page?.items.filter((log) => log.id !== focused?.id)
  const [liveWork, setLiveWork] = useState<{
    profileId: string
    work: PegolottiOrchestratedWork[]
  }>()

  useEffect(() => {
    if (!profileId) {
      return
    }
    return subscribeToPegolottiOrchestratedWork(profileId, (activity) =>
      setLiveWork({ profileId, work: activity?.work ?? [] })
    )
  }, [profileId])

  function workFor(log: PegolottiLog): PegolottiOrchestratedWork | undefined {
    const task = log.task
    if (!task?.dispatchId || !liveWork || liveWork.profileId !== profileId) {
      return undefined
    }
    return liveWork.work.find(
      (entry) =>
        entry.task.kind === 'incident' &&
        entry.task.log.id === log.id &&
        entry.runId === task.runId &&
        entry.taskId === task.taskId &&
        entry.dispatchId === task.dispatchId
    )
  }

  useEffect(() => {
    if (!profileId) {
      return
    }
    let active = true
    void api
      .maintenanceSettings()
      .then((next) => {
        if (active) {
          setLoadedSettings({ profileId, settings: next })
        }
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [api, profileId])

  return (
    <PegolottiPage>
      <PegolottiPageHeader title="Logs" icon={ScrollText} />
      <PegolottiPageContent className="flex flex-col gap-5">
        {showingFocus &&
          (focused ? (
            <Card className="gap-0 py-0">
              <ul
                aria-label={logFocus ? 'Événement sélectionné' : 'Tâche de diagnostic sélectionnée'}
              >
                <PegolottiLogEntry
                  key={focused.id}
                  log={focused}
                  api={api}
                  configured={configured}
                  expertMode={expertMode}
                  work={workFor(focused)}
                  defaultOpen
                  supplierName={
                    focused.supplierId
                      ? pegolottiSupplierName(focused.supplierId, suppliers)
                      : undefined
                  }
                />
              </ul>
            </Card>
          ) : (
            <p role="status" className="text-sm text-muted-foreground">
              {focused === null || (focusActive && (focusedPage.page || focusedPage.error))
                ? logFocus
                  ? 'Cet événement du journal est indisponible.'
                  : 'Cette tâche de diagnostic est indisponible.'
                : logFocus
                  ? 'Chargement de l’événement sélectionné…'
                  : 'Chargement de la tâche sélectionnée…'}
            </p>
          ))}
        {expertMode && settings && profileId && (
          <PegolottiMaintenanceControls
            api={api}
            settings={settings}
            onSave={(next) => setLoadedSettings({ profileId, settings: next })}
          />
        )}
        {expertMode && (page || error) && (
          <PegolottiMaintenanceMetrics metrics={page?.maintenanceMetrics} />
        )}
        <div className="grid gap-3 rounded-xl border border-border bg-card p-4 @md/pego:grid-cols-2 @xl/pego:grid-cols-4">
          <RecordSelect
            label="Fournisseur"
            value={filters.supplierId ?? 'all'}
            options={[
              ['all', 'Tous les fournisseurs'],
              ...suppliers.map(({ id, name }) => [id, name] as const)
            ]}
            onChange={(value) =>
              setFilters({
                ...filters,
                supplierId: isPegolottiLiveSupplierId(value) ? value : undefined,
                offset: 0
              })
            }
          />
          <RecordSelect
            label="Opération"
            value={filters.operation ?? 'all'}
            options={[
              ['all', 'Toutes les opérations'],
              ...PEGOLOTTI_LOG_OPERATIONS.map(
                (operation) => [operation, operationLabels[operation]] as const
              )
            ]}
            onChange={(value) =>
              setFilters({
                ...filters,
                operation: value === 'all' ? undefined : (value as PegolottiLog['operation']),
                offset: 0
              })
            }
          />
          <RecordSelect
            label="État"
            value={filters.category ?? 'all'}
            options={[['all', 'Tous les états'], ...Object.entries(categoryLabels)]}
            onChange={(value) =>
              setFilters({
                ...filters,
                category: value === 'all' ? undefined : (value as PegolottiLog['category']),
                offset: 0
              })
            }
          />
          <RecordSelect
            label="Période"
            value={String(filters.periodDays ?? 'all')}
            options={[
              ['all', 'Toutes les dates'],
              ...PEGOLOTTI_LOG_PERIOD_DAYS.map(
                (days) =>
                  [String(days), days === 1 ? 'Dernières 24 h' : `${days} derniers jours`] as const
              )
            ]}
            onChange={(value) =>
              setFilters({
                ...filters,
                periodDays: PEGOLOTTI_LOG_PERIOD_DAYS.find((days) => String(days) === value),
                offset: 0
              })
            }
          />
        </div>
        {error ? (
          <div className="flex flex-wrap items-center gap-3" role="alert">
            <p className="text-sm text-destructive">
              Le journal ne peut pas être lu pour le moment.
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReload((previous) => previous + 1)}
            >
              Réessayer
            </Button>
          </div>
        ) : !page ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <LoadingSpinner /> Chargement du journal…
          </p>
        ) : (
          <Card className="gap-0 py-0">
            {newer && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
                <p className="text-sm text-muted-foreground" role="status">
                  Le journal a été mis à jour.
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setFilters({ ...filters, offset: 0 })}
                >
                  Voir les entrées récentes
                </Button>
              </div>
            )}
            {items?.length ? (
              <ul className="divide-y divide-border" aria-label="Événements du journal">
                {items.map((log) => (
                  <PegolottiLogEntry
                    key={log.id}
                    log={log}
                    supplierName={
                      log.supplierId ? pegolottiSupplierName(log.supplierId, suppliers) : undefined
                    }
                    api={api}
                    configured={configured}
                    expertMode={expertMode}
                    work={workFor(log)}
                  />
                ))}
              </ul>
            ) : (
              <p className="px-4 py-5 text-sm text-muted-foreground">Aucun événement à afficher.</p>
            )}
            {(offset > 0 || page.hasMore) && (
              <nav
                aria-label="Pages du journal"
                className="flex items-center justify-between border-t border-border px-4 py-2"
              >
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!offset}
                  onClick={() =>
                    setFilters({
                      ...filters,
                      offset: Math.max(0, offset - PEGOLOTTI_LOG_PAGE_SIZE)
                    })
                  }
                >
                  Précédent
                </Button>
                <Button
                  type="button"
                  size="sm"
                  variant="outline"
                  disabled={!page.hasMore}
                  onClick={() =>
                    setFilters({ ...filters, offset: offset + PEGOLOTTI_LOG_PAGE_SIZE })
                  }
                >
                  Suivant
                </Button>
              </nav>
            )}
          </Card>
        )}
      </PegolottiPageContent>
    </PegolottiPage>
  )
}
