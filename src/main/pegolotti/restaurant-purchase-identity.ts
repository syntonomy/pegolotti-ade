import type { PegolottiLiveSupplierId, PegolottiOrderLine } from '../../shared/pegolotti'
import { packIdentity } from './restaurant-purchase-packaging'
import { foldCatalogueText } from './supplier-catalogue'
import { normalizeSupplierGtin } from './supplier-catalogue-gtins'
import { packagingEvidence } from './supplier-document-prices'

export function purchaseProductKey(
  supplierId: PegolottiLiveSupplierId,
  line: PegolottiOrderLine
): string {
  const reference = line.reference?.trim().toUpperCase() || null
  const gtin = line.gtin && normalizeSupplierGtin(line.gtin)
  const name = foldCatalogueText(line.name.normalize('NFKC')).trim().replace(/\s+/g, ' ')
  return JSON.stringify([
    supplierId,
    'purchase',
    reference,
    gtin ?? null,
    packIdentity(packagingEvidence(name)),
    reference || gtin ? null : name
  ])
}
