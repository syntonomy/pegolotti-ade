import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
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
  const { origin } = manifest
  return {
    ...(manifest.prestashopCart ? withPrestaShopCartProductId(product) : product),
    ...(product.stockEvidence && {
      availability: resolveSupplierStockEvidence(
        product.stockEvidence,
        listedSupplierAvailability(product),
        null
      ).availability
    }),
    sourceUrl: declarativeSupplierProductUrl(origin, product.sourceUrl),
    imageUrl: declarativeSupplierProductUrl(origin, product.imageUrl),
    ...(product.prices && { prices: declarativeSupplierPrices(origin, product.prices) }),
    ...(manifest.promotions?.mode === 'catalogue' &&
      product.promotion === 'active' && {
        promotionEvidence: {
          kind: 'supplier-listing',
          label: 'Promotion signalée dans le catalogue'
        }
      })
  }
}
