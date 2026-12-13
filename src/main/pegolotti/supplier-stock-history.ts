import { createHash } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  PEGOLOTTI_MAX_PUBLISHED_STOCK_QUANTITY,
  isPegolottiPlaceholderStockQuantity,
  pegolottiPublishedStockQuantity,
  type PegolottiCatalogueProduct,
  type PegolottiSupplierStockEvidence,
  type PegolottiStockObservation
} from '../../shared/pegolotti-catalogue'
import type Database from '../sqlite/sync-database'
import { readPegolottiCatalogueProduct } from './product-measurements'
import { readBoundSupplierAccount } from './supplier-account-binding'
import type { SupplierCatalogueProduct } from './supplier-adapter'

function accountProof(accountKey: string): string {
  return createHash('sha256').update(accountKey).digest('hex')
}

function comparableReference(
  supplierId: PegolottiLiveSupplierId,
  product: SupplierCatalogueProduct
): string {
  const scope =
    supplierId === 'metro'
      ? ['Halle METRO', 'Mode de retrait METRO'].map(
          (name) => product.attributes?.find((attribute) => attribute.name === name)?.value
        )
      : []
  return JSON.stringify([
    product.reference,
    product.variant,
    product.packaging,
    product.unit,
    ...scope
  ])
}

export function canRefreshSupplierStock(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  accountKey: string,
  sourceVersion: number
): boolean {
  if (readBoundSupplierAccount(db, supplierId) !== accountKey) {
    return false
  }
  const current = db
    .prepare(`
    SELECT stockChecked, status, updatedAt FROM supplierCatalogueImports
    WHERE supplierId = ? AND sourceVersion = ?
  `)
    .get(supplierId, sourceVersion)
  if (!current || current.stockChecked !== 1) {
    return true
  }
  const today = new Date().toISOString().slice(0, 10)
  const checkedToday = current.status === 'complete' && String(current.updatedAt).startsWith(today)
  return (
    !checkedToday &&
    Boolean(
      db
        .prepare(`
    SELECT 1 FROM supplierStockObservations WHERE supplierId = ? AND accountProof = ? LIMIT 1
  `)
        .get(supplierId, accountProof(accountKey))
    )
  )
}

export function initializeSupplierStockHistory(db: Database): void {
  const schema = db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'supplierStockObservations'")
  if (schema.get()) {
    return
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    if (!schema.get()) {
      db.exec(`
        CREATE TABLE supplierStockObservations (
          supplierId TEXT NOT NULL REFERENCES suppliers(id), accountProof TEXT NOT NULL,
          productId TEXT NOT NULL, referenceFormat TEXT NOT NULL, observedAt TEXT NOT NULL,
          lastSeenAt TEXT NOT NULL, reportedQuantity INTEGER NOT NULL, orderAllowed INTEGER,
          outOfStockOrderAllowed INTEGER,
          PRIMARY KEY (supplierId, accountProof, productId, referenceFormat, observedAt)
        );
      `)
      seedStockHistory(db)
    }
    db.exec('COMMIT')
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

function seedStockHistory(db: Database): void {
  const saved = db
    .prepare(`
    SELECT catalogue.document, catalogue.supplierId, account.accountKey
    FROM supplierCatalogueProducts AS catalogue
    JOIN supplierAccounts AS account ON account.supplierId = catalogue.supplierId
    WHERE json_valid(catalogue.document)
      AND json_type(catalogue.document, '$.stockEvidence.reportedQuantity') = 'integer'
  `)
    .all()
  const writers = new Map<PegolottiLiveSupplierId, ReturnType<typeof supplierStockWriter>>()
  for (const { document, supplierId, accountKey } of saved) {
    if (typeof accountKey === 'string') {
      const product = readPegolottiCatalogueProduct(document)
      if (supplierId !== product.supplierId) {
        continue
      }
      let write = writers.get(product.supplierId)
      if (!write) {
        write = supplierStockWriter(db, product.supplierId, accountKey)
        writers.set(product.supplierId, write)
      }
      write(product, product.observedAt)
    }
  }
}

export function supplierStockWriter(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  accountKey: string | undefined
): (product: SupplierCatalogueProduct, observedAt: string) => void {
  if (!accountKey || readBoundSupplierAccount(db, supplierId) !== accountKey) {
    return () => undefined
  }
  const proof = accountProof(accountKey)
  const save = db.prepare(`
    INSERT INTO supplierStockObservations(supplierId,accountProof,productId,referenceFormat,
      observedAt,lastSeenAt,reportedQuantity,orderAllowed,outOfStockOrderAllowed)
    SELECT ?1, ?2, ?3, ?4,
      CASE WHEN previous.reportedQuantity IS ?6 AND previous.orderAllowed IS ?7
        AND previous.outOfStockOrderAllowed IS ?8 THEN previous.observedAt ELSE ?5 END,
      ?5, ?6, ?7, ?8
    FROM (SELECT 1) AS observation
    LEFT JOIN (
      SELECT observedAt, lastSeenAt, reportedQuantity, orderAllowed, outOfStockOrderAllowed
      FROM supplierStockObservations WHERE supplierId = ?1 AND accountProof = ?2
        AND productId = ?3 AND referenceFormat = ?4 ORDER BY observedAt DESC LIMIT 1
    ) AS previous ON 1 = 1
    WHERE previous.lastSeenAt IS NULL OR previous.lastSeenAt < ?5
    ON CONFLICT(supplierId, accountProof, productId, referenceFormat, observedAt)
      DO UPDATE SET lastSeenAt = excluded.lastSeenAt
  `)
  return (product, observedAt) => {
    const stock = product.stockEvidence
    const quantity = pegolottiPublishedStockQuantity(stock?.reportedQuantity)
    const at = Date.parse(observedAt)
    if (
      !product.id ||
      product.id.length > 240 ||
      !stock ||
      quantity === null ||
      !Number.isFinite(at) ||
      at > Date.now()
    ) {
      return
    }
    const flag = (value: boolean | null) => (typeof value === 'boolean' ? Number(value) : null)
    save.run(
      supplierId,
      proof,
      product.id,
      comparableReference(supplierId, product),
      new Date(at).toISOString(),
      quantity,
      flag(stock.orderAllowed),
      flag(stock.outOfStockOrderAllowed)
    )
  }
}

export function readSupplierStockHistory(
  db: Database,
  product: PegolottiCatalogueProduct
): PegolottiStockObservation[] {
  const { supplierId, id } = product
  const accountKey = readBoundSupplierAccount(db, supplierId)
  if (!accountKey) {
    return []
  }
  const flag = (value: unknown): PegolottiSupplierStockEvidence['orderAllowed'] =>
    value === 1 ? true : value === 0 ? false : null
  return (
    db
      .prepare(`
    SELECT observedAt, lastSeenAt, reportedQuantity, orderAllowed, outOfStockOrderAllowed
    FROM supplierStockObservations WHERE supplierId = ? AND accountProof = ?
      AND productId = ? AND referenceFormat = ? AND reportedQuantity BETWEEN 0 AND ?
    ORDER BY observedAt DESC LIMIT 1000
  `)
      .all(
        supplierId,
        accountProof(accountKey),
        id,
        comparableReference(supplierId, product),
        PEGOLOTTI_MAX_PUBLISHED_STOCK_QUANTITY
      )
      // Older builds stored placeholder and oversold counts; they are not quantities to show.
      .filter((row) => !isPegolottiPlaceholderStockQuantity(Number(row.reportedQuantity)))
      .toReversed()
      .map((row) => ({
        observedAt: String(row.observedAt),
        lastSeenAt: String(row.lastSeenAt),
        reportedQuantity: Number(row.reportedQuantity),
        orderAllowed: flag(row.orderAllowed),
        outOfStockOrderAllowed: flag(row.outOfStockOrderAllowed)
      }))
  )
}
