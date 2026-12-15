import type Database from '../sqlite/sync-database'

export function initializeRestaurantProductReviewWork(db: Database): void {
  db.exec(`CREATE TABLE IF NOT EXISTS restaurantProductReviewArticles (
    scope TEXT NOT NULL, productId TEXT NOT NULL, revision TEXT NOT NULL,
    outcome TEXT, summary TEXT, examinedSuppliers TEXT, completedAt TEXT,
    articleReadAt TEXT, searches TEXT NOT NULL DEFAULT '[]',
    attempts INTEGER NOT NULL DEFAULT 0, retryAt INTEGER NOT NULL DEFAULT 0, lastError TEXT,
    assigned INTEGER NOT NULL DEFAULT 0, publicationError TEXT,
    sessionId TEXT, clientMessageId TEXT, fingerprint TEXT,
    PRIMARY KEY (scope, productId)
  )`)
  if (
    !db
      .prepare('PRAGMA table_info(restaurantProductReviewArticles)')
      .all()
      .some(({ name }) => name === 'searches')
  ) {
    db.exec(
      "ALTER TABLE restaurantProductReviewArticles ADD COLUMN searches TEXT NOT NULL DEFAULT '[]'"
    )
  }
  if (
    !db
      .prepare('PRAGMA table_info(restaurantProductReviewArticles)')
      .all()
      .some(({ name }) => name === 'publicationError')
  ) {
    db.exec('ALTER TABLE restaurantProductReviewArticles ADD COLUMN publicationError TEXT')
  }
  const columns = db.prepare('PRAGMA table_info(restaurantProductReviewArticles)').all()
  for (const [name, type] of [
    ['phase', 'TEXT'],
    ['localAssignment', 'TEXT'],
    ['localReads', "TEXT NOT NULL DEFAULT '[]'"],
    ['localReadFacts', "TEXT NOT NULL DEFAULT '{}'"],
    ['localPublicationErrors', "TEXT NOT NULL DEFAULT '{}'"],
    ['localReceipt', 'TEXT'],
    ['evidence', 'TEXT'],
    ['concludedAt', 'TEXT']
  ]) {
    if (!columns.some((column) => column.name === name)) {
      db.exec(`ALTER TABLE restaurantProductReviewArticles ADD COLUMN ${name} ${type}`)
    }
  }
  // When a supplier is withdrawn, a conclusion reopened for a newer one counts again from its own date.
  if (!columns.some((column) => column.name === 'concludedAt')) {
    db.exec('UPDATE restaurantProductReviewArticles SET concludedAt = completedAt')
  }
}
