import type Database from '../sqlite/sync-database'
import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import { catalogueProductQualityIssues } from './catalogue-product-quality'

export function requalifyStoredCatalogueProducts(db: Database): void {
  for (const table of [
    'supplierCatalogueProducts',
    'supplierPromotionProducts',
    'supplierPromotionPeriods'
  ]) {
    const update = db.prepare(`UPDATE ${table} SET document = CASE WHEN ? IS NULL
      THEN json_remove(document, '$.qualityIssues')
      ELSE json_set(document, '$.qualityIssues', json(?)) END WHERE rowid = ?`)
    for (const row of db.prepare(`SELECT rowid AS qualityRowId, document FROM ${table}`).all()) {
      const product: PegolottiCatalogueProduct = JSON.parse(String(row.document))
      const issues = catalogueProductQualityIssues(product)
      const next = issues.length ? JSON.stringify(issues) : null
      const previous = product.qualityIssues?.length ? JSON.stringify(product.qualityIssues) : null
      if (next !== previous) {
        update.run(next, next, row.qualityRowId)
      }
    }
  }
}
