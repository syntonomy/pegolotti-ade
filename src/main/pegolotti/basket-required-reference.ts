import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketInput, PegolottiBasketNeed } from '../../shared/pegolotti-basket'
import type { PegolottiBasketRequiredReference } from '../../shared/pegolotti-basket-draft-edit'
import type { PegolottiStoreOfferLink } from '../../shared/pegolotti-restaurant-store'
import { confirmedStorePackQuantity } from '../../shared/pegolotti-store-offer-packaging'
import type { RestaurantStore } from './restaurant-store'

export function sameBasketReference(
  left: PegolottiBasketRequiredReference | undefined,
  right: PegolottiBasketRequiredReference | undefined
): boolean {
  return JSON.stringify(left) === JSON.stringify(right)
}

export function matchesBasketPackQuantity(
  preferred: PegolottiBasketNeed['packQuantity'],
  actual: number | null
): boolean {
  return preferred === undefined || (actual !== null && Math.abs(actual - preferred) < 1e-9)
}

export function pegolottiBasketSuppliers(
  draft: PegolottiBasketInput,
  store: Pick<RestaurantStore, 'product'>
): PegolottiLiveSupplierId[] {
  const suppliers = draft.needs.flatMap((need) =>
    eligibleBasketLinks(need, store.product(need.productId)?.offers ?? []).map(
      ({ supplierId }) => supplierId
    )
  )
  return [...new Set(suppliers)]
}

export function eligibleBasketLinks(
  need: Pick<PegolottiBasketNeed, 'acceptAlternatives' | 'requiredReference' | 'packQuantity'>,
  links: readonly PegolottiStoreOfferLink[]
): PegolottiStoreOfferLink[] {
  const wanted = need.requiredReference
  return links.filter((link) => {
    if (
      link.endedAt !== null ||
      !matchesBasketPackQuantity(need.packQuantity, link.quantityPerPack)
    ) {
      return false
    }
    if (!wanted) {
      return link.kind === 'exact' || need.acceptAlternatives === true
    }
    return (
      link.id === wanted.linkId &&
      link.kind === 'exact' &&
      link.supplierId === wanted.supplierId &&
      link.supplierProductId === wanted.supplierProductId &&
      Boolean(
        link.offer &&
        (link.offer.variant ?? null) === wanted.variant &&
        confirmedStorePackQuantity(link, link.offer) === wanted.quantityPerPack
      )
    )
  })
}
