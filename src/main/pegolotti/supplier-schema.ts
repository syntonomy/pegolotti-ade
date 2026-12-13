import type Database from '../sqlite/sync-database'
import { initializeSupplierInvoiceCadenceSchema } from './supplier-invoice-download-cadence'
import { initializeSupplierCatalogueProducts } from './supplier-catalogue-products'
import { initializePegolottiBasketDraft } from './basket-draft'
import { initializeSupplierPromotionSchema } from './supplier-promotion-storage'
import { initializePegolottiCommercialModules } from './commercial-module-store'
import { MetroInvoiceBackfillStore } from './metro-invoice-backfill-store'
import { initializeSupplierDocumentRecoveryState } from './supplier-document-recovery-state'
import { initializeSupplierInvoiceVersions } from './supplier-invoice-versions'
import { initializeSupplierInvoiceRelations } from './supplier-invoice-relation-schema'
import { requalifyStoredCatalogueProducts } from './catalogue-product-quality-migration'

const schema = `
  CREATE TABLE IF NOT EXISTS suppliers (
    id TEXT PRIMARY KEY, revision INTEGER NOT NULL DEFAULT -1,
    status TEXT NOT NULL DEFAULT 'idle', error TEXT,
    lastSyncedAt TEXT, nextRunAt TEXT, monitoring INTEGER NOT NULL DEFAULT 0
  );
  CREATE TABLE IF NOT EXISTS supplierAccounts (
    supplierId TEXT PRIMARY KEY REFERENCES suppliers(id), accountKey TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS supplierSchedulerMigrations (
    supplierId TEXT PRIMARY KEY REFERENCES suppliers(id)
  );
  CREATE TABLE IF NOT EXISTS supplierRuns (
    id TEXT PRIMARY KEY, supplierId TEXT NOT NULL REFERENCES suppliers(id),
    trigger TEXT NOT NULL, status TEXT NOT NULL, startedAt TEXT NOT NULL, finishedAt TEXT,
    priceCount INTEGER, priceChanges INTEGER, invoiceCount INTEGER, message TEXT
  );
  CREATE INDEX IF NOT EXISTS supplierRunsByTime ON supplierRuns (supplierId, startedAt DESC);
  CREATE TABLE IF NOT EXISTS prices (
    supplierId TEXT NOT NULL REFERENCES suppliers(id), reference TEXT NOT NULL,
    name TEXT NOT NULL, unit TEXT NOT NULL, amountCents INTEGER NOT NULL,
    previousAmountCents INTEGER, observedAt TEXT NOT NULL,
    PRIMARY KEY (supplierId, reference)
  );
  CREATE TABLE IF NOT EXISTS priceObservations (
    supplierId TEXT NOT NULL REFERENCES suppliers(id), reference TEXT NOT NULL,
    revision INTEGER NOT NULL, name TEXT NOT NULL, unit TEXT NOT NULL,
    amountCents INTEGER NOT NULL, currency TEXT NOT NULL, observedAt TEXT NOT NULL,
    PRIMARY KEY (supplierId, reference, revision)
  );
  CREATE INDEX IF NOT EXISTS priceObservationsByDate ON priceObservations (observedAt);
  CREATE TABLE IF NOT EXISTS invoices (
    id TEXT PRIMARY KEY, supplierId TEXT NOT NULL REFERENCES suppliers(id),
    number TEXT NOT NULL, issuedOn TEXT NOT NULL, totalCents INTEGER NOT NULL,
    currency TEXT NOT NULL, pdf BLOB NOT NULL,
    UNIQUE (supplierId, number)
  );
`

export function initializeSupplierSchema(db: Database): void {
  db.exec(schema)
  initializeSupplierDocumentRecoveryState(db)
  initializeSupplierInvoiceCadenceSchema(db)
  MetroInvoiceBackfillStore.initialize(db)
  initializeSupplierCatalogueProducts(db)
  initializePegolottiBasketDraft(db)
  initializeSupplierPromotionSchema(db)
  db.exec('BEGIN IMMEDIATE')
  const version = Number(db.prepare('PRAGMA user_version').get()?.user_version)
  if (version < 1) {
    db.exec(`
      ALTER TABLE prices ADD COLUMN taxBasis TEXT;
      ALTER TABLE prices ADD COLUMN sourceUrl TEXT;
      ALTER TABLE priceObservations ADD COLUMN taxBasis TEXT;
      ALTER TABLE priceObservations ADD COLUMN sourceUrl TEXT;
      CREATE TABLE invoiceMigration (
        id TEXT PRIMARY KEY, supplierId TEXT NOT NULL REFERENCES suppliers(id),
        number TEXT NOT NULL, issuedOn TEXT, totalCents INTEGER,
        currency TEXT NOT NULL, pdf BLOB NOT NULL,
        UNIQUE (supplierId, number)
      );
      INSERT INTO invoiceMigration (id, supplierId, number, issuedOn, totalCents, currency, pdf)
        SELECT id, supplierId, number, issuedOn, totalCents, currency, pdf FROM invoices;
      DROP TABLE invoices;
      ALTER TABLE invoiceMigration RENAME TO invoices;
    `)
  }
  if (version < 2) {
    db.exec(`
      ALTER TABLE prices ADD COLUMN variant TEXT;
      ALTER TABLE prices ADD COLUMN packaging TEXT;
      ALTER TABLE prices ADD COLUMN promotion TEXT CHECK (promotion IN ('active', 'inactive'));
      ALTER TABLE prices ADD COLUMN category TEXT;
      ALTER TABLE priceObservations ADD COLUMN variant TEXT;
      ALTER TABLE priceObservations ADD COLUMN packaging TEXT;
      ALTER TABLE priceObservations ADD COLUMN promotion TEXT CHECK (promotion IN ('active', 'inactive'));
      ALTER TABLE priceObservations ADD COLUMN category TEXT;
      PRAGMA user_version = 2;
    `)
  }
  if (version < 3) {
    db.exec(`
      CREATE TABLE invoiceSourceMigration (
        id TEXT PRIMARY KEY, supplierId TEXT NOT NULL REFERENCES suppliers(id),
        number TEXT, issuedOn TEXT, totalCents INTEGER, currency TEXT NOT NULL, pdf BLOB NOT NULL,
        source TEXT NOT NULL DEFAULT 'portal', fileName TEXT,
        CHECK ((source = 'portal' AND number IS NOT NULL AND fileName IS NULL)
          OR (source = 'manual' AND number IS NULL AND fileName IS NOT NULL)),
        UNIQUE (supplierId, number)
      );
      INSERT INTO invoiceSourceMigration (id, supplierId, number, issuedOn, totalCents, currency, pdf)
        SELECT id, supplierId, number, issuedOn, totalCents, currency, pdf FROM invoices;
      DROP TABLE invoices;
      ALTER TABLE invoiceSourceMigration RENAME TO invoices;
      PRAGMA user_version = 3;
    `)
  }
  if (version < 4) {
    db.exec(`
      ALTER TABLE supplierCatalogueImports ADD COLUMN sourceVersion INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE supplierCatalogueImports ADD COLUMN batches INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE supplierCatalogueImports ADD COLUMN inspectedCount INTEGER NOT NULL DEFAULT 0;
      ALTER TABLE supplierCatalogueImports ADD COLUMN expectedCount INTEGER;
      PRAGMA user_version = 4;
    `)
  }
  if (version < 5) {
    db.exec(`
      WITH observations AS (
        SELECT rowid, amountCents, observedAt, sourceUrl,
          LAG(amountCents) OVER comparablePrices AS previousAmount,
          LAG(observedAt) OVER comparablePrices AS previousDate,
          LAG(sourceUrl) OVER comparablePrices AS previousSourceUrl
        FROM priceObservations
        WINDOW comparablePrices AS (
          PARTITION BY supplierId, reference, currency, unit, taxBasis, variant, packaging,
            promotion IS 'active'
          ORDER BY revision
        )
      )
      DELETE FROM priceObservations
      WHERE rowid IN (
        SELECT rowid FROM observations
        WHERE amountCents = previousAmount AND observedAt >= previousDate
          AND sourceUrl IS previousSourceUrl
      );
      PRAGMA user_version = 5;
    `)
  }
  initializeSupplierInvoiceVersions(db)
  initializeSupplierInvoiceRelations(db)
  if (version < 6) {
    db.exec(`
      ALTER TABLE supplierSchedulerMigrations ADD COLUMN dailyCadence INTEGER NOT NULL DEFAULT 0;
      PRAGMA user_version = 6;
    `)
  }
  const previousSettingsBinding = db
    .prepare(
      "SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'restaurantBasketArchive'"
    )
    .get()
    ? db.prepare('SELECT binding FROM restaurantBasketArchive WHERE id = 1').get()?.binding
    : undefined
  initializePegolottiCommercialModules(
    db,
    typeof previousSettingsBinding === 'string' ? previousSettingsBinding : undefined
  )
  if (version < 7) {
    db.exec(`
      DROP TABLE IF EXISTS restaurantBasketArchive;
      DROP TABLE IF EXISTS offerInboxDecisions;
      DROP TABLE IF EXISTS localSupplierOfferVersions;
      PRAGMA user_version = 7;
    `)
  }
  if (version < 8) {
    requalifyStoredCatalogueProducts(db)
    db.exec('PRAGMA user_version = 8')
  }
  // Older builds still open this file, so the run kind is a tolerated extra column, not a version.
  const runColumns = db.prepare('PRAGMA table_info(supplierRuns)').all()
  for (const column of ['documentsOnly', 'startup']) {
    if (!runColumns.some(({ name }) => name === column)) {
      db.exec(`ALTER TABLE supplierRuns ADD COLUMN ${column} INTEGER NOT NULL DEFAULT 0`)
    }
  }
  db.exec('COMMIT')
}
