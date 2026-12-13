import { Button } from '@/components/ui/button'
import type { PegolottiBasketDraftRequest } from '../../../../shared/pegolotti-basket-draft-edit'
import { restaurantUnitLabels } from './PegolottiStoreSelect'
import { useTranslate } from '@/i18n/use-translate'

/** Why the draft on screen differs from the saved one or from an assistant's proposal. */
export function PegolottiBasketDraftNotices({
  remoteChange,
  dirty,
  proposal,
  draftChange,
  onReload
}: {
  remoteChange: boolean
  dirty: boolean
  proposal: 'review' | 'obsolete' | undefined
  draftChange: Exclude<PegolottiBasketDraftRequest, { kind: 'basket-draft-open' }> | undefined
  onReload: () => void
}): React.JSX.Element {
  const t = useTranslate()
  return (
    <>
      {remoteChange && (
        <div className="flex flex-wrap items-center gap-2 rounded-md border border-border bg-card px-4 py-2 text-sm">
          <p role="status">
            {t('pegolotti.baskets.9d4677d375ec', 'Saved quantities changed elsewhere.')}
          </p>
          <Button type="button" variant="outline" size="sm" onClick={onReload}>
            {dirty
              ? t('pegolotti.baskets.afec844a327d', 'Use saved quantities')
              : t('pegolotti.baskets.33e2807c7987', 'Review draft')}
          </Button>
        </div>
      )}
      {proposal && draftChange && (
        <p role="status" className="border-b border-border px-5 py-3 text-sm">
          {proposal === 'obsolete'
            ? t(
                'pegolotti.baskets.1858447d6134',
                'This proposal no longer matches the draft. Here is the current order preparation.'
              )
            : draftChange.kind === 'basket-draft-reference'
              ? draftChange.dispatchRevision
                ? t(
                    'pegolotti.baskets.b9c4d034050a',
                    "Check the quantity and limit, then save to limit this item's calculation to this reference."
                  )
                : t(
                    'pegolotti.baskets.713913f97c69',
                    'Check the quantity and limit before saving the selected reference.'
                  )
              : t(
                  'pegolotti.baskets.223a3df2063e',
                  '{{value0}} · {{value1}} → {{value2}} {{value3}}. Check the quantity and limit before saving.',
                  {
                    value0: draftChange.productName,
                    value1: draftChange.previousQuantity.toLocaleString('fr-FR'),
                    value2: draftChange.quantity.toLocaleString('fr-FR'),
                    value3: restaurantUnitLabels[draftChange.unit]
                  }
                )}
        </p>
      )}
    </>
  )
}
