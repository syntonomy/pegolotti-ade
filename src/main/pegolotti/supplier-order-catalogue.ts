import {
  isPegolottiLiveSupplierId,
  type PegolottiOrderLine,
  type PegolottiOrderProductMatch,
  type PegolottiSupplierId
} from '../../shared/pegolotti'
import type { ProductOrderCaseMatchReason } from '../../shared/pegolotti-product-order-case-list'
import type Database from '../sqlite/sync-database'
import type { SqliteRow } from '../sqlite/sqlite-statement'
import { catalogueProductTerms } from './catalogue-product-terms'
import { foldCatalogueText } from './supplier-catalogue'

export const supplierCatalogueReferenceSql =
  "CASE WHEN json_valid(document) THEN upper(trim(json_extract(document, '$.reference'))) END"

export function initializeSupplierOrderCatalogueIndex(db: Database): void {
  db.exec(`
    CREATE INDEX IF NOT EXISTS supplierCatalogueByReference
    ON supplierCatalogueProducts (supplierId, ${supplierCatalogueReferenceSql});
  `)
}

export type OrderCatalogueCandidateEvidence = {
  productId: string
  name: string | null
  reference: string | null
  variant: string | null
  variantGroupId: string | null
  packaging: string | null
  unit: string | null
}

type OrderCatalogueMatchEvidence =
  | Extract<PegolottiOrderProductMatch, { status: 'matched' }>
  | { status: 'unmatched' }
  | {
      status: 'ambiguous'
      reason: ProductOrderCaseMatchReason
      candidates: OrderCatalogueCandidateEvidence[]
    }

function ambiguity(
  reason: Extract<OrderCatalogueMatchEvidence, { status: 'ambiguous' }>['reason'],
  rows: SqliteRow[]
): OrderCatalogueMatchEvidence {
  const candidates = new Map<string, OrderCatalogueCandidateEvidence>()
  const text = (row: SqliteRow, field: string) => {
    const value = row[field]
    return typeof value === 'string' ? value : null
  }
  for (const row of rows) {
    if (typeof row.id === 'string') {
      candidates.set(row.id, {
        productId: row.id,
        name: text(row, 'name'),
        reference: text(row, 'reference'),
        variant: text(row, 'variant'),
        variantGroupId: text(row, 'variantGroupId'),
        packaging: text(row, 'packaging'),
        unit: text(row, 'unit')
      })
    }
  }
  return {
    status: 'ambiguous',
    reason,
    candidates: [...candidates.values()].sort((a, b) => a.productId.localeCompare(b.productId))
  }
}

export function readOrderCatalogueMatchEvidence(
  db: Database,
  includeLabelSuggestions = false,
  matchLabels = true
) {
  const fields = `product.id, json_extract(product.document, '$.name') AS name,
    json_extract(product.document, '$.reference') AS reference,
    json_extract(product.document, '$.variant') AS variant,
    json_extract(product.document, '$.variantGroupId') AS variantGroupId,
    json_extract(product.document, '$.packaging') AS packaging,
    json_extract(product.document, '$.unit') AS unit`
  const products = `SELECT ${fields} FROM supplierCatalogueProducts AS product`
  const supplier = 'WHERE json_valid(product.document) AND product.supplierId = ?'
  // Why: letting ORDER BY select the primary index scans a supplier's entire catalogue on misses.
  const byReference = db.prepare(
    `${products} INDEXED BY supplierCatalogueByReference ${supplier}
    AND ${supplierCatalogueReferenceSql} = upper(trim(?)) ORDER BY product.id LIMIT 2`
  )
  const byName = db.prepare(
    `${products} INDEXED BY supplierCatalogueByName ${supplier}
    AND product.label = ? ORDER BY product.id LIMIT 2`
  )
  const byPrefix = includeLabelSuggestions
    ? db.prepare(`${products} INDEXED BY supplierCatalogueByName ${supplier}
      AND product.label >= ? AND product.label < ? ORDER BY product.label, product.id LIMIT 60`)
    : null
  const byGtin = db.prepare(`
    SELECT ${fields}
    FROM supplierCatalogueGtins AS code INDEXED BY supplierCatalogueGtinsByCode
    CROSS JOIN supplierCatalogueProducts AS product
      ON product.supplierId = code.supplierId AND product.id = code.productId
    WHERE code.supplierId = ? AND code.gtin = ? AND json_valid(product.document)
    ORDER BY code.productId LIMIT 2
  `)

  return (
    supplierId: PegolottiSupplierId,
    line: PegolottiOrderLine
  ): OrderCatalogueMatchEvidence => {
    if (!isPegolottiLiveSupplierId(supplierId)) {
      return { status: 'unmatched' }
    }
    const reference = line.reference?.trim()
    let matches = reference ? byReference.all(supplierId, reference) : []
    if (line.gtin) {
      const gtinMatches = byGtin.all(supplierId, line.gtin)
      if (
        matches.length > 0 &&
        gtinMatches.length > 0 &&
        (matches.length !== 1 || gtinMatches.length !== 1 || matches[0]?.id !== gtinMatches[0]?.id)
      ) {
        return ambiguity('reference-or-gtin-conflict', [...matches, ...gtinMatches])
      }
      matches = matches.length ? matches : gtinMatches
    }
    if (supplierId === 'halal-food-service' && reference && !matches.length) {
      const promotion = /^(.+)#([1-9]\d{0,2})F([1-9]\d{0,2})$/i.exec(reference)
      if (promotion) {
        const base = byReference.all(supplierId, promotion[1]!)
        if (base.length > 1) {
          return ambiguity('multiple-candidates', base)
        }
        matches = base.filter((product) =>
          matchesHalalPromotion(product, line.name, promotion[2]!, promotion[3]!)
        )
      }
    } else if (matchLabels && !reference && !matches.length) {
      matches = byName.all(supplierId, foldCatalogueText(line.name.trim()))
    }
    if (matches.length > 1) {
      return ambiguity('multiple-candidates', matches)
    }
    if (!matches.length && byPrefix) {
      const sameLabel = byName.all(supplierId, foldCatalogueText(line.name.trim()))
      if (sameLabel.length) {
        return ambiguity('label-candidates-to-review', sameLabel)
      }
      const [anchor, ...context] = catalogueProductTerms(line.name).slice(0, 4)
      if (anchor && context.length > 0) {
        const related = byPrefix.all(supplierId, anchor, `${anchor}\uffff`).filter(({ name }) => {
          const candidate = typeof name === 'string' ? catalogueProductTerms(name) : []
          return candidate.includes(anchor) && context.some((word) => candidate.includes(word))
        })
        if (related.length) {
          return ambiguity('label-candidates-to-review', related.slice(0, 8))
        }
      }
    }
    const [match] = matches
    return typeof match?.id === 'string' && typeof match.name === 'string'
      ? { status: 'matched', productId: match.id, productName: match.name }
      : { status: 'unmatched' }
  }
}

export function readOrderCatalogueMatches(db: Database, identityOnly = false) {
  const evidence = readOrderCatalogueMatchEvidence(db, false, !identityOnly)
  return (
    supplierId: PegolottiSupplierId,
    line: PegolottiOrderLine
  ): PegolottiOrderProductMatch => {
    const match = evidence(supplierId, line)
    return match.status === 'ambiguous' ? { status: 'ambiguous' } : match
  }
}

function matchesHalalPromotion(
  product: SqliteRow,
  name: string,
  paid: string,
  free: string
): boolean {
  if (typeof product.name !== 'string' || product.variant || product.variantGroupId) {
    return false
  }
  const expected = foldCatalogueText(`${product.name} ${paid}+${free} offert`)
  const given = foldCatalogueText(name.trim())
  return given === expected || given === `${expected}s`
}
