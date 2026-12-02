import type Database from '../sqlite/sync-database'

export const restaurantStockEventColumns = `commandId, revision, quantityMicros, deltaMicros, kind, correctsEventId,
  occurredAt, recordedAt, attestation`

export function initializeRestaurantInventory(db: Database): void {
  db.exec('SAVEPOINT restaurantStockRegisterUpgrade')
  try {
    // Keep the old counting API usable if the application returns to an earlier build.
    db.exec(`
    CREATE TABLE IF NOT EXISTS restaurantInventoryObservations (
      commandId TEXT PRIMARY KEY,
      productId TEXT NOT NULL REFERENCES restaurantProducts(id),
      identity TEXT NOT NULL,
      revision INTEGER NOT NULL,
      quantityMicros INTEGER NOT NULL CHECK (quantityMicros >= 0),
      occurredAt TEXT NOT NULL,
      recordedAt TEXT NOT NULL,
      attestation TEXT NOT NULL,
      UNIQUE (productId, identity, revision)
    );
    CREATE INDEX IF NOT EXISTS restaurantInventoryLatest
      ON restaurantInventoryObservations(productId, identity, occurredAt DESC, revision DESC);
    CREATE TABLE IF NOT EXISTS restaurantStockEvents (
      commandId TEXT PRIMARY KEY,
      productId TEXT NOT NULL,
      identity TEXT NOT NULL,
      revision INTEGER NOT NULL,
      quantityMicros INTEGER NOT NULL CHECK (quantityMicros >= 0),
      deltaMicros INTEGER NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('inventory','receipt','consumption','loss','correction')),
      correctsEventId TEXT REFERENCES restaurantStockEvents(commandId),
      occurredAt TEXT NOT NULL,
      recordedAt TEXT NOT NULL,
      attestation TEXT NOT NULL,
      UNIQUE (productId, identity, revision)
    );
    CREATE INDEX IF NOT EXISTS restaurantStockCorrectionTarget
      ON restaurantStockEvents(correctsEventId) WHERE correctsEventId IS NOT NULL;
    CREATE TRIGGER IF NOT EXISTS restaurantStockRecordInventory
      AFTER INSERT ON restaurantInventoryObservations BEGIN
        INSERT INTO restaurantStockEvents (${restaurantStockEventColumns}, productId, identity)
        VALUES (NEW.commandId, COALESCE((SELECT MAX(revision) FROM restaurantStockEvents
          WHERE productId = NEW.productId AND identity = NEW.identity), 0) + 1,
          NEW.quantityMicros, 0, 'inventory', NULL, NEW.occurredAt, NEW.recordedAt,
          NEW.attestation, NEW.productId, NEW.identity);
      END;
    INSERT INTO restaurantStockEvents (${restaurantStockEventColumns}, productId, identity)
      SELECT commandId, revision, quantityMicros, 0, 'inventory', NULL, occurredAt, recordedAt,
             attestation, productId, identity FROM restaurantInventoryObservations AS old
      WHERE NOT EXISTS (SELECT 1 FROM restaurantStockEvents WHERE commandId = old.commandId);
    `)
    db.exec('RELEASE restaurantStockRegisterUpgrade')
  } catch (error) {
    db.exec('ROLLBACK TO restaurantStockRegisterUpgrade; RELEASE restaurantStockRegisterUpgrade')
    throw error
  }
}
