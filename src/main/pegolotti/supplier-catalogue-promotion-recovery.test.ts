import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { PegolottiService } from './index'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import { recoverSupplierCataloguePromotions } from './supplier-promotion-catalogue'
import { SupplierStorage } from './supplier-storage'

const id = 'connector-1111111111111111'
const flour: SupplierCatalogueProduct = {
  id: 'flour',
  name: 'Farine',
  amountCents: 900,
  taxBasis: 'HT',
  promotion: 'active',
  promotionEvidence: { kind: 'supplier-listing', label: 'Offre du portail' }
}
const rice: SupplierCatalogueProduct = {
  id: 'rice',
  name: 'Riz',
  amountCents: 1200,
  taxBasis: 'HT',
  promotion: 'inactive'
}

function supplier(): SupplierAdapter {
  return {
    id,
    name: 'Fournisseur',
    description: '',
    catalogueSourceVersion: 7,
    cataloguePromotionCoverage: 'listed',
    catalogueMetadata: { promotions: 'product-indicator' },
    catalogue: async () => {
      throw new Error('Une réparation du reçu ne doit pas relire le portail.')
    },
    promotions: async () => ({ products: [], coverage: 'partial' })
  }
}

function completedScan(storage: SupplierStorage, unknown = false): string {
  storage.bindAccount(id, 'linked-account')
  const previous = storage.catalogueProducts.begin(id, 7)
  storage.catalogueProducts.commitPage(id, previous.scanId, {
    products: [{ ...flour, id: 'old-sale', name: 'Ancienne offre' }],
    nextCursor: null
  })
  storage.promotions.record(id, previous.scanId, {
    products: [{ ...rice, promotion: 'active', promotionEvidence: flour.promotionEvidence }],
    coverage: 'partial'
  })
  const current = storage.catalogueProducts.begin(id, 7)
  storage.catalogueProducts.commitPage(id, current.scanId, {
    products: [
      ...Array.from({ length: 205 }, (_, index) => ({ ...rice, id: `regular-${index}` })),
      flour,
      { ...rice, promotion: unknown ? null : 'inactive' },
      { ...flour, id: 'z-sale', name: 'Promotion du dernier lot' }
    ],
    nextCursor: null,
    partialReason: 'removed-products'
  })
  return current.scanId
}

it.each([
  { scope: 'explicit facts', coverage: 'listed', unknown: false },
  { scope: 'unknown facts', coverage: 'partial', unknown: true }
] as const)(
  'repairs a completed persisted scan with $scope at startup without a portal read',
  async (entry) => {
    const root = mkdtempSync(join(tmpdir(), 'pegolotti-promotion-receipt-'))
    const adapter = supplier()
    let service: PegolottiService | undefined
    try {
      const storage = new SupplierStorage(root, [adapter])
      const scanId = completedScan(storage, entry.unknown)
      expect(storage.catalogueProducts.product(id, 'old-sale')).not.toBeNull()
      expect(storage.promotions.receipt(id, scanId)).toBeNull()
      let notifiedReceipt: ReturnType<SupplierStorage['promotions']['receipt']> = null
      service = new PegolottiService(root, [adapter], () => {
        notifiedReceipt = storage.promotions.receipt(id, scanId)
      })
      await service.start()
      const receipt = await service.commerce.promotions?.observations.receipt(id, scanId)
      expect(receipt).toMatchObject({
        provenance: 'recorded',
        status: 'done',
        coverage: entry.coverage,
        count: 2
      })
      expect(notifiedReceipt).toEqual(receipt)
      expect(storage.promotions.list(id, '', 0, 20).products).toMatchObject([
        { id: 'flour', promotion: 'active' },
        { id: 'z-sale', promotion: 'active' }
      ])
      if (entry.unknown) {
        expect(storage.promotions.periods(id, 'rice')).toMatchObject([{ endedAt: null }])
      } else {
        expect(storage.promotions.periods(id, 'rice')).toMatchObject([
          { endedAt: expect.any(String) }
        ])
      }
      expect(await service.commerce.state(id)).toMatchObject({
        status: 'complete',
        runId: scanId,
        promotionCoverage: entry.coverage
      })
      service.stop()
      service = new PegolottiService(root, [adapter])
      await service.start()
      expect(await service.commerce.promotions?.observations.receipt(id, scanId)).toEqual(receipt)
      expect(storage.promotions.latest(id)).toMatchObject({ runId: scanId })
    } finally {
      service?.stop()
      rmSync(root, { recursive: true, force: true })
    }
  }
)

it.each(['source', 'archived'] as const)(
  'does not repair a completed scan after its %s changes',
  async (change) => {
    const root = mkdtempSync(join(tmpdir(), 'pegolotti-promotion-fence-'))
    const adapter = supplier()
    let service: PegolottiService | undefined
    try {
      const storage = new SupplierStorage(root, [adapter])
      const scanId = completedScan(storage)
      if (change === 'source') {
        adapter.catalogueSourceVersion = 8
      } else {
        adapter.connectorArchived = true
      }
      service = new PegolottiService(root, [adapter])
      await service.start()
      expect(storage.promotions.receipt(id, scanId)).toBeNull()
    } finally {
      service?.stop()
      rmSync(root, { recursive: true, force: true })
    }
  }
)

it.each(['profile', 'adapter', 'source', 'scan', 'account'] as const)(
  'rejects promotion publication when the %s changes while persisted facts are read',
  async (change) => {
    const root = mkdtempSync(join(tmpdir(), 'pegolotti-promotion-interruption-'))
    const original = supplier()
    let adapter = original
    let active = true
    let accountKey = 'linked-account'
    try {
      const storage = new SupplierStorage(root, [original])
      const scanId = completedScan(storage)
      const read = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const recovery = recoverSupplierCataloguePromotions(
        original,
        {
          importProgress: (...args) => storage.catalogueProducts.importProgress(...args),
          scanProducts: async (...args) => {
            const page = storage.catalogueProducts.scanProducts(...args)
            read.resolve()
            await release.promise
            return page
          }
        },
        storage.promotions,
        () => accountKey,
        () => adapter,
        () => active
      )
      const result = recovery.catch(() => false)
      await read.promise
      if (change === 'profile') {
        active = false
      } else if (change === 'adapter') {
        adapter = supplier()
      } else if (change === 'source') {
        original.catalogueSourceVersion = 8
      } else if (change === 'scan') {
        storage.catalogueProducts.begin(id, 7)
      } else {
        accountKey = 'different-account'
      }
      release.resolve()
      expect(await result).toBe(false)
      expect(storage.promotions.receipt(id, scanId)).toBeNull()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
)
