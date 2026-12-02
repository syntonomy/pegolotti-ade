import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'

export function normalizeSupplierGtin(value: string): string | undefined {
  if (!/^(?:\d{8}|\d{12,14})$/.test(value)) {
    return undefined
  }
  const gtin = value.padStart(14, '0')
  const sum = [...gtin].reduce(
    (total, digit, index) => total + Number(digit) * (index % 2 ? 1 : 3),
    0
  )
  return sum % 10 === 0 && /[1-9]/.test(gtin) ? gtin : undefined
}

export function catalogueProductGtins(product: PegolottiCatalogueProduct): string[] {
  const codes = (product.attributes ?? [])
    .filter(
      ({ name, value }) =>
        typeof name === 'string' &&
        typeof value === 'string' &&
        /^(?:EAN(?:[- ]?\d+)?|GTIN(?:[- ]?\d+)?|code.barres)$/i.test(name.trim())
    )
    .flatMap(({ value }) => value.split(/[,;\s]+/).map(normalizeSupplierGtin))
    .filter((code): code is string => code !== undefined)
  const tradeCode = product.identity?.tradeItemGtin
  const verified = tradeCode && normalizeSupplierGtin(tradeCode)
  return [...new Set(verified ? [...codes, verified] : codes)]
}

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
