import type { PegolottiBasketNeed } from '../../../../shared/pegolotti-basket'
import type { PegolottiBasketDraftState } from '../../../../shared/pegolotti-basket-carts'
import {
  PEGOLOTTI_BASKET_MAX_NEEDS,
  pegolottiBasketNeedSchema
} from '../../../../shared/pegolotti-basket-draft-edit'
import type { PegolottiStoreUnit } from '../../../../shared/pegolotti-restaurant-store'

export type StorePreparationQuantity = Pick<PegolottiBasketNeed, 'quantity'> & {
  packQuantity?: number
}
export type StorePreparationEdit = {
  value: string
  unit: PegolottiStoreUnit
  packQuantity?: number
  original: StorePreparationQuantity
}
export type StorePreparationEdits = ReadonlyMap<string, StorePreparationEdit>

const quantitySchema = pegolottiBasketNeedSchema.shape.quantity

export function storePreparationNeedsByProduct(draft: PegolottiBasketDraftState) {
  return new Map(draft.needs.map((need) => [need.productId, need]))
}

export function sameStorePreparationQuantity(
  a: StorePreparationQuantity | undefined,
  b: StorePreparationQuantity
): boolean {
  return (a?.quantity ?? 0) === b.quantity && a?.packQuantity === b.packQuantity
}

export function storePreparationEditQuantity(edit: StorePreparationEdit): StorePreparationQuantity {
  const quantity = Number(edit.value)
  return { quantity, packQuantity: quantity === 0 ? undefined : edit.packQuantity }
}

export function storePreparationConflicts(
  draft: PegolottiBasketDraftState,
  edits: StorePreparationEdits
): string[] {
  const known = storePreparationNeedsByProduct(draft)
  return [...edits].flatMap(([id, edit]) => {
    const need = known.get(id)
    return !sameStorePreparationQuantity(need, edit.original) &&
      !sameStorePreparationQuantity(need, storePreparationEditQuantity(edit))
      ? [id]
      : []
  })
}

export function projectStorePreparation(
  draft: PegolottiBasketDraftState | undefined,
  edits: StorePreparationEdits
) {
  const needs = new Map<string, PegolottiBasketNeed>(
    draft?.needs.map((need) => [need.productId, need])
  )
  const invalid = new Set<string>()
  for (const [productId, { value, unit, packQuantity }] of edits) {
    const quantity = Number(value)
    if (quantity === 0) {
      needs.delete(productId)
    } else if (
      !quantitySchema.safeParse(quantity).success ||
      (unit === 'piece' && !Number.isInteger(quantity))
    ) {
      invalid.add(productId)
    } else {
      const previous = needs.get(productId)
      const maximumQuantity =
        previous && previous.maximumQuantity !== previous.quantity
          ? Math.max(quantity, previous.maximumQuantity)
          : quantity
      const need = { ...previous, productId, quantity, maximumQuantity, packQuantity }
      if (packQuantity === undefined) {
        delete need.packQuantity
      }
      needs.set(productId, need)
    }
  }
  return {
    needs: [...needs.values()],
    invalid,
    tooMany: needs.size > PEGOLOTTI_BASKET_MAX_NEEDS
  }
}
