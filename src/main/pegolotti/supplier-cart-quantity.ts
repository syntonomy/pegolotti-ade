import type {
  PegolottiCartChange,
  PegolottiCatalogueProduct,
  PegolottiSupplierCart
} from '../../shared/pegolotti-catalogue'
import { isPegolottiCartQuantityValid } from '../../shared/pegolotti-cart-schema'
import { hasCatalogueCartIdentity } from './supplier-catalogue-cart'

type ReadProduct = (
  id: string
) => PegolottiCatalogueProduct | null | Promise<PegolottiCatalogueProduct | null>

export async function readSupplierCartChangeProduct(
  change: PegolottiCartChange,
  read: ReadProduct
) {
  const product = 'productId' in change ? await read(change.productId) : null
  if ('productId' in change && (!product || product.availability === 'unavailable')) {
    throw new Error('Cette référence est indisponible dans le catalogue du fournisseur.')
  }
  return product
}

export async function assertSupplierCartChangeQuantity(
  cart: PegolottiSupplierCart,
  change: PegolottiCartChange,
  readProduct: ReadProduct
): Promise<void> {
  if (change.kind === 'remove') {
    return
  }
  const line = change.kind === 'add' ? undefined : cart.lines.find(({ id }) => id === change.lineId)
  const productId = 'productId' in change ? change.productId : line?.productId
  if (!productId) {
    throw new Error('Cette ligne n’est plus dans le panier fournisseur.')
  }
  const product =
    change.kind === 'set-quantity' && line && !hasCatalogueCartIdentity(line)
      ? null
      : await readProduct(productId)
  const quantity =
    change.kind === 'set-quantity'
      ? change.quantity
      : cart.lines
          .filter((entry) => entry.productId === productId)
          .reduce((sum, entry) => sum + entry.quantity, 0) +
        (change.kind === 'add' ? change.quantity : (line?.quantity ?? 0))
  const rules = change.kind === 'set-quantity' ? [product, line] : [product]
  if (rules.some((rule) => rule && !isPegolottiCartQuantityValid(quantity, rule))) {
    throw new Error(
      'Cette quantité ne respecte pas le minimum ou le pas de commande du fournisseur.'
    )
  }
}
