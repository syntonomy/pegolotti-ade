import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'

// The delivery price is the one orders use; a pickup price alone is not tracked.
function trackedCataloguePrice(product: PegolottiCatalogueProduct) {
  const prices = product.prices ?? []
  if (prices.length > 1) {
    const delivery = prices.filter(({ fulfillment }) => fulfillment === 'delivery')
    return delivery.length === 1 ? delivery[0]! : null
  }
  return product.fulfillment == null || product.fulfillment === 'delivery' ? product : null
}

// Records each catalogue price change as a portal price observation, for suppliers whose
// collection does not read prices itself (adapter flag catalogueRecordsPrices).
export function cataloguePriceObservationWriter(
  db: Database,
  supplierId: PegolottiLiveSupplierId
): (product: PegolottiCatalogueProduct) => 'unchanged' | 'recorded' | 'changed' | null {
  const save = db.prepare(`
    INSERT INTO priceObservations (supplierId, reference, revision, name, unit, amountCents,
      currency, observedAt, taxBasis, sourceUrl, variant, packaging, promotion, category)
    SELECT ?1, ?2, COALESCE((SELECT MAX(revision) FROM priceObservations
        WHERE supplierId = ?1 AND reference = ?2), 0) + 1,
      ?3, ?4, ?5, 'EUR', ?6, ?7, ?8, ?9, ?10, ?11, ?12
    WHERE ?5 IS NOT (
      SELECT previous.amountCents FROM priceObservations AS previous
      WHERE previous.supplierId = ?1 AND previous.reference = ?2 AND previous.unit = ?4
        AND previous.currency = 'EUR' AND previous.taxBasis IS ?7 AND previous.variant IS ?9
        AND previous.packaging IS ?10
        AND (previous.promotion IS 'active') = (?11 IS 'active')
      ORDER BY previous.revision DESC LIMIT 1
    )
    RETURNING revision
  `)
  return (product) => {
    const price = trackedCataloguePrice(product)
    const amountCents = price?.amountCents
    if (typeof amountCents !== 'number' || !Number.isSafeInteger(amountCents) || amountCents < 0) {
      return null
    }
    const saved = save.get(
      supplierId,
      product.reference || product.id,
      product.name,
      product.unit ?? product.packaging ?? '',
      amountCents,
      product.observedAt,
      price?.taxBasis ?? product.taxBasis ?? null,
      product.sourceUrl ?? null,
      product.variant ?? null,
      product.packaging ?? null,
      product.promotion ?? null,
      product.category ?? null
    )
    return !saved ? 'unchanged' : Number(saved.revision) > 1 ? 'changed' : 'recorded'
  }
}
