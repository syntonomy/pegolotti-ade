import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { isPegolottiCatalogueQuantityValid } from '../../shared/pegolotti-cart-schema'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import {
  connectorLiveCartThresholds,
  nextConnectorLiveCartQuantity
} from './connector-live-cart-threshold'
import {
  ConnectorLiveReadBudgetExceeded,
  createConnectorLiveReadBudget
} from './connector-live-read-budget'
import {
  ConnectorLiveCartProbeError,
  connectorLiveCartCatalogueSelectionError,
  summarizeConnectorLiveCartCatalogue
} from './connector-live-cart-probe-error'

export type VerifiedConnectorLiveCatalogue = Readonly<{
  profileId: string
  manifest: ConnectorDeliveryManifest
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
    const line = lines[0]
    const quantity = line?.quantity ?? nextConnectorLiveCartQuantity(candidate)
    return (
      candidate.amountCents != null &&
      candidate.taxBasis != null &&
      candidate.availability !== 'unavailable' &&
      lines.length <= 1 &&
      quantity !== undefined &&
      isPegolottiCatalogueQuantityValid(quantity, candidate) &&
      (!line || isPegolottiCatalogueQuantityValid(quantity, line)) &&
      nextConnectorLiveCartQuantity(candidate, line, quantity) !== undefined
    )
  })
  const established = candidates.filter((candidate) => {
    const line = baseline.lines.find((entry) => entry.productId === candidate.id)
    return [candidate, line].some(
      (rules) => rules?.minQuantity != null || rules?.quantityStep != null
    )
  })
  const preferred = established.length ? established : candidates
  return {
    product:
      candidates.find(
        (candidate) => connectorLiveCartThresholds(baseline, candidate).checks.length
      ) ??
      preferred.find((candidate) =>
        baseline.lines.some((line) => line.productId === candidate.id)
      ) ??
      preferred[0],
    established: established.length > 0,
    summary: summarizeConnectorLiveCartCatalogue(products, candidates.length)
  }
}

export async function readConnectorLiveCartProduct(
  manifest: ConnectorDeliveryManifest,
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
  const budget = createConnectorLiveReadBudget(manifest, Date.now())
  const cursors = new Set<string>()
  const products = new Map<string, SupplierCatalogueProduct>()
  do {
    if (Date.now() >= budget.deadline()) {
      throw new ConnectorLiveReadBudgetExceeded()
    }
    await verify()
    const page = await adapter.catalogue!(accountKey, cursor)
    if (Date.now() >= budget.deadline()) {
      throw new ConnectorLiveReadBudgetExceeded()
    }
    budget.pageRead()
    for (const product of page.products) {
      products.set(product.id, product)
    }
    const selected = selectConnectorLiveCartProduct([...products.values()], baseline)
    cursor = page.nextCursor
    if (page.incomplete || (cursor && (cursors.has(cursor) || cursors.size >= 200))) {
      throw new ConnectorLiveCartProbeError('catalogue-traversal-incomplete', selected.summary)
    }
    if (selected.product && (selected.established || cursor === null)) {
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
