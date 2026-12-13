import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import {
  PEGOLOTTI_STORE_UNITS,
  type PegolottiStoreUnit
} from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { readCataloguePack } from './supplier-catalogue-identity'
import { catalogueProductGtins } from './supplier-catalogue-gtins'
import { mergeRestaurantStoreProductGroup } from './restaurant-store-consolidation-write'
import {
  compatibleCommercialProductIdentities,
  knownSupplierCommercialProductConflict,
  readCatalogueCommercialBrands,
  supplierCommercialProductIdentity,
  type SupplierCommercialProductIdentity
} from './supplier-commercial-product-identity'

type CommercialProduct = {
  productId: string
  unit: PegolottiStoreUnit
  createdAt: string
  manual: boolean
  invalid: boolean
  conflicting: boolean
  identities: SupplierCommercialProductIdentity[]
}

function readCommercialProducts(
  db: Database,
  brands: ReturnType<typeof readCatalogueCommercialBrands>,
  includeInvalid = false
) {
  const rows = db
    .prepare(`
    SELECT article.id, article.unit, article.createdAt, article.nameOrigin, link.offerWhenLinked,
      COALESCE(current.document, link.offerWhenLinked) AS document
    FROM restaurantProductOffers link JOIN restaurantProducts article ON article.id = link.productId
    LEFT JOIN supplierCatalogueProducts current ON current.supplierId = link.supplierId AND current.id = link.supplierProductId
    WHERE article.mergedInto IS NULL AND link.kind = 'exact' AND link.endedAt IS NULL
      AND json_valid(link.offerWhenLinked)
    ORDER BY article.createdAt, article.id, link.id
  `)
    .all()
  const products = new Map<string, CommercialProduct>()
  for (const row of rows) {
    const unit = PEGOLOTTI_STORE_UNITS.find((unit) => unit === row.unit)
    if (!unit) {
      continue
    }
    const productId = String(row.id)
    const product = products.get(productId) ?? {
      productId,
      unit,
      createdAt: String(row.createdAt),
      manual: row.nameOrigin === 'manual',
      invalid: false,
      conflicting: false,
      identities: []
    }
    const current = supplierCommercialProductIdentity(
      readPegolottiCatalogueProduct(row.document),
      product.unit,
      brands
    )
    const historical = supplierCommercialProductIdentity(
      readPegolottiCatalogueProduct(row.offerWhenLinked),
      product.unit,
      brands
    )
    if (!current) {
      product.invalid = true
    }
    if (!current || (historical && !compatibleCommercialProductIdentities(current, historical))) {
      product.conflicting ||= Boolean(historical)
      product.identities.push(...(historical ? [historical] : []))
    }
    if (current) {
      product.identities.push(current)
    }
    products.set(productId, product)
  }
  return [...products.values()].filter(
    (product) =>
      includeInvalid ||
      (!product.invalid &&
        product.identities.length &&
        product.identities.every((first) =>
          product.identities.every((second) => compatibleCommercialProductIdentities(first, second))
        ))
  )
}

function excludesOffer(db: Database, productId: string, offer: PegolottiCatalogueProduct) {
  return Boolean(
    db
      .prepare(`
    SELECT 1 WHERE EXISTS (
      SELECT 1 FROM restaurantProductProposalCandidates candidate
      JOIN restaurantProductProposalSets proposal ON proposal.uid = candidate.uid AND proposal.revision = candidate.revision
      WHERE COALESCE((SELECT mergedInto FROM restaurantProducts WHERE id = proposal.productId), proposal.productId) = ?
        AND candidate.supplierId = ? AND candidate.supplierProductId = ?
        AND (candidate.disposition IS NOT NULL OR candidate.withdrawnAt IS NOT NULL)
    ) OR EXISTS (
      SELECT 1 FROM restaurantProductOffers link WHERE link.productId = ? AND link.supplierId = ? AND link.supplierProductId = ?
      AND ((link.kind = 'alternative' AND link.endedAt IS NULL AND link.provenance = 'manual') OR
        (link.endedAt IS NOT NULL AND NOT EXISTS (SELECT 1 FROM restaurantProductOffers active
          WHERE active.productId = link.productId AND active.supplierId = link.supplierId
            AND active.supplierProductId = link.supplierProductId AND active.endedAt IS NULL)))
    )
  `)
      .get(productId, offer.supplierId, offer.id, productId, offer.supplierId, offer.id)
  )
}

function compatibleGroup(db: Database, products: CommercialProduct[]) {
  return (
    products.filter((product) => product.manual).length <= 1 &&
    products.every((first) =>
      products.every((second) =>
        first.identities.every((a) =>
          second.identities.every(
            (b) =>
              compatibleCommercialProductIdentities(a, b) &&
              !excludesOffer(db, first.productId, b.offer)
          )
        )
      )
    )
  )
}

export function readRestaurantCommercialProductGroups(db: Database) {
  const brands = readCatalogueCommercialBrands(db)
  const byIdentity = new Map<string, CommercialProduct[]>()
  for (const product of readCommercialProducts(db, brands)) {
    const identity = product.identities[0]!.key
    const group = byIdentity.get(identity) ?? []
    group.push(product)
    byIdentity.set(identity, group)
  }
  return [...byIdentity].flatMap(([identity, products]) =>
    products.length > 1 && compatibleGroup(db, products)
      ? [
          {
            identity,
            name: products[0]!.identities[0]!.name,
            productIds: products
              .toSorted(
                (a, b) =>
                  Number(b.manual) - Number(a.manual) ||
                  a.createdAt.localeCompare(b.createdAt) ||
                  a.productId.localeCompare(b.productId)
              )
              .map(({ productId }) => productId)
          }
        ]
      : []
  )
}

export function createRestaurantCommercialProductLookup(db: Database) {
  const brands = readCatalogueCommercialBrands(db)
  return (offer: PegolottiCatalogueProduct, unit: PegolottiStoreUnit) => {
    const identity = supplierCommercialProductIdentity(offer, unit, brands)
    if (!identity) {
      return []
    }
    const products = readCommercialProducts(db, brands).filter(
      (product) =>
        product.unit === unit &&
        product.identities.every((candidate) =>
          compatibleCommercialProductIdentities(identity, candidate)
        ) &&
        !excludesOffer(db, product.productId, offer)
    )
    if (!compatibleGroup(db, products)) {
      return []
    }
    return products
      .toSorted(
        (a, b) =>
          Number(b.manual) - Number(a.manual) ||
          a.createdAt.localeCompare(b.createdAt) ||
          a.productId.localeCompare(b.productId)
      )
      .map((product) => {
        const source = product.identities[0]!.offer
        const a = readCataloguePack(source)
        const b = readCataloguePack(offer)
        const codes = catalogueProductGtins(source)
        const compared = catalogueProductGtins(offer)
        const different =
          (codes.length && compared.length && !codes.some((code) => compared.includes(code))) ||
          (a.units && b.units && a.units !== b.units) ||
          (a.measurement &&
            b.measurement &&
            (a.measurement.unit !== b.measurement.unit ||
              a.measurement.amount !== b.measurement.amount)) ||
          (a.form && b.form && a.form !== b.form)
        return {
          productId: product.productId,
          identity: identity.key,
          relationship: different ? ('autre_conditionnement' as const) : ('identique' as const)
        }
      })
  }
}

export function readRestaurantCommercialProductTargets(
  db: Database,
  offer: PegolottiCatalogueProduct,
  unit: PegolottiStoreUnit
) {
  return createRestaurantCommercialProductLookup(db)(offer, unit)
}

export function consolidateCommercialRestaurantProducts(db: Database) {
  const products = readCommercialProducts(db, readCatalogueCommercialBrands(db), true)
  const names = new Map(
    readCommercialProducts(db, readCatalogueCommercialBrands(db))
      .filter(({ manual, identities }) => !manual && identities.length > 1)
      .map((product) => [product.productId, product.identities[0]!.name])
  )
  for (const { productIds, name } of readRestaurantCommercialProductGroups(db)) {
    const [keeperId, ...sourceIds] = productIds
    if (
      keeperId &&
      mergeRestaurantStoreProductGroup(db, keeperId, sourceIds, true, {
        origin: 'commercial-identity'
      })
    ) {
      names.set(keeperId, name)
    }
  }
  return {
    names,
    conflicts: (members: readonly { id: string }[]) => {
      const ids = new Set(members.map(({ id }) => id))
      const known = products.filter(({ productId }) => ids.has(productId))
      return (
        known.some(({ conflicting }) => conflicting) ||
        known.some((a) =>
          known.some((b) =>
            a.identities.some((first) =>
              b.identities.some((second) => !compatibleCommercialProductIdentities(first, second))
            )
          )
        )
      )
    }
  }
}

export function hasRestaurantCommercialProductConflict(
  db: Database,
  productId: string,
  offer: PegolottiCatalogueProduct,
  unit: PegolottiStoreUnit,
  factsOnly = false
): boolean {
  const brands = readCatalogueCommercialBrands(db)
  return db
    .prepare(`SELECT link.offerWhenLinked, COALESCE(current.document, link.offerWhenLinked) AS document
    FROM restaurantProductOffers link
    LEFT JOIN supplierCatalogueProducts current ON current.supplierId = link.supplierId AND current.id = link.supplierProductId
    WHERE link.productId = COALESCE((SELECT mergedInto FROM restaurantProducts WHERE id = ?), ?)
      AND link.kind = 'exact' AND link.endedAt IS NULL AND json_valid(link.offerWhenLinked)
  `)
    .all(productId, productId)
    .some((row) =>
      [row.document, row.offerWhenLinked].some((document) =>
        knownSupplierCommercialProductConflict(
          readPegolottiCatalogueProduct(document),
          offer,
          unit,
          brands,
          factsOnly
        )
      )
    )
}
