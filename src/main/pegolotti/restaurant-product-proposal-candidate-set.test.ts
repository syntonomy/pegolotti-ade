import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SupplierStorage } from './supplier-storage'

it('keeps earlier alternatives when a later proposal adds other offers for the same article', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-proposal-alternatives-'))
  try {
    const store = new SupplierStorage(root, [{ id: 'metro', name: 'METRO', description: '' }])
      .restaurantStore
    const product = store.createProduct({ name: 'Tiramisu nutella', unit: 'piece' })
    const group = { uid: 'tiramisu', botId: 'products', productId: product.id, newItem: true }
    const alternative = (supplierProductId: string) =>
      ({
        supplierId: 'metro',
        supplierProductId,
        kind: 'alternative',
        evidence: 'Même usage'
      }) as const
    store.productProposals.record({
      ...group,
      candidates: ['cake17', 'cake18'].map(alternative),
      carriedSuppliers: ['metro']
    })
    const second = store.productProposals.record({
      ...group,
      candidates: [alternative('cake19'), { ...alternative('cake18'), kind: 'identique' }],
      carriedSuppliers: ['metro']
    })
    expect(second.revision).toBe(2)
    expect(
      store.productProposals
        .review('tiramisu')
        ?.candidates.map(({ supplierProductId, kind }) => [supplierProductId, kind])
    ).toEqual([
      ['cake17', 'alternative'],
      ['cake18', 'identique'],
      ['cake19', 'alternative']
    ])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
