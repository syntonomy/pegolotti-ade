import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import type { SupplierOrder } from './supplier-adapter'
import { SupplierStorage } from './supplier-storage'

it('opens the waiting later order once the earlier case for the same product retires', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-order-product-waits-'))
  const supplierId = 'halal-food-service'
  try {
    const store = new SupplierStorage(root, [
      { id: supplierId, name: 'Halal Food Service', description: '', orderSource: 'portal' }
    ])
    const { scanId } = store.catalogueProducts.begin(supplierId)
    store.catalogueProducts.commitPage(supplierId, scanId, {
      nextCursor: null,
      products: [
        { id: '101', name: 'Levure fraîche', reference: 'L-2' },
        { id: '102', name: 'Levure sèche', reference: 'L-2' }
      ]
    })
    const line = {
      name: 'Levure',
      reference: 'L-2',
      quantity: 1,
      unitPriceCents: 250,
      totalCents: 250,
      taxBasis: 'HT' as const
    }
    const order = (id: string, quantity: number): SupplierOrder => ({
      id,
      reference: id.toUpperCase(),
      orderedOn: '2026-10-15',
      status: null,
      totalCents: 250,
      currency: 'EUR',
      detailsStatus: 'available',
      source: 'portal',
      lines: [{ ...line, quantity }]
    })
    const record = (runId: string, orders: SupplierOrder[]) => {
      const revision = store.beginRun(supplierId, runId, 'manual')!
      store.completeRun(
        supplierId,
        runId,
        revision,
        { prices: [], invoices: [], orders },
        '2026-10-16T00:00:00.000Z'
      )
    }
    const capturedOrders = () => {
      const { cases, more } = store.orderCatalogueCases.captureChanges([supplierId], 20)
      return {
        orders: cases.map((ref) => store.orderCatalogueCases.read(ref)?.orderReference),
        more
      }
    }

    record('run-one', [order('order-a', 1), order('order-b', 1)])
    expect(capturedOrders()).toEqual({ orders: ['ORDER-A'], more: false })
    record('run-two', [order('order-a', 0)])
    expect(capturedOrders()).toEqual({ orders: [], more: true })
    expect(capturedOrders()).toEqual({ orders: ['ORDER-B'], more: false })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
