import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'

import { Button } from '@/components/ui/button'

import { useAppStore } from '@/store'
import type { Bot } from '../../../../shared/bot-types'

import {
  isPegolottiLiveSupplierId,
  type PegolottiOrder,
  type PegolottiOrderLine
} from '../../../../shared/pegolotti'
import { formatPegolottiAmount } from './pegolotti-format'

import type { OrderInvoiceActions } from './PegolottiOrderInvoiceAttachments'

import { useTranslate } from '@/i18n/use-translate'

export const quantityFormat = new Intl.NumberFormat('fr-FR')

const unitPriceFormat = new Intl.NumberFormat('fr-FR', {
  style: 'currency',
  currency: 'EUR',
  maximumFractionDigits: 6
})

export type OrderAssistant = { prepare: () => Promise<Bot>; onOpened: () => void }

function formatOrderUnitPrice({
  unitPriceCents,
  unitPriceDecimal,
  taxBasis
}: PegolottiOrderLine): string {
  if (unitPriceDecimal === undefined && unitPriceCents === null) {
    return '—'
  }
  const amount =
    unitPriceDecimal !== undefined
      ? unitPriceFormat.format(Number(unitPriceDecimal))
      : formatPegolottiAmount(unitPriceCents!)
  return taxBasis ? `${amount} ${taxBasis}` : amount
}

export function OrderLines({
  order,
  openingInvoice,
  onOpenInvoice
}: Omit<OrderInvoiceActions, 'orderInvoiceError'> & { order: PegolottiOrder }): React.JSX.Element {
  const t = useTranslate()
  const { supplierId } = order
  const profileId = useAppStore((state) => state.activeOrcaProfileId)
  const switchingProfile = useAppStore((state) => state.orcaProfileSwitching)
  const invoiceId = order.source === 'invoice' ? order.sourceInvoiceId : undefined
  if (!order.lines.length) {
    return (
      <p className="px-4 py-3 text-sm text-muted-foreground">
        {order.detailsStatus === 'unavailable'
          ? t('pegolotti.orders.38b0b028227b', 'Item details are unavailable.')
          : t('pegolotti.orders.94ec0f6126d1', 'No items saved for this order.')}
      </p>
    )
  }
  return (
    <div className="scrollbar-sleek overflow-x-auto">
      <table
        className="w-full whitespace-nowrap text-left text-sm"
        aria-label={t('pegolotti.orders.5f71fe5cb147', 'Ordered items')}
      >
        <thead className="border-b border-border bg-muted text-xs text-muted-foreground">
          <tr>
            <th scope="col" className="px-4 py-2 font-medium">
              {t('pegolotti.orders.63aeb3ac4904', 'Item')}
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              {t('pegolotti.orders.0644aeb0341c', 'Qty')}
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              {t('pegolotti.orders.c78d32ee4aa2', 'Unit price')}
            </th>
            <th scope="col" className="px-4 py-2 text-right font-medium">
              {t('pegolotti.orders.8276675bff78', 'Amount')}
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border">
          {order.lines.map((line, index) => {
            const match = line.catalogueMatch
            const storeLink = line.storeLink
            const page = line.sourceInvoicePage
            return (
              <tr key={index}>
                <th scope="row" className="px-4 py-2 whitespace-normal font-medium">
                  {line.name}
                  {line.reference && (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {t('pegolotti.orders.cd55bcfafcc1', 'Ref.')} {line.reference}
                    </span>
                  )}
                  {storeLink?.kind === 'non-merchandise' ? (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {t('pegolotti.orders.42a75ce6872a', 'Fee or service')}
                    </span>
                  ) : match?.status === 'matched' && isPegolottiLiveSupplierId(supplierId) ? (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto px-0 py-0 text-xs"
                      aria-label={t(
                        'pegolotti.orders.247aedfab6be',
                        'View {{value0}} in catalogue',
                        { value0: match.productName }
                      )}
                      onClick={() =>
                        requestPegolottiNavigation({
                          destination: 'catalogue',
                          supplierId,
                          productId: match.productId
                        })
                      }
                    >
                      {t('pegolotti.orders.f03aa185b123', 'View in Catalogue')}
                    </Button>
                  ) : (
                    <span className="block text-xs font-normal text-muted-foreground">
                      {match?.status === 'ambiguous'
                        ? t('pegolotti.orders.0cd801e72729', 'Multiple possible references')
                        : t('pegolotti.orders.6d9b457d86ef', 'Reference to match')}
                    </span>
                  )}
                  {storeLink?.kind === 'article' && profileId && !switchingProfile && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="ml-3 h-auto px-0 py-0 text-xs"
                      aria-label={t(
                        'pegolotti.orders.9f4ae4ee6e20',
                        'View {{value0}} in My Store',
                        { value0: storeLink.productName }
                      )}
                      onClick={() =>
                        requestPegolottiNavigation({
                          destination: 'store',
                          focus: { profileId, productId: storeLink.productId }
                        })
                      }
                    >
                      {t('pegolotti.orders.e3d8e5cae5f4', 'View in My Store')}
                    </Button>
                  )}
                  {invoiceId && page && (
                    <Button
                      type="button"
                      variant="link"
                      size="sm"
                      className="h-auto px-0 py-0 text-xs"
                      aria-label={t(
                        'pegolotti.orders.0307e983a666',
                        'Open PDF page {{value0}} for {{value1}}',
                        { value0: page, value1: line.name }
                      )}
                      aria-disabled={openingInvoice !== null}
                      onClick={
                        openingInvoice === null
                          ? () => onOpenInvoice(invoiceId, page, supplierId)
                          : undefined
                      }
                    >
                      {t('pegolotti.orders.853dc2b01cd1', 'PDF · page')} {page}
                    </Button>
                  )}
                </th>
                <td className="px-4 py-2 text-right tabular-nums">
                  {line.quantity === null
                    ? '—'
                    : [quantityFormat.format(line.quantity), line.billingUnit]
                        .filter(Boolean)
                        .join(' ')}
                </td>
                <td className="px-4 py-2 text-right tabular-nums">{formatOrderUnitPrice(line)}</td>
                <td className="px-4 py-2 text-right tabular-nums">
                  {line.totalCents === null ? '—' : formatPegolottiAmount(line.totalCents)}
                </td>
              </tr>
            )
          })}
        </tbody>
      </table>
    </div>
  )
}
