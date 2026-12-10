import { expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import type { SupplierAdapter, SupplierCataloguePage } from './supplier-adapter'
import { scanSupplierCatalogue } from './supplier-catalogue-import'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { supplierCatalogueState } from './supplier-catalogue-view'
import { registerInMemorySupplierCatalogue } from './supplier-catalogue-cadence'
import { SupplierPromotionStorage } from './supplier-promotion-storage'
import { initializeSupplierSchema } from './supplier-schema'

it.each([
  { scope: 'complete', coverage: 'listed', receipt: true },
  { scope: 'unknown-promotion', coverage: 'partial', receipt: true },
  { scope: 'incomplete-page', coverage: 'partial', receipt: false },
  { scope: 'previous-receipt', coverage: 'partial', receipt: false },
  { scope: 'resumed', coverage: 'listed', receipt: true },
  { scope: 'resumed-unknown', coverage: 'partial', receipt: true },
  { scope: 'resumed-partial', coverage: 'partial', receipt: true },
  { scope: 'account-changed', coverage: 'partial', receipt: false },
  { scope: 'source-changed', coverage: 'partial', receipt: false },
  { scope: 'adapter-replaced', coverage: 'partial', receipt: false }
])('records only the promotions actually covered by a $scope catalogue scan', async (entry) => {
  const db = new Database(':memory:')
  let release = () => {}
  try {
    initializeSupplierSchema(db)
    db.prepare("INSERT INTO suppliers(id) VALUES ('bullays')").run()
    db.prepare("INSERT INTO supplierAccounts VALUES ('bullays', 'verified-account')").run()
    const products = new SupplierCatalogueProducts((work) => work(db))
    const promotions = new SupplierPromotionStorage((work) => work(db))
    const first: SupplierCataloguePage = {
      products: [
        {
          id: 'flour',
          name: 'Farine',
          amountCents: 900,
          taxBasis: 'HT',
          promotion: 'active',
          promotionEvidence: { kind: 'supplier-listing', label: 'Offre du portail' }
        }
      ],
      nextCursor: 'second'
    }
    const second: SupplierCataloguePage = {
      products: [
        {
          id: 'rice',
          name: 'Riz',
          amountCents: 1200,
          taxBasis: 'HT',
          promotion: ['unknown-promotion', 'resumed-unknown'].includes(entry.scope)
            ? null
            : 'inactive'
        }
      ],
      nextCursor: null,
      ...(['incomplete-page', 'previous-receipt'].includes(entry.scope) && { incomplete: true })
    }
    const supplier: SupplierAdapter = {
      id: 'bullays',
      name: 'Bullay’s',
      description: '',
      catalogueMetadata: { promotions: 'product-indicator' },
      catalogueSourceVersion: 3,
      cataloguePromotionCoverage: entry.scope === 'resumed-partial' ? 'partial' : 'listed',
      catalogue: async (_account, cursor) => (cursor === null ? first : second),
      promotions: async () => ({ products: [], coverage: 'partial' })
    }
    release = registerInMemorySupplierCatalogue(supplier.catalogue)
    if (entry.scope === 'previous-receipt') {
      vi.useFakeTimers()
      vi.setSystemTime(new Date('2030-01-01T10:00:00.000Z'))
      promotions.record('bullays', 'previous-check', {
        products: first.products,
        coverage: 'listed'
      })
      vi.setSystemTime(new Date('2030-01-02T10:00:00.000Z'))
    }
    if (entry.scope.startsWith('resumed')) {
      const old = products.begin('bullays', 3)
      products.commitPage('bullays', old.scanId, {
        products: [{ ...first.products[0], id: 'old-sale', name: 'Ancienne offre' }],
        nextCursor: null
      })
    }
    let checkpoint = products.begin('bullays', 3)
    if (entry.scope.startsWith('resumed')) {
      products.commitPage('bullays', checkpoint.scanId, first)
      products.mark('bullays', checkpoint.scanId, 'paused', null)
      checkpoint = products.begin('bullays', 3)
    }
    const state = () => supplierCatalogueState('bullays', supplier, products, false, promotions)
    let notifiedReceipt: ReturnType<SupplierPromotionStorage['receipt']> = null
    await scanSupplierCatalogue({
      supplierId: 'bullays',
      supplier,
      catalogue: supplier.catalogue!,
      checkpoint,
      signal: new AbortController().signal,
      verifiedAccount: 'verified-account',
      products,
      account: async () => {
        if (entry.scope === 'source-changed') {
          supplier.catalogueSourceVersion = 4
        }
        return entry.scope === 'account-changed' ? 'different-account' : 'verified-account'
      },
      state,
      promotions,
      isCurrent: () => entry.scope !== 'adapter-replaced',
      onChange: () => {
        notifiedReceipt = promotions.receipt('bullays', checkpoint.scanId)
      }
    })
    if (entry.scope === 'adapter-replaced') {
      expect(await state()).toMatchObject({ promotionCoverage: 'unknown', count: 0 })
    } else {
      expect(await state()).toMatchObject({ promotionCoverage: entry.coverage, count: 2 })
    }
    const receipt = promotions.receipt('bullays', checkpoint.scanId)
    if (entry.receipt) {
      expect(receipt).toMatchObject({
        provenance: 'recorded',
        status: 'done',
        coverage: entry.coverage,
        count: 1
      })
      expect(notifiedReceipt).toEqual(receipt)
      expect(promotions.list('bullays', '', 0, 10).products).toMatchObject([
        { id: 'flour', promotion: 'active', amountCents: 900 }
      ])
    } else {
      expect(receipt).toBeNull()
    }
  } finally {
    vi.useRealTimers()
    release()
    db.close()
  }
})
