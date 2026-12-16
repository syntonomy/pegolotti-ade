import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { connectorRouteOrigin } from '../../shared/pegolotti-connector-linked-site'
import type { SupplierCatalogueProduct } from './supplier-adapter'
import {
  declarativeSupplierPrices,
  declarativeSupplierProductUrl
} from './declarative-supplier-payloads'
import { withPrestaShopCartProductId } from './prestashop-cart'
import { listedSupplierAvailability, resolveSupplierStockEvidence } from './supplier-stock-evidence'

/** Confines a product read by a declarative connector to its portal and to verified evidence. */
export function declarativeCatalogueProduct(
  manifest: PegolottiDeclarativeSupplierManifest,
  product: SupplierCatalogueProduct
): SupplierCatalogueProduct {
  const origin = connectorRouteOrigin(manifest, 'catalogue')
  const accepted = [manifest.origin, ...(manifest.linkedOrigins ?? [])]
  return {
    ...(manifest.prestashopCart ? withPrestaShopCartProductId(product) : product),
    ...(product.stockEvidence && {
      availability: resolveSupplierStockEvidence(
        product.stockEvidence,
        listedSupplierAvailability(product),
        null
      ).availability
    }),
    sourceUrl: declarativeSupplierProductUrl(origin, product.sourceUrl, accepted),
    imageUrl: declarativeSupplierProductUrl(origin, product.imageUrl, accepted),
    ...(product.prices && { prices: declarativeSupplierPrices(origin, product.prices, accepted) }),
    ...(manifest.promotions?.mode === 'catalogue' &&
      product.promotion === 'active' && {
        promotionEvidence: {
          kind: 'supplier-listing',
          label: 'Promotion signalée dans le catalogue'
        }
      })
  }
}
