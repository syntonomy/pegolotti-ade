import type { PegolottiOrderLine } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { catalogueProductTerms } from './catalogue-product-terms'
import { isVisibleStoreProduct, readProductRow } from './restaurant-store-records'
import { hasRestaurantCommercialProductConflict } from './restaurant-product-commercial-identity'
import { restaurantProductIdentityOfferPredicate } from './restaurant-product-identity-offer'

export function createRestaurantPurchaseProductIdentityLookup(db: Database) {
  const find = db.prepare('SELECT productId FROM restaurantPurchaseProductKeys WHERE identity = ?')
  return (keys: string[], offer: PegolottiCatalogueProduct, unit: PegolottiStoreUnit) =>
    keys
      .map((key) => {
        const productId = find.get(key)?.productId
        return typeof productId === 'string' &&
          (!key.startsWith('["gtin",') ||
            !hasRestaurantCommercialProductConflict(db, productId, offer, unit))
          ? productId
          : undefined
      })
      .find((id) => id !== undefined)
}

export type RestaurantPurchaseProductCandidate = {
  productId: string
  name: string
  unit: PegolottiStoreUnit
}

export function readRestaurantPurchaseProductCandidates(
  db: Database,
  {
    line,
    offer,
    unit
  }: {
    line: Pick<PegolottiOrderLine, 'name'>
    offer: PegolottiCatalogueProduct | null
    unit: PegolottiStoreUnit | null
  }
): RestaurantPurchaseProductCandidate[] {
  const requested = new Set(catalogueProductTerms(`${line.name} ${offer?.name ?? ''}`))
  if (!requested.size) {
    return []
  }
  const products = db
    .prepare(`
    SELECT product.id, product.name, product.unit, product.createdAt, product.searchName, product.mergedInto,
      (SELECT group_concat(previous.name, ' ') FROM restaurantProducts previous
       WHERE previous.mergedInto = product.id) AS previousNames,
      (SELECT group_concat(json_extract(link.offerWhenLinked, '$.name'), ' ')
       FROM restaurantProductOffers link WHERE link.productId = product.id
         AND json_valid(link.offerWhenLinked)
         AND ${restaurantProductIdentityOfferPredicate}) AS referenceNames
    FROM restaurantProducts product WHERE product.mergedInto IS NULL
      AND (? IS NULL OR product.unit = ?)
    ORDER BY product.createdAt, product.id
  `)
    .all(unit, unit)
    .filter(isVisibleStoreProduct)
    .map((row) => {
      const product = readProductRow(row)
      return {
        productId: product.id,
        name: product.name,
        unit: product.unit,
        terms: new Set(
          catalogueProductTerms(
            [product.name, row.previousNames, row.referenceNames]
              .filter((name): name is string => typeof name === 'string')
              .join(' ')
          )
        )
      }
    })
    .filter(
      (product) =>
        !offer ||
        !hasRestaurantCommercialProductConflict(db, product.productId, offer, product.unit, true)
    )
  const frequency = new Map<string, number>()
  for (const product of products) {
    for (const term of product.terms) {
      frequency.set(term, (frequency.get(term) ?? 0) + 1)
    }
  }
  return products
    .flatMap(({ terms, ...candidate }) => {
      const shared = [...requested].filter((term) => terms.has(term))
      const distinctive = shared.some(
        (term) =>
          term.length >= 5 && (frequency.get(term) ?? 0) <= Math.max(3, products.length / 10)
      )
      return shared.length >= 2 || distinctive
        ? [
            {
              ...candidate,
              score: shared.reduce((sum, term) => sum + 1 / (frequency.get(term) ?? 1), 0)
            }
          ]
        : []
    })
    .toSorted(
      (left, right) => right.score - left.score || left.productId.localeCompare(right.productId)
    )
    .slice(0, 20)
    .map(({ score: _score, ...candidate }) => candidate)
}
