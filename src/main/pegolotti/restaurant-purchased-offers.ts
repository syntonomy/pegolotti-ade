import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'

/** A catalogue offer linked to a store article the restaurant has bought. */
export type RestaurantPurchasedOffer = {
  key: string
  name: string
  amountCents: number | null
  minQuantity: number | null
  quantityStep: number | null
}

const finite = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null

/** The supplier's current price and order step for each product the restaurant buys there. */
export function readRestaurantPurchasedOffers(
  db: Database,
  supplierId: PegolottiLiveSupplierId
): RestaurantPurchasedOffer[] {
  return db
    .prepare(`
      SELECT offer.supplierProductId AS id, article.name AS name,
        json_extract(catalogue.document, '$.amountCents') AS amountCents,
        json_extract(catalogue.document, '$.minQuantity') AS minQuantity,
        json_extract(catalogue.document, '$.quantityStep') AS quantityStep
      FROM restaurantProductOffers AS offer
      JOIN restaurantProducts AS article ON article.id = offer.productId
      JOIN supplierCatalogueProducts AS catalogue
        ON catalogue.supplierId = offer.supplierId AND catalogue.id = offer.supplierProductId
      WHERE offer.supplierId = ? AND offer.kind = 'exact' AND offer.endedAt IS NULL
        AND article.mergedInto IS NULL AND json_valid(catalogue.document)
        AND EXISTS (SELECT 1 FROM restaurantPurchaseProductKeys AS purchase
          WHERE purchase.productId = article.id)
      ORDER BY offer.supplierProductId
    `)
    .all(supplierId)
    .map((row) => ({
      key: String(row.id),
      name: String(row.name),
      amountCents: finite(row.amountCents),
      minQuantity: finite(row.minQuantity),
      quantityStep: finite(row.quantityStep)
    }))
}
