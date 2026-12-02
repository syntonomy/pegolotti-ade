import type { ReactNode } from 'react'
import {
  pegolottiSupplierName,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import type {
  PurchaseHistoryCoverage,
  summarizePurchaseHistory
} from '../../../../shared/pegolotti-purchase-history-analysis'
import type { PegolottiStoreUnit } from '../../../../shared/pegolotti-restaurant-store'
import {
  formatPegolottiAmount,
  formatPegolottiDate,
  formatPegolottiDateRange
} from './pegolotti-format'
import { formatPurchaseQuantity, purchaseOrderCount } from './pegolotti-purchase-history-format'
import { restaurantUnitLabels } from './PegolottiStoreSelect'

type Summary = ReturnType<typeof summarizePurchaseHistory>

const decimal = new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 1 })
const rate = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 4
})
const rateChange = new Intl.NumberFormat('fr-FR', {
  style: 'percent',
  signDisplay: 'exceptZero',
  maximumFractionDigits: 1
})

export function formatPurchaseUnitRate(cents: number, unit: PegolottiStoreUnit): string {
  return `${rate.format(cents / 100)} / ${restaurantUnitLabels[unit]}`
}

export function purchaseCoverageLabel({ known, total }: PurchaseHistoryCoverage): string {
  return known === total && total > 0
    ? `${total.toLocaleString('fr-FR')} ${total === 1 ? 'ligne renseignée' : 'lignes renseignées'}`
    : `${known.toLocaleString('fr-FR')} sur ${total.toLocaleString('fr-FR')} lignes renseignées`
}

function PurchaseMetric({
  label,
  value,
  detail
}: {
  label: string
  value: string
  detail: string
}) {
  return (
    <div className="min-w-0 space-y-1 rounded-lg border border-border bg-card p-3">
      <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
      <dd className="text-lg leading-tight font-semibold wrap-anywhere tabular-nums">{value}</dd>
      <dd className="text-xs text-muted-foreground">{detail}</dd>
    </div>
  )
}

function days(value: number): string {
  return `${decimal.format(value)} ${value === 1 ? 'jour' : 'jours'}`
}

function SummaryPrice({
  summary,
  unit,
  suppliers
}: {
  summary: Summary
  unit: PegolottiStoreUnit
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
}) {
  const { unitPrice } = summary
  if (unitPrice.weightedHtCents === null) {
    return (
      <div className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
        Prix par {restaurantUnitLabels[unit]} du magasin indisponible. Ce calcul nécessite le
        montant HT et la quantité convertie sur les mêmes lignes.
      </div>
    )
  }
  const latest = unitPrice.latest
  const previous = unitPrice.previousSameSupplier
  const formatRate = (cents: number) => formatPurchaseUnitRate(cents, unit)
  return (
    <section
      className="space-y-2 rounded-lg border border-border bg-card p-3"
      aria-label="Prix par unité du magasin"
    >
      <h3 className="font-semibold">Prix d’achat HT par {restaurantUnitLabels[unit]}</h3>
      <dl className="grid gap-3 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted-foreground">Moyenne pondérée par quantité</dt>
          <dd className="font-semibold tabular-nums">{formatRate(unitPrice.weightedHtCents)}</dd>
          <dd className="text-xs text-muted-foreground">
            {unitPrice.knownLines.toLocaleString('fr-FR')} sur{' '}
            {unitPrice.totalLines.toLocaleString('fr-FR')} lignes comparables
          </dd>
        </div>
        {unitPrice.minHtCents !== null && unitPrice.maxHtCents !== null && (
          <div>
            <dt className="text-xs text-muted-foreground">Prix minimum et maximum</dt>
            <dd className="font-semibold tabular-nums">
              {rate.format(unitPrice.minHtCents / 100)} à {formatRate(unitPrice.maxHtCents)}
            </dd>
          </div>
        )}
        {latest && (
          <div>
            <dt className="text-xs text-muted-foreground">Dernier prix comparable</dt>
            <dd className="font-semibold tabular-nums">{formatRate(latest.rateHtCents)}</dd>
            <dd className="text-xs text-muted-foreground">
              {pegolottiSupplierName(latest.supplierId, suppliers)} ·{' '}
              {formatPegolottiDate(latest.date)}
            </dd>
            {previous && previous.rateHtCents > 0 && (
              <dd className="text-xs text-muted-foreground">
                {rateChange.format(latest.rateHtCents / previous.rateHtCents - 1)} depuis le{' '}
                {formatPegolottiDate(previous.date)} chez ce fournisseur
              </dd>
            )}
          </div>
        )}
      </dl>
    </section>
  )
}

export function PegolottiPurchaseHistorySummary({
  summary,
  previous,
  unit,
  suppliers,
  children
}: {
  summary: Summary
  previous?: { summary: Summary; from: string; through: string }
  unit: PegolottiStoreUnit
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
  children: ReactNode
}) {
  const amount = summary.amountHtCents
  const prior = previous?.summary.amountHtCents
  const change =
    amount !== null &&
    prior != null &&
    prior > 0 &&
    previous?.summary.amountCoverage.known === previous?.summary.amountCoverage.total &&
    summary.amountCoverage.known === summary.amountCoverage.total
      ? rateChange.format(amount / prior - 1)
      : null
  const { lastDate, medianGapDays, purchaseDays } = summary.cadence
  return (
    <div className="space-y-3">
      <dl className="grid grid-cols-2 gap-2 @3xl/purchase-history:grid-cols-4">
        <PurchaseMetric
          label="Dépense HT documentée"
          value={amount === null ? '—' : formatPegolottiAmount(amount)}
          detail={purchaseCoverageLabel(summary.amountCoverage)}
        />
        <PurchaseMetric
          label="Commandes"
          value={summary.orderCount.toLocaleString('fr-FR')}
          detail={lastDate ? `Dernière le ${formatPegolottiDate(lastDate)}` : 'Date inconnue'}
        />
        <PurchaseMetric
          label="Intervalle médian entre achats"
          value={medianGapDays === null ? '—' : days(medianGapDays)}
          detail={
            purchaseDays < 2
              ? 'Deux dates d’achat nécessaires'
              : `${purchaseDays.toLocaleString('fr-FR')} jours d’achat distincts`
          }
        />
        <PurchaseMetric
          label="Quantité magasin documentée"
          value={summary.quantity === null ? '—' : formatPurchaseQuantity(summary.quantity, unit)}
          detail={purchaseCoverageLabel(summary.quantityCoverage)}
        />
      </dl>
      {previous && previous.summary.orderCount > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-border px-3 py-2 text-xs">
          <span className="font-medium">Période précédente</span>
          <span className="text-muted-foreground">
            {formatPegolottiDateRange(previous.from, previous.through)}
          </span>
          <span>{purchaseOrderCount(previous.summary.orderCount)}</span>
          {prior != null && <span>{formatPegolottiAmount(prior)} HT documentés</span>}
          {change && (
            <span className="font-medium tabular-nums">
              {change} de dépense sur la période choisie
            </span>
          )}
        </div>
      )}
      {children}
      <SummaryPrice summary={summary} unit={unit} suppliers={suppliers} />
      <p className="text-xs text-muted-foreground">
        Les montants couvrent les lignes de l’article, hors avoirs.
        {summary.completeOrderAmountAverageHtCents !== null && (
          <>
            {' '}
            Moyenne par commande renseignée ·{' '}
            {formatPegolottiAmount(summary.completeOrderAmountAverageHtCents)} HT.
          </>
        )}
        {summary.cadence.lastGapDays !== null && (
          <> Dernier intervalle · {days(summary.cadence.lastGapDays)}.</>
        )}
        {summary.undatedOrders > 0 && <> {purchaseOrderCount(summary.undatedOrders)} sans date.</>}
      </p>
    </div>
  )
}
