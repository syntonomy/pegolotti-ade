import type { PegolottiBasketInput } from '../../shared/pegolotti-basket'
import type { PegolottiBasketDraftSave } from '../../shared/pegolotti-basket-draft-edit'
import { checkedBasketNeed, PegolottiBasketCalculationError } from './basket-draft-validation'
import { sameBasketReference } from './basket-required-reference'
import type { PegolottiService } from './index'
import { confirmCurrentStoreReference } from './store-offer-comparisons'

export async function confirmBasketDraftReference(
  request: PegolottiBasketDraftSave,
  saved: PegolottiBasketInput,
  { restaurantStore, commerce }: PegolottiService,
  isCurrent: () => boolean
): Promise<PegolottiBasketInput> {
  const { profileId, referenceSelection } = request
  const target = request.needs.filter(
    ({ productId }) => productId === referenceSelection?.productId
  )
  const next = target[0]
  const previous = saved.needs.find(({ productId }) => productId === next?.productId)
  if (
    !isCurrent() ||
    referenceSelection?.profileId !== profileId ||
    !next ||
    target.length !== 1 ||
    (referenceSelection.dispatchRevision !== undefined &&
      (referenceSelection.dispatchRevision !== request.expectedRevision || !previous)) ||
    !sameBasketReference(next.requiredReference, referenceSelection.reference)
  ) {
    throw new PegolottiBasketCalculationError(
      'Choisis de nouveau la référence depuis la comparaison.'
    )
  }
  const packQuantity = next.packQuantity ?? previous?.packQuantity
  await checkedBasketNeed({ ...next, packQuantity }, restaurantStore)
  const requiredReference = await confirmCurrentStoreReference(
    referenceSelection,
    next,
    restaurantStore,
    commerce,
    isCurrent
  )
  const need = {
    ...previous,
    productId: next.productId,
    quantity: next.quantity,
    maximumQuantity: next.maximumQuantity,
    requiredReference,
    packQuantity
  }
  return {
    ...saved,
    needs: previous
      ? saved.needs.map((row) => (row.productId === need.productId ? need : row))
      : [...saved.needs, need]
  }
}
