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
                  ? ` · ${log.occurrences.toLocaleString('fr-FR')} occurrences`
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
            <dt className="text-muted-foreground">Première occurrence</dt>
            <dd>{formatPegolottiDate(log.firstAt)}</dd>
            <dt className="text-muted-foreground">Version</dt>
            <dd>{log.build}</dd>
            {log.httpStatus !== null && (
              <>
                <dt className="text-muted-foreground">État HTTP</dt>
                <dd>{log.httpStatus}</dd>
              </>
            )}
            {log.retryAt && (
              <>
                <dt className="text-muted-foreground">Prochain essai possible</dt>
                <dd>{formatPegolottiDate(log.retryAt)}</dd>
              </>
            )}
            {timeToStart !== null && (
              <>
                <dt className="text-muted-foreground">Délai avant diagnostic</dt>
                <dd>{timeToStart}</dd>
              </>
            )}
            {runTime !== null && (
              <>
                <dt className="text-muted-foreground">Durée du diagnostic</dt>
                <dd>{runTime}</dd>
              </>
            )}
            {attempt?.retry && (
              <>
                <dt className="text-muted-foreground">Reprise</dt>
                <dd>Nouvelle tentative enregistrée</dd>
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
