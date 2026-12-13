import type { PegolottiBasketLine } from '../../../../shared/pegolotti-basket'
import type { PegolottiSupplierCart } from '../../../../shared/pegolotti-catalogue'
import { formatPegolottiAmount } from './pegolotti-format'
import { useTranslate } from '@/i18n/use-translate'

export function PegolottiPriceBasis({
  fulfillment
}: {
  fulfillment: NonNullable<PegolottiBasketLine['priceFulfillment']>
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {fulfillment === 'pickup'
        ? t('pegolotti.baskets.priceCheck.pickup', 'pickup price')
        : t('pegolotti.baskets.priceCheck.delivery', 'delivery price')}
    </>
  )
}

/** The prepared pack price next to the supplier cart's, to compare before the owner orders. */
export function PegolottiBasketCartPriceCheck({
  line,
  cart
}: {
  line: PegolottiBasketLine | undefined
  cart: PegolottiSupplierCart | null
}): React.JSX.Element | null {
  const t = useTranslate()
  if (!line?.priceToRecheck || line.packs < 1) {
    return null
  }
  const planned = Math.round(line.subtotalCents / line.packs)
  const inCart = cart?.lines.find(({ productId }) => productId === line.supplierProductId)
  const cartPrice =
    cart?.totalTaxBasis === 'HT' && inCart?.amountCents != null && inCart.quantity > 0
      ? Math.round(inCart.amountCents / inCart.quantity)
      : null
  return (
    <dd className="w-full text-xs text-muted-foreground">
      {t('pegolotti.baskets.priceCheck.planned', 'Prepared at {{price}} excl. tax per package', {
        price: formatPegolottiAmount(planned)
      })}
      {line.priceFulfillment && (
        <>
          {' ('}
          <PegolottiPriceBasis fulfillment={line.priceFulfillment} />)
        </>
      )}
      {' · '}
      {cartPrice === null ? (
        t(
          'pegolotti.baskets.priceCheck.recheck',
          "check this price in the supplier's cart before you order"
        )
      ) : Math.abs(cartPrice - planned) > 1 ? (
        <span className="text-destructive">
          {t(
            'pegolotti.baskets.priceCheck.differs',
            'the supplier cart shows {{price}} excl. tax: recalculate before you order',
            { price: formatPegolottiAmount(cartPrice) }
          )}
        </span>
      ) : (
        t('pegolotti.baskets.priceCheck.matches', 'same price in the supplier cart')
      )}
    </dd>
  )
}
