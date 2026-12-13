import type { PegolottiLiveSupplierId } from './pegolotti'
import type { PegolottiSupplierStockEvidence } from './pegolotti-catalogue'
import type { PegolottiCataloguePrice } from './pegolotti-catalogue-prices'
import type { PegolottiProductMeasurement } from './pegolotti-product-measurements'

export type PegolottiCatalogueLiveOfferRequest = {
  profileId: string
  supplierId: PegolottiLiveSupplierId
  productId: string
}

export type PegolottiCatalogueLiveOffer =
  | {
      status: 'verified'
      observedAt: string
      amountCents: number | null
      taxBasis: 'HT' | 'TTC' | null
      availability: 'available' | 'unavailable' | 'unknown'
      stockPacks: number | null
      stockEvidence?: PegolottiSupplierStockEvidence
      packaging: string | null
      format?: string | null
      measurements?: PegolottiProductMeasurement[]
      prices?: PegolottiCataloguePrice[]
      priceBasis?: PegolottiCataloguePrice['priceBasis']
      vatRate?: number | null
      minQuantity: number | null
      quantityStep: number | null
      fulfillment: 'delivery' | 'pickup' | null
      metroPurchaseModeUnconfirmed?: true
      deliveryOn: string | null
      validThrough: string | null
    }
  | {
      status: 'unavailable' | 'needs-login' | 'not-verified' | 'changed' | 'busy' | 'rate-limited'
    }
