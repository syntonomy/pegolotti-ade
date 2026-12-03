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

const secondsFormat = new Intl.NumberFormat('fr-FR', { style: 'unit', unit: 'second' })
const minutesFormat = new Intl.NumberFormat('fr-FR', { style: 'unit', unit: 'minute' })

function elapsed(from: string, to: string): string | null {
  const milliseconds = Date.parse(to) - Date.parse(from)
  if (!Number.isFinite(milliseconds) || milliseconds < 0) {
    return null
  }
  return milliseconds < 60_000
    ? secondsFormat.format(Math.floor(milliseconds / 1000))
    : minutesFormat.format(Math.floor(milliseconds / 60_000))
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
              <span className="block">{logLabels[log.code]}</span>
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
          <Badge variant={log.category === 'incident' ? 'secondary' : 'outline'}>
            {categoryLabels[log.category]}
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
            <dt className="text-muted-foreground">
              {t('pegolotti.desktop.e6bd7f43ab51', 'Version')}
            </dt>
            <dd>{log.build}</dd>
            {log.httpStatus !== null && (
              <>
                <dt className="text-muted-foreground">
                  {t('pegolotti.desktop.3d5c572c0eff', 'HTTP status')}
                </dt>
                <dd>{log.httpStatus}</dd>
              </>
            )}
            {log.retryAt && (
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
          <div className="mt-3 empty:hidden">
            <PegolottiLogNextAction log={log} />
          </div>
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
