import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import { SupplierStorage } from './supplier-storage'
import { parseSupplierInvoice } from './supplier-invoice-parser'
import { builtInInvoiceRecipeSamples } from './builtin-invoice-recipe-samples'
import { readSupplierPurchases } from './supplier-purchase-documents'

it('counts persisted invoice outcomes and reconstructed orders per supplier', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-invoice-progress-'))
  const suppliers = (['metro', 'halal-food-service'] as const).map((id) => ({
    id,
    name: id,
    description: '',
    invoiceImport: id === 'halal-food-service' ? ('manual' as const) : ('portal' as const),
    orderSource: id === 'halal-food-service' ? ('portal' as const) : ('invoice' as const)
  }))
  const documents = ['complete', 'partial', 'unavailable', 'pending'].map((state) => ({
    fileName: `${state}.pdf`,
    pdf: Buffer.from(`%PDF-1.4\n% ${state}\n%%EOF\n`)
  }))
  const invoice: PegolottiInvoiceAnalysis = {
    status: 'complete',
    documentType: 'invoice',
    number: 'FACTURE-1',
    issuedOn: '2026-10-15',
    totalHtCents: 1000,
    totalTtcCents: 1100,
    lines: [
      {
        page: 1,
        reference: 'REF-1',
        name: 'Farine',
        quantity: 1,
        unitPriceCents: 1000,
        totalCents: 1000,
        taxBasis: 'HT',
        promotion: true
      }
    ]
  }
  try {
    const storage = new SupplierStorage(root, suppliers)
    storage.importManualInvoices('metro', [...documents, documents[0]!])
    const [complete, partial, unavailable] = storage.pendingInvoiceIds('metro', 10)
    storage.saveInvoiceAnalysis('metro', complete!, invoice)
    storage.saveInvoiceAnalysis('metro', complete!, invoice)
    storage.saveInvoiceAnalysis('metro', partial!, { ...invoice, status: 'partial' })
    storage.saveInvoiceAnalysis('metro', unavailable!, {
      status: 'unavailable',
      documentType: null,
      number: null,
      issuedOn: null,
      totalHtCents: null,
      totalTtcCents: null,
      lines: []
    })

    const halal = 'halal-food-service'
    storage.importManualInvoices(halal, [documents[0]!])
    const [halalPdf] = storage.pendingInvoiceIds(halal, 10)
    storage.saveInvoiceAnalysis(halal, halalPdf!, invoice)
    const runId = 'portal-orders'
    storage.completeRun(
      halal,
      runId,
      storage.beginRun(halal, runId, 'manual')!,
      {
        prices: [],
        invoices: [],
        orders: [
          {
            id: 'portal-order',
            reference: 'BC-123',
            orderedOn: '2026-10-14',
            status: null,
            totalCents: 1100,
            currency: 'EUR',
            detailsStatus: 'available',
            source: 'portal',
            lines: invoice.lines
          }
        ]
      },
      '2026-10-16T00:00:00.000Z'
    )

    expect(storage.invoiceAnalysisProgress('metro')).toEqual({
      supplierId: 'metro',
      stored: 4,
      complete: 1,
      partial: 1,
      unavailable: 1,
      pending: 1,
      reconstructedOrders: 2,
      backlog: { waiting: 1, reprocessing: 0, parked: 0 }
    })
    expect(storage.invoiceAnalysisProgress(halal)).toEqual({
      supplierId: halal,
      stored: 1,
      complete: 1,
      partial: 0,
      unavailable: 0,
      pending: 0,
      reconstructedOrders: 0
    })
    expect(
      storage.snapshot().orders?.find(({ sourceInvoiceId }) => sourceInvoiceId === complete)
    ).toMatchObject({ lines: [{ promotion: true, sourceInvoicePage: 1 }] })

    const oldDb = new Database(join(root, 'suppliers.sqlite3'))
    try {
      oldDb.prepare('UPDATE supplierInvoiceAnalyses SET parserVersion = 5').run()
    } finally {
      oldDb.close()
    }
    expect(storage.pendingInvoiceIds('metro', 10)).toEqual([complete, partial, expect.any(String)])
    expect(storage.pendingInvoiceIds(halal, 10)).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('links a reconstruction to its invoice only for the supplier configured for invoice reconstruction', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-invoice-reconstruction-'))
  const suppliers = (['bullays', 'halal-food-service'] as const).map((id) => ({
    id,
    name: id,
    description: '',
    invoiceImport: id === 'halal-food-service' ? ('manual' as const) : ('portal' as const),
    orderSource: id === 'halal-food-service' ? ('portal' as const) : ('invoice' as const)
  }))
  const file = { fileName: 'facture-test.pdf', pdf: Buffer.from('%PDF-1.4\n%%EOF\n') }
  const analysis: PegolottiInvoiceAnalysis = {
    status: 'partial',
    documentType: 'invoice',
    number: 'FAC-471',
    issuedOn: '2026-10-21',
    totalHtCents: 1200,
    totalTtcCents: null,
    lines: [
      {
        page: 2,
        reference: 'P-11',
        name: 'Farine',
        quantity: 2,
        unitPriceCents: 600,
        totalCents: 1200,
        taxBasis: 'HT'
      }
    ]
  }
  try {
    const storage = new SupplierStorage(root, suppliers)
    storage.importManualInvoices('bullays', [file])
    storage.importManualInvoices('halal-food-service', [file])
    const [bullays] = storage.pendingInvoiceIds('bullays', 5)
    const [halal] = storage.pendingInvoiceIds('halal-food-service', 5)
    expect(bullays).toBeDefined()
    expect(halal).toBeDefined()
    storage.saveInvoiceAnalysis('bullays', bullays!, analysis)
    storage.saveInvoiceAnalysis('bullays', bullays!, analysis)
    storage.saveInvoiceAnalysis('halal-food-service', halal!, analysis)

    const reopened = new SupplierStorage(root, suppliers)
    expect(reopened.pendingInvoiceIds('bullays', 5)).toEqual([])
    expect(reopened.invoiceAnalysis('bullays', bullays!)).toEqual(analysis)
    expect(reopened.invoiceAnalysis('bullays', halal!)).toBeNull()
    expect(reopened.snapshot().orders).toEqual([
      expect.objectContaining({
        supplierId: 'bullays',
        reference: 'Facture FAC-471',
        source: 'invoice',
        sourceInvoiceId: bullays,
        sourceInvoiceIssuedOn: '2026-10-21',
        reconstructionStatus: 'partial',
        orderedOn: null,
        totalCents: null,
        lines: [
          expect.objectContaining({ reference: 'P-11', taxBasis: 'HT', sourceInvoicePage: 2 })
        ]
      })
    ])
    expect(reopened.snapshot().invoices).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ id: halal, number: 'FAC-471', analysisStatus: 'partial' })
      ])
    )
    expect(Buffer.from(reopened.invoice(bullays!, 'bullays').pdf)).toEqual(file.pdf)

    const legacy = new Database(join(root, 'suppliers.sqlite3'))
    try {
      const oldAnalysis = { ...analysis, lines: [{ ...analysis.lines[0]!, unitPriceCents: null }] }
      legacy.prepare('DELETE FROM supplierOrders WHERE supplierId = ?').run('bullays')
      legacy
        .prepare(
          'UPDATE supplierInvoiceAnalyses SET result = ?, parserVersion = 1 WHERE invoiceId = ?'
        )
        .run(JSON.stringify(oldAnalysis), bullays!)
    } finally {
      legacy.close()
    }
    const upgraded = new SupplierStorage(root, suppliers)
    expect(upgraded.pendingInvoiceIds('bullays', 5)).toEqual([bullays])
    expect(upgraded.snapshot().orders).toEqual([
      expect.objectContaining({
        sourceInvoiceId: bullays,
        source: 'invoice',
        lines: [expect.objectContaining({ reference: 'P-11', sourceInvoicePage: 2 })]
      })
    ])

    upgraded.saveInvoiceAnalysis('bullays', bullays!, { ...analysis, lines: [] })
    expect(upgraded.pendingInvoiceIds('bullays', 5)).toEqual([])
    const [saved] = upgraded.snapshot().orders ?? []
    expect(saved?.reconstructionStatus).toBe('partial')
    expect(saved?.lines[0]?.sourceInvoicePage).toBeUndefined()

    const lineHeaders = ['Article Nb Prix TVA Montant']
    const replacementProfile = { ...suppliers[0]!, invoiceLineHeaders: lineHeaders }
    upgraded.setSupplierIdentity(replacementProfile)
    expect(upgraded.pendingInvoiceIds('bullays', 5)).toEqual([bullays])
    const repairedText = builtInInvoiceRecipeSamples.bullays.replace(
      'Description Quantité Prix unitaire Taxes Montant',
      lineHeaders[0]!
    )
    upgraded.saveInvoiceAnalysis(
      'bullays',
      bullays!,
      parseSupplierInvoice('bullays', repairedText, lineHeaders)
    )
    expect(upgraded.pendingInvoiceIds('bullays', 5)).toEqual([])
    expect(upgraded.snapshot().orders).toEqual([
      expect.objectContaining({
        sourceInvoiceId: bullays,
        reconstructionStatus: 'complete',
        totalCents: 2627,
        lines: [expect.objectContaining({ reference: 'RIZ42', quantity: 2, unitPriceCents: 1245 })]
      })
    ])
    expect(Buffer.from(upgraded.invoice(bullays!, 'bullays').pdf)).toEqual(file.pdf)

    reopened.saveInvoiceAnalysis('bullays', bullays!, { ...analysis, documentType: 'credit-note' })
    expect(reopened.snapshot().orders).toEqual([])
    expect(reopened.snapshot().invoices).toHaveLength(2)
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('links a manually imported HFS PDF only to the unique portal order named on the document', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-halal-order-invoice-links-'))
  const supplierId = 'halal-food-service'
  const suppliers = [
    {
      id: supplierId,
      name: 'Halal Food Service',
      description: '',
      invoiceImport: 'manual',
      orderSource: 'portal'
    }
  ] as const
  const file = { fileName: 'facture-test.pdf', pdf: Buffer.from('%PDF-1.4\n%%EOF\n') }
  const text = `--- page 1 ---
FACTURE FOURNISSEUR
Fournisseur : HALAL FOOD SERVICE
Date : 16/10/2026
Numero : FAC-26-310
Référence de la commande : ABCDEFHIJ
Designation / Conditionnement Prix du colis HT Total HT
SAUCE52 Sauce tomate
2 12,50 EUR 25,00 EUR
MARCHANDISES HT : 25,00 EUR
TOTAL HT : 25,00 EUR
TOTAL TTC : 26,38 EUR`
  const order = {
    id: 'halal-food-service-order-72',
    reference: 'ABCDEFHIJ',
    orderedOn: '2026-10-15',
    status: null,
    totalCents: 2638,
    currency: 'EUR',
    source: 'portal',
    lines: [
      {
        name: 'Sauce tomate',
        reference: 'SAUCE52',
        quantity: 2,
        unitPriceCents: 1250,
        totalCents: 2500,
        taxBasis: 'HT'
      }
    ],
    detailsStatus: 'available'
  } as const
  try {
    const storage = new SupplierStorage(root, suppliers)
    storage.importManualInvoices(supplierId, [file, file])
    const [invoiceId] = storage.pendingInvoiceIds(supplierId, 10)
    const savePortalOrders = (runId: string, ids: string[]) => {
      const revision = storage.beginRun(supplierId, runId, 'manual')!
      storage.completeRun(
        supplierId,
        runId,
        revision,
        {
          prices: [],
          invoices: [],
          orders: ids.map((id) => ({ ...order, id, lines: [...order.lines] }))
        },
        '2026-10-20T10:00:00.000Z'
      )
    }
    savePortalOrders('initial-history', [order.id])
    const ambiguousDocument = parseSupplierInvoice(
      supplierId,
      `${text}\nRéférence commande : AUTRECOMMANDE`
    )
    storage.saveInvoiceAnalysis(supplierId, invoiceId!, ambiguousDocument)
    expect(storage.snapshot().orders?.[0]?.linkedInvoices).toBeUndefined()

    const legacy = new Database(join(root, 'suppliers.sqlite3'))
    try {
      legacy
        .prepare('UPDATE supplierInvoiceAnalyses SET parserVersion = 3 WHERE invoiceId = ?')
        .run(invoiceId!)
    } finally {
      legacy.close()
    }
    const reopened = new SupplierStorage(root, suppliers)
    expect(reopened.pendingInvoiceIds(supplierId, 10)).toEqual([invoiceId])
    reopened.saveInvoiceAnalysis(supplierId, invoiceId!, parseSupplierInvoice(supplierId, text))
    expect(reopened.pendingInvoiceIds(supplierId, 10)).toEqual([])
    expect(reopened.snapshot().orders).toMatchObject([
      {
        id: order.id,
        source: 'portal',
        lines: order.lines,
        linkedInvoices: [{ id: invoiceId, number: 'FAC-26-310' }]
      }
    ])
    expect(reopened.mobileOrders(supplierId, 0, 1)).toMatchObject([
      { id: order.id, linkedInvoices: [{ id: invoiceId, number: 'FAC-26-310' }] }
    ])

    savePortalOrders('ambiguous-history', [order.id, 'halal-food-service-order-73'])
    expect(reopened.snapshot().orders).toHaveLength(2)
    expect(reopened.snapshot().orders?.every(({ linkedInvoices }) => !linkedInvoices)).toBe(true)
    const [paged] = reopened.mobileOrders(supplierId, 1, 1)
    expect(paged?.id).toBe(order.id)
    expect(paged?.linkedInvoices).toBeUndefined()
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('rebuilds an HFS connector purchase from its invoice until the portal history lists it', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-invoice-portal-gap-'))
  const hfs = 'connector-a61e74ab29831c67'
  const suppliers = [
    {
      id: hfs,
      name: 'HFS',
      description: '',
      invoiceImport: 'manual' as const,
      orderSource: 'portal' as const
    }
  ]
  const purchases = () => {
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      return readSupplierPurchases(db).purchases.map(({ order, invoices }) => ({
        provenance: order?.provenance,
        reference: order?.reference,
        invoices: invoices.map(({ id }) => id)
      }))
    } finally {
      db.close()
    }
  }
  try {
    const storage = new SupplierStorage(root, suppliers)
    storage.importManualInvoices(hfs, [
      { fileName: 'FAC-0042.pdf', pdf: Buffer.from('%PDF-1.4\n% hfs\n%%EOF\n') }
    ])
    const [invoiceId] = storage.pendingInvoiceIds(hfs, 5)
    const analysis = parseSupplierInvoice(hfs, builtInInvoiceRecipeSamples['halal-food-service'])
    expect(analysis).toMatchObject({ status: 'complete', orderReference: 'COMMANDE42' })
    storage.saveInvoiceAnalysis(hfs, invoiceId!, analysis)
    expect(purchases()).toEqual([
      { provenance: 'reconstructed', reference: null, invoices: [invoiceId] }
    ])

    const runId = 'portal-history'
    storage.completeRun(
      hfs,
      runId,
      storage.beginRun(hfs, runId, 'manual')!,
      {
        prices: [],
        invoices: [],
        orders: [
          {
            id: '42',
            reference: 'commande42',
            orderedOn: '2026-10-24',
            status: null,
            totalCents: 2627,
            currency: 'EUR',
            detailsStatus: 'available',
            source: 'portal',
            lines: analysis.lines
          }
        ]
      },
      '2026-10-26T00:00:00.000Z'
    )
    expect(purchases()).toEqual([
      { provenance: 'portal', reference: 'commande42', invoices: [invoiceId] }
    ])
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      expect(db.prepare(`SELECT id FROM supplierOrders WHERE source = 'invoice'`).all()).toEqual([])
    } finally {
      db.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
