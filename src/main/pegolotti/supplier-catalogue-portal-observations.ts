import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { pegolottiCartQuantity } from '../../shared/pegolotti-cart-schema'
import type Database from '../sqlite/sync-database'
import type { SupplierCatalogueProduct } from './supplier-adapter'

export const supplierRefusalAttribute = 'Refus du fournisseur'
const maximumAttributes = 60

export type SupplierQuantityObservation = {
  minQuantity?: number | null
  quantityStep?: number | null
  refusal?: string
}

function quantity(value: unknown): number | undefined {
  const parsed = pegolottiCartQuantity.safeParse(value)
  return parsed.success ? parsed.data : undefined
}

function withRefusal(
  attributes: SupplierCatalogueProduct['attributes'],
  value: string
): NonNullable<SupplierCatalogueProduct['attributes']> {
  return [
    ...(attributes ?? [])
      .filter(({ name }) => name !== supplierRefusalAttribute)
      .slice(0, maximumAttributes - 1),
    { name: supplierRefusalAttribute, value }
  ]
}

/** Keeps quantity rules and refusals the supplier's cart reported on the catalogue product. */
export function recordSupplierQuantityObservation(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  productId: string,
  observed: SupplierQuantityObservation,
  now = new Date()
): boolean {
  const row = db
    .prepare('SELECT document FROM supplierCatalogueProducts WHERE supplierId = ? AND id = ?')
    .get(supplierId, productId)
  if (typeof row?.document !== 'string') {
    return false
  }
  const product = JSON.parse(row.document)
  const minQuantity = quantity(observed.minQuantity)
  const quantityStep = quantity(observed.quantityStep)
  const refusal = observed.refusal?.trim().slice(0, 1500)
  const next = {
    ...product,
    ...(minQuantity !== undefined && { minQuantity }),
    ...(quantityStep !== undefined && { quantityStep }),
    ...(refusal && {
      attributes: withRefusal(product.attributes, `${now.toISOString().slice(0, 10)} : ${refusal}`)
    })
  }
  const document = JSON.stringify(next)
  if (document === row.document) {
    return false
  }
  db.prepare(
    'UPDATE supplierCatalogueProducts SET document = ? WHERE supplierId = ? AND id = ?'
  ).run(document, supplierId, productId)
  return true
}

/** A new import keeps observed rules and the last refusal when its own reading has none. */
export function keepSupplierQuantityObservations(
  db: Database,
  supplierId: PegolottiLiveSupplierId
) {
  const select = db.prepare(`
    SELECT json_extract(document, '$.minQuantity') AS minQuantity,
      json_extract(document, '$.quantityStep') AS quantityStep,
      (SELECT json_extract(attribute.value, '$.value')
       FROM json_each(document, '$.attributes') AS attribute
       WHERE json_extract(attribute.value, '$.name') = ?) AS refusal
    FROM supplierCatalogueProducts WHERE supplierId = ? AND id = ?
  `)
  return <T extends SupplierCatalogueProduct>(item: T): T => {
    const prior = select.get(supplierRefusalAttribute, supplierId, item.id)
    if (!prior) {
      return item
    }
    const minQuantity = item.minQuantity ?? quantity(prior.minQuantity)
    const quantityStep = item.quantityStep ?? quantity(prior.quantityStep)
    const refusal =
      typeof prior.refusal === 'string' &&
      !item.attributes?.some(({ name }) => name === supplierRefusalAttribute)
        ? prior.refusal
        : undefined
    return {
      ...item,
      ...(minQuantity != null && { minQuantity }),
      ...(quantityStep != null && { quantityStep }),
      ...(refusal && { attributes: withRefusal(item.attributes, refusal) })
    }
  }
}

/** Writes a verified live price onto the catalogue product it was read for, unless an import replaced it meanwhile. */
export function recordSupplierDispatchPrice(
  db: Database,
  previous: PegolottiCatalogueProduct,
  observed: PegolottiCatalogueProduct
): PegolottiCatalogueProduct | null {
  const fresh = readPegolottiCatalogueProduct(
    JSON.stringify({
      ...previous,
      amountCents: observed.amountCents,
      taxBasis: observed.taxBasis,
      vatRate: observed.vatRate,
      priceBasis: observed.priceBasis,
      fulfillment: observed.fulfillment,
      prices: observed.prices,
      availability: observed.availability,
      stockEvidence: observed.stockEvidence,
      minQuantity: observed.minQuantity ?? previous.minQuantity,
      quantityStep: observed.quantityStep ?? previous.quantityStep,
      observedAt: observed.observedAt
    })
  )
  return db
    .prepare(`UPDATE supplierCatalogueProducts SET document=?
      WHERE supplierId=? AND id=? AND json_extract(document, '$.observedAt')=? RETURNING id`)
    .get(JSON.stringify(fresh), previous.supplierId, previous.id, previous.observedAt)
    ? readPegolottiCatalogueProduct(JSON.stringify(observed))
    : null
}
