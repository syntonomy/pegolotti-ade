import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type { SupplierDatabaseRemote } from './database-worker/supplier-storage-client'
import type { PegolottiBasketNeed } from '../../shared/pegolotti-basket'
import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'
import { matchesBasketPackQuantity, sameBasketReference } from './basket-required-reference'

export class PegolottiBasketCalculationError extends Error {}

export function basketNeedsOverMaximum(
  needs: readonly PegolottiBasketNeed[],
  lines: readonly { needId: string; quantity: number }[]
): string[] {
  const quantities = new Map<string, number>()
  for (const { needId, quantity } of lines) {
    quantities.set(needId, (quantities.get(needId) ?? 0) + quantity)
  }
  return needs
    .filter(
      ({ productId, maximumQuantity }) => (quantities.get(productId) ?? 0) > maximumQuantity + 1e-9
    )
    .map(({ productId }) => productId)
}

export function basketPackBlocker(
  { quantity, maximumQuantity, packQuantity }: PegolottiBasketNeed,
  unit: PegolottiStoreUnit,
  hasMatchingLinks: boolean
): string | null {
  if (packQuantity === undefined) {
    return null
  }
  const unitLabel = unit === 'piece' ? 'pièce(s)' : unit === 'l' ? 'L' : 'kg'
  const packLabel = `${packQuantity.toLocaleString('fr-FR')} ${unitLabel}`
  if (!hasMatchingLinks) {
    return `Aucune référence approuvée ne correspond au conditionnement de ${packLabel}. Choisis un autre format ou une quantité libre.`
  }
  const packs = Math.ceil(quantity / packQuantity - 1e-10)
  return packs * packQuantity > maximumQuantity + 1e-9
    ? `Le conditionnement de ${packLabel} dépasse le plafond accepté pour ce besoin. Ajuste le plafond ou choisis une quantité libre.`
    : null
}

export async function checkedBasketNeed(
  { productId, quantity, maximumQuantity, packQuantity, requiredReference }: PegolottiBasketNeed,
  store: Pick<RestaurantStore, 'product'>
) {
  const product = (await store.product(productId))?.product
  if (!product) {
    throw new PegolottiBasketCalculationError('Cet article est indisponible dans Mon magasin.')
  }
  if (product.id !== productId) {
    throw new PegolottiBasketCalculationError(
      'Cet article a été regroupé dans Mon magasin. Réouvre sa fiche.'
    )
  }
  if (maximumQuantity < quantity) {
    throw new PegolottiBasketCalculationError('La quantité souhaitée dépasse le plafond accepté.')
  }
  if (packQuantity !== undefined && product.unit === 'piece' && !Number.isInteger(packQuantity)) {
    throw new PegolottiBasketCalculationError(
      'Indique un nombre entier de pièces par conditionnement.'
    )
  }
  if (
    requiredReference &&
    !matchesBasketPackQuantity(packQuantity, requiredReference.quantityPerPack)
  ) {
    throw new PegolottiBasketCalculationError(
      'La référence retenue propose un autre conditionnement. Choisis une référence au format demandé.'
    )
  }
  if (
    product.unit === 'piece' &&
    (!Number.isInteger(quantity) || !Number.isInteger(maximumQuantity))
  ) {
    throw new PegolottiBasketCalculationError(
      'Indique un nombre entier pour les articles en pièces.'
    )
  }
  return product
}

export function requireExistingBasketReferences(
  next: readonly PegolottiBasketNeed[],
  previous: readonly PegolottiBasketNeed[],
  releasedReferences: readonly string[] = []
): void {
  const byProduct = new Map(previous.map((need) => [need.productId, need.requiredReference]))
  if (
    next.some(({ productId, requiredReference }) => {
      if (!requiredReference && releasedReferences.includes(productId)) {
        return false
      }
      return !sameBasketReference(requiredReference, byProduct.get(productId))
    })
  ) {
    throw new PegolottiBasketCalculationError(
      'Confirme la référence depuis la comparaison du magasin.'
    )
  }
}

type RestaurantStore = AwaitableDatabaseMethods<SupplierDatabaseRemote<'restaurantStore'>>
