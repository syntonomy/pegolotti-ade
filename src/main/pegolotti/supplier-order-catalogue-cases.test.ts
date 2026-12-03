import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { PegolottiInvoiceAnalysis } from '../../shared/pegolotti'
import { registerPegolottiOrderCatalogueCaseTool } from '../bots/pegolotti-order-catalogue-case-tool'
import { pegolottiProductProposalUid } from '../bots/pegolotti-product-proposals'
import { pegolottiToolReader } from '../bots/pegolotti-supplier-mcp-access'
import type { SupplierOrder } from './supplier-adapter'
import { SupplierStorage } from './supplier-storage'
import { invoiceReconstructionDigest } from './supplier-invoice-reconstruction-proof'

it('retains one scoped case for the proven invoice line and refuses obsolete catalogue evidence', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-order-catalogue-cases-'))
  const suppliers = [
    { id: 'metro', name: 'METRO', description: '', orderSource: 'invoice' },
    { id: 'bullays', name: 'Bullay’s', description: '', orderSource: 'invoice' }
  ] as const
  const pdf = Buffer.from('%PDF-1.7\n%%EOF\n')
  const line = {
    name: 'Levure de boulanger 500 g',
    reference: 'L-2',
    quantity: 1,
    unitPriceCents: 250,
    totalCents: 250,
    taxBasis: 'HT' as const,
    page: 3
  }
  const analysis: PegolottiInvoiceAnalysis = {
    status: 'partial',
    documentType: 'invoice',
    number: 'FAC-12',
    issuedOn: '2026-10-15',
    totalHtCents: 500,
    totalTtcCents: null,
    lines: [line, { ...line, name: 'Frais de transport' }]
  }

  try {
    vi.useFakeTimers({ toFake: ['Date'] })
    vi.setSystemTime(new Date('2026-11-20T08:15:00.000Z'))
    const store = new SupplierStorage(join(root, 'owner'), suppliers)
    store.bindAccount('metro', 'fixture-original-account')
    const sourceUrl = 'https://test.metro.invalid/offer-101'
    const products = [
      {
        id: '101',
        name: 'Levure fraîche',
        reference: 'L-2',
        packaging: '500 g',
        variant: 'fraîche',
        sourceUrl,
        availability: 'available' as const
      },
      { id: '102', name: 'Levure sèche', reference: 'L-2', packaging: '500 g', variant: 'sèche' }
    ]
    const { scanId } = store.catalogueProducts.begin('metro')
    store.catalogueProducts.commitPage('metro', scanId, { nextCursor: null, products })
    const delivery = [{ fileName: 'original.pdf', pdf }]
    store.importManualInvoices('metro', delivery)
    const [invoiceId] = store.pendingInvoiceIds('metro', 1)
    const sourceHash = invoiceReconstructionDigest(pdf)
    const documentScope = {
      profileId: 'owner',
      supplierId: 'metro',
      document: { kind: 'invoice', id: invoiceId! }
    } as const
    store.saveInvoiceAnalysis('metro', invoiceId!, analysis, sourceHash)
    store.restaurantStore.reconcilePurchases()

    const orderId = `invoice-${invoiceId}`
    const [first] = store.orderCatalogueCases.captureChanges(['metro'], 1).cases
    expect(first).toBeDefined()
    const processing = store.orderCatalogueCases.invoiceDocuments.receipt(documentScope)
    expect(processing).toMatchObject({
      invoiceId,
      orderId,
      source: 'manual',
      sourceHash,
      status: 'examined',
      entries: [
        {
          caseId: first?.caseId,
          evidenceRevision: first?.evidenceRevision,
          name: 'Levure de boulanger 500 g',
          page: 3,
          lineNumber: 1,
          status: 'pending',
          hasDelivery: false
        }
      ]
    })
    expect(
      store.orderCatalogueCases.invoiceDocuments.receipt({
        ...documentScope,
        document: { kind: 'order', id: orderId }
      })
    ).toEqual(processing)
    const original = store.orderCatalogueCases.read(first!)
    expect(original).toMatchObject({
      orderId,
      orderReference: 'Facture FAC-12',
      orderedOn: null,
      source: { kind: 'invoice', invoiceId, page: 3, date: '2026-10-15' },
      lineNumber: 1,
      line: { name: 'Levure de boulanger 500 g', reference: 'L-2', quantity: 1 },
      articleId: expect.stringMatching(/^[a-z0-9-]{36}$/),
      reason: 'multiple-candidates',
      candidates: [
        { productId: '101', variant: 'fraîche', packaging: '500 g' },
        { productId: '102', variant: 'sèche', packaging: '500 g' }
      ]
    })

    const reopened = new SupplierStorage(join(root, 'owner'), suppliers)
    const otherProfile = new SupplierStorage(join(root, 'other'), suppliers)
    expect(reopened.orderCatalogueCases.read(first!)).toEqual(original)
    expect(reopened.orderCatalogueCases.read({ ...first!, supplierId: 'bullays' })).toBeNull()
    expect(otherProfile.orderCatalogueCases.read(first!)).toBeNull()
    expect(otherProfile.orderCatalogueCases.invoiceDocuments.receipt(documentScope)).toBeNull()
    vi.setSystemTime(new Date('2026-11-20T09:15:00.000Z'))
    reopened.catalogueProducts.sourceStatus('metro', 'fixture-foreign-account').unavailable({
      sourceUrl,
      accountKey: 'fixture-foreign-account',
      status: 404
    })
    expect(reopened.orderCatalogueCases.read(first!)?.candidates[0]?.availabilityProof).toEqual({
      source: 'catalogue',
      availability: 'available',
      observedAt: '2026-11-20T08:15:00.000Z'
    })
    const sourceStatus = reopened.catalogueProducts.sourceStatus(
      'metro',
      'fixture-original-account'
    )
    sourceStatus.unavailable({ sourceUrl, accountKey: 'fixture-original-account', status: 410 })
    expect(reopened.orderCatalogueCases.read(first!)).toMatchObject({
      evidenceRevision: first?.evidenceRevision,
      candidates: [
        {
          productId: '101',
          availabilityProof: {
            source: 'verified-source-absence',
            availability: 'unavailable',
            observedAt: '2026-11-20T09:15:00.000Z',
            httpStatus: 410
          }
        },
        {
          productId: '102',
          availabilityProof: {
            source: 'catalogue',
            availability: 'unknown',
            observedAt: '2026-11-20T08:15:00.000Z'
          }
        }
      ]
    })
    sourceStatus.available(sourceUrl)
    vi.setSystemTime(new Date('2026-11-20T10:15:00.000Z'))
    reopened.importManualInvoices('metro', delivery)
    reopened.saveInvoiceAnalysis('metro', invoiceId!, analysis, sourceHash)
    expect(reopened.orderCatalogueCases.captureChanges(['metro'], 1).cases).toEqual([])
    const firstConclusion = {
      kind: 'insufficient-evidence',
      reason: 'La première lecture ne distingue pas les deux variantes.'
    } as const
    expect(
      reopened.orderCatalogueCases.recordResult(first!, 'products', firstConclusion)
    ).toMatchObject({ status: 'recorded' })

    const correctedLine = {
      ...line,
      unitPriceCents: 275,
      totalCents: 275,
      taxBasis: 'TTC' as const
    }
    reopened.saveInvoiceAnalysis(
      'metro',
      invoiceId!,
      {
        ...analysis,
        issuedOn: '2026-10-16',
        lines: [correctedLine, analysis.lines[1]!]
      },
      sourceHash
    )
    expect(reopened.orderCatalogueCases.captureChanges(['metro'], 1).cases).toEqual([first])
    expect(reopened.orderCatalogueCases.listPendingRefs(['metro'], 2).refs).toEqual([])
    const afterCorrection = reopened.orderCatalogueCases.invoiceDocuments.receipt(documentScope)
    expect(afterCorrection).toMatchObject({
      sourceHash,
      entries: [{ evidenceRevision: first?.evidenceRevision, status: 'insufficient-evidence' }]
    })
    expect(afterCorrection?.analysisHash).not.toBe(processing?.analysisHash)
    const financialChange = reopened.orderCatalogueCases.read(first!)!
    expect(financialChange.line).toMatchObject({ unitPriceCents: 250, taxBasis: 'HT' })
    expect(financialChange.latestEvidenceRevision).not.toBe(first?.evidenceRevision)
    const updatedProof = { ...first!, evidenceRevision: financialChange.latestEvidenceRevision }
    expect(reopened.orderCatalogueCases.readEvidence(updatedProof)).toMatchObject({
      source: { kind: 'invoice', invoiceId, page: 3, date: '2026-10-16' },
      line: { unitPriceCents: 275, taxBasis: 'TTC' }
    })
    expect(
      reopened.orderCatalogueCases.readEvidence({ ...updatedProof, supplierId: 'bullays' })
    ).toBeNull()

    const next = reopened.catalogueProducts.begin('metro')
    expect(reopened.orderCatalogueCases.read(first!)).toBeNull()
    expect(reopened.orderCatalogueCases.refresh('metro', orderId)).toEqual([])
    reopened.catalogueProducts.commitPage('metro', next.scanId, {
      nextCursor: null,
      products: [products[0]!, { ...products[1]!, packaging: '250 g' }]
    })
    expect(reopened.orderCatalogueCases.read(first!)).toBeNull()
    expect(
      reopened.orderCatalogueCases.recordResult(first!, 'products', {
        kind: 'insufficient-evidence',
        reason: 'Les références du relevé doivent être vérifiées.'
      })
    ).toEqual({ status: 'case-unavailable' })
    const [revised] = reopened.orderCatalogueCases.captureChanges(['metro'], 1).cases
    expect(revised?.caseId).toBe(first?.caseId)
    expect(revised?.evidenceRevision).not.toBe(first?.evidenceRevision)
    expect(reopened.orderCatalogueCases.readEvidence(first!)?.line.unitPriceCents).toBe(250)
    expect(reopened.orderCatalogueCases.readEvidence(updatedProof)?.line.unitPriceCents).toBe(275)
    const current = reopened.orderCatalogueCases.read(revised!)!
    expect(current.candidates[1]?.packaging).toBe('250 g')
    expect(current.previousWorkRevision).toBe(first?.evidenceRevision)
    expect(reopened.orderCatalogueCases.readReceipt(first!)?.result).toEqual(firstConclusion)

    const proposals = reopened.restaurantStore.productProposals
    const botId = 'products'
    const productId = current.articleId!
    const uid = pegolottiProductProposalUid(botId, productId)
    proposals.record({
      uid,
      botId,
      productId,
      candidates: [
        {
          supplierId: 'metro',
          supplierProductId: '101',
          kind: 'identique',
          evidence: 'Preuve du catalogue'
        }
      ],
      newItem: true
    })
    const proposal = {
      kind: 'proposal',
      proposalUid: uid,
      proposalRevision: 1,
      nativeItemVersion: 2
    } as const
    expect(reopened.orderCatalogueCases.recordResult(revised!, botId, proposal)).toEqual({
      status: 'proposal-unconfirmed'
    })
    expect(reopened.orderCatalogueCases.listPendingRefs(['metro'], 1)).toEqual({
      refs: [revised],
      nextCursor: null
    })
    proposals.bindNativeVersion(uid, 1, 2)
    expect(
      reopened.orderCatalogueCases.recordResult(revised!, 'different-agent', proposal)
    ).toEqual({
      status: 'proposal-unconfirmed'
    })
    const recorded = reopened.orderCatalogueCases.recordResult(revised!, botId, proposal)
    expect(recorded).toMatchObject({ status: 'recorded', receipt: { botId, result: proposal } })
    expect(reopened.orderCatalogueCases.listPendingRefs(['metro'], 1)).toEqual({
      refs: [],
      nextCursor: null
    })

    const priceOnly = reopened.catalogueProducts.begin('metro')
    reopened.catalogueProducts.commitPage('metro', priceOnly.scanId, {
      nextCursor: null,
      products: [
        { ...products[0]!, amountCents: 390 },
        { ...products[1]!, packaging: '250 g' }
      ]
    })
    expect(reopened.orderCatalogueCases.captureChanges(['metro'], 1).cases).toEqual([revised])
    expect(reopened.orderCatalogueCases.listPendingRefs(['metro'], 1).refs).toEqual([])

    reopened.saveInvoiceAnalysis('metro', invoiceId!, { ...analysis, documentType: 'credit-note' })
    expect(reopened.orderCatalogueCases.read(revised!)).toBeNull()
    expect(reopened.orderCatalogueCases.refresh('metro', orderId)).toEqual([])
    expect(reopened.orderCatalogueCases.readReceipt(revised!)?.result).toEqual(proposal)
    expect(Buffer.from(reopened.invoice(invoiceId!, 'metro').pdf)).toEqual(pdf)
    expect(() => reopened.bindAccount('metro', 'fixture-other-account', true)).toThrow(
      'Ce profil utilise un autre compte pour ce fournisseur.'
    )
    expect(() => reopened.bindAccount('metro', 'fixture-original-account', true)).not.toThrow()
  } finally {
    vi.useRealTimers()
    await rm(root, { recursive: true, force: true })
  }
})

it('finds new portal orders after restart and offers only the authorised current case to Produits', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-order-catalogue-changes-'))
  const suppliers = [
    { id: 'halal-food-service', name: 'Halal Food Service', description: '', orderSource: 'portal' }
  ] as const
  const server = new McpServer({ name: 'case-tool-test', version: '1' })
  const client = new Client({ name: 'case-tool-client', version: '1' })
  try {
    const original = new SupplierStorage(root, suppliers)
    const supplierId = 'halal-food-service'
    const order: SupplierOrder = {
      id: 'first-order',
      reference: 'ORDER-1',
      orderedOn: '2026-10-15',
      status: null,
      totalCents: 250,
      currency: 'EUR',
      detailsStatus: 'available',
      source: 'portal',
      lines: [
        {
          name: 'Levure',
          reference: 'L-2',
          quantity: 1,
          unitPriceCents: 250,
          totalCents: 250,
          taxBasis: 'HT'
        }
      ]
    }
    function record(storage: SupplierStorage, runId: string, orders: SupplierOrder[]) {
      const revision = storage.beginRun(supplierId, runId, 'manual')!
      storage.completeRun(
        supplierId,
        runId,
        revision,
        { prices: [], invoices: [], orders },
        '2026-10-16T00:00:00.000Z'
      )
    }
    record(original, 'run-one', [order, { ...order, id: 'second-order', reference: 'ORDER-2' }])
    record(original, 'run-replay', [order])
    expect(original.orderCatalogueCases.progress('products', [supplierId])).toMatchObject({
      ordersExamined: 0,
      ordersToCheck: 0,
      ordersWaitingForCatalogue: 2,
      discovered: 0
    })
    expect(original.orderCatalogueCases.captureChanges([supplierId], 1)).toEqual({
      cases: [],
      more: false
    })

    const store = new SupplierStorage(root, suppliers)
    const { scanId } = store.catalogueProducts.begin(supplierId)
    store.catalogueProducts.commitPage(supplierId, scanId, {
      nextCursor: null,
      products: [
        { id: '101', name: 'Levure fraîche', reference: 'L-2' },
        { id: '102', name: 'Levure sèche', reference: 'L-2' }
      ]
    })
    expect(store.orderCatalogueCases.captureChanges(['metro'], 1)).toEqual({
      cases: [],
      more: false
    })
    const batch = store.orderCatalogueCases.captureChanges([supplierId], 1)
    expect(batch.more).toBe(true)
    expect(store.orderCatalogueCases.progress('products', [supplierId])).toMatchObject({
      ordersExamined: 1,
      ordersToCheck: 1,
      ordersWaitingForCatalogue: 0,
      discovered: 1
    })
    const [ref] = batch.cases
    expect(store.orderCatalogueCases.read(ref!)?.orderReference).toBe('ORDER-1')
    const second = store.orderCatalogueCases.captureChanges([supplierId], 1)
    expect(second.more).toBe(false)
    expect(store.orderCatalogueCases.read(second.cases[0]!)?.orderReference).toBe('ORDER-2')
    record(store, 'run-identical', [order])
    expect(store.orderCatalogueCases.captureChanges([supplierId], 1)).toEqual({
      cases: [],
      more: false
    })
    const firstPending = store.orderCatalogueCases.listPendingRefs([supplierId], 1)
    const nextPending = store.orderCatalogueCases.listPendingRefs(
      [supplierId],
      1,
      firstPending.nextCursor
    )
    expect([firstPending.refs[0], nextPending.refs[0]]).toEqual(
      expect.arrayContaining([ref, second.cases[0]])
    )
    expect(nextPending.nextCursor).toBeNull()
    expect(store.orderCatalogueCases.readReceipt(ref!)).toBeNull()

    let authorized = true
    const readings = {
      orderCatalogueCases: {
        read: async (...args: Parameters<typeof store.orderCatalogueCases.read>) =>
          store.orderCatalogueCases.read(...args),
        readEvidence: async (...args: Parameters<typeof store.orderCatalogueCases.readEvidence>) =>
          store.orderCatalogueCases.readEvidence(...args)
      }
    }
    registerPegolottiOrderCatalogueCaseTool(
      server,
      pegolottiToolReader(
        () => readings,
        (supplier) => supplier === supplierId && authorized
      )
    )
    const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
    await server.connect(serverLink)
    await client.connect(clientLink)
    const readTool = (revision: string, preuve_complete?: boolean) =>
      client.callTool({
        name: 'consulter_cas_rapprochement_commande',
        arguments: { fournisseur: supplierId, cas: ref!.caseId, revision, preuve_complete }
      })
    const available = await readTool(ref!.evidenceRevision)
    expect(JSON.stringify(available.content)).toContain('ORDER-1')
    const stale = await readTool('0'.repeat(64))
    expect(stale.content).toEqual([{ type: 'text', text: '{"etat":"cas_indisponible"}' }])
    expect(JSON.stringify((await readTool(ref!.evidenceRevision, true)).content)).toContain(
      'ORDER-1'
    )
    authorized = false
    const denied = await readTool(ref!.evidenceRevision, true)
    expect(denied.isError).toBe(true)
    expect(JSON.stringify(denied.content)).not.toContain('ORDER-1')

    const result = {
      kind: 'insufficient-evidence',
      reason: 'Le catalogue ne permet pas de confirmer la variante.'
    } as const
    const newStore = new SupplierStorage(root, suppliers)
    expect(newStore.orderCatalogueCases.listPendingRefs([supplierId], 2).refs).toHaveLength(2)
    expect(
      newStore.orderCatalogueCases.recordResult(
        { ...ref!, supplierId: 'metro' },
        'products',
        result
      )
    ).toEqual({
      status: 'case-unavailable'
    })
    const saved = newStore.orderCatalogueCases.recordResult(ref!, 'products', result)
    expect(saved).toMatchObject({ status: 'recorded', receipt: { botId: 'products', result } })
    expect(newStore.orderCatalogueCases.listPendingRefs([supplierId], 2).refs).toEqual(second.cases)
    const restartedAgain = new SupplierStorage(root, suppliers)
    expect(restartedAgain.orderCatalogueCases.recordResult(ref!, 'products', result)).toMatchObject(
      { status: 'replayed' }
    )
    expect(restartedAgain.orderCatalogueCases.readReceipt(ref!)).toEqual(
      newStore.orderCatalogueCases.readReceipt(ref!)
    )
    expect(
      restartedAgain.orderCatalogueCases.recordResult(ref!, 'different-agent', result)
    ).toEqual({ status: 'result-conflict' })

    const activeCases = restartedAgain.orderCatalogueCases
    const otherAgent = {
      botId: 'other-agent',
      workspaceId: 'other-folder',
      sessionId: 'other-session'
    }
    const other = activeCases.reserveReviewDelivery(
      [supplierId],
      otherAgent,
      () => 'Examine ce dossier.'
    )!
    activeCases.parkReview(other.operationId, 'native-rejected')
    record(
      restartedAgain,
      'run-incomplete',
      Array.from({ length: 15 }, (_, index) => ({
        ...order,
        id: `review-order-${index}`,
        reference: `REVIEW-${index}`
      }))
    )
    activeCases.captureChanges([supplierId], 20)
    const products = {
      botId: 'products',
      workspaceId: 'product-folder',
      sessionId: 'product-session'
    }
    for (let index = 0; index < 15; index += 1) {
      const delivery = activeCases.reserveReviewDelivery(
        [supplierId],
        products,
        () => 'Examine ce dossier.'
      )!
      activeCases.parkReview(delivery.operationId, 'turn-without-result')
    }
    const durableCases = new SupplierStorage(root, suppliers).orderCatalogueCases
    const firstPage = durableCases.reviews.incomplete('products', [supplierId])
    const nextPage = durableCases.reviews.incomplete(
      'products',
      [supplierId],
      firstPage.nextCursor!
    )
    const entries = [...firstPage.entries, ...nextPage.entries]
    expect(entries).toHaveLength(15)
    expect(new Set(entries.map(({ caseId }) => caseId)).size).toBe(15)
    expect(entries).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          orderReference: 'REVIEW-2',
          lineNumber: 1,
          name: 'Levure',
          reason: 'turn-without-result',
          matchReason: 'multiple-candidates',
          reference: 'L-2',
          candidates: [
            { productId: '101', name: 'Levure fraîche', reference: 'L-2' },
            { productId: '102', name: 'Levure sèche', reference: 'L-2' }
          ]
        })
      ])
    )
    expect(entries.map(({ caseId }) => caseId)).not.toContain(other.ref.caseId)
    expect(nextPage.nextCursor).toBeNull()
    expect(durableCases.reviews.incomplete('products', ['metro']).entries).toEqual([])

    const scope = { supplierId, orderId: 'review-order-2' } as const
    expect(durableCases.reviews.incomplete('products', [supplierId], undefined, scope)).toEqual({
      botId: 'products',
      entries: [expect.objectContaining({ orderId: 'review-order-2', reference: 'L-2' })],
      nextCursor: null
    })
    expect(
      durableCases.reviews.incomplete('products', [supplierId], undefined, {
        ...scope,
        supplierId: 'metro'
      }).entries
    ).toEqual([])

    record(restartedAgain, 'run-revised', [
      {
        ...order,
        id: 'review-order-2',
        reference: 'REVIEW-2',
        lines: [{ ...order.lines[0]!, reference: 'L-3' }]
      }
    ])
    expect(
      durableCases.reviews.incomplete('products', [supplierId], undefined, scope).entries
    ).toEqual([])
    expect(
      durableCases.reviews.incomplete('products', [supplierId], undefined, {
        ...scope,
        orderId: 'review-order-3'
      }).entries
    ).toEqual([expect.objectContaining({ orderId: 'review-order-3', reference: 'L-2' })])
  } finally {
    await client.close()
    await server.close()
    await rm(root, { recursive: true, force: true })
  }
})
