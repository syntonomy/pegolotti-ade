import type Database from '../sqlite/sync-database'

export function initializeRestaurantProductProposals(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS restaurantProductProposalSets (
      uid TEXT PRIMARY KEY,
      botId TEXT NOT NULL,
      productId TEXT NOT NULL REFERENCES restaurantProducts(id),
      revision INTEGER NOT NULL,
      fingerprint TEXT NOT NULL,
      completeAutomatically INTEGER NOT NULL CHECK (completeAutomatically IN (0, 1)),
      publicationBaseEvent INTEGER,
      nativeVersion INTEGER,
      synchronized INTEGER NOT NULL DEFAULT 0 CHECK (synchronized IN (0, 1))
    );
    CREATE INDEX IF NOT EXISTS restaurantProductProposalSetsByProduct
      ON restaurantProductProposalSets (productId, uid);
    CREATE TABLE IF NOT EXISTS restaurantProductProposalCandidates (
      uid TEXT NOT NULL REFERENCES restaurantProductProposalSets(uid),
      revision INTEGER NOT NULL,
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      supplierProductId TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('identique', 'autre_conditionnement', 'alternative')),
      evidence TEXT NOT NULL,
      conversionReservation TEXT,
      acceptedLinkId TEXT REFERENCES restaurantProductOffers(id),
      withdrawnAt TEXT,
      disposition TEXT CHECK (disposition IN ('rejected', 'deferred')),
      decidedAt TEXT,
      PRIMARY KEY (uid, revision, supplierId, supplierProductId)
    );
    CREATE INDEX IF NOT EXISTS restaurantProductProposalCandidatesByOffer
      ON restaurantProductProposalCandidates (supplierId, supplierProductId);
    CREATE INDEX IF NOT EXISTS restaurantProductProposalCandidatesByLink
      ON restaurantProductProposalCandidates (acceptedLinkId) WHERE acceptedLinkId IS NOT NULL;
  `)
  const columns = db.prepare('PRAGMA table_info(restaurantProductProposalCandidates)').all()
  if (!columns.some(({ name }) => name === 'conversionReservation')) {
    db.exec('ALTER TABLE restaurantProductProposalCandidates ADD COLUMN conversionReservation TEXT')
  }
  if (!columns.some(({ name }) => name === 'disposition')) {
    db.exec(`
      ALTER TABLE restaurantProductProposalCandidates ADD COLUMN disposition TEXT
        CHECK (disposition IN ('rejected', 'deferred'));
    `)
  }
  if (!columns.some(({ name }) => name === 'decidedAt')) {
    db.exec('ALTER TABLE restaurantProductProposalCandidates ADD COLUMN decidedAt TEXT')
  }
  if (
    !db
      .prepare('PRAGMA table_info(restaurantProductProposalSets)')
      .all()
      .some(({ name }) => name === 'publicationBaseEvent')
  ) {
    db.exec('ALTER TABLE restaurantProductProposalSets ADD COLUMN publicationBaseEvent INTEGER')
  }
}
