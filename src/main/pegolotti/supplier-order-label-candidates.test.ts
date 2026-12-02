import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import Database from '../sqlite/sync-database'
import { SupplierStorage } from './supplier-storage'

it('reopens historical lines with similar catalogue labels as review cases without linking them', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-catalogue-labels-'))
  try {
    const supplierId = 'metro'
    const suppliers = [
      { id: supplierId, name: 'METRO', description: '', orderSource: 'portal' }
    ] as const
    const store = new SupplierStorage(root, suppliers)
    const catalog = store.catalogueProducts.begin(supplierId)
    store.catalogueProducts.commitPage(supplierId, catalog.scanId, {
      nextCursor: null,
      products: [
        {
          id: 'candidate',
          name: 'Tomates séchées pour la cuisine',
          reference: 'T-202',
          packaging: '2 kg'
        },
        { id: 'other', name: 'Tomates entières', reference: 'T-303', packaging: '2 kg' }
      ]
    })
    const runId = 'older-catalogue-order'
    const revision = store.beginRun(supplierId, runId, 'manual')!
    store.completeRun(
      supplierId,
      runId,
      revision,
      {
        prices: [],
        invoices: [],
        orders: [
          {
            id: 'reference-legacy',
            reference: 'ORDER-57',
            orderedOn: '2026-10-20',
            status: null,
            totalCents: 1850,
            currency: 'EUR',
            detailsStatus: 'available',
            source: 'portal',
            lines: [
              {
                name: 'Tomates séchées bocal',
                reference: 'T-OLD',
                quantity: 1,
                unitPriceCents: 1850,
                totalCents: 1850,
                taxBasis: 'HT'
              }
            ]
          }
        ]
      },
      '2026-10-22T08:00:00.000Z'
    )
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      db.exec(`DELETE FROM supplierOrderCatalogueChanges;
        DROP TABLE supplierOrderCatalogueHistorySeed;
        CREATE TABLE supplierOrderCatalogueHistorySeed (singleton INTEGER PRIMARY KEY CHECK(singleton = 1));
        INSERT INTO supplierOrderCatalogueHistorySeed VALUES (1);`)
    } finally {
      db.close()
    }
    const reopened = new SupplierStorage(root, suppliers)
    expect(reopened.snapshot().orders?.[0]?.lines?.[0]?.catalogueMatch).toEqual({
      status: 'unmatched'
    })
    const { cases } = reopened.orderCatalogueCases.captureChanges([supplierId], 1)
    expect(cases).toHaveLength(1)
    expect(reopened.orderCatalogueCases.read(cases[0]!)).toMatchObject({
      orderReference: 'ORDER-57',
      reason: 'label-candidates-to-review',
      candidates: [{ productId: 'candidate', reference: 'T-202', packaging: '2 kg' }]
    })
    expect(reopened.snapshot().orders?.[0]?.lines?.[0]?.catalogueMatch).toEqual({
      status: 'unmatched'
    })
    expect(
      new SupplierStorage(root, suppliers).orderCatalogueCases.captureChanges([supplierId], 1).cases
    ).toEqual([])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
