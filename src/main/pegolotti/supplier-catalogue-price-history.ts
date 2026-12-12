import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'

// Records each catalogue price change as a portal price observation, so the price history and
// movements screens cover suppliers whose collection does not read prices itself.
export function cataloguePriceObservationWriter(
  db: Database,
  supplierId: PegolottiLiveSupplierId
): (product: PegolottiCatalogueProduct) => void {
  if (db.prepare('SELECT 1 FROM prices WHERE supplierId = ? LIMIT 1').get(supplierId)) {
    return () => undefined
  }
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
  `)
  return (product) => {
    const { amountCents } = product
    if (
      typeof amountCents !== 'number' ||
      !Number.isSafeInteger(amountCents) ||
      amountCents < 0 ||
      product.fulfillment != null ||
      (product.prices?.length ?? 0) > 1
    ) {
      return
    }
    save.run(
      supplierId,
      product.reference || product.id,
      product.name,
      product.unit ?? product.packaging ?? '',
      amountCents,
      product.observedAt,
      product.taxBasis ?? null,
      product.sourceUrl ?? null,
      product.variant ?? null,
      product.packaging ?? null,
      product.promotion ?? null,
      product.category ?? null
    )
  }
}
