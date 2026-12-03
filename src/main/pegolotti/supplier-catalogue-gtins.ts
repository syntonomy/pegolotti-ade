import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'

import { catalogueProductGtins } from './supplier-product-gtins'
export { normalizeSupplierGtin, catalogueProductGtins } from './supplier-product-gtins'

export function catalogueGtinWriter(db: Database) {
  const remove = db.prepare(
    'DELETE FROM supplierCatalogueGtins WHERE supplierId = ? AND productId = ?'
  )
  const insert = db.prepare(`
    INSERT OR IGNORE INTO supplierCatalogueGtins (supplierId, productId, gtin) VALUES (?, ?, ?)
  `)
  return (product: PegolottiCatalogueProduct): void => {
    remove.run(product.supplierId, product.id)
    for (const gtin of catalogueProductGtins(product)) {
      insert.run(product.supplierId, product.id, gtin)
    }
  }
}

export function initializeSupplierCatalogueGtins(db: Database): void {
  if (
    db
      .prepare(
        "SELECT 1 FROM sqlite_master WHERE type = 'index' AND name = 'supplierCatalogueGtinsByCode'"
      )
      .get()
  ) {
    return
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(`
      CREATE TABLE IF NOT EXISTS supplierCatalogueGtins (
        supplierId TEXT NOT NULL, productId TEXT NOT NULL, gtin TEXT NOT NULL,
        PRIMARY KEY (supplierId, gtin, productId),
        FOREIGN KEY (supplierId, productId) REFERENCES supplierCatalogueProducts (supplierId, id)
          ON DELETE CASCADE
      );
      CREATE INDEX IF NOT EXISTS supplierCatalogueGtinsByProduct
        ON supplierCatalogueGtins (supplierId, productId);
      CREATE INDEX IF NOT EXISTS supplierCatalogueGtinsByCode
        ON supplierCatalogueGtins (gtin, supplierId, productId);
    `)
    const write = catalogueGtinWriter(db)
    const previousProducts = db.prepare(`
      SELECT document FROM supplierCatalogueProducts WHERE json_valid(document)
      AND json_type(document, '$.attributes') = 'array'
    `)
    for (const { document } of previousProducts.iterate()) {
      write(JSON.parse(String(document)) as PegolottiCatalogueProduct)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
