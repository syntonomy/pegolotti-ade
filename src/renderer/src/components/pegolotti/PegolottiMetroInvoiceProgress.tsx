import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import type { PegolottiMetroInvoiceProgressSnapshot } from '../../../../shared/pegolotti-metro-invoice-backfill'
import { formatPegolottiDate } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

const countFormat = new Intl.NumberFormat('fr-FR')

const statusLabels: Record<PegolottiMetroInvoiceProgressSnapshot['status'], string> = {
  running: 'En cours',
  complete: 'Terminé',
  blocked: 'Arrêté',
  unavailable: 'PDF indisponibles',
  cancelled: 'Annulé'
}

const reasonLabels: Record<NonNullable<PegolottiMetroInvoiceProgressSnapshot['reason']>, string> = {
  'portal-restricted': 'METRO a limité les téléchargements.',
  'temporary-unavailable': 'Le portail METRO est temporairement indisponible.',
  'login-required': 'La connexion au portail METRO doit être renouvelée.',
  'incompatible-response': 'La liste des factures METRO n’a pas pu être lue.',
  'no-progress': 'Le téléchargement des PDF a cessé de progresser.',
  'internal-error': 'Une erreur a interrompu le rattrapage.',
  'only-unavailable': 'Les PDF restants sont indisponibles sur le portail.'
}

export function metroInvoiceProgressStatus({
  status,
  reason
}: PegolottiMetroInvoiceProgressSnapshot): string {
  return status === 'running' && reason === 'temporary-unavailable'
    ? 'En pause'
    : statusLabels[status]
}

export function PegolottiMetroInvoiceProgress({
  backfill,
  compact = false,
  detailsOnly = false
}: {
  backfill: PegolottiMetroInvoiceProgressSnapshot
  compact?: boolean
  detailsOnly?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const {
    saved,
    expected,
    remaining = null,
    unavailable = null,
    downloaded = 0,
    status,
    reason
  } = backfill
  const paused = status === 'running' && reason === 'temporary-unavailable'
  const statusLabel = metroInvoiceProgressStatus(backfill)
  const count =
    saved !== null && expected !== null
      ? `${countFormat.format(saved)} sur ${countFormat.format(expected)} factures enregistrées`
      : saved !== null || downloaded > 0
        ? `${countFormat.format(saved ?? downloaded)} factures enregistrées`
        : null

  if (compact) {
    return (
      <span className="max-w-full text-xs font-normal whitespace-normal text-muted-foreground tabular-nums">
        {count ?? t('pegolotti.invoices.e4d5b0c2d2b4', 'Invoice catch-up')} · {statusLabel}
      </span>
    )
  }

  const percent =
    saved !== null && expected !== null && expected > 0 && saved <= expected
      ? Math.floor((saved / expected) * 100)
      : null
  const nextRunAt = status === 'running' ? backfill.nextRunAt : null
  const hasUnavailable = unavailable !== null && unavailable > 0
  const lastChange = backfill.updatedAt ?? backfill.finishedAt

  const details = (
    <div className="space-y-2 text-sm">
      {(expected !== null || downloaded > 0 || remaining !== null || hasUnavailable) && (
        <p className="flex flex-wrap gap-x-4 gap-y-1 text-xs text-muted-foreground tabular-nums">
          {(expected !== null || downloaded > 0) && (
            <span>
              {countFormat.format(downloaded)}{' '}
              {t('pegolotti.invoices.64facaa0cf87', 'PDFs downloaded during this catch-up')}
            </span>
          )}
          {remaining !== null && (
            <span>
              {countFormat.format(remaining)}{' '}
              {remaining === 1
                ? t('pegolotti.invoices.58a056e21e42', 'remaining')
                : t('pegolotti.invoices.50b3dc30ef84', 'remaining')}
            </span>
          )}
          {hasUnavailable && (
            <span>
              {countFormat.format(unavailable)} {t('pegolotti.invoices.861c71d4fe9c', 'PDF')}{' '}
              {unavailable === 1
                ? t('pegolotti.invoices.9b5b524f3422', 'unavailable')
                : t('pegolotti.invoices.7c4c235b99e8', 'unavailable')}
            </span>
          )}
        </p>
      )}
      {reason && <p className="text-muted-foreground">{reasonLabels[reason]}</p>}
      {!detailsOnly && lastChange && Number.isFinite(Date.parse(lastChange)) && (
        <p className="text-xs text-muted-foreground">
          {t('pegolotti.invoices.172d6f4cea63', 'Last change on')}{' '}
          <time dateTime={lastChange}>{formatPegolottiDate(lastChange)}</time>
        </p>
      )}
      {nextRunAt && Number.isFinite(Date.parse(nextRunAt)) && (
        <p className="text-xs text-muted-foreground">
          {paused
            ? t('pegolotti.invoices.700e5f023b43', 'Next attempt scheduled for')
            : t('pegolotti.invoices.bf6fc6ef4f4b', 'Next download scheduled for')}{' '}
          <time dateTime={nextRunAt}>{formatPegolottiDate(nextRunAt)}</time>
        </p>
      )}
    </div>
  )

  if (detailsOnly) {
    return details
  }

  return (
    <section
      aria-label={t('pegolotti.invoices.cb34a42fed0b', 'METRO invoice catch-up')}
      className="space-y-2 rounded-md border border-border bg-card px-4 py-3 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">
          {t('pegolotti.invoices.cb34a42fed0b', 'METRO invoice catch-up')}
        </h3>
        <Badge
          variant={
            paused || status === 'blocked' || status === 'unavailable' ? 'warning' : 'secondary'
          }
        >
          {statusLabel}
        </Badge>
      </div>
      {count ? (
        <p className="font-medium tabular-nums">{count}</p>
      ) : status === 'running' && !reason ? (
        <p className="text-muted-foreground">
          {t('pegolotti.invoices.f2a064698c4d', 'Preparing invoice list…')}
        </p>
      ) : null}
      {percent !== null && (
        <Progress
          value={percent}
          aria-label={t('pegolotti.invoices.f3b3848f26ec', 'METRO invoice catch-up progress')}
          aria-valuetext={count ?? undefined}
        />
      )}
      {details}
    </section>
  )
}
