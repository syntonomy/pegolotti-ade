import { createHash } from 'node:crypto'
import type { PegolottiSupplierId } from '../../shared/pegolotti'
import type { PegolottiInvoiceVersionPage } from '../../shared/pegolotti-invoice-versions'
import type Database from '../sqlite/sync-database'
import { SupplierLoginRequired, type SupplierInvoice } from './supplier-adapter'
import { readBoundSupplierAccount } from './supplier-account-binding'

export function initializeSupplierInvoiceVersions(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS supplierInvoiceVersionFiles (
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      accountKey TEXT NOT NULL,
      hash TEXT NOT NULL,
      pdf BLOB NOT NULL,
      PRIMARY KEY (supplierId, accountKey, hash)
    );
    CREATE TABLE IF NOT EXISTS supplierInvoiceVersions (
      id TEXT PRIMARY KEY,
      supplierId TEXT NOT NULL REFERENCES suppliers(id),
      accountKey TEXT NOT NULL,
      sourceId TEXT NOT NULL,
      originalId TEXT NOT NULL REFERENCES invoices(id),
      hash TEXT NOT NULL,
      fileHash TEXT,
      relation TEXT NOT NULL CHECK (relation IN ('identical', 'different-pdf', 'unverified')),
      number TEXT NOT NULL,
      issuedOn TEXT,
      totalCents INTEGER,
      currency TEXT NOT NULL,
      observedAt TEXT NOT NULL,
      runId TEXT NOT NULL REFERENCES supplierRuns(id),
      UNIQUE (supplierId, accountKey, sourceId, hash),
      FOREIGN KEY (supplierId, accountKey, fileHash)
        REFERENCES supplierInvoiceVersionFiles(supplierId, accountKey, hash),
      CHECK ((relation = 'unverified') = (accountKey = '')),
      CHECK ((relation = 'identical' AND fileHash IS NULL)
        OR (relation <> 'identical' AND fileHash IS NOT NULL AND fileHash = hash))
    );
    CREATE INDEX IF NOT EXISTS supplierInvoiceVersionsByOriginal
      ON supplierInvoiceVersions(supplierId, accountKey, originalId, fileHash)
      WHERE relation = 'different-pdf';
  `)
}

const INVOICE_VERSIONS_PER_PAGE = 12

export function listSupplierInvoiceVersions(
  db: Database,
  supplierId: PegolottiSupplierId,
  invoiceId: string,
  before = Number.MAX_SAFE_INTEGER
): PegolottiInvoiceVersionPage {
  const result = db
    .prepare(`
      WITH files AS (
        SELECT MIN(version.rowid) AS firstObservation
        FROM supplierInvoiceVersions AS version
        JOIN supplierAccounts AS account
          ON account.supplierId = version.supplierId AND account.accountKey = version.accountKey
        WHERE version.supplierId = ? AND version.originalId = ? AND version.relation = 'different-pdf'
        GROUP BY version.fileHash
      )
      SELECT version.rowid AS cursor, id, number, issuedOn, observedAt, totalCents, currency
      FROM files JOIN supplierInvoiceVersions AS version ON version.rowid = files.firstObservation
      WHERE version.rowid < ? ORDER BY version.rowid DESC LIMIT ?
    `)
    .all(
      supplierId,
      invoiceId,
      before,
      INVOICE_VERSIONS_PER_PAGE + 1
    ) as (PegolottiInvoiceVersionPage['items'][number] & {
    cursor: number
  })[]
  const shown = result.slice(0, INVOICE_VERSIONS_PER_PAGE)
  return {
    items: shown.map(({ id, number, issuedOn, observedAt, totalCents, currency }) => ({
      id,
      number,
      issuedOn,
      observedAt,
      totalCents,
      currency
    })),
    nextBefore: result.length > shown.length ? shown.at(-1)!.cursor : null
  }
}

export function readSupplierInvoiceVersionPdf(
  db: Database,
  supplierId: PegolottiSupplierId,
  invoiceId: string,
  versionId: string
): Uint8Array {
  const row = db
    .prepare(`
      SELECT file.pdf
      FROM supplierInvoiceVersions AS version
      JOIN supplierAccounts AS account
        ON account.supplierId = version.supplierId AND account.accountKey = version.accountKey
      JOIN supplierInvoiceVersionFiles AS file
        ON file.supplierId = version.supplierId AND file.accountKey = version.accountKey
        AND file.hash = version.fileHash
      WHERE version.supplierId = ? AND version.originalId = ? AND version.id = ?
        AND version.relation = 'different-pdf'
    `)
    .get(supplierId, invoiceId, versionId)
  if (!(row?.pdf instanceof Uint8Array)) {
    throw new Error('Cette version du PDF est indisponible pour cette facture.')
  }
  return row.pdf
}

export function supplierInvoiceVersionReader(
  withDatabase: <T>(operation: (db: Database) => T) => T,
  isConfigured: (supplierId: PegolottiSupplierId) => boolean
) {
  function assertConfigured(supplierId: PegolottiSupplierId): void {
    if (!isConfigured(supplierId)) {
      throw new Error('Fournisseur introuvable.')
    }
  }

  return {
    list(supplierId: PegolottiSupplierId, invoiceId: string, before?: number) {
      assertConfigured(supplierId)
      return withDatabase((db) => listSupplierInvoiceVersions(db, supplierId, invoiceId, before))
    },
    readPdf(supplierId: PegolottiSupplierId, invoiceId: string, versionId: string) {
      assertConfigured(supplierId)
      return withDatabase((db) =>
        readSupplierInvoiceVersionPdf(db, supplierId, invoiceId, versionId)
      )
    }
  }
}

export function readKnownSupplierInvoiceVersionSources(
  db: Database,
  supplierId: PegolottiSupplierId
): string[] {
  return db
    .prepare(`
    SELECT DISTINCT version.sourceId FROM supplierInvoiceVersions AS version
    JOIN supplierAccounts AS account
      ON account.supplierId = version.supplierId AND account.accountKey = version.accountKey
    WHERE version.supplierId = ? AND version.relation <> 'unverified'
  `)
    .all(supplierId)
    .map(({ sourceId }) => String(sourceId))
}

type PortalInvoiceCapture = {
  supplierId: PegolottiSupplierId
  accountKey?: string | null
  runId: string
  observedAt: string
}

export function writeSupplierPortalInvoices(
  db: Database,
  { supplierId, accountKey, runId, observedAt }: PortalInvoiceCapture,
  invoices: readonly SupplierInvoice[]
): number {
  if (!invoices.length) {
    return 0
  }
  const bound = readBoundSupplierAccount(db, supplierId)
  if (accountKey && bound && bound !== accountKey) {
    throw new SupplierLoginRequired('Le compte du fournisseur a changé pendant le relevé.')
  }
  const verifiedAccount = accountKey && bound === accountKey ? accountKey : ''
  const readOriginalById = db.prepare(`
    SELECT invoice.id FROM invoices AS invoice
    WHERE invoice.supplierId = ? AND invoice.source = 'portal' AND invoice.id = ?
  `)
  const readOriginalBySource = db.prepare(`
    SELECT invoice.id FROM supplierInvoiceVersions AS version
    JOIN invoices AS invoice ON invoice.supplierId = version.supplierId AND invoice.id = version.originalId
    WHERE version.supplierId = ? AND version.accountKey = ? AND version.sourceId = ?
    ORDER BY version.rowid LIMIT 1
  `)
  const readOriginalByNumber = db.prepare(`
    SELECT invoice.id FROM invoices AS invoice
    WHERE invoice.supplierId = ? AND invoice.source = 'portal' AND invoice.number = ?
  `)
  const comparePdf = db.prepare(
    'SELECT pdf = ? AS identical FROM invoices WHERE supplierId = ? AND id = ?'
  )
  const insertInvoice = db.prepare(`
    INSERT INTO invoices (id, supplierId, number, issuedOn, totalCents, currency, pdf)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `)
  const insertFile = db.prepare(`
    INSERT INTO supplierInvoiceVersionFiles (supplierId, accountKey, hash, pdf)
    VALUES (?, ?, ?, ?) ON CONFLICT(supplierId, accountKey, hash) DO NOTHING
  `)
  const insertVersion = db.prepare(`
    INSERT INTO supplierInvoiceVersions
      (id, supplierId, accountKey, sourceId, originalId, hash, fileHash, relation,
        number, issuedOn, totalCents, currency, observedAt, runId)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(supplierId, accountKey, sourceId, hash) DO NOTHING
  `)
  let imported = 0
  for (const invoice of invoices) {
    const { id, number, issuedOn, totalCents, currency, pdf } = invoice
    const original =
      readOriginalById.get(supplierId, id) ??
      readOriginalBySource.get(supplierId, verifiedAccount, id) ??
      readOriginalByNumber.get(supplierId, number)
    const existingId = typeof original?.id === 'string' ? original.id : null
    if (!existingId) {
      insertInvoice.run(id, supplierId, number, issuedOn, totalCents, currency, pdf)
      imported++
    }
    const originalId = existingId ?? id
    const identical =
      existingId === null || comparePdf.get(pdf, supplierId, originalId)?.identical === 1
    if (!verifiedAccount && originalId === id && identical) {
      continue
    }
    const hash = createHash('sha256').update(pdf).digest('hex')
    const versionId = createHash('sha256')
      .update(JSON.stringify([supplierId, verifiedAccount, id, hash]))
      .digest('hex')
    const relation = !verifiedAccount ? 'unverified' : identical ? 'identical' : 'different-pdf'
    const fileHash = relation === 'identical' ? null : hash
    if (fileHash) {
      insertFile.run(supplierId, verifiedAccount, fileHash, pdf)
    }
    insertVersion.run(
      `version-${versionId}`,
      supplierId,
      verifiedAccount,
      id,
      originalId,
      hash,
      fileHash,
      relation,
      number,
      issuedOn,
      totalCents,
      currency,
      observedAt,
      runId
    )
  }
  return imported
}
