import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiCatalogueFilters,
  PegolottiCataloguePage,
  PegolottiCatalogueProduct
} from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'
import { foldCatalogueText } from './supplier-catalogue'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { readSupplierPromotionPeriods } from './supplier-promotion-periods'

const category = "json_extract(document, '$.category')"
const brand = "json_extract(document, '$.brand')"
const price = "json_extract(document, '$.amountCents')"
const ordering = {
  name: 'label, id',
  recent: "json_extract(document, '$.observedAt') DESC, label, id",
  'price-asc': `${price} IS NULL, ${price} ASC, label, id`,
  'price-desc': `${price} IS NULL, ${price} DESC, label, id`
}
const compareFacet = new Intl.Collator('fr').compare
const catalogueTables = {
  catalogue: 'supplierCatalogueProducts',
  daily: 'supplierPromotionProducts',
  history: 'supplierPromotionHistoryProducts'
} as const

export function readSupplierCatalogueScanPage(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  scanId: string,
  sourceVersion: number,
  accountKey: string,
  offset: number
) {
  const valid = db
    .prepare(`SELECT 1 FROM supplierCatalogueImports imported
    JOIN supplierAccounts account ON account.supplierId = imported.supplierId
    WHERE imported.supplierId = ? AND imported.scanId = ? AND imported.sourceVersion = ?
      AND imported.status IN ('running', 'complete') AND account.accountKey = ?`)
    .get(supplierId, scanId, sourceVersion, accountKey)
  if (!valid) {
    return null
  }
  const rows = db
    .prepare(`SELECT document FROM supplierCatalogueProducts
    WHERE supplierId = ? AND scanId = ? ORDER BY id LIMIT 201 OFFSET ?`)
    .all(supplierId, scanId, Math.max(0, Math.floor(offset)))
  return {
    products: rows.slice(0, 200).map(({ document }) => readPegolottiCatalogueProduct(document)),
    nextOffset: rows.length > 200 ? offset + 200 : null
  }
}

export function readSupplierCatalogueProduct(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  productId: string
): PegolottiCatalogueProduct | null {
  const row = db
    .prepare('SELECT document FROM supplierCatalogueProducts WHERE supplierId = ? AND id = ?')
    .get(supplierId, productId)
  return row ? readPegolottiCatalogueProduct(row.document) : null
}

function facetValues(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  table: (typeof catalogueTables)[keyof typeof catalogueTables],
  field: string
): string[] {
  return db
    .prepare(`SELECT DISTINCT ${field} AS value FROM ${table} WHERE supplierId = ?`)
    .all(supplierId)
    .map(({ value }) => value)
    .filter(
      (value): value is string =>
        typeof value === 'string' && value.length <= 500 && value.trim() !== ''
    )
    .sort(compareFacet)
}

export function readSupplierCatalogueFacets(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  source: keyof typeof catalogueTables = 'catalogue'
): NonNullable<PegolottiCataloguePage['facets']> {
  const table = catalogueTables[source]
  return {
    categories: facetValues(db, supplierId, table, category),
    brands: facetValues(db, supplierId, table, brand)
  }
}

export function readSupplierCataloguePage(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  query: string,
  offset: number,
  limit: number,
  filters?: PegolottiCatalogueFilters,
  source: keyof typeof catalogueTables = 'catalogue'
): Pick<PegolottiCataloguePage, 'products' | 'total'> {
  const table = catalogueTables[source]
  const conditions = ['supplierId = ?']
  const bindings: string[] = [supplierId]
  const keywords = foldCatalogueText(query.trim())
  if (keywords) {
    conditions.push('instr(keywords, ?) > 0')
    bindings.push(keywords)
  }
  if (filters?.category) {
    conditions.push(`${category} = ?`)
    bindings.push(filters.category)
  }
  if (filters?.brand) {
    conditions.push(`${brand} = ?`)
    bindings.push(filters.brand)
  }
  if (filters?.availability) {
    conditions.push("coalesce(json_extract(document, '$.availability'), 'unknown') = ?")
    bindings.push(filters.availability)
  }
  if (filters?.promotionOnly && source !== 'history') {
    conditions.push("json_extract(document, '$.promotion') = 'active'")
  }
  if (filters?.qualityIssuesOnly) {
    conditions.push("json_array_length(json_extract(document, '$.qualityIssues')) > 0")
  }

  const where = conditions.join(' AND ')
  const document = source === 'history' ? "json_remove(document, '$.invoicePromotion')" : 'document'
  const rows = db
    .prepare(`
      SELECT ${document} AS document FROM ${table} WHERE ${where}
      ORDER BY ${ordering[filters?.sort ?? 'name']} LIMIT ? OFFSET ?
    `)
    .all(...bindings, limit, offset)
  const count = db.prepare(`SELECT count(*) AS total FROM ${table} WHERE ${where}`).get(...bindings)
  return {
    products: rows.map(({ document }) => {
      const product = readPegolottiCatalogueProduct(document)
      return source === 'catalogue'
        ? product
        : { ...product, promotionPeriods: readSupplierPromotionPeriods(db, supplierId, product.id) }
    }),
    total: Number(count?.total ?? 0)
  }
}
