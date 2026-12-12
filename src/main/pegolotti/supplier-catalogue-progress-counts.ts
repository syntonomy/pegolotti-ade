import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type Database from '../sqlite/sync-database'
import type { SupplierCataloguePage } from './supplier-adapter'

export function countCataloguePage(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  page: SupplierCataloguePage
) {
  const { progress } = page
  const insert = db.prepare(`
    INSERT INTO supplierCatalogueInspectedVariants (supplierId, variantId, incomplete)
    VALUES (?, ?, ?) ON CONFLICT (supplierId, variantId) DO NOTHING
  `)
  if (!progress || !('variants' in progress)) {
    // A product listed in several categories is counted once per scan.
    const repeated = page.products.filter(
      ({ id }) => Number(insert.run(supplierId, `product:${id}`, 0).changes) === 0
    ).length
    return {
      unit: progress ? ('products' as const) : null,
      inspected: Math.max(0, (progress?.inspected ?? page.products.length) - repeated),
      missing: page.missingProducts ?? null
    }
  }
  const recover = db.prepare(`
    UPDATE supplierCatalogueInspectedVariants SET incomplete = 0
    WHERE supplierId = ? AND variantId = ? AND incomplete = 1
  `)
  let inspected = 0
  let missing = 0
  for (const { id, incomplete } of progress.variants) {
    if (Number(insert.run(supplierId, id, Number(incomplete)).changes) === 1) {
      inspected += 1
      missing += Number(incomplete)
    } else if (!incomplete) {
      missing -= Number(recover.run(supplierId, id).changes)
    }
  }
  return { unit: 'variants' as const, inspected, missing }
}
