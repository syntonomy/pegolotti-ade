import { createHash } from 'node:crypto'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type {
  PegolottiInvoiceRelationCommand,
  PegolottiInvoiceRelationKind,
  PegolottiInvoiceRelationPin,
  PegolottiInvoiceRelationPreview,
  PegolottiInvoiceRelationPreviewRequest
} from '../../shared/pegolotti-invoice-relations'
import type Database from '../sqlite/sync-database'
import { readBoundSupplierAccount } from './supplier-account-binding'
import { assertSupplierInvoiceReplacementChain } from './supplier-invoice-relation-schema'

type Kind = PegolottiInvoiceRelationKind
type RelationCommand = Omit<PegolottiInvoiceRelationCommand, 'profileId' | 'invoiceId' | 'targetId'>
type Document = PegolottiInvoiceRelationPin & {
  title: string
  currency: string
  kind: 'credit-note' | 'invoice'
  source: 'manual' | 'portal'
  htBasis: boolean
}

function digest(value: string | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex')
}

function readDocument(db: Database, supplierId: PegolottiLiveSupplierId, id: string): Document {
  const row = db
    .prepare(`
    SELECT invoice.pdf, invoice.source, invoice.currency, coalesce(pin.revision, 0) AS revision,
      coalesce(analysis.number, invoice.number, invoice.fileName) AS title,
      json_extract(analysis.result, '$.documentType') AS kind,
      json_type(analysis.result, '$.totalHtCents') = 'integer' AND NOT EXISTS (
        SELECT 1 FROM json_each(analysis.result, '$.lines') AS line
        WHERE json_type(line.value, '$.taxBasis') IS NOT NULL
          AND json_extract(line.value, '$.taxBasis') IS NOT 'HT'
      ) AS htBasis
    FROM invoices AS invoice JOIN supplierInvoiceAnalyses AS analysis
      ON analysis.supplierId = invoice.supplierId AND analysis.invoiceId = invoice.id
    LEFT JOIN supplierInvoiceAnalysisRevisions AS pin ON pin.invoiceId = invoice.id
    WHERE invoice.supplierId = ? AND invoice.id = ? AND analysis.status IN ('complete', 'partial')
  `)
    .get(supplierId, id)
  if (
    !(row?.pdf instanceof Uint8Array) ||
    (row.kind !== 'invoice' && row.kind !== 'credit-note') ||
    (row.source !== 'portal' && row.source !== 'manual') ||
    typeof row.currency !== 'string'
  ) {
    throw new Error('Une des deux pièces doit être relue avant de confirmer le lien.')
  }
  return {
    id,
    title:
      typeof row.title === 'string'
        ? row.title.slice(0, 512).trim() || 'Facture PDF'
        : 'Facture PDF',
    hash: digest(row.pdf),
    revision: Number(row.revision),
    kind: row.kind,
    source: row.source,
    currency: row.currency.trim().toUpperCase(),
    htBasis: row.htBasis === 1
  }
}

export function readSupplierInvoiceRelationContext(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  kind: Kind,
  sourceId: string,
  targetId: string
) {
  const source = readDocument(db, supplierId, sourceId)
  const target = readDocument(db, supplierId, targetId)
  const head = db
    .prepare(`
    SELECT sequence, targetId, action, accountKey FROM supplierInvoiceRelationHeads
    WHERE supplierId = ? AND sourceId = ? AND kind = ?
  `)
    .get(supplierId, sourceId, kind)
  const reviewRevision = db
    .prepare(`
    SELECT max(sequence) AS revision FROM supplierInvoiceRelationEvents WHERE supplierId = ?
  `)
    .get(supplierId)
  return {
    source,
    target,
    head: head ? { sequence: head.sequence, targetId: head.targetId, action: head.action } : null,
    accountKey: typeof head?.accountKey === 'string' ? head.accountKey : null,
    expectedEvent: typeof head?.sequence === 'number' ? head.sequence : null,
    expectedRevision: Number(reviewRevision?.revision ?? 0)
  }
}

function validateRelationBasis(kind: Kind, source: Document, target: Document): void {
  const compatibleType =
    kind === 'replacement'
      ? source.kind === target.kind
      : source.kind === 'credit-note' && target.kind === 'invoice'
  if (
    source.id === target.id ||
    source.hash === target.hash ||
    !compatibleType ||
    !source.currency ||
    source.currency === 'XXX' ||
    source.currency !== target.currency ||
    !source.htBasis ||
    !target.htBasis
  ) {
    throw new Error('Vérifie le type des pièces, la devise et les montants HT avant de confirmer.')
  }
}

function resolveAccountForRelation(
  db: Database,
  supplierId: PegolottiLiveSupplierId,
  kind: Kind,
  action: RelationCommand['action'],
  review: ReturnType<typeof readSupplierInvoiceRelationContext>,
  connectedAccount: string | null
): string | null {
  const { source, target, head, accountKey } = review
  if (action === 'withdraw') {
    if (
      head?.action !== 'attach' ||
      head.targetId !== target.id ||
      (accountKey !== null && accountKey !== connectedAccount)
    ) {
      throw new Error('Ce rattachement a déjà changé.')
    }
    return accountKey
  }

  validateRelationBasis(kind, source, target)
  const portalDocuments = [source, target].filter((document) => document.source === 'portal')
  for (const document of portalDocuments) {
    if (
      !connectedAccount ||
      !db
        .prepare(`
      SELECT 1 FROM supplierInvoiceVersions
      WHERE supplierId = ? AND accountKey = ? AND originalId = ? AND hash = ? AND relation = 'identical'
    `)
        .get(supplierId, connectedAccount, document.id, document.hash)
    ) {
      throw new Error('L’origine de cette pièce portail doit être vérifiée sur ce compte.')
    }
  }
  if (kind === 'replacement') {
    assertSupplierInvoiceReplacementChain(db, supplierId, source.id, target.id)
  } else if (
    db
      .prepare(`
    SELECT 1 FROM supplierInvoiceInactiveDocuments
    WHERE supplierId = ? AND invoiceId IN (?, ?) LIMIT 1
  `)
      .get(supplierId, source.id, target.id)
  ) {
    throw new Error('Vérifie la facture courante avant de lui rattacher cet avoir.')
  }
  return portalDocuments.length ? connectedAccount : null
}

export function previewSupplierInvoiceRelation(
  db: Database,
  {
    supplierId,
    kind,
    action,
    invoiceId,
    targetId
  }: Omit<PegolottiInvoiceRelationPreviewRequest, 'profileId'>
): PegolottiInvoiceRelationPreview {
  const review = readSupplierInvoiceRelationContext(db, supplierId, kind, invoiceId, targetId)
  resolveAccountForRelation(
    db,
    supplierId,
    kind,
    action,
    review,
    readBoundSupplierAccount(db, supplierId) ?? null
  )
  const { source, target, expectedEvent, expectedRevision } = review
  return {
    source: { id: source.id, hash: source.hash, revision: source.revision },
    target: { id: target.id, hash: target.hash, revision: target.revision },
    sourceTitle: source.title,
    targetTitle: target.title,
    expectedEvent,
    expectedRevision
  }
}

export function confirmSupplierInvoiceRelation(db: Database, command: RelationCommand) {
  const { commandId, supplierId, kind, action, source, target, expectedEvent, expectedRevision } =
    command
  const evidence = command.evidence.trim()
  const fingerprint = digest(
    JSON.stringify([
      supplierId,
      kind,
      action,
      source.id,
      source.hash,
      source.revision,
      target.id,
      target.hash,
      target.revision,
      expectedEvent,
      expectedRevision,
      evidence
    ])
  )
  db.exec('BEGIN IMMEDIATE')
  try {
    const connectedAccount = readBoundSupplierAccount(db, supplierId) ?? null
    const previous = db
      .prepare(`
      SELECT sequence, supplierId, accountKey, fingerprint, confirmedAt
      FROM supplierInvoiceRelationEvents WHERE commandId = ?
    `)
      .get(commandId)
    if (previous) {
      if (
        previous.fingerprint !== fingerprint ||
        (previous.accountKey !== null && previous.accountKey !== connectedAccount) ||
        previous.supplierId !== supplierId
      ) {
        throw new Error('Cette confirmation appartient à une autre décision.')
      }
      db.exec('COMMIT')
      return { sequence: Number(previous.sequence), confirmedAt: String(previous.confirmedAt) }
    }
    const review = readSupplierInvoiceRelationContext(db, supplierId, kind, source.id, target.id)
    if (
      review.source.hash !== source.hash ||
      review.source.revision !== source.revision ||
      review.target.hash !== target.hash ||
      review.target.revision !== target.revision ||
      review.expectedEvent !== expectedEvent ||
      review.expectedRevision !== expectedRevision
    ) {
      throw new Error('Une pièce ou son rattachement a changé. Rouvre la vérification.')
    }
    if (evidence.length < 3 || evidence.length > 2000) {
      throw new Error('Renseigne le motif indiqué sur la pièce ou la preuve de correction.')
    }
    const accountKey = resolveAccountForRelation(
      db,
      supplierId,
      kind,
      action,
      review,
      connectedAccount
    )
    const confirmedAt = new Date().toISOString()
    const receipt = db
      .prepare(`
      INSERT INTO supplierInvoiceRelationEvents
        (commandId, supplierId, accountKey, sourceId, targetId, kind, action, expectedEvent,
          sourceHash, sourceRevision, targetHash, targetRevision, evidence, fingerprint, confirmedAt)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?) RETURNING sequence
    `)
      .get(
        commandId,
        supplierId,
        accountKey,
        source.id,
        target.id,
        kind,
        action,
        expectedEvent,
        source.hash,
        source.revision,
        target.hash,
        target.revision,
        evidence,
        fingerprint,
        confirmedAt
      )
    db.exec('COMMIT')
    return { sequence: Number(receipt?.sequence), confirmedAt }
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}
