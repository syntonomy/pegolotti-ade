import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiCatalogueProduct } from '../../../../shared/pegolotti-catalogue'
import { PegolottiCataloguePrices } from './PegolottiCataloguePrices'

export function PegolottiStoreProposalComparison({
  purchased,
  proposed
}: {
  purchased: PegolottiCatalogueProduct | null
  proposed: PegolottiCatalogueProduct
}) {
  const t = useTranslate()
  const columns = [
    [t('pegolotti.proposalReview.purchased', 'Purchased'), purchased],
    [t('pegolotti.proposalReview.proposed', 'Proposed'), proposed]
  ] as const
  return (
    <div className="grid grid-cols-2 gap-3 rounded-md bg-muted/40 p-2.5">
      {columns.map(([label, offer]) => (
        <div key={label} className="min-w-0 space-y-1">
          <p className="text-xs text-muted-foreground">{label}</p>
          {offer ? (
            <>
              <p className="text-sm font-medium wrap-anywhere">{offer.name}</p>
              <p className="text-xs text-muted-foreground wrap-anywhere">
                {offer.packaging ||
                  offer.format ||
                  t('pegolotti.proposalReview.formatUnknown', 'Format to confirm')}
              </p>
              <PegolottiCataloguePrices product={offer} />
            </>
          ) : (
            <p className="text-xs text-muted-foreground">
              {t('pegolotti.proposalReview.noPurchasedReference', 'No default reference yet')}
            </p>
          )}
        </div>
      ))}
    </div>
  )
}
