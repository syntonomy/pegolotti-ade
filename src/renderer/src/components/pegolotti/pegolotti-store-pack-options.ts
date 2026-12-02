import type { PegolottiBasketNeed } from '../../../../shared/pegolotti-basket'
import { pegolottiBasketNeedSchema } from '../../../../shared/pegolotti-basket-draft-edit'
import type { PegolottiStoreProductDetails } from '../../../../shared/pegolotti-restaurant-store'
import { confirmedStorePackQuantity } from '../../../../shared/pegolotti-store-offer-packaging'

export function storePackOptions(
  details: PegolottiStoreProductDetails,
  need: PegolottiBasketNeed | undefined
) {
  const groups = new Map<number, Set<string>>()
  for (const link of details.offers) {
    const amount = confirmedStorePackQuantity(link, link.offer)
    if (
      link.kind !== 'exact' ||
      amount === null ||
      !pegolottiBasketNeedSchema.shape.packQuantity.safeParse(amount).success ||
      (details.product.unit === 'piece' && !Number.isInteger(amount)) ||
      (need?.requiredReference && Math.abs(need.requiredReference.quantityPerPack - amount) >= 1e-9)
    ) {
      continue
    }
    const suppliers = groups.get(amount) ?? new Set()
    suppliers.add(link.supplierId)
    groups.set(amount, suppliers)
  }
  return [...groups].sort(([first], [second]) => first - second)
}
