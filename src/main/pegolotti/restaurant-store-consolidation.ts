import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { PegolottiStoreUnit } from '../../shared/pegolotti-restaurant-store'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import {
  restaurantGenericProductName,
  restaurantPurchaseProductName
} from './restaurant-product-name'
import { purchasePackSize } from './restaurant-purchase-packaging'
import {
  mergeRestaurantStoreProductGroup,
  restaurantStoreProtectedProductIds
} from './restaurant-store-consolidation-write'
import { isVisibleStoreProduct } from './restaurant-store-records'
import { foldCatalogueText } from './supplier-catalogue'
import { catalogueProductGtins, normalizeSupplierGtin } from './supplier-catalogue-gtins'
import { packagingEvidence } from './supplier-document-prices'
import { consolidateCommercialRestaurantProducts } from './restaurant-product-commercial-identity'
import { consolidateRestaurantPurchaseProductAliases } from './restaurant-purchase-product-aliases'

type ProductEvidence = {
  id: string
  name: string
  unit: PegolottiStoreUnit
  createdAt: string
  manual: boolean
  offers: { snapshot: PegolottiCatalogueProduct; quantity: number | null }[]
}

type EvidenceRank = 'gtin' | 'reference' | 'description'
const articleWords = new Set(['de', 'du', 'des', 'la', 'le', 'les', 'au', 'aux'])
const explicitPackCount = /(?:[×x*]\s*\d+|\b\d+\s*(?:pièces?|unités?|pcs?))\s*\)?$/iu
const specificationNames =
  /allerg|ingr[eé]dient|composition|saveur|parfum|conservation|origine|vari[eé]t[eé]|mati[eè]re grasse|calibre|diam[eè]tre|dimension|couleur|taille|fum|sans|temp[eé]rature/i
const slicedEvidence = /\b(?:tranche(?:e|s|es)?|sliced)\b/u

function words(value: string): string[] {
  const text = foldCatalogueText(value).replace(/\b[ld]['’](?=\p{L})/gu, '')
  return (text.match(/[\p{L}\p{N}%]+/gu) ?? []).filter((term) => !articleWords.has(term))
}

const labelKey = (value: string): string => words(value).join(' ')

function comparableTitle(label: string, snapshot: PegolottiCatalogueProduct): string[] {
  const terms = words(label).filter((term) => !slicedEvidence.test(term))
  if (slicedEvidence.test(foldCatalogueText(snapshot.name))) {
    terms.push('tranche')
  }
  return terms
}

function storeName(
  product: ProductEvidence,
  offer?: PegolottiCatalogueProduct,
  groupLiquidFormats = false
): string {
  const label = offer?.name ?? product.name
  const pack = packagingEvidence(label) ?? packagingEvidence(offer?.packaging ?? '')
  return restaurantPurchaseProductName(
    label,
    product.unit,
    pack,
    offer ?? null,
    'sentence',
    groupLiquidFormats
  )
}

function comparableOffer(product: ProductEvidence, offer: ProductEvidence['offers'][number]) {
  const { snapshot, quantity } = offer
  const category = snapshot.category ? labelKey(snapshot.category) : ''
  const leaf = snapshot.category?.split('/').at(-1) ?? ''
  if (!category || !leaf || quantity === null || !Number.isFinite(quantity) || quantity <= 0) {
    return null
  }
  const brand = snapshot.brand && labelKey(snapshot.brand)
  const description = snapshot.description && labelKey(snapshot.description)
  const descriptionProof =
    brand && description && description.length >= 80 ? [brand, description] : null
  const titleVolume =
    product.unit === 'l' ? purchasePackSize(packagingEvidence(snapshot.name)) : null
  const liquidName =
    descriptionProof && titleVolume?.unit === 'l' && titleVolume.amount === quantity
      ? storeName(product, snapshot, true)
      : null
  const terms = comparableTitle(liquidName ?? storeName(product, snapshot), snapshot)
  const categoryWords = new Set(words(leaf).map((term) => term.replace(/s$/u, '')))
  const specific = new Set(
    terms.filter((term) => !categoryWords.has(term.replace(/s$/u, '')) && term.length > 1)
  )
  const documentedProduct = liquidName || specific.size < 2 ? descriptionProof : null
  if (terms.length < 2 || (specific.size < 2 && !documentedProduct)) {
    return null
  }
  const specifications = (snapshot.attributes ?? [])
    .filter(({ name }) => specificationNames.test(name))
    .map(({ name, value }) => [labelKey(name), labelKey(value)])
    .sort((first, second) => JSON.stringify(first).localeCompare(JSON.stringify(second)))
  return {
    key: JSON.stringify([
      category,
      terms.join(' '),
      brand || null,
      documentedProduct,
      snapshot.variant ? labelKey(snapshot.variant) : null,
      specifications
    ]),
    liquidName
  }
}

function readEvidence(db: Database): Map<string, ProductEvidence> {
  const rows = db
    .prepare(`
    SELECT id, name, unit, createdAt, searchName, nameOrigin
    FROM restaurantProducts WHERE mergedInto IS NULL
    ORDER BY createdAt, id
  `)
    .all()
  const products = new Map(
    rows.filter(isVisibleStoreProduct).map((row): [string, ProductEvidence] => [
      String(row.id),
      {
        id: String(row.id),
        name: String(row.name),
        unit: row.unit as PegolottiStoreUnit,
        createdAt: String(row.createdAt),
        manual: row.nameOrigin === 'manual',
        offers: []
      }
    ])
  )
  for (const row of db
    .prepare(`
    SELECT productId, quantityPerPack, offerWhenLinked
    FROM restaurantProductOffers
    WHERE kind = 'exact' AND endedAt IS NULL AND provenance <> 'catalogue'
      AND json_valid(offerWhenLinked) AND json_type(offerWhenLinked, '$.name') = 'text'
    ORDER BY provenance = 'purchase' DESC, linkedAt, id
  `)
    .iterate()) {
    const product = products.get(String(row.productId))
    product?.offers.push({
      snapshot: readPegolottiCatalogueProduct(row.offerWhenLinked),
      quantity: typeof row.quantityPerPack === 'number' ? row.quantityPerPack : null
    })
  }
  return products
}

function readGroups(db: Database, products: Map<string, ProductEvidence>) {
  const groups = {
    gtin: new Map<string, Set<string>>(),
    reference: new Map<string, Set<string>>(),
    description: new Map<string, Set<string>>()
  }
  function add(rank: EvidenceRank, product: ProductEvidence, key: string): void {
    const index = JSON.stringify([product.unit, key])
    const members = groups[rank].get(index) ?? new Set<string>()
    members.add(product.id)
    groups[rank].set(index, members)
  }
  function addGtin(product: ProductEvidence, value: unknown): void {
    const gtin = typeof value === 'string' ? normalizeSupplierGtin(value) : undefined
    if (gtin) {
      add('gtin', product, gtin)
    }
  }
  function addReference(
    product: ProductEvidence,
    supplier: unknown,
    reference: unknown,
    name: string
  ): void {
    if (typeof supplier === 'string' && typeof reference === 'string' && reference.trim() && name) {
      add('reference', product, JSON.stringify([supplier, reference.trim().toUpperCase(), name]))
    }
  }
  for (const product of products.values()) {
    const descriptions = new Set<string>()
    for (const offer of product.offers) {
      const { snapshot } = offer
      for (const code of catalogueProductGtins(snapshot)) {
        addGtin(product, code)
      }
      addReference(
        product,
        snapshot.supplierId,
        snapshot.reference,
        labelKey(storeName(product, snapshot))
      )
      const description = comparableOffer(product, offer)
      if (description) {
        descriptions.add(description.key)
      }
    }
    if (descriptions.size === 1) {
      add('description', product, [...descriptions][0]!)
    }
  }
  for (const row of db
    .prepare(`
    SELECT identity, productId FROM restaurantPurchaseProductKeys
    WHERE json_valid(identity)
    ORDER BY productId, identity
  `)
    .iterate()) {
    const product = products.get(String(row.productId))
    if (!product) {
      continue
    }
    const identity: unknown = JSON.parse(String(row.identity))
    if (!Array.isArray(identity)) {
      continue
    }
    if (identity[0] === 'gtin') {
      addGtin(product, identity[1])
    } else if (identity[1] === 'purchase') {
      addGtin(product, identity[3])
      addReference(product, identity[0], identity[2], labelKey(product.name))
    }
  }
  return groups
}

function chooseName(product: ProductEvidence): string {
  if (product.unit === 'l' && new Set(product.offers.map(({ quantity }) => quantity)).size > 1) {
    const proofs = product.offers.map((offer) => comparableOffer(product, offer))
    const [first] = proofs
    if (first?.liquidName && proofs.every((proof) => proof?.key === first.key)) {
      return first.liquidName
    }
  }
  const original = storeName(product)
  const exactNames = [
    ...new Set(
      product.offers.map(({ snapshot, quantity }) =>
        restaurantGenericProductName(storeName(product, snapshot), product.unit, snapshot, quantity)
      )
    )
  ]
  const [exact] = exactNames
  return exact &&
    exactNames.length === 1 &&
    (!explicitPackCount.test(exact) || explicitPackCount.test(original))
    ? exact
    : original
}

export function consolidateRestaurantStoreProducts(db: Database): void {
  consolidateRestaurantPurchaseProductAliases(db)
  const commercial = consolidateCommercialRestaurantProducts(db)
  const products = readEvidence(db)
  const groups = readGroups(db, products)
  const protectedIds = restaurantStoreProtectedProductIds(db)
  const consumed = new Set<string>()
  for (const groupsByRank of [groups.gtin, groups.reference, groups.description]) {
    for (const ids of groupsByRank.values()) {
      const members = [...ids].flatMap((id) => {
        const product = products.get(id)
        return product && !consumed.has(id) ? [product] : []
      })
      if (members.length < 2 || commercial.conflicts(members)) {
        continue
      }
      const protectedMembers = members.filter(({ id }) => protectedIds.has(id))
      const manual = members.filter((product) => product.manual)
      if (protectedMembers.length > 1 || manual.length > 1) {
        continue
      }
      const ranked = members.toSorted((first, second) => {
        const byOffers = second.offers.length - first.offers.length
        return (
          byOffers ||
          first.createdAt.localeCompare(second.createdAt) ||
          first.id.localeCompare(second.id)
        )
      })
      const keeper = protectedMembers[0] ?? manual[0] ?? ranked[0]!
      if (manual.length && manual[0] !== keeper) {
        continue
      }
      const sources = members.filter(({ id }) => id !== keeper.id)
      if (
        mergeRestaurantStoreProductGroup(
          db,
          keeper.id,
          sources.map(({ id }) => id)
        )
      ) {
        for (const source of sources) {
          consumed.add(source.id)
          keeper.offers.push(...source.offers)
        }
      }
    }
  }
  const rename = db.prepare(`
    UPDATE restaurantProducts SET name = ?, searchName = ? WHERE id = ?
    AND mergedInto IS NULL AND nameOrigin = 'purchase'
  `)
  for (const product of products.values()) {
    if (product.manual || consumed.has(product.id)) {
      continue
    }
    const name = commercial.names.get(product.id) ?? chooseName(product)
    if (name && name !== product.name) {
      rename.run(name, `${foldCatalogueText(name)}\u001f${product.id}`, product.id)
    }
  }
}
