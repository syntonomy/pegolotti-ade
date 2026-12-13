import { useEffect, useMemo, useState } from 'react'
import { ScrollText } from 'lucide-react'
import { usePegolottiExpertMode } from '@/app-shell/use-pegolotti-expert-mode'
import type { PegolottiIncidentFocus } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { useAppStore } from '@/store'
import { pegolottiSupplierName } from '../../../../shared/pegolotti'
import type { PegolottiOrchestratedWork } from '../../../../shared/pegolotti-orchestrated-work'
import {
  PEGOLOTTI_LOG_OPERATIONS,
  PEGOLOTTI_LOG_PAGE_SIZE,
  PEGOLOTTI_LOG_PERIOD_DAYS,
  PEGOLOTTI_LOG_RESOLUTIONS,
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
import { pegolottiSelectedSupplierId } from './pegolotti-record-filters'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import {
  PegolottiMaintenanceControls,
  type PegolottiLogMaintenanceApi
} from './PegolottiLogMaintenance'
import { useTranslate } from '@/i18n/use-translate'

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
  initialFilters?: Pick<
    PegolottiLogFilters,
    'supplierId' | 'operation' | 'category' | 'periodDays' | 'resolution'
  >
}): React.JSX.Element {
  const t = useTranslate()
  const suppliers = usePegolottiSupplierDirectory(api)
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const [filters, setFilters] = useState<PegolottiLogFilters>({
    resolution: 'open',
    ...initialFilters
  })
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
      <PegolottiPageHeader title={t('pegolotti.desktop.0376e4b90a4c', 'Logs')} icon={ScrollText} />
      <PegolottiPageContent className="flex flex-col gap-5">
        {showingFocus &&
          (focused ? (
            <Card className="gap-0 py-0">
              <ul
                aria-label={
                  logFocus
                    ? t('pegolotti.desktop.42a47ddffaf5', 'Selected event')
                    : t('pegolotti.desktop.3756de1a94e4', 'Selected diagnostic task')
                }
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
                  ? t('pegolotti.desktop.7a401a042e40', 'This journal event is unavailable.')
                  : t('pegolotti.desktop.0d9cd08d105e', 'This diagnostic task is unavailable.')
                : logFocus
                  ? t('pegolotti.desktop.151675e367a9', 'Loading selected event…')
                  : t('pegolotti.desktop.a087e159f072', 'Loading selected task…')}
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
        <div className="grid gap-3 rounded-xl border border-border bg-card p-4 @md/pego:grid-cols-2 @xl/pego:grid-cols-5">
          <RecordSelect
            label={t('pegolotti.logs.resolutionFilter', 'Follow-up')}
            value={filters.resolution ?? 'all'}
            options={[
              ['open', t('pegolotti.logs.openEpisodes', 'In progress')],
              ['resolved', t('pegolotti.logs.resolvedEpisodes', 'Resolved')],
              ['all', t('pegolotti.logs.allEpisodes', 'All events')]
            ]}
            onChange={(value) =>
              setFilters({
                ...filters,
                resolution: PEGOLOTTI_LOG_RESOLUTIONS.find((resolution) => resolution === value),
                offset: 0
              })
            }
          />
          <RecordSelect
            label={t('pegolotti.desktop.6953e215d519', 'Supplier')}
            value={filters.supplierId ?? 'all'}
            options={[
              ['all', 'Tous les fournisseurs'],
              ...suppliers.map(({ id, name }) => [id, name] as const)
            ]}
            onChange={(value) =>
              setFilters({
                ...filters,
                supplierId: pegolottiSelectedSupplierId(value),
                offset: 0
              })
            }
          />
          <RecordSelect
            label={t('pegolotti.desktop.bd57bebf22e4', 'Operation')}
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
            label={t('pegolotti.desktop.a1909f8cba68', 'State')}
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
            label={t('pegolotti.desktop.d342142b1c74', 'Period')}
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
              {t('pegolotti.desktop.849b50977913', 'The journal cannot be read right now.')}
            </p>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => setReload((previous) => previous + 1)}
            >
              {t('pegolotti.desktop.dcf67c9a4f70', 'Retry')}
            </Button>
          </div>
        ) : !page ? (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <LoadingSpinner /> {t('pegolotti.desktop.94b1543a689d', 'Loading journal…')}
          </p>
        ) : (
          <Card className="gap-0 py-0">
            {newer && (
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-2">
                <p className="text-sm text-muted-foreground" role="status">
                  {t('pegolotti.desktop.b7130fa3cdd3', 'The journal was updated.')}
                </p>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => setFilters({ ...filters, offset: 0 })}
                >
                  {t('pegolotti.desktop.f862bb04a65a', 'View recent entries')}
                </Button>
              </div>
            )}
            {items?.length ? (
              <ul
                className="divide-y divide-border"
                aria-label={t('pegolotti.desktop.bb970f605e91', 'Journal events')}
              >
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
              <p className="px-4 py-5 text-sm text-muted-foreground">
                {t('pegolotti.desktop.aa2614bd363a', 'No events to display.')}
              </p>
            )}
            {(offset > 0 || page.hasMore) && (
              <nav
                aria-label={t('pegolotti.desktop.758b00115816', 'Journal pages')}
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
                  {t('pegolotti.desktop.143f119efc48', 'Previous')}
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
                  {t('pegolotti.desktop.e1d866509c54', 'Next')}
                </Button>
              </nav>
            )}
          </Card>
        )}
      </PegolottiPageContent>
    </PegolottiPage>
  )
}
