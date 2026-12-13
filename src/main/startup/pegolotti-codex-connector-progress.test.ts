import { beforeEach, expect, it, vi } from 'vitest'
import type { PegolottiConnectorActivationStatus } from '../../shared/pegolotti-maintenance-validation'
import { readConnectorImportProgress } from './pegolotti-codex-connector-progress'
import Database from '../sqlite/sync-database'
import { initializeSupplierSchema } from '../pegolotti/supplier-schema'
import { SupplierCatalogueProducts } from '../pegolotti/supplier-catalogue-products'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
vi.mock('./pegolotti-connector-review-request', () => ({
  requestPegolottiConnectorReview: async () => {
    throw new Error('This read-only fixture cannot create a correction.')
  }
}))

type ProgressFixture = {
  products?: SupplierCatalogueProducts
  activeDispatch: string
  sourceChanged: boolean
  activation: PegolottiConnectorActivationStatus | null
  catalogue: { status: string; count: number; expectedCount: number }
  supplier: {
    id: string
    status: string
    lastSyncedAt: string | null
    invoiceImport: { mode: string }
  }
}
const fixture = vi.hoisted<ProgressFixture>(() => ({
  activeDispatch: 'ctx_abcdef012345',
  sourceChanged: false,
  activation: null,
  catalogue: { status: 'complete', count: 42, expectedCount: 42 },
  supplier: {
    id: 'connector-0123456789abcdef',
    status: 'running',
    lastSyncedAt: null,
    invoiceImport: { mode: 'manual' }
  }
}))
vi.mock('./pegolotti-connector-activation', () => ({
  readPegolottiConnectorActivation: async () => fixture.activation,
  pegolottiConnectorStoreForProfile: () => ({
    activeDelivery: async () => ({
      id: 'connector-0123456789abcdef',
      commit: 'fixture',
      dispatchId: fixture.activeDispatch,
      manifest: { origin: 'https://supplier.example.com' }
    })
  })
}))
const service = {
  commerce: {
    state: async () => fixture.catalogue,
    list: async (
      supplierId: PegolottiLiveSupplierId,
      query: string,
      offset: number,
      limit: number
    ) => ({
      state: fixture.catalogue,
      ...(fixture.products?.list(supplierId, query, offset, limit) ?? { total: 42, products: [] })
    })
  },
  supplierRecords: async () => {
    if (fixture.sourceChanged) {
      fixture.activeDispatch = 'ctx_111111111111'
    }
    return {
      view: 'suppliers',
      suppliers: [fixture.supplier],
      overview: [
        {
          supplierId: 'connector-0123456789abcdef',
          orderCount: 12,
          detailedOrderCount: 12,
          invoiceCount: 0
        }
      ]
    }
  },
  supportsSupplierOrderPortal: () => true
}
vi.mock('./pegolotti-profile-service', () => ({
  getPegolottiServiceForProfile: (profileId: string) => {
    if (profileId !== 'restaurant') {
      throw new Error('The local profile is unavailable.')
    }
    return service
  }
}))

beforeEach(() => {
  fixture.products = undefined
  fixture.activeDispatch = 'ctx_abcdef012345'
  fixture.sourceChanged = false
  fixture.activation = null
  fixture.catalogue.status = 'complete'
  fixture.supplier.status = 'running'
  fixture.supplier.lastSyncedAt = null
})

it('distinguishes rejected activation, an unfinished first import, and confirmed import results', async () => {
  const read = async () =>
    JSON.parse(
      (
        await readConnectorImportProgress('restaurant', 'task_0123456789ab', {
          origin: 'https://supplier.example.com',
          dispatchId: 'ctx_abcdef012345'
        })
      ).text
    )
  expect(await read()).toMatchObject({
    activation: { status: 'pending' },
    import: { status: 'waiting-activation' }
  })
  fixture.activation = {
    status: 'rejected',
    reason: 'recipe-failed',
    diagnostic: {
      stage: 'catalogue',
      code: 'live-read-budget-exceeded',
      message: 'Budget exceeded.'
    }
  }
  expect(await read()).toMatchObject({
    activation: {
      status: 'rejected',
      reason: 'recipe-failed',
      diagnostic: { stage: 'catalogue', code: 'live-read-budget-exceeded' }
    },
    import: { status: 'blocked' }
  })
  const rejectedLocal = await readConnectorImportProgress('restaurant', 'task_0123456789ab', {
    origin: 'https://supplier.example.com',
    dispatchId: 'ctx_222222222222',
    query: 'fr11',
    repair: { supplierId: 'connector-0123456789abcdef', replacesDispatchId: 'ctx_abcdef012345' }
  })
  expect(JSON.parse(rejectedLocal.text)).toMatchObject({
    activation: {
      status: 'rejected',
      reason: 'recipe-failed',
      diagnostic: { code: 'live-read-budget-exceeded' }
    },
    import: { status: 'blocked', code: 'recipe-failed' },
    catalogueLocal: { source: 'local-before-repair' }
  })
  fixture.activation = {
    status: 'checks-required',
    worktreeId: 'private-workspace',
    baseCommit: 'private-base',
    commit: 'private-commit'
  }
  const pending = await read()
  expect(pending.activation).toEqual({ status: 'checks-required' })
  expect(JSON.stringify(pending)).not.toContain('private-')
  fixture.activation = {
    status: 'activated',
    commit: 'fixture',
    supplierId: 'connector-0123456789abcdef'
  }
  expect(await read()).toMatchObject({
    import: { status: 'running', catalogue: 'complete', documents: 'running' },
    nextCheckAfterMs: 30_000
  })
  fixture.supplier.status = 'done'
  fixture.supplier.lastSyncedAt = '2026-12-08T14:00:00Z'
  expect(await read()).toMatchObject({
    import: { status: 'complete' },
    commandes: 12,
    commandesAvecDetails: 12,
    factures: 0,
    modeFactures: { mode: 'manual' }
  })
  fixture.catalogue.status = 'failed'
  expect(await read()).toMatchObject({
    import: { status: 'failed', code: 'catalogue-import-failed' }
  })
})

it('reads a bounded local page from the activated supplier and discards a replaced source', async () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.exec("INSERT INTO suppliers(id) VALUES ('connector-0123456789abcdef'), ('bullays')")
    const products = new SupplierCatalogueProducts((work) => work(db))
    fixture.products = products
    fixture.activation = {
      status: 'activated',
      commit: 'fixture',
      supplierId: 'connector-0123456789abcdef'
    }
    products.commitPage(
      'connector-0123456789abcdef',
      products.begin('connector-0123456789abcdef').scanId,
      {
        products: [
          {
            id: 'mozzarella',
            reference: 'fr11',
            name: 'Mozzarella',
            format: '12 kg',
            packaging: '5 sachets de 2 kg',
            unit: 'colis',
            amountCents: 5499,
            taxBasis: 'HT',
            fulfillment: 'delivery',
            priceBasis: 'pack',
            attributes: [
              { name: 'Poids net', value: '12 kg' },
              { name: 'Poids net du colis', value: '12 kg' }
            ],
            prices: [
              { fulfillment: 'pickup', amountCents: 5299, priceBasis: 'pack', taxBasis: 'HT' }
            ]
          },
          ...Array.from({ length: 12 }, (_, i) => ({ id: `other-${i}`, name: `Produit ${i}` }))
        ],
        nextCursor: null
      }
    )
    products.commitPage('bullays', products.begin('bullays').scanId, {
      products: [{ id: 'private-other', reference: 'fr11', name: 'OTHER SUPPLIER PRIVATE' }],
      nextCursor: null
    })
    const scope = { origin: 'https://supplier.example.com', dispatchId: 'ctx_abcdef012345' }
    const read = async (query?: string, profileId = 'restaurant') => {
      const result = await readConnectorImportProgress(profileId, 'task_0123456789ab', {
        ...scope,
        query
      })
      return { success: result.success, data: JSON.parse(result.text) }
    }
    fixture.catalogue.status = 'running'
    const filtered = await read('fr11')
    expect(filtered).toMatchObject({
      success: true,
      data: {
        import: { status: 'running' },
        catalogueLocal: {
          source: 'local-import',
          origin: 'https://supplier.example.com',
          supplierId: 'connector-0123456789abcdef',
          query: 'fr11',
          total: 1,
          limit: 10,
          state: { status: 'running' },
          products: [
            {
              reference: 'fr11',
              amountCents: 5499,
              format: '12 kg',
              packaging: '5 sachets de 2 kg',
              unit: 'colis',
              prices: [{ fulfillment: 'pickup', amountCents: 5299 }],
              attributes: [
                { name: 'Poids net', value: '12 kg' },
                { name: 'Poids net du colis', value: '12 kg' }
              ],
              measurements: [{ key: 'netWeight', value: 12000 }],
              qualityIssues: [{ code: 'pack-quantity-conflict' }]
            }
          ]
        }
      }
    })
    expect(JSON.stringify(filtered)).not.toContain('OTHER SUPPLIER PRIVATE')
    const summary = await read()
    expect(summary.data.catalogueLocal).toBeUndefined()
    expect(summary.data.catalogue).toMatchObject({ status: 'running' })
    const many = await read('Produit')
    expect(many.data.catalogueLocal.total).toBe(12)
    expect(many.data.catalogueLocal.products).toHaveLength(10)
    fixture.activation = null
    const beforeRepair = await readConnectorImportProgress('restaurant', 'task_999999999999', {
      ...scope,
      dispatchId: 'ctx_999999999999',
      query: 'fr11',
      repair: { supplierId: 'connector-0123456789abcdef', replacesDispatchId: scope.dispatchId }
    })
    expect(JSON.parse(beforeRepair.text)).toMatchObject({
      activation: { status: 'pending' },
      import: { status: 'waiting-activation' },
      catalogueLocal: {
        source: 'local-before-repair',
        sourceDispatchId: 'ctx_abcdef012345',
        products: [{ reference: 'fr11' }]
      }
    })
    fixture.activation = {
      status: 'activated',
      commit: 'fixture',
      supplierId: 'connector-0123456789abcdef'
    }
    fixture.sourceChanged = true
    expect(await read('fr11')).toEqual({
      success: false,
      data: { code: 'connector-local-catalogue-unavailable' }
    })
    fixture.sourceChanged = false
    fixture.activeDispatch = scope.dispatchId
    expect(await read('fr11', 'other-profile')).toEqual({
      success: false,
      data: { code: 'connector-local-catalogue-unavailable' }
    })
  } finally {
    db.close()
  }
})
