import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiCataloguePage,
  PegolottiCataloguePriceLink,
  PegolottiCatalogueProductScope,
  PegolottiCatalogueQuery,
  PegolottiCatalogueRelation,
  PegolottiPromotionPeriod,
  PegolottiStockObservation,
  PegolottiSupplierCheckoutInput,
  PegolottiSupplierCheckoutResult,
  PegolottiSupplierOrderPortalInput,
  PegolottiSupplierOrderPortalResult
} from '../../shared/pegolotti-catalogue'
import type { PegolottiCatalogueGraph } from '../../shared/pegolotti-catalogue-graph'
import type {
  PegolottiCatalogueLiveOffer,
  PegolottiCatalogueLiveOfferRequest
} from '../../shared/pegolotti-catalogue-live-offer'

export type PegolottiCatalogueApi = {
  openSupplierCheckout(
    input: PegolottiSupplierCheckoutInput
  ): Promise<PegolottiSupplierCheckoutResult>
  openSupplierOrderPortal(
    input: PegolottiSupplierOrderPortalInput
  ): Promise<PegolottiSupplierOrderPortalResult>
  catalogueProducts(
    supplierId: PegolottiLiveSupplierId,
    params: PegolottiCatalogueQuery
  ): Promise<PegolottiCataloguePage>
  catalogueProductImage(
    supplierId: PegolottiLiveSupplierId,
    productId: string
  ): Promise<string | null>
  cataloguePromotionPeriods(input: {
    profileId: string
    supplierId: PegolottiLiveSupplierId
    productId: string
  }): Promise<PegolottiPromotionPeriod[] | null>
  cataloguePriceLinks?(
    input: PegolottiCatalogueProductScope
  ): Promise<PegolottiCataloguePriceLink[] | null>
  catalogueStockHistory(
    input: PegolottiCatalogueProductScope
  ): Promise<PegolottiStockObservation[] | null>
  catalogueRelatedProducts?(
    input: PegolottiCatalogueProductScope
  ): Promise<PegolottiCatalogueRelation[] | null>
  catalogueGraph?(profileId: string): Promise<PegolottiCatalogueGraph | null>
  catalogueStoreTarget?(input: PegolottiCatalogueProductScope): Promise<string | null>
  checkCatalogueLiveOffer(
    input: PegolottiCatalogueLiveOfferRequest
  ): Promise<PegolottiCatalogueLiveOffer>
}
