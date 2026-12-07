import type { PegolottiSupplierOrderCondition } from '../../../../shared/pegolotti-supplier-order-conditions'
import { useIntlLocale, useTranslate, type Translate } from '@/i18n/use-translate'

function progress(
  condition: PegolottiSupplierOrderCondition,
  t: Translate,
  quantity: Intl.NumberFormat,
  amount: Intl.NumberFormat
): string | null {
  if (condition.kind === 'portal-blocker') {
    return null
  }
  if (condition.kind === 'minimum-amount') {
    const basis =
      condition.taxBasis === 'HT'
        ? t('pegolotti.suppliers.orderConditions.exclTax', 'excl. tax')
        : condition.taxBasis === 'TTC'
          ? t('pegolotti.suppliers.orderConditions.inclTax', 'incl. tax')
          : t('pegolotti.suppliers.orderConditions.taxBasisUnknown', 'tax basis not specified')
    const minimum = t(
      'pegolotti.suppliers.orderConditions.minimumAmount',
      'Minimum {{amount}} {{taxBasis}}',
      { amount: amount.format(condition.minimumCents / 100), taxBasis: basis }
    )
    if (condition.currentCents === null) {
      return `${minimum} · ${t('pegolotti.suppliers.orderConditions.amountUnknown', 'The applicable amount needs verification')}`
    }
    const remaining = Math.max(0, condition.minimumCents - condition.currentCents)
    return [
      minimum,
      t('pegolotti.suppliers.orderConditions.currentAmount', '{{amount}} currently', {
        amount: amount.format(condition.currentCents / 100)
      }),
      remaining
        ? t('pegolotti.suppliers.orderConditions.addAmount', '{{amount}} to add', {
            amount: amount.format(remaining / 100)
          })
        : t('pegolotti.suppliers.orderConditions.thresholdMet', 'Threshold met')
    ].join(' · ')
  }
  const minimum = t(
    'pegolotti.suppliers.orderConditions.minimumQuantity',
    'Minimum {{quantity}} {{unit}}',
    { quantity: quantity.format(condition.minimum), unit: condition.unit }
  )
  if (condition.current === null) {
    return `${minimum} · ${t('pegolotti.suppliers.orderConditions.quantityUnknown', 'The applicable quantity needs verification')}`
  }
  const remaining = Math.max(0, condition.minimum - condition.current)
  return [
    minimum,
    t('pegolotti.suppliers.orderConditions.currentQuantity', '{{quantity}} currently', {
      quantity: quantity.format(condition.current)
    }),
    remaining
      ? t('pegolotti.suppliers.orderConditions.addQuantity', '{{quantity}} to add', {
          quantity: quantity.format(remaining)
        })
      : t('pegolotti.suppliers.orderConditions.thresholdMet', 'Threshold met')
  ].join(' · ')
}

export function PegolottiSupplierOrderConditions({
  conditions
}: {
  conditions?: readonly PegolottiSupplierOrderCondition[]
}): React.JSX.Element | null {
  const t = useTranslate()
  const locale = useIntlLocale()
  const quantity = new Intl.NumberFormat(locale, { maximumFractionDigits: 6 })
  const amount = new Intl.NumberFormat(locale, { style: 'currency', currency: 'EUR' })
  if (!conditions?.length) {
    return null
  }
  return (
    <section
      aria-label={t('pegolotti.suppliers.orderConditions.regionLabel', 'Supplier order conditions')}
      className="space-y-2"
    >
      <h3 className="text-xs font-medium">
        {t('pegolotti.suppliers.orderConditions.heading', 'Order conditions')}
      </h3>
      <ul className="space-y-2 text-xs">
        {conditions.map((condition) => {
          const scope = condition.scope
          const details = [
            scope.label ??
              scope.category ??
              (scope.kind === 'cart'
                ? t('pegolotti.suppliers.orderConditions.entireCart', 'Entire cart')
                : scope.kind === 'products'
                  ? t('pegolotti.suppliers.orderConditions.selectedProducts', 'Selected products')
                  : t(
                      'pegolotti.suppliers.orderConditions.scopeUnknown',
                      'Scope needs verification'
                    )),
            scope.fulfillment === 'delivery'
              ? t('pegolotti.suppliers.orderConditions.delivery', 'Delivery')
              : scope.fulfillment === 'pickup'
                ? t('pegolotti.suppliers.orderConditions.pickup', 'Pickup')
                : null
          ]
            .filter(Boolean)
            .join(' · ')
          return (
            <li key={condition.id} className="space-y-1">
              {condition.label && <p className="font-medium">{condition.label}</p>}
              {details && <p className="text-muted-foreground">{details}</p>}
              {condition.kind !== 'portal-blocker' && (
                <p className="font-medium tabular-nums">
                  {progress(condition, t, quantity, amount)}
                </p>
              )}
              {condition.message && (
                <p className="whitespace-pre-wrap text-muted-foreground wrap-anywhere">
                  {condition.message}
                </p>
              )}
              {condition.blocksCheckout && (
                <p className="text-muted-foreground">
                  {t(
                    'pegolotti.suppliers.orderConditions.completeBeforeOrdering',
                    'Complete this before confirming the order.'
                  )}
                </p>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}
