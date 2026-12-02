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
  return (
    <div className="grid items-start gap-5 lg:grid-cols-2">
      {report.taxRows.length > 0 && (
        <table className="w-full text-sm" aria-label="TVA par taux">
          <thead className="border-b border-border bg-muted text-xs text-muted-foreground">
            <tr>
              <th scope="col" className="p-2 text-left font-medium">
                Taux de TVA
              </th>
              <th scope="col" className="p-2 text-right font-medium">
                Base HT
              </th>
              <th scope="col" className="p-2 text-right font-medium">
                TVA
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
        title="Ventes nettes par jour"
        rows={report.daily.map(({ date, netTtcCents }) => [formatPegolottiDate(date), netTtcCents])}
      />
      <ReportPeriodRows
        axis="Heure de Paris"
        title="Ventes nettes par heure"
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
              Ventes nettes TTC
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
        toast.success('Tickets simulés exportés')
      }
    } catch {
      if (mounted.current) {
        setError('L’export CSV est indisponible. Réessaie.')
      }
    } finally {
      if (mounted.current) {
        setExportPending(false)
      }
    }
  }

  return (
    <section aria-label="Rapports de simulation" className="space-y-4">
      <Card>
        <CardContent>
          <form onSubmit={filter}>
            <fieldset
              disabled={exportPending}
              className="grid items-end gap-3 sm:grid-cols-2 xl:grid-cols-[1fr_1fr_1fr_1fr_auto]"
            >
              <PosSandboxField
                label="Du"
                name="from"
                type="date"
                defaultValue={filters.from}
                required
                aria-invalid={invalidDates}
              />
              <PosSandboxField
                label="Au"
                name="to"
                type="date"
                defaultValue={filters.to}
                required
                aria-invalid={invalidDates}
              />
              <PosSandboxOption
                label="Canal"
                name="channel"
                options={channelOptions}
                disabled={exportPending}
              />
              <PosSandboxOption
                label="Service"
                name="service"
                options={serviceOptions}
                disabled={exportPending}
              />
              <Button type="submit">Actualiser le rapport</Button>
            </fieldset>
            {invalidDates && (
              <p role="alert" className="mt-3 text-sm text-destructive">
                Choisis une date de fin égale ou postérieure à la date de début.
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
            ? 'Le rapport de simulation est indisponible.'
            : 'Lecture du rapport de simulation…'}
        </p>
      ) : (
        <Card>
          <CardHeader className="flex flex-wrap items-start justify-between gap-3">
            <div className="min-w-0">
              <CardTitle>Rapport de simulation</CardTitle>
              <CardDescription className="mt-1">
                {formatPegolottiDate(report.filters.from)} –{' '}
                {formatPegolottiDate(report.filters.to)}
                {report.filters.channel && ` · ${report.filters.channel}`}
                {report.filters.service && ` · ${report.filters.service}`} · Révision{' '}
                {report.revision}
              </CardDescription>
            </div>
            <Button
              type="button"
              variant="outline"
              disabled={exportPending}
              onClick={() => void exportCsv(report)}
            >
              <Download aria-hidden="true" /> Exporter les tickets CSV
            </Button>
          </CardHeader>
          <CardContent className="space-y-4">
            <p className="text-sm text-muted-foreground">
              {report.ticketCount.toLocaleString('fr-FR')} tickets comptabilisés ·{' '}
              {report.covers.toLocaleString('fr-FR')} couverts ·{' '}
              {report.csvRowCount.toLocaleString('fr-FR')} lignes de tickets dans le CSV
            </p>
            <ReportTotals report={report} />
            <ReportBreakdown report={report} />
          </CardContent>
        </Card>
      )}
    </section>
  )
}
