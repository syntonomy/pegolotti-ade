import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import {
  isPegolottiCatalogueQuantityValid,
  PEGOLOTTI_CART_MAX_QUANTITY
} from '../../shared/pegolotti-cart-schema'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import { connectorLiveCartThresholds } from './connector-live-cart-threshold'
import {
  ConnectorLiveReadBudgetExceeded,
  connectorLiveReadDeadline
} from './connector-live-read-budget'
import {
  ConnectorLiveCartProbeError,
  connectorLiveCartCatalogueSelectionError,
  summarizeConnectorLiveCartCatalogue
} from './connector-live-cart-probe-error'

export type VerifiedConnectorLiveCatalogue = Readonly<{
  profileId: string
  manifest: PegolottiConnectorManifest
  accountKey: string
  products: readonly SupplierCatalogueProduct[]
  assertCurrent: () => void
}>

function selectConnectorLiveCartProduct(
  products: readonly SupplierCatalogueProduct[],
  baseline: PegolottiSupplierCart
) {
  const candidates = products.filter((candidate) => {
    const lines = baseline.lines.filter((line) => line.productId === candidate.id)
    const quantity = lines[0]?.quantity ?? 0
    return (
      candidate.amountCents != null &&
      candidate.taxBasis != null &&
      candidate.availability !== 'unavailable' &&
      lines.length <= 1 &&
      Number.isSafeInteger(candidate.minQuantity) &&
      Number.isSafeInteger(candidate.quantityStep) &&
      (candidate.minQuantity ?? 0) > 0 &&
      (candidate.quantityStep ?? 0) > 0 &&
      (!quantity || isPegolottiCatalogueQuantityValid(quantity, candidate)) &&
      quantity + (candidate.minQuantity ?? 0) + (candidate.quantityStep ?? 0) <=
        PEGOLOTTI_CART_MAX_QUANTITY
    )
  })
  return {
    product:
      candidates.find(
        (candidate) => connectorLiveCartThresholds(baseline, candidate).checks.length
      ) ??
      candidates.find((candidate) =>
        baseline.lines.some((line) => line.productId === candidate.id)
      ) ??
      candidates[0],
    summary: summarizeConnectorLiveCartCatalogue(products, candidates.length)
  }
}

export async function readConnectorLiveCartProduct(
  manifest: PegolottiConnectorManifest,
  adapter: SupplierAdapter,
  accountKey: string,
  baseline: PegolottiSupplierCart,
  verify: () => Promise<void>,
  verifiedCatalogue?: VerifiedConnectorLiveCatalogue
): Promise<SupplierCatalogueProduct> {
  if (verifiedCatalogue) {
    verifiedCatalogue.assertCurrent()
    const selected = selectConnectorLiveCartProduct(verifiedCatalogue.products, baseline)
    verifiedCatalogue.assertCurrent()
    if (!selected.product) {
      throw connectorLiveCartCatalogueSelectionError(selected.summary)
    }
    return selected.product
  }
  let cursor: string | null = null
  const deadline = connectorLiveReadDeadline(manifest, Date.now())
  const cursors = new Set<string>()
  const products = new Map<string, SupplierCatalogueProduct>()
  do {
    if (Date.now() >= deadline) {
      throw new ConnectorLiveReadBudgetExceeded()
    }
    await verify()
    const page = await adapter.catalogue!(accountKey, cursor)
    if (Date.now() >= deadline) {
      throw new ConnectorLiveReadBudgetExceeded()
    }
    for (const product of page.products) {
      products.set(product.id, product)
    }
    const selected = selectConnectorLiveCartProduct([...products.values()], baseline)
    cursor = page.nextCursor
    if (page.incomplete || (cursor && (cursors.has(cursor) || cursors.size >= 200))) {
      throw new ConnectorLiveCartProbeError('catalogue-traversal-incomplete', selected.summary)
    }
    if (selected.product) {
      return selected.product
    }
    if (cursor) {
      cursors.add(cursor)
    }
    if (cursor === null) {
      throw connectorLiveCartCatalogueSelectionError(selected.summary)
    }
  } while (cursor !== null)
  throw new ConnectorLiveCartProbeError('catalogue-traversal-incomplete')
}
