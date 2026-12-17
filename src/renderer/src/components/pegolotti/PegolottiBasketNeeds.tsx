import type { ComponentProps } from 'react'
import { useTranslate } from '@/i18n/use-translate'
import type { PegolottiBasketResult } from '../../../../shared/pegolotti-basket'
import type { PegolottiBasketReferenceSelection } from '../../../../shared/pegolotti-basket-draft-edit'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import { PegolottiBasketNeedPicker } from './PegolottiBasketNeedPicker'
import { PegolottiBasketNeedRow, type BasketNeedDraft } from './PegolottiBasketNeedRow'
import { PegolottiBasketIssueList, basketIssuesForProduct } from './PegolottiBasketIssues'
import { PegolottiBasketHabitualNeeds } from './PegolottiBasketHabitualNeeds'
import { PEGOLOTTI_BASKET_MAX_NEEDS } from '../../../../shared/pegolotti-basket-draft-edit'

export function PegolottiBasketNeeds({
  needs,
  products,
  result,
  profileId,
  disabled,
  referenceSelection,
  listProducts,
  onSelect,
  onUpdate,
  onRemove,
  onFixed
}: {
  needs: readonly BasketNeedDraft[]
  products: readonly PegolottiStoreProduct[]
  result: PegolottiBasketResult | null
  profileId: string
  disabled: boolean
  referenceSelection?: PegolottiBasketReferenceSelection
  listProducts: ComponentProps<typeof PegolottiBasketNeedPicker>['listProducts']
  onSelect: (product: PegolottiStoreProduct, quantity?: number) => void
  onUpdate: (productId: string, patch: Partial<BasketNeedDraft>) => void
  onRemove: (productId: string) => void
  onFixed?: (productId: string, supplierProductId: string) => void
}) {
  const t = useTranslate()
  return (
    <fieldset disabled={disabled} className="min-w-0 rounded-xl border border-border bg-card">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border px-4 py-3">
        <h2 className="text-base font-semibold">
          {t('pegolotti.baskets.ee165f6fc9e0', 'Items to order')}
        </h2>
        <PegolottiBasketNeedPicker
          key={String(disabled)}
          needs={needs}
          listProducts={listProducts}
          disabled={disabled || Boolean(referenceSelection)}
          onSelect={onSelect}
        />
      </div>
      {!referenceSelection && (
        <PegolottiBasketHabitualNeeds
          profileId={profileId}
          draftProductIds={new Set(needs.map(({ productId }) => productId))}
          capacity={PEGOLOTTI_BASKET_MAX_NEEDS - needs.length}
          onAdd={(additions) => {
            for (const { product, quantity } of additions) {
              onSelect(product, quantity)
            }
          }}
        />
      )}
      {needs.length ? (
        <ul className="divide-y divide-border">
          {needs.map((need) => (
            <PegolottiBasketNeedRow
              key={need.productId}
              product={products.find(({ id }) => id === need.productId)}
              need={need}
              issue={
                <PegolottiBasketIssueList
                  issues={basketIssuesForProduct(result, need.productId)}
                  profileId={profileId}
                  unit={products.find(({ id }) => id === need.productId)?.unit}
                  onFixed={onFixed}
                />
              }
              editingDisabled={Boolean(
                referenceSelection && referenceSelection.productId !== need.productId
              )}
              reviewingReference={Boolean(referenceSelection)}
              onUpdate={(patch) => onUpdate(need.productId, patch)}
              onRemove={() => onRemove(need.productId)}
            />
          ))}
        </ul>
      ) : (
        <p className="p-4 text-sm text-muted-foreground">
          {t('pegolotti.baskets.1332e3fd0714', 'Select items in your store.')}
        </p>
      )}
    </fieldset>
  )
}
