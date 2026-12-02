import { ArrowDownRight, ArrowUpRight } from 'lucide-react'
import {
  pegolottiSupplierName,
  type PegolottiSupplierDirectoryEntry
} from '../../../../shared/pegolotti'
import type {
  PegolottiPurchaseReferencePrice,
  summarizePurchaseHistory
} from '../../../../shared/pegolotti-purchase-history-analysis'
import type { PegolottiStoreUnit } from '../../../../shared/pegolotti-restaurant-store'
import {
  formatPegolottiAmount,
  formatPegolottiDate,
  formatPegolottiUnitPrice
} from './pegolotti-format'
import { purchaseOrderCount, purchaseQuantities } from './pegolotti-purchase-history-format'
import { formatPurchaseUnitRate } from './PegolottiPurchaseHistorySummary'

type Summary = ReturnType<typeof summarizePurchaseHistory>
const shareFormat = new Intl.NumberFormat('fr-FR', { style: 'percent', maximumFractionDigits: 1 })
const deltaFormat = new Intl.NumberFormat('fr-FR', {
  style: 'percent',
  signDisplay: 'exceptZero',
  maximumFractionDigits: 1
})

function ReferenceChange({ price }: { price: PegolottiPurchaseReferencePrice }) {
  const { latest, previous } = price
  if (!latest || !previous || previous.htMicros <= 0) {
    return null
  }
  const change = latest.htMicros / previous.htMicros - 1
  const Direction = change < 0 ? ArrowDownRight : ArrowUpRight
  return (
    <span className="inline-flex items-center gap-1 text-xs text-muted-foreground tabular-nums">
      <Direction aria-hidden="true" className="size-3.5" />
      {deltaFormat.format(change)}
    </span>
  )
}

export function PegolottiPurchaseHistorySuppliers({
  summary,
  prices,
  unit,
  suppliers
}: {
  summary: Summary
  prices: readonly PegolottiPurchaseReferencePrice[]
  unit: PegolottiStoreUnit
  suppliers: readonly PegolottiSupplierDirectoryEntry[]
}) {
  const bySpend = summary.suppliers.toSorted(
    (a, b) => (b.amountHtCents ?? -1) - (a.amountHtCents ?? -1) || b.orderCount - a.orderCount
  )
  const total = summary.amountHtCents ?? 0
  return (
    <div className="space-y-4">
      <section className="space-y-2" aria-label="Répartition des achats">
        <h3 className="font-semibold">Répartition des achats</h3>
        <div className="scrollbar-sleek overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  Fournisseur
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Commandes
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Dépense HT documentée
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Part du montant documenté
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  Prix moyen HT pondéré
                </th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {bySpend.map((row) => (
                <tr key={row.supplierId}>
                  <th scope="row" className="px-3 py-2 font-medium">
                    {pegolottiSupplierName(row.supplierId, suppliers)}
                    {row.cadence.lastDate && (
                      <p className="text-xs font-normal text-muted-foreground">
                        Dernière le {formatPegolottiDate(row.cadence.lastDate)}
                      </p>
                    )}
                  </th>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.orderCount.toLocaleString('fr-FR')}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                    {row.amountHtCents === null ? '—' : formatPegolottiAmount(row.amountHtCents)}
                    {row.amountCoverage.known > 0 &&
                      row.amountCoverage.known < row.amountCoverage.total && (
                        <p className="text-xs text-muted-foreground">Partiel</p>
                      )}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                    {row.amountHtCents !== null && total > 0
                      ? shareFormat.format(row.amountHtCents / total)
                      : '—'}
                  </td>
                  <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                    {row.unitPrice.weightedHtCents === null
                      ? '—'
                      : formatPurchaseUnitRate(row.unitPrice.weightedHtCents, unit)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
      <section className="space-y-2" aria-label="Tarifs par référence fournisseur">
        <h3 className="font-semibold">Tarifs HT par référence fournisseur</h3>
        {prices.length ? (
          <>
            <div className="scrollbar-sleek overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      Référence
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Dernier tarif
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Tarif précédent différent
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Prix moyen HT pondéré
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      Minimum et maximum
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border">
                  {prices.map((price) => (
                    <tr
                      key={JSON.stringify([
                        price.supplierId,
                        price.reference,
                        price.name,
                        price.billingUnit,
                        price.printedPackQuantity
                      ])}
                      className="align-top"
                    >
                      <th scope="row" className="px-3 py-2 font-medium">
                        <p className="wrap-anywhere">{price.name}</p>
                        <p className="text-xs font-normal text-muted-foreground">
                          {pegolottiSupplierName(price.supplierId, suppliers)} · Réf.{' '}
                          {price.reference} · {purchaseOrderCount(price.orderCount)}
                        </p>
                        <p className="text-xs font-normal text-muted-foreground">
                          {price.billingUnit ?? 'Unité non libellée'}
                          {price.printedPackQuantity &&
                            ` · Colisage imprimé ${price.printedPackQuantity}`}
                        </p>
                      </th>
                      <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                        {price.latest ? (
                          <>
                            {formatPegolottiUnitPrice(price.latest.htMicros)}
                            <p className="text-xs text-muted-foreground">
                              {formatPegolottiDate(price.latest.date)}
                            </p>
                            <ReferenceChange price={price} />
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                        {price.previous ? (
                          <>
                            {formatPegolottiUnitPrice(price.previous.htMicros)}
                            <p className="text-xs text-muted-foreground">
                              {formatPegolottiDate(price.previous.date)}
                            </p>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                        {price.weightedHtMicros === null
                          ? '—'
                          : formatPegolottiUnitPrice(
                              Math.round(price.weightedHtMicros / 100) * 100
                            )}
                        {price.knownQuantity !== null && (
                          <p className="text-xs text-muted-foreground">
                            Sur {purchaseQuantities.format(price.knownQuantity)} unités documentées
                          </p>
                        )}
                      </td>
                      <td className="px-3 py-2 text-right whitespace-nowrap tabular-nums">
                        {formatPegolottiUnitPrice(price.minHtMicros)} à{' '}
                        {formatPegolottiUnitPrice(price.maxHtMicros)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <p className="text-xs text-muted-foreground">
              Chaque ligne compare la même référence, le même libellé et le même conditionnement
              chez un fournisseur. Les tarifs peuvent inclure les promotions appliquées.
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            Aucun tarif HT comparable par référence sur cette période.
          </p>
        )}
      </section>
    </div>
  )
}
