import { ChevronRight } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from '@/components/ui/collapsible'
import type { PegolottiLog } from '../../../../shared/pegolotti-logs'
import type { PegolottiOrchestratedWork } from '../../../../shared/pegolotti-orchestrated-work'
import { formatPegolottiDate } from './pegolotti-format'
import {
  pegolottiLogLabels as logLabels,
  operationLabels,
  categoryLabels
} from './pegolotti-log-copy'
import {
  PegolottiLogTaskActions,
  pegolottiLogTaskLabel,
  type PegolottiLogMaintenanceApi
} from './PegolottiLogMaintenance'
import { PegolottiLogNextAction } from './PegolottiLogNextAction'
import { useTranslate } from '@/i18n/use-translate'

const units = [
  ['second', 1000, 60_000],
  ['minute', 60_000, 3_600_000],
  ['hour', 3_600_000, 172_800_000],
  ['day', 86_400_000, Infinity]
] as const
const formats = units.map(([unit]) => new Intl.NumberFormat('fr-FR', { style: 'unit', unit }))

function elapsed(from: string, to: string): string | null {
  const milliseconds = Date.parse(to) - Date.parse(from)
  if (!Number.isFinite(milliseconds) || milliseconds < 0) {
    return null
  }
  const index = units.findIndex(([, , below]) => milliseconds < below)
  return formats[index]!.format(Math.floor(milliseconds / units[index]![1]))
}

export function PegolottiLogEntry({
  log,
  supplierName,
  api,
  configured,
  expertMode,
  defaultOpen,
  work
}: {
  log: PegolottiLog
  supplierName?: string
  api: PegolottiLogMaintenanceApi
  configured: boolean
  expertMode: boolean
  defaultOpen?: boolean
  work?: PegolottiOrchestratedWork
}): React.JSX.Element {
  const t = useTranslate()
  const attempt = expertMode ? log.task?.attempt : undefined
  const startedAt = attempt?.startedAt
  const completedAt = attempt?.completedAt
  const timeToStart = startedAt ? elapsed(log.firstAt, startedAt) : null
  const runTime = startedAt && completedAt ? elapsed(startedAt, completedAt) : null
  const resolved = log.category === 'activity' ? null : log.resolvedAt
  const outage = resolved ? elapsed(log.firstAt, resolved) : null
  const review = log.connectorReview
  return (
    <li className="px-2 py-1">
      <Collapsible defaultOpen={defaultOpen}>
        <CollapsibleTrigger variant="row" className="flex-wrap gap-x-3 px-2">
          <span className="flex min-w-0 flex-1 items-start gap-2">
            <ChevronRight
              aria-hidden="true"
              className="mt-1 size-3.5 shrink-0 text-muted-foreground group-data-[state=open]:rotate-90"
            />
            <span className="min-w-0 break-words">
              <span className="block">
                {log.connectorReview
                  ? t('pegolotti.logs.connectorReview', 'Connector check requested')
                  : logLabels[log.code]}
              </span>
              <span className="block text-xs font-normal text-muted-foreground">
                {supplierName ? `${supplierName} · ` : ''}
                {operationLabels[log.operation]}
                {log.occurrences > 1
                  ? t('pegolotti.desktop.e4b2086a45b5', ' · {{value0}} occurrences', {
                      value0: log.occurrences.toLocaleString('fr-FR')
                    })
                  : ''}
              </span>
              {log.task && (
                <span className="block text-xs font-normal text-muted-foreground">
                  {pegolottiLogTaskLabel(log.task)}
                </span>
              )}
            </span>
          </span>
          <Badge
            variant={log.category === 'incident' && !resolved && !review ? 'secondary' : 'outline'}
          >
            {resolved
              ? t('pegolotti.logs.resolved', 'Resolved')
              : review
                ? t('pegolotti.logs.request', 'Request')
                : categoryLabels[log.category]}
          </Badge>
          <time
            dateTime={log.lastAt}
            className="shrink-0 text-xs tabular-nums text-muted-foreground"
          >
            {formatPegolottiDate(log.lastAt)}
          </time>
        </CollapsibleTrigger>
        <CollapsibleContent className="border-t border-border px-4 py-3">
          <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-xs">
            <dt className="text-muted-foreground">
              {t('pegolotti.desktop.9a542a74cb45', 'First occurrence')}
            </dt>
            <dd>{formatPegolottiDate(log.firstAt)}</dd>
            {resolved && (
              <>
                <dt className="text-muted-foreground">
                  {t('pegolotti.logs.resolvedAt', 'Resolved on')}
                </dt>
                <dd>
                  {formatPegolottiDate(resolved)}
                  {outage
                    ? t('pegolotti.logs.outage', ' · after {{duration}}', { duration: outage })
                    : ''}
                </dd>
              </>
            )}
            {review && (
              <>
                <dt className="text-muted-foreground">
                  {t('pegolotti.logs.requestedBy', 'Requested by')}
                </dt>
                <dd>
                  {review.source === 'user'
                    ? t('pegolotti.logs.requestedByOwner', 'You')
                    : t('pegolotti.logs.requestedByAgent', 'A Pegolotti agent')}
                </dd>
                <dt className="text-muted-foreground">
                  {t('pegolotti.logs.requestReason', 'Reason')}
                </dt>
                <dd className="break-words">{review.reason}</dd>
              </>
            )}
            {expertMode && (
              <>
                <dt className="text-muted-foreground">
                  {t('pegolotti.desktop.e6bd7f43ab51', 'Version')}
                </dt>
                <dd>{log.build}</dd>
              </>
            )}
            {expertMode && log.httpStatus !== null && (
              <>
                <dt className="text-muted-foreground">
                  {t('pegolotti.desktop.3d5c572c0eff', 'HTTP status')}
                </dt>
                <dd>{log.httpStatus}</dd>
              </>
            )}
            {log.retryAt && !resolved && (
              <>
                <dt className="text-muted-foreground">
                  {t('pegolotti.desktop.2c4a5b64a2e2', 'Next possible attempt')}
                </dt>
                <dd>{formatPegolottiDate(log.retryAt)}</dd>
              </>
            )}
            {timeToStart !== null && (
              <>
                <dt className="text-muted-foreground">
                  {t('pegolotti.desktop.36c205a42933', 'Wait before diagnostics')}
                </dt>
                <dd>{timeToStart}</dd>
              </>
            )}
            {runTime !== null && (
              <>
                <dt className="text-muted-foreground">
                  {t('pegolotti.desktop.90c507e6fb84', 'Diagnostic duration')}
                </dt>
                <dd>{runTime}</dd>
              </>
            )}
            {attempt?.retry && (
              <>
                <dt className="text-muted-foreground">
                  {t('pegolotti.desktop.472cea9dedf4', 'Resumption')}
                </dt>
                <dd>{t('pegolotti.desktop.5e0044184e21', 'New attempt saved')}</dd>
              </>
            )}
          </dl>
          {!resolved && (
            <div className="mt-3 empty:hidden">
              <PegolottiLogNextAction log={log} />
            </div>
          )}
          <PegolottiLogTaskActions
            api={api}
            log={log}
            configured={configured}
            expertMode={expertMode}
            work={work}
          />
        </CollapsibleContent>
      </Collapsible>
    </li>
  )
}
