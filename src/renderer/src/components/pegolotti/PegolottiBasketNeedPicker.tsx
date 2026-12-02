import { PEGOLOTTI_BASKET_MAX_NEEDS } from '../../../../shared/pegolotti-basket-draft-edit'
import type { PegolottiStoreProduct } from '../../../../shared/pegolotti-restaurant-store'
import type { BasketNeedDraft } from './PegolottiBasketNeedRow'
import { PegolottiStoreArticlePicker } from './PegolottiStoreArticlePicker'

export function PegolottiBasketNeedPicker({
  needs,
  listProducts,
  disabled,
  onSelect,
  label = 'Ajouter un article'
}: {
  needs: readonly BasketNeedDraft[]
  listProducts: (query: string) => Promise<PegolottiStoreProduct[]>
  disabled: boolean
  onSelect: (product: PegolottiStoreProduct) => void
  label?: string
}): React.JSX.Element {
  return (
    <PegolottiStoreArticlePicker
      listProducts={listProducts}
      exclude={(product) => needs.some((need) => need.productId === product.id)}
      disabled={disabled || needs.length >= PEGOLOTTI_BASKET_MAX_NEEDS}
      onSelect={onSelect}
      label={label}
    />
  )
}
