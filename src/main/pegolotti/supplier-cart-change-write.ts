import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCartChange, PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import type { SupplierAdapter } from './supplier-adapter'
import type { SupplierCatalogueProducts } from './supplier-catalogue-cart'
import type { PegolottiLogReporter } from './pegolotti-logs'
import {
  assertSupplierCartAdapter,
  projectSupplierCartRead,
  readSupplierCartEvidence,
  supplierCartAccountProof,
  type SupplierCartAuthorization,
  type SupplierCartEvidence
} from './supplier-cart-intents'
import {
  assertSupplierCartChangeQuantity,
  readSupplierCartChangeProduct
} from './supplier-cart-quantity'
import {
  pegolottiCartProductIdentity,
  type PegolottiCartExpectation
} from './supplier-cart-expectation'
import { withSupplierCartFailure } from './supplier-cart-failure'

export async function readSupplierCartChangeEvidence(
  profileId: string,
  before: SupplierCartEvidence,
  result: PegolottiSupplierCart,
  source: {
    adapter: (id: PegolottiLiveSupplierId) => SupplierAdapter
    account: (supplier: SupplierAdapter) => Promise<string>
    report?: PegolottiLogReporter
  }
): Promise<SupplierCartEvidence> {
  const { supplierId } = result
  const after = await readSupplierCartEvidence(
    supplierId,
    source.adapter,
    async (supplier) => {
      const account = await source.account(supplier)
      if (
        supplierCartAccountProof(supplierId, account, before.contextKey) !== before.accountProof
      ) {
        throw new Error('Le compte fournisseur a changé. Relis le panier.')
      }
      return account
    },
    undefined,
    source.report
  )
  const confirmed = projectSupplierCartRead(profileId, after)
  const expected = projectSupplierCartRead(profileId, { ...after, cart: result })
  if (confirmed.proof.contentFingerprint !== expected.proof.contentFingerprint) {
    throw new Error('Le panier fournisseur a changé après la modification. Relis le panier.')
  }
  return after
}

export async function writeSupplierCartChange(
  supplierId: PegolottiLiveSupplierId,
  change: PegolottiCartChange,
  source: {
    products: Pick<SupplierCatalogueProducts, 'product'>
    adapter: (id: PegolottiLiveSupplierId) => SupplierAdapter
    account: (supplier: SupplierAdapter) => Promise<string>
    report?: PegolottiLogReporter
  },
  expected?: PegolottiCartExpectation,
  beforeWrite?: () => void | Promise<void>,
  authorization?: SupplierCartAuthorization
) {
  const supplier = source.adapter(supplierId)
  const readProduct = source.products.product.bind(source.products, supplierId)
  const cart = supplier.cart
  if (!cart || (change.kind === 'set-variant' && !cart.canChangeVariant)) {
    throw new Error('Cette action panier est indisponible pour ce fournisseur.')
  }
  const product = await readSupplierCartChangeProduct(change, readProduct)
  const account = await source.account(supplier)
  const current = () => assertSupplierCartAdapter(source.adapter(supplierId) === supplier)
  current()
  await assertSupplierCartChangeQuantity(
    await withSupplierCartFailure(supplierId, source.report, () => cart.read(account), current),
    change,
    readProduct
  )
  current()
  if (authorization) {
    assertSupplierCartAdapter(supplier.cart === authorization.adapter)
    if (
      supplierCartAccountProof(supplierId, account, expected?.contextKey ?? null) !==
      authorization.accountProof
    ) {
      throw new Error('Le compte fournisseur a changé. Relis le panier.')
    }
    if (pegolottiCartProductIdentity(product) !== authorization.productIdentity) {
      throw new Error('La référence ou le conditionnement a changé. Relis le catalogue.')
    }
  }
  if (!authorization) {
    await beforeWrite?.()
  }
  const authorizeWrite =
    authorization &&
    (async () => {
      current()
      const latest =
        'productId' in change ? await source.products.product(supplierId, change.productId) : null
      if (
        latest?.availability === 'unavailable' ||
        pegolottiCartProductIdentity(latest) !== authorization.productIdentity
      ) {
        throw new Error('La référence ou le conditionnement a changé. Relis le catalogue.')
      }
      await beforeWrite?.()
    })
  const changed = await withSupplierCartFailure(
    supplierId,
    source.report,
    () => cart.change(account, change, product ?? undefined, expected, authorizeWrite),
    current
  )
  source.report?.({ code: 'cart-changed', operation: 'cart', supplierId })
  return changed
}
