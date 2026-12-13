import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PegolottiService } from '../pegolotti'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { OrderCatalogueProposalRefused } from '../pegolotti/order-catalogue-publication-refusal'
import type { OrderCatalogueProposalRefusal } from '../pegolotti/supplier-order-catalogue-proposal-evidence'
import { SupplierStorage } from '../pegolotti/supplier-storage'
import { BotItemsStore } from './bot-items-store'
import { completePegolottiProductProposals } from './pegolotti-product-proposal-completions'
import {
  ExistingPegolottiProductProposal,
  pegolottiProductProposalUid,
  savePegolottiProductProposal
} from './pegolotti-product-proposals'

vi.mock('electron', () => ({}))

const suppliers = [
  { id: 'bullays', name: 'Bullay’s', description: '' },
  { id: 'metro', name: 'METRO', description: '' }
] as const

it('keeps a single reviewable native task and refuses catalogue evidence outside the bot’s access', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-proposals-'))
  const service = new PegolottiService(root, suppliers)
  const store = BotItemsStore.open(':memory:')
  const allowed = new Set<PegolottiLiveSupplierId>(['bullays'])
  let lostPublication = false
  let ownerClosesDuringPublication = false
  try {
    const restaurant = service.restaurantStore
    const { id: article } = await restaurant.createProduct({
      name: 'Lentilles du restaurant',
      unit: 'kg'
    })
    const context = {
      botId: 'product-agent',
      chatId: 'product-chat',
      items: {
        get: async (...params: Parameters<typeof store.get>) => store.get(...params),
        add: async (...params: Parameters<typeof store.add>) => store.add(...params),
        events: async (...params: Parameters<typeof store.events>) => store.events(...params),
        set: async (...params: Parameters<typeof store.set>) => {
          if (ownerClosesDuringPublication) {
            store.ownerStatus({ uids: [params[0]], to: 'done' }, { kind: 'owner' })
          }
          const result = store.set(...params)
          if (lostPublication) {
            lostPublication = false
            throw new Error('The publication was committed but its response was lost')
          }
          return result
        }
      },
      service: {
        storageRevision: service.storageRevision,
        restaurantStore: {
          productProposals: restaurant.productProposals,
          product: async () => ({
            product: {
              id: article,
              name: 'Lentilles du restaurant',
              unit: 'kg' as const,
              createdAt: ''
            },
            purchasedFrom: ['bullays' as const],
            offers: [],
            history: []
          })
        },
        commerce: {
          product: async () => ({
            id: 'l-27',
            supplierId: 'metro' as const,
            reference: 'L-27',
            name: 'Lentilles vertes',
            packaging: '5 kg',
            observedAt: '2026-11-20T08:15:00Z'
          })
        }
      },
      canRead: (supplier: PegolottiLiveSupplierId) => allowed.has(supplier),
      changed: () => undefined
    }
    const input = {
      article,
      offres: [
        {
          fournisseur: 'metro' as const,
          produit: 'l-27',
          type: 'autre_conditionnement' as const,
          preuves: 'Lentilles de même variété et même usage.',
          points_a_verifier: 'Le calibre de la référence reste inconnu.'
        }
      ]
    }
    await expect(savePegolottiProductProposal(context, input)).rejects.toThrow()
    expect(store.byNumber(1)).toBeNull()
    allowed.add('metro')
    const refusal: OrderCatalogueProposalRefusal = {
      kind: 'refused-before-publication',
      issues: [
        {
          code: 'candidate-unavailable',
          productId: 'l-27',
          proof: {
            source: 'catalogue',
            availability: 'unavailable',
            observedAt: '2026-11-20T08:16:00Z'
          }
        }
      ],
      next: 'choose-other-candidates-or-report-insufficient-evidence'
    }
    await expect(
      savePegolottiProductProposal(
        {
          ...context,
          beforeProposalWrite: () => {
            throw new OrderCatalogueProposalRefused(refusal)
          }
        },
        input
      )
    ).rejects.toMatchObject({ refusal })
    expect(
      await restaurant.productProposals.review(pegolottiProductProposalUid(context.botId, article))
    ).toBeNull()
    expect(store.byNumber(1)).toBeNull()
    await expect(
      savePegolottiProductProposal(
        {
          ...context,
          service: {
            ...context.service,
            restaurantStore: {
              ...context.service.restaurantStore,
              productProposals: {
                ...restaurant.productProposals,
                record: async (...args: Parameters<typeof restaurant.productProposals.record>) => {
                  const recorded = await restaurant.productProposals.record(...args)
                  allowed.delete('metro')
                  return recorded
                }
              }
            }
          }
        },
        input
      )
    ).rejects.toThrow()
    expect(store.byNumber(1)).toBeNull()
    expect(
      await restaurant.productProposals.review(pegolottiProductProposalUid(context.botId, article))
    ).toMatchObject({
      revision: 1,
      candidates: [{ supplierId: 'metro', supplierProductId: 'l-27' }]
    })
    allowed.add('metro')
    lostPublication = true
    await expect(savePegolottiProductProposal(context, input)).rejects.toThrow('response was lost')
    const saved = store.byNumber(1)!
    expect(saved.status).toBe('needs_you')
    // The owner's request is a short summary; the raw evidence stays on the article.
    expect(saved.description?.split('\n')).toHaveLength(3)
    expect(saved.description).not.toContain('Preuves ')
    const result = await Promise.all([
      savePegolottiProductProposal(context, input),
      savePegolottiProductProposal(context, input)
    ])
    expect(result.map(({ tache }) => tache)).toEqual([1, 1])
    expect(result[0]?.publication).toEqual({
      uid: saved.uid,
      revision: 1,
      nativeItemVersion: saved.version
    })
    expect(store.byNumber(1)).toMatchObject({
      status: 'needs_you',
      questionEvent: saved.questionEvent
    })
    expect(store.byNumber(2)).toBeNull()
    const previousItem = store.get(saved.uid)
    const previousProposal = await restaurant.productProposals.review(saved.uid)
    await expect(
      savePegolottiProductProposal(
        {
          ...context,
          protectExistingProposal: true
        },
        {
          ...input,
          offres: [{ ...input.offres[0]!, preuves: 'Nouvelle matière documentée pour ce format.' }]
        }
      )
    ).rejects.toBeInstanceOf(ExistingPegolottiProductProposal)
    expect(store.get(saved.uid)).toEqual(previousItem)
    expect(await restaurant.productProposals.review(saved.uid)).toEqual(previousProposal)
    store.ownerComment(store.byNumber(1)!.uid, 'Je vais vérifier le conditionnement.', {
      kind: 'owner'
    })
    await savePegolottiProductProposal(context, input)
    expect(store.byNumber(1)?.status).toBe('working')

    ownerClosesDuringPublication = true
    await expect(
      savePegolottiProductProposal(context, {
        article,
        offres: [{ ...input.offres[0]!, preuves: 'Contrôle revu avec nouveau conditionnement.' }]
      })
    ).rejects.toMatchObject({ code: 'item_changed' })
    expect(store.byNumber(1)?.status).toBe('done')

    const { id: orphanArticle } = await restaurant.createProduct({
      name: 'Article de recette',
      unit: 'kg'
    })
    const orphanUid = pegolottiProductProposalUid(context.botId, orphanArticle)
    const actor = { kind: 'bot', botId: context.botId, chatId: context.chatId } as const
    store.add(
      {
        uid: orphanUid,
        title: 'Proposition enregistrée avant reprise',
        ownerBotId: context.botId,
        chatId: context.chatId,
        source: { kind: 'home', title: 'Agent Produits' },
        status: 'working',
        links: []
      },
      actor
    )
    const orphan = store.get(orphanUid)
    await expect(
      savePegolottiProductProposal(
        { ...context, protectExistingProposal: true },
        { ...input, article: orphanArticle }
      )
    ).rejects.toBeInstanceOf(ExistingPegolottiProductProposal)
    expect(store.get(orphanUid)).toEqual(orphan)
    expect(await restaurant.productProposals.review(orphanUid)).toBeNull()
  } finally {
    store.dispose()
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})

it('completes only the current exact group after all references are linked and keeps owner closure', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-product-decisions-'))
  const items = BotItemsStore.open(':memory:')
  try {
    const storage = new SupplierStorage(root, suppliers)
    const restaurant = storage.restaurantStore
    const { id: productId } = restaurant.createProduct({
      name: 'Lentilles du restaurant',
      unit: 'kg'
    })
    const { scanId } = storage.catalogueProducts.begin('metro')
    const sourceIds = ['metro-1', 'metro-2', 'old-candidate']
    storage.catalogueProducts.commitPage('metro', scanId, {
      nextCursor: null,
      products: sourceIds.map((id) => ({ id, reference: 'L-27', name: 'Lentilles' }))
    })
    const createGroup = (botId: string, newItem: boolean) => {
      const uid = pegolottiProductProposalUid(botId, productId)
      const bot = { kind: 'bot', botId, chatId: `chat-${botId}` } as const
      items.add(
        {
          uid,
          title: 'Rapprochements à vérifier',
          ownerBotId: botId,
          chatId: bot.chatId,
          source: { kind: 'home', title: 'Agent Produits' },
          status: 'working',
          links: []
        },
        bot
      )
      items.set(uid, { status: 'needs_you', comment: 'Vérifier les références.' }, bot)
      const record = (ids: readonly string[]) => {
        const { revision } = restaurant.productProposals.record({
          uid,
          botId,
          productId,
          newItem,
          candidates: ids.map((supplierProductId) => ({
            supplierId: 'metro',
            supplierProductId,
            kind: 'autre_conditionnement',
            evidence: 'Lentilles de même variété et même usage.'
          }))
        })
        restaurant.productProposals.bindNativeVersion(uid, revision, items.get(uid)!.version)
        return revision
      }
      return { uid, record }
    }
    const current = createGroup('current', true)
    current.record(['old-candidate'])
    current.record(['metro-1', 'metro-2'])
    expect(current.record(['metro-2', 'metro-1'])).toBe(2)
    const legacy = createGroup('legacy', false)
    legacy.record(['metro-1', 'metro-2'])
    const ownerClosed = createGroup('owner-closed', true)
    ownerClosed.record(['metro-1', 'metro-2'])
    const decided = createGroup('decided', true)
    const decisionScope = {
      profileId: 'isolated',
      uid: decided.uid,
      revision: decided.record(['metro-1', 'metro-2']),
      supplierId: 'metro' as const,
      supplierProductId: 'metro-2'
    }
    restaurant.productProposals.decide({ ...decisionScope, decision: 'deferred' })
    expect(restaurant.productProposals.review(decided.uid)?.candidates[1]?.decision).toBe(
      'deferred'
    )
    expect(() =>
      restaurant.linkOffer({
        productId,
        supplierId: 'metro',
        supplierProductId: 'old-candidate',
        kind: 'alternative',
        quantityPerPack: 5,
        proposal: { profileId: 'isolated', uid: current.uid, revision: 1 }
      })
    ).toThrow()
    const link = (supplierProductId: string) =>
      restaurant.linkOffer({
        productId,
        supplierId: 'metro',
        supplierProductId,
        kind: 'alternative',
        quantityPerPack: 5
      })
    link('old-candidate')
    link('metro-1')
    expect(restaurant.productProposals.pendingNativeItems()).toEqual([])
    restaurant.productProposals.decide({ ...decisionScope, decision: 'rejected' })
    link('metro-2')

    const reopened = new SupplierStorage(root, suppliers).restaurantStore
    expect(reopened.productProposals.review(decided.uid)?.candidates[1]?.decision).toBe('rejected')
    expect(reopened.productProposals.pendingNativeItems().sort()).toEqual(
      [current.uid, ownerClosed.uid, decided.uid].sort()
    )
    let workerUnavailable = true
    const deps = {
      proposals: {
        pendingNativeItems: async (
          ...args: Parameters<typeof reopened.productProposals.pendingNativeItems>
        ) => reopened.productProposals.pendingNativeItems(...args),
        completion: async (...args: Parameters<typeof reopened.productProposals.completion>) =>
          reopened.productProposals.completion(...args),
        synchronized: async (...args: Parameters<typeof reopened.productProposals.synchronized>) =>
          reopened.productProposals.synchronized(...args)
      },
      items: () => ({
        get: async (...args: Parameters<typeof items.get>) => items.get(...args),
        set: async (...args: Parameters<typeof items.set>) => {
          if (workerUnavailable && args[0] === current.uid) {
            workerUnavailable = false
            throw new Error('Native store temporarily unavailable')
          }
          if (args[0] === ownerClosed.uid) {
            items.ownerStatus(
              {
                uids: [ownerClosed.uid],
                to: 'canceled',
                reason: 'Décision du restaurateur.'
              },
              { kind: 'owner' }
            )
          }
          return items.set(...args)
        }
      }),
      isCurrent: () => true,
      changed: () => undefined
    }
    await expect(completePegolottiProductProposals(deps)).rejects.toThrow(
      'Native store temporarily unavailable'
    )
    expect(reopened.productProposals.pendingNativeItems()).toContain(current.uid)
    await completePegolottiProductProposals(deps)
    expect(items.get(current.uid)?.status).toBe('done')
    expect(items.get(decided.uid)?.status).toBe('done')
    expect(items.get(legacy.uid)?.status).toBe('needs_you')
    expect(items.get(ownerClosed.uid)).toMatchObject({
      status: 'canceled',
      closeNote: 'Décision du restaurateur.'
    })
    expect(reopened.productProposals.pendingNativeItems()).toEqual([])
    const version = items.get(current.uid)?.version
    await completePegolottiProductProposals(deps)
    expect(items.get(current.uid)?.version).toBe(version)
  } finally {
    items.dispose()
    rmSync(root, { recursive: true, force: true })
  }
})
