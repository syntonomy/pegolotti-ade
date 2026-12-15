import type { ReactNode } from 'react'
import { LayoutDashboard } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Card, CardContent } from '@/components/ui/card'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { openBotHome } from '@/lib/bot-catalog'
import { botRefKey } from '@/lib/bot-hosts'
import { useAppStore } from '@/store'
import { pegolottiSupplierName } from '../../../../shared/pegolotti'
import type { PegolottiLog } from '../../../../shared/pegolotti-logs'
import { formatPegolottiDate } from './pegolotti-format'
import { pegolottiLogLabels, operationLabels } from './pegolotti-log-copy'
import { PegolottiPage, PegolottiPageContent, PegolottiPageHeader } from './PegolottiPageHeader'
import { PegolottiTeamActivity } from './PegolottiTeamActivity'
import { PegolottiOverviewCollections } from './PegolottiOverviewCollections'
import { PegolottiOverviewAgents } from './PegolottiOverviewAgents'
import { PegolottiBackupAiAccount } from './PegolottiBackupAiAccount'
import { hasTeamActivity } from './pegolotti-team-activity-filters'
import { usePegolottiSupplierDirectory } from './use-pegolotti-supplier-directory'
import {
  isOwnerAction,
  usePegolottiAgentRequests,
  usePegolottiOpenLogs
} from './use-pegolotti-owner-attention'
import { usePegolottiWorldActors } from './world/usePegolottiWorldActors'
import { worldActorAction } from './world/world-role-activity'
import { useIntlLocale, useTranslate } from '@/i18n/use-translate'

type OverviewApi = Pick<
  NonNullable<Window['api']['pegolotti']>,
  'logs' | 'onLogsChange' | 'supplierDirectory' | 'supplierRecords' | 'onSupplierChange'
>

function OverviewSection({
  title,
  count,
  children
}: {
  title: string
  count?: number
  children: ReactNode
}): React.JSX.Element {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="flex items-center gap-2 text-base font-semibold">
        {title}
        {count ? <Badge variant="secondary">{count}</Badge> : null}
      </h2>
      {children}
    </section>
  )
}

function Empty({ children }: { children: ReactNode }): React.JSX.Element {
  return <p className="text-sm text-muted-foreground">{children}</p>
}

export function PegolottiOverview({ api }: { api: OverviewApi }): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const profileId = useAppStore((state) =>
    state.orcaProfileSwitching ? null : state.activeOrcaProfileId
  )
  const suppliers = usePegolottiSupplierDirectory(api)
  const requests = usePegolottiAgentRequests()
  const logs = usePegolottiOpenLogs(api)
  const actors = usePegolottiWorldActors()
  const running = actors.filter(hasTeamActivity)
  const interrupted = actors.filter((actor) => actor.state === 'error' || actor.usageLimit)
  const actions = logs?.items.filter(isOwnerAction) ?? []
  const reviews = logs?.items.filter((log) => log.connectorReview) ?? []
  const blocking =
    logs?.items.filter(
      (log) => !isOwnerAction(log) && !log.connectorReview && log.category !== 'activity'
    ) ?? []
  const waiting = actions.length + requests.reduce((total, { count }) => total + count, 0)

  function logRow(log: PegolottiLog): React.JSX.Element {
    const supplier = log.supplierId ? pegolottiSupplierName(log.supplierId, suppliers) : null
    const review = log.connectorReview
    // The request's own reason is engineering detail; the journal shows it under the details.
    const context = review
      ? review.source === 'user'
        ? t('pegolotti.logs.requestedByOwner', 'You')
        : t('pegolotti.logs.requestedByAgent', 'A Pegolotti agent')
      : operationLabels[log.operation]
    return (
      <li key={log.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5">
        <div className="min-w-0 flex-1">
          <p className="text-sm">
            {review
              ? t('pegolotti.logs.connectorReview', 'Connector check requested')
              : pegolottiLogLabels[log.code]}
          </p>
          <p className="text-xs text-muted-foreground">
            {[supplier, context].filter(Boolean).join(' · ')}
            {' · '}
            {t('pegolotti.overview.since', 'since {{date}}', {
              date: formatPegolottiDate(log.firstAt)
            })}
          </p>
        </div>
        {profileId && (
          <Button
            type="button"
            size="sm"
            variant="outline"
            onClick={() =>
              requestPegolottiNavigation({
                destination: 'logs',
                logFocus: { id: log.id, profileId }
              })
            }
          >
            {t('pegolotti.overview.openLog', 'View details')}
          </Button>
        )}
      </li>
    )
  }

  return (
    <PegolottiPage>
      <PegolottiPageHeader
        title={t('pegolotti.businessPages.overview', 'Overview')}
        icon={LayoutDashboard}
      />
      <PegolottiPageContent className="flex flex-col gap-6">
        {!logs && (
          <p className="flex items-center gap-2 text-sm text-muted-foreground" role="status">
            <LoadingSpinner /> {t('pegolotti.overview.loading', 'Reading current activity…')}
          </p>
        )}
        <OverviewSection title={t('pegolotti.overview.waiting', 'Waiting for you')} count={waiting}>
          {requests.length || actions.length ? (
            <Card className="gap-0 py-0">
              <ul className="divide-y divide-border">
                {requests.map(({ bot, count }) => (
                  <li
                    key={botRefKey(bot)}
                    className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm">{bot.name}</p>
                      <p className="text-xs text-muted-foreground">
                        {t('pegolotti.overview.agentRequests', 'Requests to decide: {{value0}}', {
                          value0: count
                        })}
                      </p>
                    </div>
                    <Button
                      type="button"
                      size="sm"
                      variant="outline"
                      onClick={() => openBotHome(bot)}
                    >
                      {t('pegolotti.overview.openRequests', 'Open requests')}
                    </Button>
                  </li>
                ))}
                {actions.map(logRow)}
              </ul>
            </Card>
          ) : (
            <Empty>
              {t('pegolotti.overview.nothingWaiting', 'Nothing waits for your decision.')}
            </Empty>
          )}
        </OverviewSection>
        <OverviewSection
          title={t('pegolotti.overview.blocking', 'Blocked or being retried')}
          count={blocking.length + interrupted.length}
        >
          {blocking.length || interrupted.length ? (
            <Card className="gap-0 py-0">
              <ul className="divide-y divide-border">
                {interrupted.map((actor) => (
                  <li key={actor.id} className="px-4 py-2.5">
                    <p className="text-sm">{actor.name}</p>
                    <p className="text-xs text-muted-foreground">
                      {worldActorAction(actor, t, locale) ??
                        t('pegolotti.overview.agentInterrupted', 'Work interrupted')}
                    </p>
                  </li>
                ))}
                {blocking.map(logRow)}
              </ul>
            </Card>
          ) : (
            <Empty>{t('pegolotti.overview.nothingBlocked', 'No open problem.')}</Empty>
          )}
          {logs?.hasMore && (
            <Button
              type="button"
              variant="link"
              size="inlineText"
              className="self-start"
              onClick={() => requestPegolottiNavigation({ destination: 'logs' })}
            >
              {t('pegolotti.overview.allLogs', 'View the whole journal')}
            </Button>
          )}
        </OverviewSection>
        {reviews.length > 0 && (
          <OverviewSection
            title={t('pegolotti.overview.reviews', 'Connector checks requested')}
            count={reviews.length}
          >
            <Card className="gap-0 py-0">
              <ul className="divide-y divide-border">{reviews.map(logRow)}</ul>
            </Card>
          </OverviewSection>
        )}
        <OverviewSection title={t('pegolotti.overview.collections', 'Supplier collections')}>
          <PegolottiOverviewCollections api={api} profileId={profileId} />
        </OverviewSection>
        <OverviewSection title={t('pegolotti.overview.agents', 'Agents')}>
          <PegolottiOverviewAgents profileId={profileId} />
        </OverviewSection>
        <OverviewSection
          title={t('pegolotti.overview.running', 'Running now')}
          count={running.length}
        >
          {running.length ? (
            <PegolottiTeamActivity onOpened={() => {}} />
          ) : (
            <Empty>
              {t('pegolotti.overview.nothingRunning', 'No agent is working right now.')}
            </Empty>
          )}
        </OverviewSection>
        {profileId && (
          <OverviewSection title={t('pegolotti.backupAccount.title', 'Backup AI account')}>
            <Card size="sm">
              <CardContent>
                <PegolottiBackupAiAccount profileId={profileId} titled={false} />
              </CardContent>
            </Card>
          </OverviewSection>
        )}
      </PegolottiPageContent>
    </PegolottiPage>
  )
}
