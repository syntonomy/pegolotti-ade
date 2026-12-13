import type { SupplierStorageClient } from './database-worker/supplier-storage-client'
import type { AwaitableDatabaseMethods } from './database-worker/pegolotti-database-protocol'
import type {
  PegolottiCatalogueCartQuantity,
  PegolottiSupplierCart
} from '../../shared/pegolotti-catalogue'
import { projectSupplierCartRead, type SupplierCartEvidence } from './supplier-cart-intents'

type CartLine = PegolottiSupplierCart['lines'][number]

export function hasCatalogueCartIdentity(line: CartLine): boolean {
  return line.variantKey === undefined || line.variantKey === line.productId
}

export function catalogueCartLine(
  cart: PegolottiSupplierCart,
  target: PegolottiCatalogueCartQuantity
) {
  const lines = cart.lines.filter((line) =>
    target.productId === undefined ? line.id === target.lineId : line.productId === target.productId
  )
  const line = lines[0]
  if (
    lines.length > 1 ||
    (target.productId !== undefined && line && !hasCatalogueCartIdentity(line))
  ) {
    throw new Error(
      'Plusieurs lignes ou variantes correspondent à cet article. Modifie la ligne dans le panier.'
    )
  }
  return line
}

export async function projectCatalogueCart(
  profileId: string,
  evidence: SupplierCartEvidence,
  products: Pick<SupplierCatalogueProducts, 'product'> &
    Partial<Pick<SupplierCatalogueProducts, 'recordQuantityObservation'>>,
  checkout = false
): Promise<PegolottiSupplierCart> {
  const cart = projectSupplierCartRead(profileId, evidence)
  return {
    ...cart,
    ...(checkout && { checkout: true }),
    lines: await Promise.all(
      cart.lines.map(async (line) => {
        if (!hasCatalogueCartIdentity(line)) {
          return line
        }
        const product = await products.product(cart.supplierId, line.productId)
        if (
          product &&
          ((line.minQuantity != null && line.minQuantity !== product.minQuantity) ||
            (line.quantityStep != null && line.quantityStep !== product.quantityStep))
        ) {
          // The cart is the supplier's own rule for this product; an import may not have read it.
          await Promise.resolve()
            .then(() => products.recordQuantityObservation?.(cart.supplierId, line.productId, line))
            .catch(() => false)
        }
        return product
          ? {
              ...line,
              packaging: line.packaging ?? product.packaging,
              format: line.format ?? product.format,
              unit: line.unit ?? product.unit,
              minQuantity: line.minQuantity ?? product.minQuantity,
              quantityStep: line.quantityStep ?? product.quantityStep
            }
          : line
      })
    )
  }
}

export type SupplierCatalogueProducts = AwaitableDatabaseMethods<
  SupplierStorageClient['catalogueProducts']
>
