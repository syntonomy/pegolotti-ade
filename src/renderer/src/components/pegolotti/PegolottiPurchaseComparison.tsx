import { ChevronRight } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Card } from '@/components/ui/card'
import type { PegolottiPurchaseStatistics as Statistics } from '../../../../shared/pegolotti-purchase-statistics'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { formatPurchaseQuantity } from './pegolotti-purchase-history-format'
import { formatPegolottiAmount } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiPurchaseOverview({ data }: { data: Statistics }) {
  const amounts = data.products.flatMap(({ amountHtCents }) =>
    amountHtCents === null ? [] : [amountHtCents]
  )
  const metrics = [
    ['Commandes', data.purchases.toLocaleString('fr-FR')],
    ['Articles achetés', data.products.length.toLocaleString('fr-FR')],
    [
      'Montant HT des articles reliés',
      amounts.length
        ? formatPegolottiAmount(amounts.reduce((total, value) => total + value, 0))
        : '—'
    ]
  ]
  return (
    <dl className="grid gap-2 @lg/pego:grid-cols-3">
      {metrics.map(([label, value]) => (
        <Card
          key={label}
          size="sm"
          className="flex-row items-baseline justify-between gap-3 px-4 py-3 @lg/pego:flex-col @lg/pego:items-start @lg/pego:gap-1"
        >
          <dt className="text-sm text-muted-foreground">{label}</dt>
          <dd className="shrink-0 text-xl font-semibold tabular-nums @lg/pego:mt-1 @lg/pego:text-2xl">
            {value}
          </dd>
        </Card>
      ))}
    </dl>
  )
}

export function PegolottiPurchaseComparison({
  products,
  onOpen
}: {
  products: Statistics['products']
  onOpen: (product: PegolottiStoreProduct, trigger: HTMLButtonElement) => void
}) {
  const t = useTranslate()
  return (
    <div className="scrollbar-sleek overflow-x-auto rounded-xl border border-border bg-card">
      <table
        aria-label={t('pegolotti.desktop.acd9148e9def', 'Purchased item comparison')}
        className="w-full text-left text-sm"
      >
        <thead className="bg-muted text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2.5 font-medium">
              {t('pegolotti.desktop.6a54c54f1e9e', 'Item')}
            </th>
            {['Commandes', 'Quantité', 'Montant HT'].map((label) => (
              <th
                key={label}
                scope="col"
                className="px-4 py-2.5 text-right font-medium whitespace-nowrap"
              >
                {label}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {products.map((row) => (
            <tr key={row.product.id} className="align-top hover:bg-accent/30">
              <th scope="row" className="px-2 py-1 text-left font-medium">
                <Button
                  type="button"
                  variant="ghost"
                  aria-haspopup="dialog"
                  className="h-auto min-h-9 w-full justify-between gap-3 px-2 py-1.5 text-left whitespace-normal"
                  onClick={(event) => onOpen(row.product, event.currentTarget)}
                >
                  <span className="min-w-0 wrap-anywhere">{row.product.name}</span>
                  <ChevronRight
                    aria-hidden="true"
                    className="size-4 shrink-0 text-muted-foreground"
                  />
                </Button>
              </th>
              <td className="px-4 py-3 text-right tabular-nums">
                {row.purchases.toLocaleString('fr-FR')}
              </td>
              <td className="px-4 py-3 text-right whitespace-nowrap tabular-nums">
                {row.quantity === null
                  ? '—'
                  : formatPurchaseQuantity(row.quantity, row.product.unit)}
                {row.quantity !== null && row.quantityUnknown > 0 && (
                  <small className="block text-xs text-muted-foreground">
                    {t('pegolotti.desktop.0403532de724', 'Partial')}
                  </small>
                )}
              </td>
              <td className="px-4 py-3 text-right font-medium whitespace-nowrap tabular-nums">
                {row.amountHtCents === null ? '—' : formatPegolottiAmount(row.amountHtCents)}
                {row.amountHtCents !== null && row.amountHtUnknown > 0 && (
                  <small className="block text-xs font-normal text-muted-foreground">
                    {t('pegolotti.desktop.20e760bf0d03', 'Partial')}
                  </small>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
