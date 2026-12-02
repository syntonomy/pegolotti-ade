import type {
  PegolottiCatalogueCartQuantity,
  PegolottiSupplierCart
} from '../../shared/pegolotti-catalogue'
import { projectSupplierCartRead, type SupplierCartEvidence } from './supplier-cart-intents'
import type { SupplierCatalogueProducts } from './supplier-catalogue-products'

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

export function projectCatalogueCart(
  profileId: string,
  evidence: SupplierCartEvidence,
  products: Pick<SupplierCatalogueProducts, 'product'>,
  checkout = false
): PegolottiSupplierCart {
  const cart = projectSupplierCartRead(profileId, evidence)
  return {
    ...cart,
    ...(checkout && { checkout: true }),
    lines: cart.lines.map((line) => {
      if (!hasCatalogueCartIdentity(line)) {
        return line
      }
      const product = products.product(cart.supplierId, line.productId)
      return product
        ? { ...line, minQuantity: product.minQuantity, quantityStep: product.quantityStep }
        : line
    })
  }
}
