import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import { PegolottiService } from '../pegolotti'
import { SupplierStorage } from '../pegolotti/supplier-storage'
import { BotItemsStore } from './bot-items-store'
import { savePegolottiProductProposal } from './pegolotti-product-proposals'
import { completePegolottiProductProposals } from './pegolotti-product-proposal-completions'

vi.mock('electron', () => ({}))

it('replays a lost automatic publication and revisits a completed article after a new supplier reference', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-automatic-product-'))
  const suppliers = [
    { id: 'bullays', name: 'Fournisseur A', description: '' },
    { id: 'metro', name: 'Fournisseur B', description: '' }
  ] as const
  const storage = new SupplierStorage(root, suppliers)
  for (const { id } of suppliers) {
    const { scanId } = storage.catalogueProducts.begin(id)
    storage.catalogueProducts.commitPage(id, scanId, {
      nextCursor: null,
      products: [
        {
          id: 'pack',
          name: 'Boisson cerise 24 x 33 cl',
          brand: 'Maison A',
          packaging: '24 x 33 cl',
          ...(id === 'bullays' && {
            prices: [
              {
                fulfillment: 'delivery' as const,
                amountCents: 1350,
                taxBasis: 'HT' as const,
                priceBasis: null
              }
            ]
          })
        }
      ]
    })
  }
  const article = storage.restaurantStore.createProduct({ name: 'Boisson cerise', unit: 'l' })
  storage.restaurantStore.linkOffer({
    productId: article.id,
    supplierId: 'bullays',
    supplierProductId: 'pack',
    kind: 'exact',
    quantityPerPack: 0.33
  })
  const db = new Database(join(root, 'suppliers.sqlite3'))
  db.prepare("UPDATE restaurantProductOffers SET provenance = 'purchase' WHERE productId = ?").run(
    article.id
  )
  db.prepare('INSERT INTO restaurantPurchaseProductKeys VALUES (?, ?, ?)').run(
    'purchased-pack',
    article.id,
    'bullays'
  )
  db.close()
  const service = new PegolottiService(root, suppliers)
  const items = BotItemsStore.open(':memory:')
  let losePublication = true
  try {
    const context = {
      botId: 'products',
      chatId: 'products-chat',
      service,
      canRead: () => true,
      changed: () => undefined,
      items: {
        get: async (...args: Parameters<typeof items.get>) => items.get(...args),
        add: async (...args: Parameters<typeof items.add>) => items.add(...args),
        events: async (...args: Parameters<typeof items.events>) => items.events(...args),
        ownerStatus: async (...args: Parameters<typeof items.ownerStatus>) =>
          items.ownerStatus(...args),
        set: async (...args: Parameters<typeof items.set>) => {
          const result = items.set(...args)
          if (losePublication) {
            losePublication = false
            throw new Error('publication response lost')
          }
          return result
        }
      }
    }
    const original = {
      article: article.id,
      offres: [
        {
          fournisseur: 'bullays' as const,
          produit: 'pack',
          type: 'identique' as const,
          preuves: 'Colis de 24 canettes de 33 cl, marque et recette inchangées.',
          conversion_a_verifier:
            'La base du prix par mode ne permet pas encore de confirmer l’unité vendue.'
        }
      ]
    }
    await expect(savePegolottiProductProposal(context, original)).rejects.toThrow(
      'publication response lost'
    )
    const replay = await savePegolottiProductProposal(context, original)
    expect(replay.publication).toMatchObject({ revision: 1 })
    expect(items.byNumber(1)?.status).toBe('done')
    expect(
      (await service.restaurantStore.product(article.id))?.offers.map(
        ({ quantityPerPack }) => quantityPerPack
      )
    ).toEqual([null])
    const next = await savePegolottiProductProposal(context, {
      article: article.id,
      offres: [
        {
          fournisseur: 'metro',
          produit: 'pack',
          type: 'identique',
          preuves:
            'Même marque et recette, même colis de 24 canettes de 33 cl chez le second fournisseur.',
          conversion_a_verifier:
            'Unité vendue inconnue malgré le format physique 24 x 33 cl ; garder la conversion indéterminée.'
        }
      ]
    })
    expect(
      next.appliques?.map(({ supplierId, quantityPerPack }) => [supplierId, quantityPerPack])
    ).toEqual([['metro', null]])
    expect(
      (await service.restaurantStore.productProposals.review(next.publication!.uid))?.candidates
    ).toMatchObject([
      {
        supplierId: 'metro',
        conversionReservation:
          'Unité vendue inconnue malgré le format physique 24 x 33 cl ; garder la conversion indéterminée.'
      }
    ])
    expect(items.byNumber(1)?.status).toBe('done')
    expect(items.byNumber(2)).toBeNull()
    expect(
      (await service.restaurantStore.product(article.id))?.offers
        .map(({ supplierId }) => supplierId)
        .sort()
    ).toEqual(['bullays', 'metro'])
    items.ownerStatus(
      {
        uids: [items.byNumber(1)!.uid],
        to: 'canceled',
        reason: 'Arrêt demandé par le restaurateur.'
      },
      { kind: 'owner' }
    )
    expect((await savePegolottiProductProposal(context, original)).etat).toBe('deja_cloturee')
    expect(items.byNumber(1)?.status).toBe('canceled')
  } finally {
    items.dispose()
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})

it('revisits a system-completed proposal for a new reference and preserves an explicit owner closure', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-completed-product-'))
  const suppliers = [
    { id: 'bullays', name: 'Fournisseur A', description: '' },
    { id: 'metro', name: 'Fournisseur B', description: '' }
  ] as const
  const storage = new SupplierStorage(root, suppliers)
  for (const { id } of suppliers) {
    const { scanId } = storage.catalogueProducts.begin(id)
    storage.catalogueProducts.commitPage(id, scanId, {
      nextCursor: null,
      products: ['usual', 'second', 'third'].map((productId) => ({
        id: productId,
        name: 'Boisson cerise 24 x 33 cl',
        brand: 'Maison A',
        packaging: '24 x 33 cl'
      }))
    })
  }
  const article = storage.restaurantStore.createProduct({ name: 'Boisson cerise', unit: 'l' })
  storage.restaurantStore.linkOffer({
    productId: article.id,
    supplierId: 'bullays',
    supplierProductId: 'usual',
    kind: 'exact',
    quantityPerPack: 7.92
  })
  const db = new Database(join(root, 'suppliers.sqlite3'))
  db.prepare('INSERT INTO restaurantPurchaseProductKeys VALUES (?, ?, ?)').run(
    'purchase',
    article.id,
    'bullays'
  )
  db.close()
  const service = new PegolottiService(root, suppliers)
  const items = BotItemsStore.open(':memory:')
  try {
    const remote = {
      get: async (...args: Parameters<typeof items.get>) => items.get(...args),
      add: async (...args: Parameters<typeof items.add>) => items.add(...args),
      events: async (...args: Parameters<typeof items.events>) => items.events(...args),
      set: async (...args: Parameters<typeof items.set>) => items.set(...args)
    }
    const context = {
      botId: 'products',
      chatId: 'products-chat',
      service,
      items: remote,
      canRead: () => true,
      changed: () => undefined
    }
    const first = await savePegolottiProductProposal(context, {
      article: article.id,
      offres: [
        {
          fournisseur: 'metro',
          produit: 'usual',
          type: 'identique',
          preuves: 'Marque et recette concordent, colis de 24 canettes de 33 cl.',
          points_a_verifier: 'La recette reste à confirmer.'
        }
      ]
    })
    expect(items.byNumber(first.tache)?.status).toBe('needs_you')
    await service.restaurantStore.linkOffer({
      productId: article.id,
      supplierId: 'metro',
      supplierProductId: 'usual',
      kind: 'exact',
      quantityPerPack: 7.92
    })
    await completePegolottiProductProposals(
      {
        proposals: service.restaurantStore.productProposals,
        items: () => remote,
        isCurrent: () => true,
        changed: () => undefined
      },
      article.id
    )
    expect(items.byNumber(first.tache)?.status).toBe('done')
    const next = await savePegolottiProductProposal(context, {
      article: article.id,
      offres: [
        {
          fournisseur: 'metro',
          produit: 'second',
          type: 'identique',
          preuves:
            'Nouvelle référence du même produit, marque et recette concordantes, colis identique.'
        }
      ]
    })
    expect(next.appliques?.map(({ supplierProductId }) => supplierProductId)).toEqual(['second'])
    expect(next.tache).toBe(first.tache)
    expect(items.byNumber(2)).toBeNull()
    const uid = items.byNumber(first.tache)!.uid
    items.ownerStatus({ uids: [uid], to: 'working' }, { kind: 'owner' })
    items.ownerStatus(
      { uids: [uid], to: 'done', reason: 'Clôture explicite du restaurateur.' },
      { kind: 'owner' }
    )
    const closed = await savePegolottiProductProposal(context, {
      article: article.id,
      offres: [
        {
          fournisseur: 'metro',
          produit: 'third',
          type: 'identique',
          preuves:
            'Troisième référence du même produit et conditionnement, documentée dans le catalogue.'
        }
      ]
    })
    expect(closed.etat).toBe('deja_cloturee')
    expect(
      (await service.restaurantStore.product(article.id))?.offers.some(
        ({ supplierProductId }) => supplierProductId === 'third'
      )
    ).toBe(false)
    expect(items.get(uid)).toMatchObject({
      status: 'done',
      closeNote: 'Clôture explicite du restaurateur.'
    })
  } finally {
    items.dispose()
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})
