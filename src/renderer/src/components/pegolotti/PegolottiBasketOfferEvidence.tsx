import { ArrowRight } from 'lucide-react'
import { requestPegolottiNavigation } from '@/app-shell/pegolotti-navigation-intent'
import { Button } from '@/components/ui/button'
import type {
  PegolottiBasketEngine,
  PegolottiBasketReferenceEvidence
} from '../../../../shared/pegolotti-basket'
import { formatPegolottiAmount, formatPegolottiDate } from './pegolotti-format'
import { restaurantUnitLabels } from './PegolottiStoreSelect'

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
  return (
    <>
      {engine?.referenceScope?.length ? (
        <div className="rounded-lg border border-border bg-background p-3">
          <p className="font-semibold">Références imposées dans ce calcul</p>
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
                  Réf. {row.reference ?? row.supplierProductId}
                  {row.variant ? ` · ${row.variant}` : ''}
                  {row.defaultReference ? ' · Référence par défaut' : ''}
                </p>
                {row.usageComment && (
                  <p className="mt-1 text-muted-foreground">{row.usageComment}</p>
                )}
                {row.reason && <p className="mt-1">{row.reason}</p>}
                {row.datedDeliveryPrice && (
                  <p className="text-muted-foreground">
                    Tarif vérifié pour la livraison du{' '}
                    {formatPegolottiDate(row.datedDeliveryPrice.date)} ·{' '}
                    {row.datedDeliveryPrice.establishment}
                  </p>
                )}
                {row.quote && (
                  <p className="mt-1 text-muted-foreground">
                    {formatPegolottiAmount(row.quote.amountCents)} {row.quote.taxBasis} pour{' '}
                    {row.quote.packQuantity.toLocaleString('fr-FR')}{' '}
                    {restaurantUnitLabels[row.quote.unit]} par colis
                  </p>
                )}
                {(showCatalogueLinks || (row.selection && onChooseReference)) && (
                  <div className="mt-2 flex flex-wrap gap-2">
                    {showCatalogueLinks && (
                      <Button
                        type="button"
                        size="xs"
                        variant="outline"
                        aria-label={`Vérifier la fiche ${row.supplierName} · ${row.offerName}`}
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
                        Vérifier la fiche <ArrowRight aria-hidden="true" />
                      </Button>
                    )}
                    {row.selection && onChooseReference && (
                      <Button
                        type="button"
                        size="xs"
                        aria-label={`Choisir la référence ${row.supplierName} · ${row.offerName}`}
                        onClick={() => row.selection && onChooseReference(row.selection)}
                      >
                        Choisir cette référence
                      </Button>
                    )}
                  </div>
                )}
              </li>
            ))}
          </ul>
          {onChooseReference && references.some(({ selection }) => selection) && (
            <p className="mt-1 text-muted-foreground">
              Le choix limite le calcul de cet article à cette référence. Vérifie la quantité et
              enregistre la préparation pour confirmer ton choix.
            </p>
          )}
        </section>
      ))}
    </>
  )
}
