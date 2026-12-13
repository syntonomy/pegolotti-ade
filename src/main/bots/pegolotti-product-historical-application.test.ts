import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import { PegolottiService } from '../pegolotti'
import { SupplierStorage } from '../pegolotti/supplier-storage'
import { BotItemsStore } from './bot-items-store'
import { savePegolottiProductProposal } from './pegolotti-product-proposals'

vi.mock('electron', () => ({}))

it('merges a documented historical supplier article outside the active directory only with its read permission', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-historical-match-'))
  const suppliers = [
    { id: 'bullays', name: 'Fournisseur actif', description: '' },
    { id: 'metro', name: 'Ancien fournisseur', description: '' }
  ] as const
  const storage = new SupplierStorage(root, suppliers)
  for (const { id } of suppliers) {
    const { scanId } = storage.catalogueProducts.begin(id)
    storage.catalogueProducts.commitPage(id, scanId, {
      nextCursor: null,
      products: [
        {
          id: 'cherry',
          name: 'Boisson cerise 24 x 33 cl',
          brand: 'Maison A',
          packaging: '24 x 33 cl'
        }
      ]
    })
  }
  const article = storage.restaurantStore.createProduct({ name: 'Boisson cerise', unit: 'l' })
  const historical = storage.restaurantStore.createProduct({
    name: 'Boisson cerise ancien fournisseur',
    unit: 'l'
  })
  for (const [productId, supplierId] of [
    [article.id, 'bullays'],
    [historical.id, 'metro']
  ] as const) {
    storage.restaurantStore.linkOffer({
      productId,
      supplierId,
      supplierProductId: 'cherry',
      kind: 'exact',
      quantityPerPack: 7.92
    })
  }
  const db = new Database(join(root, 'suppliers.sqlite3'))
  db.prepare('INSERT INTO restaurantPurchaseProductKeys VALUES (?, ?, ?)').run(
    'active-purchase',
    article.id,
    'bullays'
  )
  db.prepare('INSERT INTO restaurantPurchaseProductKeys VALUES (?, ?, ?)').run(
    'historical-purchase',
    historical.id,
    'metro'
  )
  db.close()
  const service = new PegolottiService(root, [suppliers[0]])
  const items = BotItemsStore.open(':memory:')
  let canReadHistorical = false
  try {
    expect(service.supplierDirectory().map(({ id }) => id)).toEqual(['bullays'])
    const input = {
      article: article.id,
      offres: [
        {
          fournisseur: 'metro' as const,
          produit: 'cherry',
          type: 'identique' as const,
          preuves: 'Même marque et recette publiées, même colis de 24 canettes de 33 cl.'
        }
      ]
    }
    const context = {
      botId: 'products',
      chatId: 'products-chat',
      service,
      canRead: (supplier: string) => supplier === 'bullays' || canReadHistorical,
      changed: () => undefined,
      items: {
        get: async (...args: Parameters<typeof items.get>) => items.get(...args),
        add: async (...args: Parameters<typeof items.add>) => items.add(...args),
        events: async (...args: Parameters<typeof items.events>) => items.events(...args),
        set: async (...args: Parameters<typeof items.set>) => items.set(...args)
      }
    }
    await expect(savePegolottiProductProposal(context, input)).rejects.toThrow()
    expect((await service.restaurantStore.product(historical.id))?.product.id).toBe(historical.id)
    expect(items.byNumber(1)).toBeNull()
    canReadHistorical = true
    const applied = await savePegolottiProductProposal(context, input)
    expect(applied.a_verifier).toEqual([])
    expect(applied.appliques).toMatchObject([{ supplierId: 'metro', supplierProductId: 'cherry' }])
    expect((await service.restaurantStore.product(historical.id))?.product.id).toBe(article.id)
    expect(
      (await service.restaurantStore.product(article.id))?.offers
        .map(({ supplierId }) => supplierId)
        .sort()
    ).toEqual(['bullays', 'metro'])
  } finally {
    items.dispose()
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})
