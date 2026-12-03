import { ArrowRight } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import type {
  PegolottiBasketEngine,
  PegolottiBasketReferenceEvidence
} from '../../../../shared/pegolotti-basket'
import { formatPegolottiAmount, formatPegolottiDate } from './pegolotti-format'
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import { useTranslate } from '@/i18n/use-translate'

type ReferenceSelection = NonNullable<PegolottiBasketReferenceEvidence['selection']>

export function PegolottiBasketOfferEvidence({
  engine,
  onChooseReference,
  onCatalogueOpened,
  showCatalogueLinks = true
}: {
  engine?: PegolottiBasketEngine
  onChooseReference?: (selection: ReferenceSelection) => void
  onCatalogueOpened?: () => void
  showCatalogueLinks?: boolean
}) {
  const t = useTranslate()
  return (
    <>
      {engine?.referenceScope?.length ? (
        <div className="rounded-lg border border-border bg-background p-3">
          <p className="font-semibold">
            {t('pegolotti.baskets.b20061eeb894', 'Required references in this calculation')}
          </p>
          <ul className="mt-1 list-disc space-y-1 pl-4 text-muted-foreground">
            {engine.referenceScope.map(({ productId, productName, supplierName, reference }) => (
              <li key={productId} className="wrap-anywhere">
                {productName} · {supplierName} · {reference.offerName}
                {reference.variant ? ` · ${reference.variant}` : ''}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {engine?.offerEvidence?.map(({ productId, productName, references }) => (
        <section key={productId} className="rounded-lg border border-border bg-background p-3">
          <h4 className="font-semibold wrap-anywhere">{productName}</h4>
          <ul className="mt-1 divide-y divide-border">
            {references.map((row) => (
              <li key={JSON.stringify([row.supplierId, row.supplierProductId])} className="py-2">
                <p className="font-medium wrap-anywhere">
                  {row.supplierName} · {row.offerName}
                </p>
                <p className="text-muted-foreground wrap-anywhere">
                  {t('pegolotti.baskets.a0ae872dfa50', 'Ref.')}{' '}
                  {row.reference ?? row.supplierProductId}
                  {row.variant ? ` · ${row.variant}` : ''}
                  {row.defaultReference
                    ? t('pegolotti.baskets.cd09b326245b', ' · Default reference')
                    : ''}
                </p>
                {row.usageComment && (
                  <p className="mt-1 text-muted-foreground">{row.usageComment}</p>
                )}
                {row.reason && <p className="mt-1">{row.reason}</p>}
                {row.datedDeliveryPrice && (
                  <p className="text-muted-foreground">
                    {t('pegolotti.baskets.5628cd93caa9', 'Verified price for delivery on')}{' '}
                    {formatPegolottiDate(row.datedDeliveryPrice.date)} ·{' '}
                    {row.datedDeliveryPrice.establishment}
                  </p>
                )}
                {row.quote && (
                  <p className="mt-1 text-muted-foreground">
                    {formatPegolottiAmount(row.quote.amountCents)} {row.quote.taxBasis}{' '}
                    {t('pegolotti.baskets.0c19081feaac', 'for')}{' '}
                    {row.quote.packQuantity.toLocaleString('fr-FR')}{' '}
                    {restaurantUnitLabels[row.quote.unit]}{' '}
                    {t('pegolotti.baskets.4dbba1988e73', 'per package')}
                  </p>
                )}
                {(showCatalogueLinks || (row.selection && onChooseReference)) && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {showCatalogueLinks && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        aria-label={t(
                          'pegolotti.baskets.f77e1ea3d035',
                          'Verify sheet {{value0}} · {{value1}}',
                          { value0: row.supplierName, value1: row.offerName }
                        )}
                        onClick={() => {
                          if (
                            requestPegolottiNavigation({
                              destination: 'catalogue',
                              supplierId: row.supplierId,
                              productId: row.supplierProductId
                            })
                          ) {
                            onCatalogueOpened?.()
                          }
                        }}
                      >
                        {t('pegolotti.baskets.fa169f67ad4f', 'Verify sheet')}{' '}
                        <ArrowRight aria-hidden="true" />
                      </Button>
                    )}
                    {row.selection && onChooseReference && (
                      <Button
                        type="button"
                        size="xs"
                        aria-label={t(
                          'pegolotti.baskets.e4ae2ebe4521',
                          'Choose reference {{value0}} · {{value1}}',
                          { value0: row.supplierName, value1: row.offerName }
                        )}
                        onClick={() => row.selection && onChooseReference(row.selection)}
                      >
                        {t('pegolotti.baskets.f33afb27ddcb', 'Choose this reference')}
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {onChooseReference && references.some(({ selection }) => selection) && (
            <p className="mt-1 text-muted-foreground">
              {t(
                'pegolotti.baskets.2242402e5e06',
                'This choice limits the calculation for this item to this reference. Check the quantity and save order preparation to confirm your choice.'
              )}
            </p>
          )}
        </section>
      ))}
    </>
  )
}
