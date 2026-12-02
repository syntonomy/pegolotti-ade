import { createHash } from 'node:crypto'
import type { PegolottiInvoiceAnalysis, PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'
import { foldCatalogueText } from './supplier-catalogue'
import { documentUnitPrice, packagingEvidence } from './supplier-document-price-evidence'
import { invoiceDate } from './supplier-invoice-text'
import { readOrderCatalogueMatches } from './supplier-order-catalogue'
import { isSupplierMerchandiseLine } from './supplier-purchase-line'

type InvoicePromotion = {
  invoiceId: string
  line: number
  amountMicros: number | null
  taxBasis: PegolottiCatalogueProduct['taxBasis']
}
type PromotionDocument = PegolottiCatalogueProduct & {
  invoicePromotion: InvoicePromotion[]
  amountMicros?: number | null
}

function promotionDocument(
  product: PegolottiCatalogueProduct,
  proofs: InvoicePromotion[]
): PromotionDocument {
  const first = proofs[0]!
  const samePrice = proofs.every(
    ({ amountMicros, taxBasis }) =>
      amountMicros === first.amountMicros && taxBasis === first.taxBasis
  )
  const amountMicros = samePrice ? first.amountMicros : null
  return {
    ...product,
    amountMicros,
    amountCents: amountMicros === null ? null : amountMicros / 10_000,
    taxBasis: samePrice ? first.taxBasis : null,
    availability: 'unknown',
    invoicePromotion: proofs
  }
}

function removeInvoiceEvidence(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string
): void {
  const previous = db
    .prepare(`
      SELECT periodId, document FROM supplierPromotionPeriods
      WHERE supplierId = ? AND endedAt IS NOT NULL
        AND EXISTS (
          SELECT 1 FROM json_each(document, '$.invoicePromotion') AS proof
          WHERE json_extract(proof.value, '$.invoiceId') = ?
        )
    `)
    .all(supplierId, invoiceId)
  const update = db.prepare('UPDATE supplierPromotionPeriods SET document = ? WHERE periodId = ?')
  const remove = db.prepare('DELETE FROM supplierPromotionPeriods WHERE periodId = ?')
  for (const row of previous) {
    const product = JSON.parse(String(row.document)) as PromotionDocument
    const proofs = product.invoicePromotion.filter((proof) => proof.invoiceId !== invoiceId)
    if (proofs.length) {
      update.run(JSON.stringify(promotionDocument(product, proofs)), Number(row.periodId))
    } else {
      remove.run(Number(row.periodId))
    }
  }
}

export function recordInvoicePromotionPeriods(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  invoiceId: string,
  analysis: PegolottiInvoiceAnalysis,
  storedDate: string | null
): void {
  removeInvoiceEvidence(db, supplierId, invoiceId)
  const date = invoiceDate(analysis.issuedOn ?? storedDate ?? '')
  if (
    analysis.documentType !== 'invoice' ||
    analysis.status === 'unavailable' ||
    !analysis.lines.some((line) => line.promotion === true) ||
    !date ||
    (storedDate !== null && invoiceDate(storedDate) !== date)
  ) {
    return
  }
  const matchCatalogue = readOrderCatalogueMatches(db, true)
  const catalogue = db.prepare(`
    SELECT document FROM supplierCatalogueProducts
    WHERE supplierId = ? AND id = ? AND json_valid(document)
  `)
  const periods = new Map<
    string,
    { product: PegolottiCatalogueProduct; proofs: InvoicePromotion[] }
  >()
  for (const [index, line] of analysis.lines.entries()) {
    const reference = line.reference?.trim()
    if (
      line.promotion !== true ||
      (!reference && !line.gtin) ||
      !isSupplierMerchandiseLine(line.name)
    ) {
      continue
    }
    const matched = matchCatalogue(supplierId, line)
    const candidate =
      matched.status === 'matched' ? catalogue.get(supplierId, matched.productId) : null
    const packaging = packagingEvidence(line.name)
    const product: PegolottiCatalogueProduct =
      typeof candidate?.document === 'string'
        ? { ...JSON.parse(candidate.document), observedAt: date }
        : {
            id: `invoice-promotion-${createHash('sha256')
              .update(
                JSON.stringify([
                  reference?.toUpperCase() ?? line.gtin,
                  packaging,
                  line.billingUnit ?? null,
                  Number(line.printedPackQuantity?.replace(',', '.')) || null
                ])
              )
              .digest('hex')
              .slice(0, 32)}`,
            supplierId,
            name: line.name,
            reference: reference ?? line.gtin,
            unit: line.billingUnit,
            packaging,
            observedAt: date
          }
    const group = periods.get(product.id) ?? { product, proofs: [] }
    group.proofs.push({
      invoiceId,
      line: index + 1,
      amountMicros: documentUnitPrice(line)?.micros ?? null,
      taxBasis: line.taxBasis
    })
    periods.set(product.id, group)
  }
  const samePeriod = db.prepare(`
    SELECT periodId, document FROM supplierPromotionPeriods
    WHERE supplierId = ? AND id = ? AND firstSeenAt = ? AND endedAt = ?
      AND json_type(document, '$.invoicePromotion') = 'array'
  `)
  const update = db.prepare('UPDATE supplierPromotionPeriods SET document = ? WHERE periodId = ?')
  const insert = db.prepare(`
    INSERT INTO supplierPromotionPeriods
      (supplierId, id, store, firstSeenAt, lastSeenAt, endedAt, label, keywords, document)
    VALUES (?, ?, '', ?, ?, ?, ?, ?, ?)
  `)
  for (const [id, { product, proofs }] of periods) {
    const existing = samePeriod.get(supplierId, id, date, date)
    if (existing) {
      const current = JSON.parse(String(existing.document)) as PromotionDocument
      update.run(
        JSON.stringify(promotionDocument(product, [...current.invoicePromotion, ...proofs])),
        Number(existing.periodId)
      )
    } else {
      insert.run(
        supplierId,
        id,
        date,
        date,
        date,
        foldCatalogueText(product.name),
        foldCatalogueText([product.name, product.reference].filter(Boolean).join(' ')),
        JSON.stringify(promotionDocument(product, proofs))
      )
    }
  }
}
