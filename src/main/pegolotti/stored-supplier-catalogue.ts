import { foldCatalogueText } from './supplier-catalogue'
import type { PegolottiPrice, PegolottiSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import { readCurrentPrice, readSupplierId } from './supplier-snapshot'

export function readSupplierCatalogue(
  db: Database,
  ids: readonly PegolottiSupplierId[],
  supplierId: PegolottiSupplierId,
  query: string,
  limit: number
): { total: number; prices: PegolottiPrice[] } {
  readSupplierId(supplierId, ids)
  if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
    throw new Error('Nombre de résultats catalogue demandé invalide.')
  }
  db.function('fold_catalogue_text', foldCatalogueText)
  // A profile binds each supplier to one verified account; the primary key scopes this lookup.
  const rows = db
    .prepare(`
      SELECT supplierId, reference, name, unit, amountCents, previousAmountCents, observedAt,
        taxBasis, sourceUrl, variant, packaging, promotion, category, count(*) OVER () AS total
      FROM prices WHERE supplierId = ? AND instr(fold_catalogue_text(
        reference || ' ' || name || ' ' || coalesce(variant, '') || ' ' ||
        coalesce(packaging, '') || ' ' || coalesce(category, '')
      ), ?) > 0
      ORDER BY reference LIMIT ?
    `)
    .all(supplierId, foldCatalogueText(query.trim()), limit)
  return {
    total: Number(rows[0]?.total ?? 0),
    prices: rows.map((row) => readCurrentPrice(row, ids))
  }
}
