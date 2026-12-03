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
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
  const { unitPrice } = summary
  if (unitPrice.weightedHtCents === null) {
    return (
      <div className="rounded-lg border border-border px-3 py-2 text-xs text-muted-foreground">
        {t('pegolotti.desktop.a4ea350b9bc3', 'Price per')} {restaurantUnitLabels[unit]}{' '}
        {t(
          'pegolotti.desktop.448fa7b363e8',
          'in the store is unavailable. This calculation requires the amount excluding tax and converted quantity on the same lines.'
        )}
      </div>
    )
  }
  const latest = unitPrice.latest
  const previous = unitPrice.previousSameSupplier
  const formatRate = (cents: number) => formatPurchaseUnitRate(cents, unit)
  return (
    <section
      className="space-y-2 rounded-lg border border-border bg-card p-3"
      aria-label={t('pegolotti.desktop.8c7cf01ee2fc', 'Price per store unit')}
    >
      <h3 className="font-semibold">
        {t('pegolotti.desktop.0e1620ba1ba1', 'Purchase price excluding tax per')}{' '}
        {restaurantUnitLabels[unit]}
      </h3>
      <dl className="grid gap-3 sm:grid-cols-3">
        <div>
          <dt className="text-xs text-muted-foreground">
            {t('pegolotti.desktop.d94594bcce0a', 'Quantity-weighted average')}
          </dt>
          <dd className="font-semibold tabular-nums">{formatRate(unitPrice.weightedHtCents)}</dd>
          <dd className="text-xs text-muted-foreground">
            {unitPrice.knownLines.toLocaleString('fr-FR')}{' '}
            {t('pegolotti.desktop.af405fee0e3e', 'out of')}{' '}
            {unitPrice.totalLines.toLocaleString('fr-FR')}{' '}
            {t('pegolotti.desktop.121e7d740281', 'comparable lines')}
          </dd>
        </div>
        {unitPrice.minHtCents !== null && unitPrice.maxHtCents !== null && (
          <div>
            <dt className="text-xs text-muted-foreground">
              {t('pegolotti.desktop.6a34c9076ff1', 'Minimum and maximum price')}
            </dt>
            <dd className="font-semibold tabular-nums">
              {rate.format(unitPrice.minHtCents / 100)} à {formatRate(unitPrice.maxHtCents)}
            </dd>
          </div>
        )}
        {latest && (
          <div>
            <dt className="text-xs text-muted-foreground">
              {t('pegolotti.desktop.17cf971ae48f', 'Latest comparable price')}
            </dt>
            <dd className="font-semibold tabular-nums">{formatRate(latest.rateHtCents)}</dd>
            <dd className="text-xs text-muted-foreground">
              {pegolottiSupplierName(latest.supplierId, suppliers)} ·{' '}
              {formatPegolottiDate(latest.date)}
            </dd>
            {previous && previous.rateHtCents > 0 && (
              <dd className="text-xs text-muted-foreground">
                {rateChange.format(latest.rateHtCents / previous.rateHtCents - 1)}{' '}
                {t('pegolotti.desktop.d10aab8786cc', 'since')} {formatPegolottiDate(previous.date)}{' '}
                {t('pegolotti.desktop.bc0089988c4e', 'at this supplier')}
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
  const t = useTranslate()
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
          label={t('pegolotti.desktop.fb46ecb49447', 'Documented spending excluding tax')}
          value={amount === null ? '—' : formatPegolottiAmount(amount)}
          detail={purchaseCoverageLabel(summary.amountCoverage)}
        />
        <PurchaseMetric
          label={t('pegolotti.desktop.98b95a757263', 'Orders')}
          value={summary.orderCount.toLocaleString('fr-FR')}
          detail={lastDate ? `Dernière le ${formatPegolottiDate(lastDate)}` : 'Date inconnue'}
        />
        <PurchaseMetric
          label={t('pegolotti.desktop.ec0c86809e4b', 'Median interval between purchases')}
          value={medianGapDays === null ? '—' : days(medianGapDays)}
          detail={
            purchaseDays < 2
              ? 'Deux dates d’achat nécessaires'
              : `${purchaseDays.toLocaleString('fr-FR')} jours d’achat distincts`
          }
        />
        <PurchaseMetric
          label={t('pegolotti.desktop.d30b4539f086', 'Documented store quantity')}
          value={summary.quantity === null ? '—' : formatPurchaseQuantity(summary.quantity, unit)}
          detail={purchaseCoverageLabel(summary.quantityCoverage)}
        />
      </dl>
      {previous && previous.summary.orderCount > 0 && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-lg border border-border px-3 py-2 text-xs">
          <span className="font-medium">
            {t('pegolotti.desktop.72b9efac76b8', 'Previous period')}
          </span>
          <span className="text-muted-foreground">
            {formatPegolottiDateRange(previous.from, previous.through)}
          </span>
          <span>{purchaseOrderCount(previous.summary.orderCount)}</span>
          {prior != null && (
            <span>
              {formatPegolottiAmount(prior)}{' '}
              {t('pegolotti.desktop.5900c5816fed', 'Excl. tax documented')}
            </span>
          )}
          {change && (
            <span className="font-medium tabular-nums">
              {change}{' '}
              {t('pegolotti.desktop.5534e924ccb5', 'in spending during the selected period')}
            </span>
          )}
        </div>
      )}
      {children}
      <SummaryPrice summary={summary} unit={unit} suppliers={suppliers} />
      <p className="text-xs text-muted-foreground">
        {t(
          'pegolotti.desktop.d4a241109626',
          "Amounts cover the item's lines, excluding credit notes."
        )}
        {summary.completeOrderAmountAverageHtCents !== null && (
          <>
            {' '}
            {t('pegolotti.desktop.eaedec627bc0', 'Average per completed order ·')}{' '}
            {formatPegolottiAmount(summary.completeOrderAmountAverageHtCents)}{' '}
            {t('pegolotti.desktop.ea25e4a146a1', 'Excl. tax.')}
          </>
        )}
        {summary.cadence.lastGapDays !== null && (
          <>
            {' '}
            {t('pegolotti.desktop.36aa34ccd337', 'Last interval ·')}{' '}
            {days(summary.cadence.lastGapDays)}.
          </>
        )}
        {summary.undatedOrders > 0 && (
          <>
            {' '}
            {purchaseOrderCount(summary.undatedOrders)}{' '}
            {t('pegolotti.desktop.7b1845848f10', 'undated.')}
          </>
        )}
      </p>
    </div>
  )
}
