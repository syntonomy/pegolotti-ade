import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'
import { invoiceReconstructionDigest } from './supplier-invoice-reconstruction-proof'

it('resolves an imported invoice line without inventing a missing page or requiring a catalogue', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-import-unpaged-invoice-'))
  try {
    const storage = new SupplierStorage(root, [
      { id: 'metro', name: 'Fournisseur', description: '', orderSource: 'invoice' }
    ])
    const existing = storage.restaurantStore.createProduct({
      name: 'Sauce tomate maison',
      unit: 'kg'
    })
    const pdf = Buffer.from('%PDF-1.7\n%%EOF\n')
    storage.importManualInvoices('metro', [{ fileName: 'invoice.pdf', pdf }])
    const [invoiceId] = storage.pendingInvoiceIds('metro', 1)
    const legacyLine: Omit<PegolottiInvoiceAnalysis['lines'][number], 'page'> = {
      name: 'Sauce tomate basilic 1 kg',
      reference: 'S-1',
      quantity: 2,
      unitPriceCents: 250,
      totalCents: 500,
      taxBasis: 'HT'
    }
    const analysis: PegolottiInvoiceAnalysis = {
      status: 'partial',
      documentType: 'invoice',
      number: 'FACTURE-1',
      issuedOn: '2026-12-01',
      totalHtCents: 500,
      totalTtcCents: null,
      lines: [{ ...legacyLine, page: 1 }]
    }
    storage.saveInvoiceAnalysis('metro', invoiceId!, analysis, invoiceReconstructionDigest(pdf))
    const legacyJson = JSON.stringify({ ...analysis, lines: [legacyLine] })
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      db.exec('BEGIN IMMEDIATE')
      db.prepare(
        'UPDATE supplierInvoiceAnalyses SET result = ? WHERE supplierId = ? AND invoiceId = ?'
      ).run(legacyJson, 'metro', invoiceId!)
      db.prepare(
        "UPDATE supplierInvoiceReconstructionProofs SET analysisHash = ?, pages = '[null]' WHERE supplierId = ? AND invoiceId = ?"
      ).run(invoiceReconstructionDigest(legacyJson), 'metro', invoiceId!)
      db.exec('COMMIT')
    } finally {
      db.close()
    }
    storage.restaurantStore.reconcilePurchases()
    expect(storage.orderCatalogueCases.progress('products', ['metro'])).toMatchObject({
      ordersToCheck: 1,
      ordersWaitingForCatalogue: 0
    })
    const [ref] = storage.orderCatalogueCases.captureChanges(['metro'], 8).cases
    expect(ref).toBeDefined()
    expect(storage.orderCatalogueCases.read(ref!)).toMatchObject({
      source: { kind: 'invoice', invoiceId, page: null },
      lineNumber: 1,
      articleId: null,
      catalogueStatus: 'not-started',
      storeCandidates: [{ productId: existing.id, name: 'Sauce tomate maison', unit: 'kg' }]
    })
    const reserved = storage.orderCatalogueCases.reserveReviewDelivery(
      ['metro'],
      {
        botId: 'products',
        workspaceId: 'workspace',
        sessionId: 'native-invoice'
      },
      () => 'Rattacher la ligne de facture.'
    )
    expect(reserved?.ref).toEqual(ref)
    expect(storage.restaurantStore.listProducts().map(({ name }) => name)).toEqual([
      'Sauce tomate maison'
    ])
    expect(
      storage.orderCatalogueCases.recordResult(ref!, 'products', {
        kind: 'store-product',
        target: { kind: 'existing', productId: existing.id },
        evidence: 'La ligne de facture documente la sauce utilisée pour cet article du restaurant.'
      })
    ).toMatchObject({ status: 'recorded' })
    expect(storage.restaurantStore.listProducts().map(({ name }) => name)).toEqual([
      'Sauce tomate maison'
    ])
    expect(storage.orderCatalogueCases.progress('products', ['metro']).storeProductsToResolve).toBe(
      0
    )
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
