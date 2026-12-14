import { expect, it } from 'vitest'
import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import Database from '../sqlite/sync-database'
import { confirmOrderInvoiceDecision, previewOrderInvoiceDecision } from './order-invoice-proof'
import { readRestaurantPurchaseStatistics } from './restaurant-purchase-statistics'
import { initializeRestaurantStoreSchema } from './restaurant-store-schema'
import { readSupplierDocumentPriceSeries } from './supplier-document-prices'
import {
  initializeSupplierInvoiceAnalysisSchema,
  writeSupplierInvoiceAnalysisInTransaction
} from './supplier-invoice-analysis-store'
import {
  confirmSupplierInvoiceRelation,
  previewSupplierInvoiceRelation,
  readSupplierInvoiceRelationContext
} from './supplier-invoice-relations'
import { readSupplierInvoiceRelationTargets } from './supplier-invoice-relation-targets'
import {
  initializeSupplierOrderSchema,
  readConfiguredSupplierOrders,
  readSupplierOrders,
  writeSupplierOrders
} from './supplier-orders'
import { readSupplierPurchases } from './supplier-purchase-documents'
import { initializeSupplierSchema } from './supplier-schema'
import { readSupplierSnapshot } from './supplier-snapshot'

function fixture() {
  const db = new Database(':memory:')
  initializeSupplierSchema(db)
  initializeSupplierOrderSchema(db)
  initializeSupplierInvoiceAnalysisSchema(db, [])
  initializeRestaurantStoreSchema(db)
  db.exec(`INSERT INTO suppliers(id) VALUES ('metro'), ('bullays')`)
  for (const { id, kind, supplier, currency, issuedOn } of [
    { id: 'january', kind: 'invoice', supplier: 'metro', currency: 'EUR', issuedOn: '2026-01-21' },
    { id: 'march', kind: 'invoice', supplier: 'metro', currency: 'EUR', issuedOn: '2026-03-22' },
    { id: 'april', kind: 'invoice', supplier: 'metro', currency: 'EUR', issuedOn: '2026-04-05' },
    {
      id: 'credit',
      kind: 'credit-note',
      supplier: 'metro',
      currency: 'EUR',
      issuedOn: '2026-03-28'
    },
    {
      id: 'bullays-march',
      kind: 'invoice',
      supplier: 'bullays',
      currency: 'EUR',
      issuedOn: '2026-03-22'
    },
    { id: 'foreign', kind: 'invoice', supplier: 'metro', currency: 'USD', issuedOn: '2026-03-22' }
  ] as const) {
    db.prepare(`INSERT INTO invoices(id, supplierId, currency, pdf, source, fileName)
      VALUES (?, ?, ?, ?, 'manual', ?)`).run(
      id,
      supplier,
      currency,
      new Uint8Array(Buffer.from(id)),
      `${id}.pdf`
    )
    const analysis: PegolottiInvoiceAnalysis = {
      status: 'complete',
      documentType: kind,
      number: id,
      issuedOn,
      totalHtCents: 1000,
      totalTtcCents: 1055,
      lines: [
        {
          name: 'Farine',
          reference: 'fr-1',
          quantity: 1,
          unitPriceCents: 1000,
          totalCents: 1000,
          taxBasis: 'HT',
          page: 1
        }
      ]
    }
    writeSupplierInvoiceAnalysisInTransaction(db, supplier, id, analysis, 'invoice')
  }
  return db
}

type Command = Parameters<typeof confirmSupplierInvoiceRelation>[1]

function review(
  db: Database,
  commandId: string,
  kind: Command['kind'],
  source: string,
  target: string,
  action: Command['action'] = 'attach'
): Command {
  const reviewed = readSupplierInvoiceRelationContext(db, 'metro', kind, source, target)
  return {
    commandId,
    supplierId: 'metro',
    kind,
    action,
    source: reviewed.source,
    target: reviewed.target,
    expectedEvent: reviewed.expectedEvent,
    expectedRevision: reviewed.expectedRevision,
    evidence: 'Pièces et motif confirmés dans le PDF.'
  }
}

it('keeps a confirmed rectificatif with its portal purchase and holds contradictory references for review', (ctx) => {
  const db = new Database(':memory:')
  ctx.onTestFinished(() => db.close())
  initializeSupplierSchema(db)
  initializeSupplierOrderSchema(db)
  initializeSupplierInvoiceAnalysisSchema(db, [])
  const supplierId = 'connector-0123456789abcdef'
  db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(supplierId)
  const supplier = {
    id: supplierId,
    name: 'Primeurs Exemple',
    description: '',
    orderSource: 'portal'
  } as const
  writeSupplierOrders(db, supplierId, [
    {
      id: 'portal-order',
      reference: 'CFH-42',
      source: 'portal',
      orderedOn: '2026-04-04',
      status: null,
      totalCents: 2638,
      currency: 'EUR',
      detailsStatus: 'available',
      lines: [
        {
          name: 'Farine',
          reference: 'FR-52',
          quantity: 1,
          unitPriceCents: 2500,
          totalCents: 2500,
          taxBasis: 'HT'
        }
      ]
    }
  ])
  const save = (id: string, issuedOn: string, orderReference?: string) => {
    db.prepare(`INSERT INTO invoices(id, supplierId, currency, pdf, source, fileName)
      VALUES (?, ?, 'EUR', ?, 'manual', ?)`).run(id, supplierId, Buffer.from(id), `${id}.pdf`)
    writeSupplierInvoiceAnalysisInTransaction(
      db,
      supplierId,
      id,
      {
        documentType: 'invoice',
        status: 'complete',
        number: id,
        issuedOn,
        ...(orderReference && { orderReference }),
        totalHtCents: 2500,
        totalTtcCents: 2638,
        lines: []
      },
      'portal'
    )
  }
  const replace = (newId: string, previousId: string) => {
    const confirmed = previewSupplierInvoiceRelation(db, {
      supplierId,
      kind: 'replacement',
      invoiceId: newId,
      targetId: previousId,
      action: 'attach'
    })
    confirmSupplierInvoiceRelation(db, {
      ...confirmed,
      commandId: `replace-${newId}`,
      supplierId,
      kind: 'replacement',
      action: 'attach',
      evidence: 'Rectificatif signé et pièces rapprochées.'
    })
  }
  save('original-exemple', '2026-04-05', 'CFH-42')
  save('replacement-exemple', '2026-04-09')
  replace('replacement-exemple', 'original-exemple')
  expect(readConfiguredSupplierOrders(db, [supplier], { offset: 0, limit: 1 })).toMatchObject([
    {
      id: 'portal-order',
      linkedInvoices: [{ id: 'replacement-exemple', number: 'replacement-exemple' }]
    }
  ])
  const linked = readSupplierPurchases(db)
  expect(linked.purchases).toHaveLength(1)
  expect(linked.purchases[0]?.invoices.map(({ id }) => id)).toEqual(['replacement-exemple'])
  expect(linked.invoicesToReview).toEqual([])

  save('conflicting-exemple', '2026-04-13', 'AUTRE-COMMANDE')
  replace('conflicting-exemple', 'replacement-exemple')
  expect(readConfiguredSupplierOrders(db, [supplier])[0]?.linkedInvoices).toBeUndefined()
  const uncertain = readSupplierPurchases(db)
  expect(uncertain.purchases).toHaveLength(1)
  expect(uncertain.purchases[0]?.invoices).toEqual([])
  expect(uncertain.invoicesToReview).toContain('2026-04-13')

  db.prepare('INSERT INTO supplierAccounts (supplierId, accountKey) VALUES (?, ?)').run(
    supplierId,
    'exemple-test-account'
  )
  writeSupplierOrders(db, supplierId, [
    {
      id: 'alternative-order',
      reference: 'AUTRE-COMMANDE',
      source: 'portal',
      orderedOn: '2026-04-11',
      status: null,
      totalCents: 2638,
      currency: 'EUR',
      detailsStatus: 'available',
      lines: []
    }
  ])
  const review = previewOrderInvoiceDecision(db, supplierId, 'conflicting-exemple')!
  expect(review.orders).toMatchObject([{ id: 'alternative-order' }, { id: 'portal-order' }])
  expect(previewOrderInvoiceDecision(db, supplierId, 'original-exemple')).toBeNull()
  const choice = {
    invoiceId: 'conflicting-exemple',
    supplierId: supplierId as typeof supplierId,
    orderId: 'portal-order',
    proof: review.proof,
    expectedDecision: review.expectedDecision,
    reason: 'Le bon livré porte la référence CFH-42.'
  }
  expect(() => confirmOrderInvoiceDecision(db, { ...choice, orderId: 'outside-proof' })).toThrow()
  const receipt = confirmOrderInvoiceDecision(db, choice)
  expect(confirmOrderInvoiceDecision(db, choice)).toEqual(receipt)
  expect(readConfiguredSupplierOrders(db, [supplier], { offset: 1, limit: 1 })).toMatchObject([
    {
      id: 'portal-order',
      linkedInvoices: [{ id: 'conflicting-exemple', number: 'conflicting-exemple' }]
    }
  ])
  expect(
    readSupplierPurchases(db).purchases.find(({ order }) => order?.id === 'portal-order')?.invoices
  ).toMatchObject([{ id: 'conflicting-exemple' }])
  const correction = {
    ...choice,
    orderId: 'alternative-order',
    expectedDecision: receipt.sequence,
    reason: 'Bon de livraison corrigé et vérifié.'
  }
  const updated = confirmOrderInvoiceDecision(db, correction)
  expect(previewOrderInvoiceDecision(db, supplierId, 'conflicting-exemple')).toMatchObject({
    confirmed: updated,
    previous: [receipt]
  })
  expect(() => confirmOrderInvoiceDecision(db, choice)).toThrow()
  db.prepare(
    "UPDATE supplierOrders SET orderedOn = '2026-04-12' WHERE supplierId = ? AND id = ?"
  ).run(supplierId, 'alternative-order')
  expect(readSupplierPurchases(db).invoicesToReview).toContain('2026-04-13')
  expect(previewOrderInvoiceDecision(db, supplierId, 'conflicting-exemple')).toMatchObject({
    confirmed: null,
    previous: [updated, receipt]
  })
  expect(() => confirmOrderInvoiceDecision(db, correction)).toThrow()
})

it('keeps original files but excludes every ancestor and does not move its credit automatically', () => {
  const db = fixture()
  try {
    expect(
      readSupplierInvoiceRelationTargets(db, {
        supplierId: 'metro',
        invoiceId: 'credit',
        kind: 'credit',
        search: 'January'
      })
    ).toEqual({
      items: [{ id: 'january', title: 'january', issuedOn: '2026-01-21' }],
      linkedTarget: null
    })
    const credit: Command = {
      commandId: 'credit-first',
      supplierId: 'metro',
      kind: 'credit',
      action: 'attach',
      evidence: 'La référence est indiquée sur l’avoir.',
      ...previewSupplierInvoiceRelation(db, {
        supplierId: 'metro',
        kind: 'credit',
        invoiceId: 'credit',
        targetId: 'january',
        action: 'attach'
      })
    }
    const receipt = confirmSupplierInvoiceRelation(db, credit)
    expect(confirmSupplierInvoiceRelation(db, credit)).toEqual(receipt)
    expect(
      db.prepare('SELECT invoiceId, targetId FROM supplierInvoiceActiveCredits').all()
    ).toEqual([{ invoiceId: 'credit', targetId: 'january' }])
    const invoiceIndex = () =>
      new Map(
        readSupplierSnapshot(
          db,
          [{ id: 'metro', name: 'METRO', description: '' }],
          ['metro'],
          '?'
        ).invoices.map((invoice) => [invoice.id, invoice.documentState])
      )
    expect(invoiceIndex().get('credit')).toBe('credit-linked')
    confirmSupplierInvoiceRelation(
      db,
      review(db, 'march-replaces', 'replacement', 'march', 'january')
    )
    confirmSupplierInvoiceRelation(
      db,
      review(db, 'april-replaces', 'replacement', 'april', 'march')
    )
    expect(
      db
        .prepare(
          'SELECT invoiceId, reason FROM supplierInvoiceInactiveDocuments ORDER BY invoiceId'
        )
        .all()
    ).toEqual([
      { invoiceId: 'january', reason: 'replaced' },
      { invoiceId: 'march', reason: 'replaced' }
    ])
    expect(db.prepare('SELECT invoiceId FROM supplierInvoiceActiveCredits').all()).toEqual([])
    expect(invoiceIndex().get('credit')).toBe('credit-to-link')
    expect(invoiceIndex().get('january')).toBe('replaced')
    expect(db.prepare(`SELECT pdf FROM invoices WHERE id = 'january'`).get()?.pdf).toEqual(
      new Uint8Array(Buffer.from('january'))
    )
    expect(() => db.exec(`DELETE FROM invoices WHERE id = 'january'`)).toThrow(
      'invoice_relation_original_required'
    )
    expect(() => db.exec(`DELETE FROM supplierInvoiceRelationEvents`)).toThrow(
      'invoice_relation_append_only'
    )
  } finally {
    db.close()
  }
})

it('treats changed proof as stale for the entire chain and fences concurrent confirmations', () => {
  const db = fixture()
  try {
    const staleProposal = review(db, 'other-relation', 'replacement', 'april', 'january')
    confirmSupplierInvoiceRelation(
      db,
      review(db, 'march-replaces', 'replacement', 'march', 'january')
    )
    expect(() => confirmSupplierInvoiceRelation(db, staleProposal)).toThrow('a changé')
    expect(() =>
      confirmSupplierInvoiceRelation(db, review(db, 'fork', 'replacement', 'april', 'january'))
    ).toThrow('doublon')
    expect(() =>
      confirmSupplierInvoiceRelation(db, review(db, 'loop', 'replacement', 'january', 'march'))
    ).toThrow('boucle')
    expect(() => review(db, 'other-supplier', 'replacement', 'bullays-march', 'march')).toThrow(
      'relue'
    )
    expect(() =>
      confirmSupplierInvoiceRelation(
        db,
        review(db, 'different-currency', 'replacement', 'foreign', 'april')
      )
    ).toThrow('devise')
    confirmSupplierInvoiceRelation(
      db,
      review(db, 'april-replaces', 'replacement', 'april', 'march')
    )
    db.exec(
      `UPDATE supplierInvoiceAnalyses SET result = json_set(result, '$.totalHtCents', 1200) WHERE invoiceId = 'january'`
    )
    expect(
      db
        .prepare(
          'SELECT invoiceId, reason FROM supplierInvoiceInactiveDocuments ORDER BY invoiceId'
        )
        .all()
    ).toEqual([
      { invoiceId: 'april', reason: 'document-changed' },
      { invoiceId: 'january', reason: 'document-changed' },
      { invoiceId: 'march', reason: 'document-changed' }
    ])
    confirmSupplierInvoiceRelation(
      db,
      review(db, 'withdraw-march', 'replacement', 'march', 'january', 'withdraw')
    )
    expect(
      db.prepare('SELECT invoiceId, reason FROM supplierInvoiceInactiveDocuments').all()
    ).toEqual([{ invoiceId: 'march', reason: 'replaced' }])
  } finally {
    db.close()
  }
})

it('requires the exact portal document on the bound account before activating a replacement', () => {
  const db = fixture()
  try {
    db.exec(`UPDATE invoices SET source = 'portal', number = 'FAC/02', fileName = NULL WHERE id = 'january';
      INSERT INTO supplierAccounts VALUES ('metro', 'metro-account');
      INSERT INTO supplierRuns(id,supplierId,trigger,status,startedAt)
        VALUES ('verified-receipt','metro','manual','complete','2026-11-22T06:23:00Z');`)
    const command = review(db, 'portal-replacement', 'replacement', 'march', 'january')
    expect(() => confirmSupplierInvoiceRelation(db, command)).toThrow('origine')
    const insertProof = db.prepare(`INSERT INTO supplierInvoiceVersions
      (id, supplierId, accountKey, sourceId, originalId, hash, relation, number, currency, observedAt, runId)
      VALUES (?, 'metro', ?, ?, 'january', ?, 'identical', 'FAC/02', 'EUR', '2026-11-22T06:23:00Z', 'verified-receipt')`)
    insertProof.run('other-account', 'metro-other', 'metro-january', command.target.hash)
    expect(() => confirmSupplierInvoiceRelation(db, command)).toThrow('origine')
    insertProof.run('wrong-pdf', 'metro-account', 'metro-january', 'different-hash')
    expect(() => confirmSupplierInvoiceRelation(db, command)).toThrow('origine')
    insertProof.run('exact-pdf', 'metro-account', 'metro-january', command.target.hash)
    const receipt = confirmSupplierInvoiceRelation(db, command)
    expect(receipt.sequence).toBe(1)
    db.exec(`UPDATE supplierAccounts SET accountKey = 'metro-other' WHERE supplierId = 'metro';`)
    expect(() => confirmSupplierInvoiceRelation(db, command)).toThrow('autre décision')
    expect(
      db
        .prepare(
          'SELECT invoiceId, reason FROM supplierInvoiceInactiveDocuments ORDER BY invoiceId'
        )
        .all()
    ).toEqual([
      { invoiceId: 'january', reason: 'document-changed' },
      { invoiceId: 'march', reason: 'document-changed' }
    ])
  } finally {
    db.close()
  }
})

it('selects the current original before projecting order, price and period statistics', () => {
  const db = fixture()
  try {
    const now = new Date('2026-05-01T12:00:00Z')
    const historical = {
      supplierId: 'metro',
      source: 'invoice',
      documentId: 'january',
      line: 1
    } as const
    const bookingPeriod = new Date('2026-01-24T12:00:00Z')
    expect(
      readSupplierDocumentPriceSeries(db, historical, now).some(
        ({ document }) => document?.id === 'january'
      )
    ).toBe(true)
    expect(
      readSupplierOrders(db, ['metro']).some(({ sourceInvoiceId }) => sourceInvoiceId === 'january')
    ).toBe(true)
    expect(readRestaurantPurchaseStatistics(db, '7', bookingPeriod).purchases).toBe(1)

    confirmSupplierInvoiceRelation(
      db,
      review(db, 'replace-in-projections', 'replacement', 'march', 'january')
    )
    expect(readSupplierDocumentPriceSeries(db, historical, now)).toEqual([])
    expect(
      readSupplierDocumentPriceSeries(db, { ...historical, documentId: 'march' }, now).some(
        ({ document }) => document?.id === 'march'
      )
    ).toBe(true)
    expect(
      readSupplierOrders(db, ['metro'])
        .filter(
          ({ sourceInvoiceId }) => sourceInvoiceId === 'january' || sourceInvoiceId === 'march'
        )
        .map(({ sourceInvoiceId }) => sourceInvoiceId)
    ).toEqual(['march'])
    expect(readRestaurantPurchaseStatistics(db, '7', bookingPeriod).purchases).toBe(0)
    expect(db.prepare('SELECT id FROM invoices WHERE id = ?').get('january')?.id).toBe('january')
  } finally {
    db.close()
  }
})
