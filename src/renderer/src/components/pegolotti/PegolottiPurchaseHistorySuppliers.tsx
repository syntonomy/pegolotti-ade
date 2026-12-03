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
import { useTranslate } from '@/i18n/use-translate'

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
  const t = useTranslate()
  const bySpend = summary.suppliers.toSorted(
    (a, b) => (b.amountHtCents ?? -1) - (a.amountHtCents ?? -1) || b.orderCount - a.orderCount
  )
  const total = summary.amountHtCents ?? 0
  return (
    <div className="space-y-4">
      <section
        className="space-y-2"
        aria-label={t('pegolotti.suppliers.c5faa5b83560', 'Purchase allocation')}
      >
        <h3 className="font-semibold">
          {t('pegolotti.suppliers.c5faa5b83560', 'Purchase allocation')}
        </h3>
        <div className="scrollbar-sleek overflow-x-auto rounded-lg border border-border">
          <table className="w-full text-left text-sm">
            <thead className="bg-muted text-xs text-muted-foreground">
              <tr>
                <th scope="col" className="px-3 py-2 font-medium">
                  {t('pegolotti.suppliers.045cc2d94eae', 'Supplier')}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t('pegolotti.suppliers.17045cc7b00f', 'Orders')}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t('pegolotti.suppliers.654b628efce8', 'Documented spending excluding tax')}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t('pegolotti.suppliers.7631c69aec15', 'Share of documented amount')}
                </th>
                <th scope="col" className="px-3 py-2 text-right font-medium">
                  {t('pegolotti.suppliers.3c128ba5ca4d', 'Weighted average price excluding tax')}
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
                        {t('pegolotti.suppliers.2c5b47e9683f', 'Latest on')}{' '}
                        {formatPegolottiDate(row.cadence.lastDate)}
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
                        <p className="text-xs text-muted-foreground">
                          {t('pegolotti.suppliers.6b01ff5cadfc', 'Partial')}
                        </p>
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
      <section
        className="space-y-2"
        aria-label={t('pegolotti.suppliers.c71f612a3c57', 'Prices by supplier reference')}
      >
        <h3 className="font-semibold">
          {t('pegolotti.suppliers.ab967e935f48', 'Prices excluding tax by supplier reference')}
        </h3>
        {prices.length ? (
          <>
            <div className="scrollbar-sleek overflow-x-auto rounded-lg border border-border">
              <table className="w-full text-left text-sm">
                <thead className="bg-muted text-xs text-muted-foreground">
                  <tr>
                    <th scope="col" className="px-3 py-2 font-medium">
                      {t('pegolotti.suppliers.691620a060c9', 'Reference')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      {t('pegolotti.suppliers.4355523d4c03', 'Latest price')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      {t('pegolotti.suppliers.e4da66a79dfe', 'Different previous price')}
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      {t(
                        'pegolotti.suppliers.3c128ba5ca4d',
                        'Weighted average price excluding tax'
                      )}
                    </th>
                    <th scope="col" className="px-3 py-2 text-right font-medium">
                      {t('pegolotti.suppliers.c4de123d44c1', 'Minimum and maximum')}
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
                          {pegolottiSupplierName(price.supplierId, suppliers)}{' '}
                          {t('pegolotti.suppliers.95838bde8125', '· Ref.')} {price.reference} ·{' '}
                          {purchaseOrderCount(price.orderCount)}
                        </p>
                        <p className="text-xs font-normal text-muted-foreground">
                          {price.billingUnit ??
                            t('pegolotti.suppliers.21f43bdb3d4b', 'Unlabelled unit')}
                          {price.printedPackQuantity &&
                            t(
                              'pegolotti.suppliers.ff7a017389ed',
                              ' · Printed pack size {{value0}}',
                              { value0: price.printedPackQuantity }
                            )}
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
                            {t('pegolotti.suppliers.c0090b974b5b', 'Out of')}{' '}
                            {purchaseQuantities.format(price.knownQuantity)}{' '}
                            {t('pegolotti.suppliers.769f3a5d9508', 'documented units')}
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
              {t(
                'pegolotti.suppliers.0972d744bcae',
                'Each line compares the same reference, description and packaging from one supplier. Prices may include applied promotions.'
              )}
            </p>
          </>
        ) : (
          <p className="text-sm text-muted-foreground">
            {t(
              'pegolotti.suppliers.7046c1abacc8',
              'No comparable price excluding tax per reference during this period.'
            )}
          </p>
        )}
      </section>
    </div>
  )
}
