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
import { SupplierCartRefusedError } from './supplier-cart-refusal'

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
    products: Pick<SupplierCatalogueProducts, 'product'> &
      Partial<Pick<SupplierCatalogueProducts, 'recordQuantityObservation'>>
    adapter: (id: PegolottiLiveSupplierId) => SupplierAdapter
    account: (supplier: SupplierAdapter) => Promise<string>
    // Asks the portal again, where account may answer from this operation's earlier check.
    confirmAccount?: (supplier: SupplierAdapter) => Promise<string>
    // The cart this operation has just read; the adapter reads it again before it writes.
    before?: PegolottiSupplierCart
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
  const before =
    source.before ??
    (await withSupplierCartFailure(supplierId, source.report, () => cart.read(account), current))
  await assertSupplierCartChangeQuantity(before, change, readProduct)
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
  const authorizeWrite = async () => {
    current()
    if (source.confirmAccount && (await source.confirmAccount(supplier)) !== account) {
      throw new Error('Le compte fournisseur a changé. Relis le panier.')
    }
    if (!authorization) {
      return
    }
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
  }
  const productId =
    'productId' in change
      ? change.productId
      : before.lines.find(({ id }) => id === change.lineId)?.productId
  const recordRefusal = (refusal: string | null) =>
    productId
      ? Promise.resolve()
          .then(() =>
            source.products.recordQuantityObservation?.(supplierId, productId, { refusal })
          )
          .catch(() => false)
      : undefined
  const changed = await withSupplierCartFailure(
    supplierId,
    source.report,
    () => cart.change(account, change, product ?? undefined, expected, authorizeWrite),
    current
  ).catch(async (error: unknown) => {
    if (error instanceof SupplierCartRefusedError) {
      await recordRefusal(error.portalMessage)
    }
    throw error
  })
  // The portal accepted this product, so an earlier refusal no longer describes it.
  await recordRefusal(null)
  source.report?.({ code: 'cart-changed', operation: 'cart', supplierId })
  return changed
}
