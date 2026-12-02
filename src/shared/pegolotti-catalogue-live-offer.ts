import type { PegolottiLiveSupplierId } from './pegolotti'
import type { PegolottiSupplierStockEvidence } from './pegolotti-catalogue'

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
