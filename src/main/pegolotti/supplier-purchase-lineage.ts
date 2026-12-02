import { createHash } from 'node:crypto'
import type { PegolottiOrderLine } from '../../shared/pegolotti'
import { packIdentity } from './restaurant-purchase-packaging'
import { foldCatalogueText } from './supplier-catalogue'
import { packagingEvidence } from './supplier-document-prices'
import { supplierOrderLineSchema } from './supplier-orders'
import { isSupplierMerchandiseLine } from './supplier-purchase-line'
import type {
  SupplierPurchaseDocument,
  SupplierPurchaseOrderDocument
} from './supplier-purchase-documents'

export type SupplierLinePosition = {
  position: number
  fingerprint: string
  line: PegolottiOrderLine
}

export function supplierLineFingerprint(line: PegolottiOrderLine): string {
  return createHash('sha256').update(JSON.stringify(line)).digest('hex')
}

export function merchandiseLinePositions(
  document: SupplierPurchaseDocument
): SupplierLinePosition[] {
  return document.lines.flatMap((raw, index) => {
    const parsed = supplierOrderLineSchema.safeParse(raw)
    if (!parsed.success || !isSupplierMerchandiseLine(parsed.data.name)) {
      return []
    }
    return [
      { position: index + 1, fingerprint: supplierLineFingerprint(parsed.data), line: parsed.data }
    ]
  })
}

function sameOrderedItem(order: PegolottiOrderLine, invoice: PegolottiOrderLine): boolean {
  const orderReference = order.reference?.trim().toUpperCase()
  const invoiceReference = invoice.reference?.trim().toUpperCase()
  if (orderReference && invoiceReference && orderReference !== invoiceReference) {
    return false
  }
  if (order.gtin && invoice.gtin && order.gtin !== invoice.gtin) {
    return false
  }
  if (
    !(orderReference && orderReference === invoiceReference) &&
    !(order.gtin && order.gtin === invoice.gtin)
  ) {
    return false
  }
  const orderedPack = packIdentity(packagingEvidence(order.name))
  const invoicedPack = packIdentity(packagingEvidence(invoice.name))
  return (
    !(orderedPack && invoicedPack && orderedPack !== invoicedPack) &&
    !(
      order.billingUnit &&
      invoice.billingUnit &&
      foldCatalogueText(order.billingUnit) !== foldCatalogueText(invoice.billingUnit)
    )
  )
}

export function reconcileSupplierInvoiceLines(
  order: SupplierPurchaseOrderDocument,
  ordered: readonly SupplierLinePosition[],
  invoice: SupplierPurchaseDocument
): { invoiceLine: SupplierLinePosition; orderLine: SupplierLinePosition }[] {
  if (order.supplierId !== invoice.supplierId || invoice.source !== 'invoice') {
    return []
  }
  const invoiced = merchandiseLinePositions(invoice)
  if (order.provenance === 'reconstructed') {
    if (order.sourceInvoiceId !== invoice.id || ordered.length !== invoiced.length) {
      return []
    }
    return invoiced.flatMap((invoiceLine, index) => {
      const orderLine = ordered[index]
      return orderLine?.fingerprint === invoiceLine.fingerprint ? [{ invoiceLine, orderLine }] : []
    })
  }
  return invoiced.flatMap((invoiceLine) => {
    const candidates = ordered.filter(({ line }) => sameOrderedItem(line, invoiceLine.line))
    return candidates.length === 1 && candidates[0]
      ? [{ invoiceLine, orderLine: candidates[0] }]
      : []
  })
}
