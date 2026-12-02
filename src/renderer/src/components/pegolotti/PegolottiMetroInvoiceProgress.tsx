import { Badge } from '@/components/ui/badge'
import { Progress } from '@/components/ui/progress'
import type { PegolottiMetroInvoiceProgressSnapshot } from '../../../../shared/pegolotti-metro-invoice-backfill'
import { formatPegolottiDate } from './pegolotti-format'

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
        {count ?? 'Rattrapage des factures'} · {statusLabel}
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
            <span>{countFormat.format(downloaded)} PDF téléchargés pendant ce rattrapage</span>
          )}
          {remaining !== null && (
            <span>
              {countFormat.format(remaining)} {remaining === 1 ? 'restante' : 'restantes'}
            </span>
          )}
          {hasUnavailable && (
            <span>
              {countFormat.format(unavailable)} PDF{' '}
              {unavailable === 1 ? 'indisponible' : 'indisponibles'}
            </span>
          )}
        </p>
      )}
      {reason && <p className="text-muted-foreground">{reasonLabels[reason]}</p>}
      {!detailsOnly && lastChange && Number.isFinite(Date.parse(lastChange)) && (
        <p className="text-xs text-muted-foreground">
          Dernier changement le <time dateTime={lastChange}>{formatPegolottiDate(lastChange)}</time>
        </p>
      )}
      {nextRunAt && Number.isFinite(Date.parse(nextRunAt)) && (
        <p className="text-xs text-muted-foreground">
          {paused ? 'Nouvel essai prévu le' : 'Prochain téléchargement prévu le'}{' '}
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
      aria-label="Rattrapage des factures METRO"
      className="space-y-2 rounded-md border border-border bg-card px-4 py-3 text-sm"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="font-semibold">Rattrapage des factures METRO</h3>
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
        <p className="text-muted-foreground">Préparation de la liste des factures…</p>
      ) : null}
      {percent !== null && (
        <Progress
          value={percent}
          aria-label="Progression du rattrapage des factures METRO"
          aria-valuetext={count ?? undefined}
        />
      )}
      {details}
    </section>
  )
}
