import { Card } from '@/components/ui/card'
import type { PegolottiMaintenanceMetrics as Metrics } from '../../../../shared/pegolotti-logs'
import { useTranslate } from '@/i18n/use-translate'

function formatDuration(milliseconds: number): string {
  const minutes = Math.floor(milliseconds / 60_000)
  const seconds = Math.floor(milliseconds / 1000) % 60
  return minutes ? `${minutes} min ${seconds} s` : `${seconds} s`
}

export function PegolottiMaintenanceMetrics({ metrics }: { metrics?: Metrics }) {
  const t = useTranslate()
  return (
    <Card className="gap-3 p-4">
      <h2 className="font-semibold">
        {t('pegolotti.maintenance.efc24edf2b46', 'Maintenance tracking')}
      </h2>
      {metrics ? (
        <>
          <dl className="grid gap-3 @md/pego:grid-cols-2 @xl/pego:grid-cols-3">
            <div>
              <dt className="text-sm text-muted-foreground">
                {t('pegolotti.maintenance.f3819ccaca02', 'Median diagnostic delay')}
              </dt>
              <dd className="font-medium tabular-nums">
                {metrics.diagnostics?.medianMs == null
                  ? t('pegolotti.maintenance.f8e1ad1a4bfd', 'Unavailable')
                  : formatDuration(metrics.diagnostics.medianMs)}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">
                {t('pegolotti.maintenance.62ffc24c1809', 'Validated candidates')}
              </dt>
              <dd className="font-medium tabular-nums">{metrics.verifiedCandidates}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">
                {t('pegolotti.maintenance.af97ae1c2742', 'Successful task resumptions')}
              </dt>
              <dd className="font-medium tabular-nums">
                {metrics.diagnostics?.retries ??
                  t('pegolotti.maintenance.f8e1ad1a4bfd', 'Unavailable')}
              </dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">
                {t('pegolotti.maintenance.efe1112965a2', 'Restarts after updating')}
              </dt>
              <dd className="font-medium tabular-nums">{metrics.installed}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">
                {t('pegolotti.maintenance.e84015dbaf4a', 'Successful rollbacks')}
              </dt>
              <dd className="font-medium tabular-nums">{metrics.restored}</dd>
            </div>
            <div>
              <dt className="text-sm text-muted-foreground">
                {t('pegolotti.maintenance.aa5123354f61', 'Issues that reappeared after updating')}
              </dt>
              <dd className="font-medium tabular-nums">
                {metrics.reappearances.trackedInstalls > 0
                  ? metrics.reappearances.count
                  : t('pegolotti.maintenance.48464d284c13', 'Not measurable')}
              </dd>
            </div>
          </dl>
          <p className="text-xs text-muted-foreground">
            {metrics.incidentCount}{' '}
            {t('pegolotti.maintenance.c341f08ef4b3', 'issues in the filtered journal.')}
            {metrics.diagnostics &&
              t(
                'pegolotti.maintenance.4d15c975dc55',
                ' Verified duration for {{value0}} across {{value1}} completed Developer Agent diagnostics.',
                { value0: metrics.diagnostics.timed, value1: metrics.diagnostics.completed }
              )}{' '}
            {t('pegolotti.maintenance.c566c5dfd989', 'Verifiable recurrences for')}{' '}
            {metrics.reappearances.trackedInstalls}{' '}
            {t('pegolotti.maintenance.53ebd6a61ae1', 'out of')} {metrics.installed}{' '}
            {t('pegolotti.maintenance.0da3dafc4c74', 'updates.')}
          </p>
        </>
      ) : (
        <p className="text-sm text-muted-foreground">
          {t('pegolotti.maintenance.0d3f9223d568', 'Metrics unavailable.')}
        </p>
      )}
    </Card>
  )
}
