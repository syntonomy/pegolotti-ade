import { isDeepStrictEqual } from 'node:util'
import type { PegolottiInvoiceAnalysis, PegolottiOrderSource } from '../../shared/pegolotti'
import {
  pegolottiInvoiceCorrectionReceiptSchema,
  type PegolottiInvoiceCorrection,
  type PegolottiInvoiceCorrectionReceipt
} from '../../shared/pegolotti-invoice-correction'

import type Database from '../sqlite/sync-database'
import {
  readStoredSupplierInvoice,
  readSupplierInvoiceAnalysisReference,
  writeSupplierInvoiceAnalysisInTransaction,
  type SupplierInvoiceAnalysisReference
} from './supplier-invoice-analysis-store'

import {
  invoiceCorrectionDigest as digest,
  supplierInvoiceCorrectionCandidateHash,
  supplierInvoiceProofLines,
  type SupplierInvoiceCorrectionCandidate
} from './supplier-invoice-correction-proof'
export {
  supplierInvoiceCorrectionCandidateHash,
  supplierInvoiceProofLines
} from './supplier-invoice-correction-proof'
export type { SupplierInvoiceCorrectionCandidate } from './supplier-invoice-correction-proof'

function commandFingerprint(command: PegolottiInvoiceCorrection): string {
  const { supplierId, invoiceId, sourceHash, baselineHash, candidateHash, lines } = command
  return digest(
    JSON.stringify({ supplierId, invoiceId, sourceHash, baselineHash, candidateHash, lines })
  )
}

export function readSupplierInvoiceCorrectionReceipt(
  db: Database,
  command: PegolottiInvoiceCorrection
): PegolottiInvoiceCorrectionReceipt | null {
  const row = db
    .prepare(`SELECT fingerprint, receipt FROM supplierInvoiceCorrections WHERE commandId=?`)
    .get(command.commandId)
  if (!row) {
    return null
  }
  if (row.fingerprint !== commandFingerprint(command)) {
    throw new Error('Cette confirmation correspond à une autre relecture.')
  }
  return pegolottiInvoiceCorrectionReceiptSchema.parse(JSON.parse(String(row.receipt)))
}

function applyProvenLines(
  original: PegolottiInvoiceAnalysis,
  candidate: SupplierInvoiceCorrectionCandidate,
  selections: PegolottiInvoiceCorrection['lines']
): { analysis: PegolottiInvoiceAnalysis; lines: PegolottiInvoiceCorrectionReceipt['lines'] } {
  const candidates = new Map(
    supplierInvoiceProofLines(candidate, original).map(({ candidateLine, line }) => [
      candidateLine,
      line
    ])
  )
  const published = [...original.lines]
  const changed: PegolottiInvoiceCorrectionReceipt['lines'] = []
  const usedCandidates = new Set<number>()
  const usedDestinations = new Set<number>()
  for (const { candidateLine, replacesLine } of selections) {
    const line = candidates.get(candidateLine)
    if (
      !line ||
      usedCandidates.has(candidateLine) ||
      (replacesLine !== null &&
        (usedDestinations.has(replacesLine) || !original.lines[replacesLine - 1]))
    ) {
      throw new Error('Une ligne confirmée ne correspond plus à la relecture.')
    }
    usedCandidates.add(candidateLine)
    const savedLine = replacesLine ?? published.length + 1
    usedDestinations.add(savedLine)
    if (!isDeepStrictEqual(published[savedLine - 1], line)) {
      published[savedLine - 1] = line
      changed.push({ candidateLine, savedLine })
    }
  }
  for (const { savedLine } of changed) {
    const verifiedLine = published[savedLine - 1]
    const count = (lines: PegolottiInvoiceAnalysis['lines']) =>
      lines.filter((line) => isDeepStrictEqual(line, verifiedLine)).length
    if (count(published) > Math.max(count(original.lines), count(candidate.analysis.lines))) {
      throw new Error('La ligne confirmée est déjà présente dans la facture.')
    }
  }
  if (!changed.length) {
    throw new Error('Les lignes sélectionnées sont déjà enregistrées.')
  }
  return { analysis: { ...original, status: 'partial', lines: published }, lines: changed }
}

export function commitSupplierInvoiceCorrection(
  db: Database,
  command: PegolottiInvoiceCorrection,
  candidate: SupplierInvoiceCorrectionCandidate,
  orderSource?: PegolottiOrderSource
): PegolottiInvoiceCorrectionReceipt {
  db.exec('BEGIN IMMEDIATE')
  try {
    const existing = readSupplierInvoiceCorrectionReceipt(db, command)
    if (existing) {
      db.exec('COMMIT')
      return existing
    }
    const { supplierId, invoiceId } = command
    const { pdf } = readStoredSupplierInvoice(db, invoiceId, [supplierId], supplierId)
    const baseline: SupplierInvoiceAnalysisReference | null = readSupplierInvoiceAnalysisReference(
      db,
      supplierId,
      invoiceId
    )
    if (
      !baseline ||
      digest(pdf) !== command.sourceHash ||
      digest(JSON.stringify(baseline)) !== command.baselineHash ||
      supplierInvoiceCorrectionCandidateHash(candidate) !== command.candidateHash
    ) {
      throw new Error('La facture, son analyse ou la relecture a changé. Relancez la relecture.')
    }
    const original = JSON.parse(baseline.result) as PegolottiInvoiceAnalysis
    if (
      (original.status !== 'partial' && original.status !== 'unavailable') ||
      candidate.analysis.status === 'unavailable' ||
      (original.documentType && candidate.analysis.documentType !== original.documentType)
    ) {
      throw new Error('Relisez la nature de ce document avant de confirmer ses lignes.')
    }
    const { analysis, lines } = applyProvenLines(original, candidate, command.lines)
    const receipt: PegolottiInvoiceCorrectionReceipt = {
      commandId: command.commandId,
      supplierId,
      invoiceId,
      sourceHash: command.sourceHash,
      baselineHash: command.baselineHash,
      candidateHash: command.candidateHash,
      confirmedAt: new Date().toISOString(),
      lines
    }
    writeSupplierInvoiceAnalysisInTransaction(
      db,
      supplierId,
      invoiceId,
      analysis,
      orderSource,
      candidate.parserProfile,
      command.sourceHash
    )
    db.prepare(`INSERT INTO supplierInvoiceCorrections VALUES (?, ?, ?, ?, ?, ?, ?)`).run(
      command.commandId,
      supplierId,
      invoiceId,
      commandFingerprint(command),
      JSON.stringify(receipt),
      JSON.stringify(baseline),
      JSON.stringify(analysis)
    )
    db.exec('COMMIT')
    return receipt
  } catch (error) {
    db.exec('ROLLBACK')
    throw error
  }
}

export class SupplierInvoiceCorrections {
  constructor(private readonly withDatabase: <T>(operation: (db: Database) => T) => T) {}

  receipt(command: PegolottiInvoiceCorrection): PegolottiInvoiceCorrectionReceipt | null {
    return this.withDatabase((db) => readSupplierInvoiceCorrectionReceipt(db, command))
  }

  confirm(
    command: PegolottiInvoiceCorrection,
    candidate: SupplierInvoiceCorrectionCandidate,
    orderSource?: PegolottiOrderSource
  ): PegolottiInvoiceCorrectionReceipt {
    return this.withDatabase((db) =>
      commitSupplierInvoiceCorrection(db, command, candidate, orderSource)
    )
  }
}
