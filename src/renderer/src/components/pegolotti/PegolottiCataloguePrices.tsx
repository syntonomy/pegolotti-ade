import { useIntlLocale, useTranslate } from '@/i18n/use-translate'
import { cn } from '@/lib/class-names'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'
import { formatPegolottiAmount } from './pegolotti-format'

export function PegolottiCataloguePrices({
  product,
  detail = false
}: {
  product: Pick<
    PegolottiCatalogueProduct,
    'amountCents' | 'taxBasis' | 'prices' | 'fulfillment' | 'priceBasis' | 'vatRate'
  >
  detail?: boolean
}): React.JSX.Element {
  const t = useTranslate()
  const locale = useIntlLocale()
  const units = {
    pack: t('pegolotti.products.priceUnit.pack', 'pack'),
    unit: t('pegolotti.products.priceUnit.unit', 'unit'),
    kg: 'kg',
    l: 'l'
  }
  const priceClass = cn(
    'font-semibold whitespace-nowrap tabular-nums',
    detail ? 'text-xl' : 'text-sm'
  )
  if (
    !product.prices?.length &&
    !product.fulfillment &&
    !product.priceBasis &&
    product.vatRate == null
  ) {
    return (
      <p className={priceClass}>
        {product.amountCents == null
          ? t('pegolotti.products.priceNotPublished', 'Price not published')
          : [formatPegolottiAmount(product.amountCents), product.taxBasis]
              .filter(Boolean)
              .join(' ')}
      </p>
    )
  }
  const observed = product.prices?.length
    ? product.prices
    : [{ ...product, sourceLabel: null, unit: null }]
  const prices = new Map<string, (typeof observed)[number]>()
  for (const price of observed) {
    prices.set(JSON.stringify(price), price)
  }
  return (
    <dl className="space-y-1">
      {[...prices.values()].map((price) => {
        const unit = price.unit || (price.priceBasis && units[price.priceBasis])
        return (
          <div key={JSON.stringify(price)} className="space-y-0.5">
            <dt className="text-xs text-muted-foreground">
              {price.sourceLabel ||
                (price.fulfillment === 'delivery'
                  ? t('pegolotti.catalogue.1fbb01d4b2a4', 'Delivery')
                  : price.fulfillment === 'pickup'
                    ? t('pegolotti.catalogue.423d6a94396a', 'Withdrawal')
                    : t('pegolotti.products.3133043b96b3', 'Price'))}
            </dt>
            <dd className={priceClass}>
              {price.amountCents == null
                ? t('pegolotti.products.priceNotPublished', 'Price not published')
                : [formatPegolottiAmount(price.amountCents), price.taxBasis]
                    .filter(Boolean)
                    .join(' ')}
              {unit && <span className="font-normal"> / {unit}</span>}
            </dd>
            {price.vatRate != null && (
              <dd className="text-xs text-muted-foreground">
                {t('pegolotti.products.vatRate', 'VAT')} {price.vatRate.toLocaleString(locale)} %
              </dd>
            )}
          </div>
        )
      })}
    </dl>
  )
}
