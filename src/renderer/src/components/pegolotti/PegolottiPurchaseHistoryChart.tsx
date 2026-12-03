import { useMemo, useState } from 'react'
import { ToggleGroup, ToggleGroupItem } from '@/components/ui/toggle-group'
import type {
  PegolottiPurchaseEvidence,
  PegolottiPurchasePeriod
} from '../../../../shared/pegolotti-purchase-statistics'
import type { PegolottiStoreUnit } from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiHistoryCurve } from './PegolottiHistoryCurve'
import { formatStoreQuantity, restaurantUnitLabels } from './PegolottiStoreSelect'
import {
  formatPegolottiAmount,
  formatPegolottiDateRange,
  formatPegolottiUnitPrice
} from './pegolotti-format'
import { formatPurchaseQuantity } from './pegolotti-purchase-history-format'
import {
  purchaseHistorySeries,
  type PurchaseHistoryBucket,
  type PurchaseHistoryBucketSelection,
  type PurchaseHistoryRange,
  type PurchaseHistoryMetric
} from './pegolotti-purchase-history-series'
import { useTranslate } from '@/i18n/use-translate'

const measures = [
  ['orders', 'Commandes'],
  ['quantity', 'Quantité'],
  ['amount', 'Montant HT'],
  ['unitPrice', 'Prix unitaire HT']
] as const
const numbers = new Intl.NumberFormat('fr-FR')
const grainLabels = { day: 'par jour', week: 'par semaine', month: 'par mois' }

function pointFor(bucket: PurchaseHistoryBucket, metric: PurchaseHistoryMetric) {
  const observedAt = bucket.key
  switch (metric) {
    case 'orders':
      return { observedAt, value: bucket.orderCount, partial: false }
    case 'quantity':
      return {
        observedAt,
        value: bucket.quantity,
        partial: bucket.quantityCoverage.known < bucket.quantityCoverage.total
      }
    case 'amount':
      return {
        observedAt,
        value: bucket.amountHtCents,
        partial: bucket.amountCoverage.known < bucket.amountCoverage.total
      }
    case 'unitPrice':
      return {
        observedAt,
        value: bucket.unitPrice.weightedHtCents,
        partial: bucket.unitPrice.knownLines < bucket.unitPrice.totalLines
      }
  }
}

function coverageSuffix(known: number, total: number): string {
  return known > 0 && known < total
    ? ` · ${numbers.format(known)}/${numbers.format(total)} lignes`
    : ''
}

function bucketReadings(bucket: PurchaseHistoryBucket, unit: PegolottiStoreUnit) {
  const { quantity, amountHtCents, unitPrice, quantityCoverage, amountCoverage } = bucket
  const unitLabel = restaurantUnitLabels[unit]
  return [
    ['Commandes', numbers.format(bucket.orderCount)],
    [
      'Quantité',
      quantity === null
        ? 'Inconnue'
        : `${formatPurchaseQuantity(quantity, unit)}${coverageSuffix(quantityCoverage.known, quantityCoverage.total)}`
    ],
    [
      'Montant HT',
      amountHtCents === null
        ? 'Inconnu'
        : `${formatPegolottiAmount(amountHtCents)}${coverageSuffix(amountCoverage.known, amountCoverage.total)}`
    ],
    [
      'Prix unitaire HT',
      unitPrice.weightedHtCents === null
        ? 'Non calculable'
        : `${formatPegolottiUnitPrice(unitPrice.weightedHtCents * 10_000)} / ${unitLabel}${coverageSuffix(unitPrice.knownLines, unitPrice.totalLines)}`
    ]
  ]
}

export function PegolottiPurchaseHistoryChart({
  orders,
  period,
  unit,
  range,
  selectedBucket,
  onSelectBucket
}: {
  orders: readonly PegolottiPurchaseEvidence[]
  period: PegolottiPurchasePeriod
  unit: PegolottiStoreUnit
  range?: PurchaseHistoryRange
  selectedBucket?: PurchaseHistoryBucketSelection | null
  onSelectBucket?: (bucket: PurchaseHistoryBucketSelection | null) => void
}) {
  const t = useTranslate()
  const [metric, setMetric] = useState<PurchaseHistoryMetric>('orders')
  const [localSelection, setLocalSelection] = useState<PurchaseHistoryBucketSelection | null>(null)
  const selection = onSelectBucket ? selectedBucket : localSelection
  const { buckets, grain } = useMemo(
    () => purchaseHistorySeries(orders, period, undefined, range),
    [orders, period, range]
  )
  const points = buckets.map((bucket) => pointFor(bucket, metric))
  const readingsByKey = new Map(
    buckets.map((bucket) => [
      bucket.key,
      {
        bucket,
        period: formatPegolottiDateRange(bucket.from, bucket.through),
        readings: bucketReadings(bucket, unit)
      }
    ])
  )
  const formatValue =
    metric === 'amount'
      ? (value: number) => formatPegolottiAmount(value)
      : metric === 'unitPrice'
        ? (value: number) => formatPegolottiUnitPrice(value * 10_000)
        : metric === 'quantity'
          ? (value: number) => formatStoreQuantity(value, unit)
          : (value: number) => numbers.format(value)
  const measure = measures.find(([value]) => value === metric)?.[1]
  const label = `${measure} ${grainLabels[grain]}`
  const valuesKnown = buckets.some(
    (bucket, index) => bucket.orderCount > 0 && points[index].value !== null
  )
  const first = buckets[0]
  const last = buckets.at(-1)

  return (
    <section
      aria-label={t('pegolotti.desktop.c789ea203849', 'Purchase history')}
      className="rounded-lg border border-border bg-card"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 pt-3">
        <div>
          <h3 className="font-semibold">
            {t('pegolotti.desktop.c789ea203849', 'Purchase history')}
          </h3>
          <p className="text-xs text-muted-foreground">
            {label}
            {metric === 'unitPrice' && ` · € / ${restaurantUnitLabels[unit]}`}
          </p>
        </div>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          spacing={1}
          className="max-w-full flex-wrap"
          aria-label={t('pegolotti.desktop.724bfe197dc4', 'Chart measurement')}
          value={metric}
          onValueChange={(value) => {
            const selected = measures.find(([key]) => key === value)
            if (selected) {
              setMetric(selected[0])
            }
          }}
        >
          {measures.map(([value, label]) => (
            <ToggleGroupItem value={value} key={value}>
              {label}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
      </div>
      {first && last ? (
        <PegolottiHistoryCurve
          points={points}
          label={label}
          formatTick={formatValue}
          minimum={points.some(({ value }) => value !== null && value < 0) ? undefined : 0}
          minimumPadding={metric === 'amount' ? 100 : 1}
          integerScale={metric === 'orders'}
          axisRange={{ from: first.from, through: last.through }}
          interaction={{
            selection: selection?.key,
            onSelect: (key) => {
              const reading = readingsByKey.get(key)
              if (!reading) {
                return
              }
              const { from, through } = reading.bucket
              const next = selection?.key === key ? null : { key, from, through }
              if (onSelectBucket) {
                onSelectBucket(next)
              } else {
                setLocalSelection(next)
              }
            },
            describe: (key) => {
              const reading = readingsByKey.get(key)
              if (!reading) {
                return key
              }
              return [
                reading.period,
                ...reading.readings.map(([name, value]) => `${name} ${value}`)
              ].join(' · ')
            },
            details: (key) => {
              const reading = readingsByKey.get(key)
              if (!reading) {
                return null
              }
              return (
                <>
                  <p className="mb-1 font-semibold">{reading.period}</p>
                  <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 tabular-nums">
                    {reading.readings.map(([name, value]) => (
                      <div key={name} className="contents">
                        <dt className="text-muted-foreground">{name}</dt>
                        <dd className="text-right font-medium">{value}</dd>
                      </div>
                    ))}
                  </dl>
                </>
              )
            }
          }}
        />
      ) : (
        <p className="px-3 py-4 text-xs text-muted-foreground">
          {t('pegolotti.desktop.ea386aecc33c', 'No dated orders to display.')}
        </p>
      )}
      {points.length > 0 && !valuesKnown && (
        <p className="px-3 pb-3 text-xs text-muted-foreground">
          {t('pegolotti.desktop.46b53ef96e94', 'No documented value for this measurement.')}
        </p>
      )}
      {valuesKnown && points.some(({ value, partial }) => value === null || partial) && (
        <p className="px-3 pb-3 text-xs text-muted-foreground">
          {t(
            'pegolotti.desktop.9ed973100164',
            'Hollow point for a partial value. Gap for an unknown value.'
          )}
        </p>
      )}
    </section>
  )
}
