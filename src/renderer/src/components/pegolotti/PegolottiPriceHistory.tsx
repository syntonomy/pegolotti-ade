import { useEffect, useState } from 'react'
import { Button } from '@/components/ui/button'
import { DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog'
import { LoadingSpinner } from '@/components/ui/LoadingSpinner'
import { cn } from '@/lib/class-names'
import type {
  PegolottiHistoricalPriceMovement,
  PegolottiPriceSeriesPoint,
  PegolottiPriceSeriesQuery
} from '../../../../shared/pegolotti'
import { PegolottiHistoryCurve } from './PegolottiHistoryCurve'
import { PegolottiDetailDialog } from './PegolottiDetailDialog'
import { PriceMovement } from './PegolottiRecordActions'
import {
  formatPegolottiAmount,
  formatPegolottiDate,
  formatPegolottiPriceUnit,
  formatPegolottiUnitPrice
} from './pegolotti-format'

function priceSeriesQuery(price: PegolottiHistoricalPriceMovement): PegolottiPriceSeriesQuery {
  if ('anchor' in price) {
    return price.anchor
  }
  const { supplierId } = price
  return 'document' in price
    ? { supplierId, source: price.source, documentId: price.document.id, line: price.document.line }
    : { supplierId, source: 'portal', reference: price.reference, revision: price.revision }
}

function formatPriceTick(micros: number, range: number): string {
  return range >= 20_000
    ? formatPegolottiAmount(micros / 10_000)
    : formatPegolottiUnitPrice(Math.round(micros))
}

function PriceHistoryCurve({ points }: { points: readonly PegolottiPriceSeriesPoint[] }) {
  return (
    <PegolottiHistoryCurve
      points={points.map(({ amountMicros, observedAt, selected }) => ({
        value: amountMicros,
        observedAt,
        selected
      }))}
      label="Courbe d’évolution du prix"
      formatTick={formatPriceTick}
      minimumPadding={10_000}
      minimum={0}
    />
  )
}

export function PegolottiPriceHistory({
  price,
  supplierName,
  loadPriceSeries,
  onClose,
  onRestoreFocus
}: {
  price: PegolottiHistoricalPriceMovement
  supplierName?: string
  loadPriceSeries: (query: PegolottiPriceSeriesQuery) => Promise<PegolottiPriceSeriesPoint[]>
  onClose: () => void
  onRestoreFocus: () => void
}): React.JSX.Element {
  const [points, setPoints] = useState<PegolottiPriceSeriesPoint[] | null>()
  const [retry, setRetry] = useState(0)
  useEffect(() => {
    let active = true
    void loadPriceSeries(priceSeriesQuery(price)).then(
      (series) => {
        if (active) {
          setPoints(series)
        }
      },
      () => {
        if (active) {
          setPoints(null)
        }
      }
    )
    return () => {
      active = false
    }
  }, [price, loadPriceSeries, retry])

  const amount = 'amountMicros' in price ? price.amountMicros : price.amountCents * 10_000
  const unit = formatPegolottiPriceUnit(price)
  const details = [
    unit,
    price.packaging !== unit && price.packaging,
    price.taxBasis ?? 'HT/TTC non précisé'
  ]
    .filter(Boolean)
    .join(' · ')
  const reference = [supplierName, price.reference && `Réf. ${price.reference}`]
    .filter(Boolean)
    .join(' · ')

  return (
    <PegolottiDetailDialog
      onClose={onClose}
      scrollable
      className="sm:max-w-3xl"
      onCloseAutoFocus={(event) => {
        event.preventDefault()
        onRestoreFocus()
      }}
    >
      <DialogHeader className="border-b border-border pr-7 pb-3 text-left">
        <DialogTitle className="wrap-anywhere">{price.name}</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {[reference, details].filter(Boolean).join(' · ')}
        </DialogDescription>
      </DialogHeader>
      <section className="space-y-2" aria-label="Relevé sélectionné">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="text-xl font-semibold tabular-nums">{formatPegolottiUnitPrice(amount)}</p>
          <PriceMovement price={price} />
        </div>
        <time className="text-xs text-muted-foreground" dateTime={price.observedAt}>
          {formatPegolottiDate(price.observedAt)}
        </time>
      </section>
      {points === null ? (
        <div className="space-y-2 text-sm">
          <p role="alert" className="text-destructive">
            L’historique des prix n’a pas pu être chargé.
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => {
              setPoints(undefined)
              setRetry((attempt) => attempt + 1)
            }}
          >
            Réessayer
          </Button>
        </div>
      ) : points === undefined ? (
        <p role="status" className="flex items-center gap-2 text-sm text-muted-foreground">
          <LoadingSpinner className="size-4" /> Chargement de l’historique…
        </p>
      ) : (
        <>
          <section className="rounded-xl border border-border bg-card">
            <h3 className="border-b border-border px-4 py-3 text-sm font-semibold">
              Évolution du prix
            </h3>
            {points.length > 1 ? (
              <PriceHistoryCurve points={points} />
            ) : (
              <p className="px-4 py-5 text-sm text-muted-foreground">
                {points.length
                  ? 'Un seul prix comparable est disponible.'
                  : 'Aucun historique comparable pour ce relevé.'}
              </p>
            )}
          </section>
          {points.length > 0 && (
            <section className="overflow-hidden rounded-xl border border-border bg-card">
              <table
                aria-label="Historique des prix"
                className="w-full table-fixed text-left text-sm"
              >
                <thead className="bg-muted text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Date
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Prix unitaire
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {points.toReversed().map((point, index) => (
                    <tr key={index} className={cn(point.selected && 'bg-accent')}>
                      <td className="px-3 py-2 wrap-anywhere">
                        <time dateTime={point.observedAt}>
                          {formatPegolottiDate(point.observedAt)}
                        </time>
                        {point.selected && (
                          <span className="block text-xs text-muted-foreground">
                            Relevé sélectionné
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right font-medium tabular-nums">
                        {formatPegolottiUnitPrice(point.amountMicros)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          )}
        </>
      )}
    </PegolottiDetailDialog>
  )
}
