import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import type { SupplierOrder } from './supplier-adapter'
import { SupplierStorage } from './supplier-storage'

it('migrates an acknowledged review without dispatch and follows a new format once', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-review-material-'))
  const suppliers = [
    {
      id: 'halal-food-service',
      name: 'Halal Food Service',
      description: '',
      orderSource: 'portal'
    },
    { id: 'metro', name: 'METRO', description: '' }
  ] as const
  const supplierScope = ['halal-food-service', 'metro'] as const
  const botId = 'products'
  try {
    const storage = new SupplierStorage(root, suppliers)
    const order: SupplierOrder = {
      id: 'order-101',
      reference: 'COMPTE-101',
      orderedOn: '2026-11-15',
      status: null,
      totalCents: 250,
      currency: 'EUR',
      detailsStatus: 'available',
      source: 'portal',
      lines: [
        {
          name: 'Lentilles 1 kg',
          reference: 'L-10',
          quantity: 1,
          unitPriceCents: 250,
          totalCents: 250,
          taxBasis: 'HT'
        }
      ]
    }
    const record = (runId: string, order: SupplierOrder) => {
      const revision = storage.beginRun('halal-food-service', runId, 'manual')!
      storage.completeRun(
        'halal-food-service',
        runId,
        revision,
        { prices: [], invoices: [], orders: [order] },
        '2026-11-23T11:00:00.000Z'
      )
    }
    const catalogue = (packaging: string, amountCents: number) => {
      const { scanId } = storage.catalogueProducts.begin('metro')
      storage.catalogueProducts.commitPage('metro', scanId, {
        nextCursor: null,
        products: [
          { id: 'metro-l10', name: 'Lentilles', reference: 'M-10', packaging, amountCents }
        ]
      })
    }
    record('original', order)
    catalogue('1 kg', 300)
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      db.prepare('INSERT INTO restaurantProductReviewDelivery (scope, revision) VALUES (?, ?)').run(
        JSON.stringify([2, botId, supplierScope]),
        'legacy-review-hash'
      )
    } finally {
      db.close()
    }
    const review = storage.restaurantStore.productReview
    expect(review.delivery(botId, supplierScope)).toBeNull()
    const priceUpdate = {
      ...order,
      orderedOn: '2026-11-16',
      totalCents: 290,
      lines: [
        { ...order.lines[0]!, unitPriceCents: 290, totalCents: 290, taxBasis: 'TTC' as const }
      ]
    }
    record('price-only', priceUpdate)
    catalogue('1 kg', 305)
    expect(review.delivery(botId, supplierScope)).toBeNull()

    catalogue('2 x 1 kg', 310)
    const pending = review.delivery(botId, supplierScope)!
    expect(pending.materialRevision).not.toBe(pending.proofRevision)
    const nativeReceipt = { sessionId: 'native', clientMessageId: 'message', fingerprint: 'prompt' }
    review.dispatched(pending, nativeReceipt)
    catalogue('2 x 1 kg', 319)
    const reopened = new SupplierStorage(root, suppliers).restaurantStore.productReview
    expect(reopened.delivery(botId, supplierScope)).toEqual({
      ...pending,
      receipt: nativeReceipt
    })
    reopened.acknowledge(pending)
    expect(reopened.delivery(botId, supplierScope)).toBeNull()

    const store = storage.restaurantStore
    const article = store.listProducts()[0]!
    const published = store.productProposals.record({
      uid: 'proposal-other-pack',
      botId,
      productId: article.id,
      newItem: true,
      candidates: [
        {
          supplierId: 'metro',
          supplierProductId: 'metro-l10',
          kind: 'autre_conditionnement',
          evidence: 'Lentilles proposées en deux sachets de 1 kg.'
        }
      ]
    })
    const input = {
      productId: article.id,
      supplierId: 'metro',
      supplierProductId: 'metro-l10',
      kind: 'exact',
      relationship: 'autre_conditionnement',
      quantityPerPack: 2,
      expectedPackQuantity: 2,
      proposal: {
        profileId: 'restaurant',
        uid: 'proposal-other-pack',
        revision: published.revision
      }
    } as const
    expect(() => store.linkOffer({ ...input, expectedPackQuantity: 1 })).toThrow(
      'Le colisage a changé'
    )
    const confirmed = store.linkOffer(input)
    expect(confirmed.offers).toContainEqual(
      expect.objectContaining({
        kind: 'exact',
        relationship: 'autre_conditionnement',
        quantityPerPack: 2
      })
    )
    expect(store.linkOffer(input).offers).toEqual(confirmed.offers)
    expect(store.productProposals.review('proposal-other-pack')?.candidates[0]).toMatchObject({
      decision: 'accepted',
      confirmedRelationship: 'autre_conditionnement'
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
