import { finishPegolottiAction } from '@/components/pegolotti/pegolotti-action-lifecycle'
import { useMemo, useState, type FormEvent } from 'react'
import { Download } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card'
import { useMountedRef } from '@/hooks/useMountedRef'
import { useAppStore } from '@/store'
import type { PegolottiPosSandboxApi } from '../../../../shared/pegolotti-pos-sandbox'
import {
  posSandboxReportFilters,
  type PegolottiPosSandboxReport as Report,
  type PegolottiPosSandboxReportFilters
} from '../../../../shared/pegolotti-pos-sandbox-report'
import { formatPegolottiDate } from './pegolotti-format'
import { formatPosAmount } from './PegolottiPosDetails'
import {
  PosSandboxField,
  PosSandboxOption,
  posSandboxChannelOptions,
  posSandboxServiceOptions,
  posSandboxToday
} from './PegolottiPosSandboxFields'
import { usePegolottiRecordRead } from './usePegolottiRecordRead'
import { useTranslate } from '@/i18n/use-translate'

const taxRate = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 2 })
const channelOptions = [['all', 'Tous les canaux'], ...posSandboxChannelOptions] as const
const serviceOptions = [['all', 'Tous les services'], ...posSandboxServiceOptions] as const

function ReportTotals({ report }: { report: Report }): React.JSX.Element {
  const amounts = [
    ['Ventes nettes TTC', report.netTtcCents],
    ['Encaissements nets', report.collectedCents],
    ['Reste à encaisser', report.outstandingCents],
    ['Pourboires', report.tipsCents],
    ['Ventes brutes TTC', report.grossCents],
    ['Remises', report.discountCents],
    ['Remboursements', report.refundCents],
    ['Ventes nettes HT', report.netHtCents],
    ['TVA nette', report.taxCents],
    ['Ticket moyen TTC', report.averageCents]
  ] as const
  return (
    <dl className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
      {amounts.map(([label, amount]) => (
        <div key={label} className="min-w-0 rounded-md border border-border px-3 py-2">
          <dt className="text-xs text-muted-foreground">{label}</dt>
          <dd className="text-sm font-semibold tabular-nums">{formatPosAmount(amount)}</dd>
        </div>
      ))}
    </dl>
  )
}

function ReportBreakdown({ report }: { report: Report }): React.JSX.Element {
  const t = useTranslate()
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      {report.taxRows.length > 0 && (
        <table
          className="w-full text-sm"
          aria-label={t('pegolotti.desktop.e21048705832', 'VAT by rate')}
        >
          <thead className="border-b border-border bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="p-2 text-left font-medium">
                {t('pegolotti.desktop.f9719790605a', 'VAT rate')}
              </th>
              <th scope="col" className="p-2 text-right font-medium">
                {t('pegolotti.desktop.51d6c62c2a5a', 'Base excluding tax')}
              </th>
              <th scope="col" className="p-2 text-right font-medium">
                {t('pegolotti.desktop.298ea859f4e7', 'VAT')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {report.taxRows.map(({ rateBps, htCents, taxCents }) => (
              <tr key={rateBps}>
                <th scope="row" className="p-2 text-left font-medium">
                  {taxRate.format(rateBps / 10_000)}
                </th>
                <td className="p-2 text-right tabular-nums">{formatPosAmount(htCents)}</td>
                <td className="p-2 text-right tabular-nums">{formatPosAmount(taxCents)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <ReportPeriodRows
        axis="Jour"
        title={t('pegolotti.desktop.84840f2c7543', 'Net sales per day')}
        rows={report.daily.map(({ date, netTtcCents }) => [formatPegolottiDate(date), netTtcCents])}
      />
      <ReportPeriodRows
        axis="Heure de Paris"
        title={t('pegolotti.desktop.6e14f8d6cbe9', 'Net sales per hour')}
        rows={report.hourly.map(({ hour, netTtcCents }) => [`${hour} h`, netTtcCents])}
      />
    </div>
  )
}

function ReportPeriodRows({
  axis,
  title,
  rows
}: {
  axis: string
  title: string
  rows: readonly (readonly [string, number])[]
}): React.JSX.Element | null {
  const t = useTranslate()
  if (rows.length === 0) {
    return null
  }
  return (
    <div className="scrollbar-sleek max-h-56 overflow-y-auto">
      <table className="w-full text-sm" aria-label={title}>
        <thead className="border-b border-border bg-muted text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="p-2 text-left font-medium">
              {axis}
            </th>
            <th scope="col" className="p-2 text-right font-medium">
              {t('pegolotti.desktop.511ffee8b32d', 'Net sales including tax')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {rows.map(([label, netTtcCents]) => (
            <tr key={label}>
              <th scope="row" className="p-2 text-left font-medium">
                {label}
              </th>
              <td className="p-2 text-right tabular-nums">{formatPosAmount(netTtcCents)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

export function PegolottiPosSandboxReport({
  api,
  profileId
}: {
  api: PegolottiPosSandboxApi
  profileId: string
}): React.JSX.Element {
  const t = useTranslate()
  const [filters, setFilters] = useState<PegolottiPosSandboxReportFilters>(() => {
    const day = posSandboxToday()
    return { from: day, to: day }
  })
  const [exportPending, setExportPending] = useState(false)
  const [error, setError] = useState<string>()
  const [invalidDates, setInvalidDates] = useState(false)
  const mounted = useMountedRef()
  const request = useMemo(() => ({ profileId, filters }), [profileId, filters])
  const loaded = usePegolottiRecordRead(api.report, request)
  const report = loaded && !('status' in loaded) ? loaded : undefined

  function filter(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault()
    const form = new FormData(event.currentTarget)
    const channel = form.get('channel')
    const service = form.get('service')
    const next = posSandboxReportFilters.safeParse({
      from: form.get('from'),
      to: form.get('to'),
      channel: channel === 'all' ? undefined : channel,
      service: service === 'all' ? undefined : service
    })
    setError(undefined)
    setInvalidDates(!next.success)
    if (next.success) {
      setFilters(next.data)
    }
  }

  async function exportCsv(displayed: Report): Promise<void> {
    setError(undefined)
    setExportPending(true)
    return await finishPegolottiAction(
      async () => {
        try {
          const file = await api.exportCsv({
            profileId,
            filters: displayed.filters,
            expectedRevision: displayed.revision
          })
          const { activeOrcaProfileId, orcaProfileSwitching } = useAppStore.getState()
          if (!mounted.current || orcaProfileSwitching || activeOrcaProfileId !== profileId) {
            return
          }
          if (file.status === 'stale') {
            setError('La caisse a changé. Actualise le rapport avant d’exporter.')
            return
          }
          const saved = await window.api.fs.saveDownloadedFile({
            suggestedName: file.suggestedName,
            content: file.csv,
            encoding: 'utf8'
          })
          if (mounted.current && !saved.canceled) {
            toast.success(t('pegolotti.desktop.c282b09be811', 'Simulated receipts exported'))
          }
        } catch {
          if (mounted.current) {
            setError('L’export CSV est indisponible. Réessaie.')
          }
        }
      },
      () => {
        if (mounted.current) {
          setExportPending(false)
        }
      }
    )
  }

  return (
    <section
      aria-label={t('pegolotti.desktop.34679116d387', 'Simulation reports')}
      className="space-y-4"
    >
      <Card>
        <CardContent>
          <form onSubmit={filter}>
            <fieldset
              disabled={exportPending}
              className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_1fr_auto]"
            >
              <PosSandboxField
                label={t('pegolotti.desktop.90df4302c2ed', 'From')}
                name="from"
                type="date"
                defaultValue={filters.from}
                required
                aria-invalid={invalidDates}
              />
              <PosSandboxField
                label={t('pegolotti.desktop.2c7363501d48', 'To')}
                name="to"
                type="date"
                defaultValue={filters.to}
                required
                aria-invalid={invalidDates}
              />
              <PosSandboxOption
                label={t('pegolotti.desktop.120c050fe843', 'Channel')}
                name="channel"
                options={channelOptions}
                disabled={exportPending}
              />
              <PosSandboxOption
                label={t('pegolotti.desktop.986c3bc76570', 'Service')}
                name="service"
                options={serviceOptions}
                disabled={exportPending}
              />
              <Button type="submit">{t('pegolotti.desktop.5a29241e6f65', 'Refresh report')}</Button>
            </fieldset>
            {invalidDates && (
              <p role="alert" className="mt-3 text-sm text-destructive">
                {t(
                  'pegolotti.desktop.0318ab32145a',
                  'Choose an end date on or after the start date.'
                )}
              </p>
            )}
          </form>
        </CardContent>
      </Card>
      {error && (
        <p role="alert" className="text-sm text-destructive">
          {error}
        </p>
      )}
      {!report ? (
        <p role="status" className="text-sm text-muted-foreground">
          {loaded
            ? t('pegolotti.desktop.39c40be4c59d', 'The simulation report is unavailable.')
            : t('pegolotti.desktop.dbe988a1f590', 'Reading simulation report…')}
        </p>
      ) : (
        <Card>
          <CardHeader className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <CardTitle>{t('pegolotti.desktop.7484bd93716e', 'Simulation report')}</CardTitle>
              <CardDescription className="mt-1">
                {formatPegolottiDate(report.filters.from)} –{' '}
                {formatPegolottiDate(report.filters.to)}
                {report.filters.channel && ` · ${report.filters.channel}`}
                {report.filters.service && ` · ${report.filters.service}`}{' '}
                {t('pegolotti.desktop.9c47dcba61fd', '· Revision')} {report.revision}
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={exportPending}
              onClick={() => void exportCsv(report)}
            >
              <Download aria-hidden="true" />{' '}
              {t('pegolotti.desktop.e902a45607a5', 'Export receipts as CSV')}
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {report.ticketCount.toLocaleString('fr-FR')}{' '}
              {t('pegolotti.desktop.44674a740697', 'receipts counted ·')}{' '}
              {report.covers.toLocaleString('fr-FR')}{' '}
              {t('pegolotti.desktop.9e11aa15a4b7', 'covered ·')}{' '}
              {report.csvRowCount.toLocaleString('fr-FR')}{' '}
              {t('pegolotti.desktop.17f6670f98cb', 'receipt lines in the CSV')}
            </p>
            <ReportTotals report={report} />
            <ReportBreakdown report={report} />
          </CardContent>
        </Card>
      )}
    </section>
  )
}
