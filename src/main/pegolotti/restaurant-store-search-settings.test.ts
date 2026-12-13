import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SupplierStorage } from './supplier-storage'

it('searches an archived supplier catalogue until the owner turns it off', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-store-search-'))
  try {
    const storage = new SupplierStorage(root, [
      { id: 'metro', name: 'Grossiste archivé', description: '', connectorArchived: true },
      { id: 'bullays', name: 'Grossiste actif', description: '' }
    ])
    for (const supplier of ['metro', 'bullays'] as const) {
      const { scanId } = storage.catalogueProducts.begin(supplier)
      storage.catalogueProducts.commitPage(supplier, scanId, {
        nextCursor: null,
        products: [{ id: 'sauce', reference: 'S1', name: 'Sauce tomate', amountCents: 200 }]
      })
    }
    const review = storage.restaurantStore.productReview
    expect(review.cataloguedSuppliers()).toEqual(['bullays', 'metro'])
    storage.restaurantStore.setSearchSettings({ archivedCatalogues: false })
    expect(review.cataloguedSuppliers()).toEqual(['bullays'])
    storage.restaurantStore.setSearchSettings({ archivedCatalogues: true })
    expect(review.cataloguedSuppliers()).toEqual(['bullays', 'metro'])
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
