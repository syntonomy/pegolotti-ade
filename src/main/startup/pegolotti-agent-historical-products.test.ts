import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { PEGOLOTTI_PRODUCTS_TEMPLATE } from '../../shared/bots/bot-template-catalog/pegolotti'
import { makeTestBot } from '../bots/bot.test-fixture'
import {
  createPegolottiSupplierMcp,
  type servePegolottiSupplierTool
} from '../bots/pegolotti-supplier-tool'
import { SupplierStorage } from '../pegolotti/supplier-storage'
import { registerPegolottiAgentTools } from './pegolotti-agent-tools'
import {
  publishPegolottiGeneralReviewProgress,
  readPegolottiProductReviewActivity
} from './pegolotti-product-review-activity'

const fixture = vi.hoisted(() => ({
  register: vi.fn(),
  serve: vi.fn<typeof servePegolottiSupplierTool>(),
  service: vi.fn(),
  bots: vi.fn(),
  folder: vi.fn()
}))
vi.mock('electron', () => ({ ipcMain: { handle: vi.fn() } }))
vi.mock('./main-process-state', () => ({
  mainProcessState: {
    activeOrcaProfile: { profile: { id: 'restaurant' } },
    runtime: { bots: { enabled: () => true, list: fixture.bots } },
    store: { getFolderWorkspace: fixture.folder, getSettings: () => ({}) }
  }
}))
vi.mock('./pegolotti-profile-service', () => ({
  getPegolottiServiceForProfile: fixture.service,
  preparePegolottiServiceForProfile: async () => fixture.service()
}))
vi.mock('../bots/tool-relay/bot-tool-relay', () => ({
  botToolRelay: { registerLocalTool: fixture.register }
}))
vi.mock(import('../bots/pegolotti-supplier-tool'), async (original) => ({
  ...(await original()),
  servePegolottiSupplierTool: fixture.serve
}))

it('keeps startup product assignments and historical reads in the same scope while searching an archived supplier imported catalogue and refusing a paused agent', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-startup-history-'))
  try {
    const storage = new SupplierStorage(root, [
      { id: 'metro', name: 'Historique', description: '', orderSource: 'portal' }
    ])
    const { scanId } = storage.catalogueProducts.begin('metro')
    storage.catalogueProducts.commitPage('metro', scanId, {
      nextCursor: null,
      products: [
        { id: 'a', reference: 'A', name: 'Sauce tomate basilic', amountCents: 200 },
        { id: 'b', reference: 'B', name: 'Sauce tomate maison', amountCents: 300 }
      ]
    })
    for (const product of [
      { name: 'Sauce tomate basilic', id: 'a' },
      { name: 'Sauce tomate maison', id: 'b' }
    ]) {
      const article = storage.restaurantStore.createProduct({ name: product.name, unit: 'piece' })
      storage.restaurantStore.linkOffer({
        productId: article.id,
        supplierId: 'metro',
        supplierProductId: product.id,
        kind: 'exact',
        quantityPerPack: 1
      })
    }
    const run = storage.beginRun('metro', 'history', 'manual')!
    storage.completeRun(
      'metro',
      'history',
      run,
      {
        prices: [],
        invoices: [],
        orders: [
          {
            id: 'old-order',
            reference: 'OLD-1',
            orderedOn: '2026-01-02',
            status: null,
            totalCents: 500,
            currency: 'EUR',
            detailsStatus: 'available',
            source: 'portal',
            lines: [
              {
                reference: 'A',
                name: 'Sauce tomate basilic',
                quantity: 1,
                unitPriceCents: 200,
                totalCents: 200,
                taxBasis: 'HT'
              },
              {
                reference: 'B',
                name: 'Sauce tomate maison',
                quantity: 1,
                unitPriceCents: 300,
                totalCents: 300,
                taxBasis: 'HT'
              }
            ]
          }
        ]
      },
      '2026-01-02T10:00:00.000Z'
    )
    const service = {
      liveSupplierIds: () => ['bullays'],
      supplierDirectory: () => [{ id: 'bullays', name: 'Actif' }],
      restaurantStore: storage.restaurantStore,
      commerce: {
        list: async () => ({
          state: {
            supplierId: 'metro',
            status: 'complete',
            updatedAt: null,
            count: 1,
            batches: 1,
            error: null,
            importAvailable: false,
            cartAvailable: false,
            canChangeVariant: false
          },
          total: 1,
          products: [{ supplierId: 'metro', id: 'a', name: 'Catalogue historique', observedAt: '' }]
        })
      }
    }
    fixture.service.mockReturnValue(service)
    const bot = makeTestBot({
      id: 'products',
      templateId: PEGOLOTTI_PRODUCTS_TEMPLATE,
      agent: 'codex',
      permissionMode: 'ask',
      folderWorkspaceId: 'history-workspace'
    })
    fixture.bots.mockReturnValue([bot])
    fixture.folder.mockReturnValue({ folderPath: root })
    registerPegolottiAgentTools()
    const registration = fixture.register.mock.lastCall![0]
    await registration.serve({}, {}, { botId: bot.id, folder: root })
    const [, , scope, getReadings, canRead, save, portal, collection, context] =
      fixture.serve.mock.lastCall!
    const server = createPegolottiSupplierMcp(
      scope,
      getReadings,
      canRead,
      save,
      portal,
      collection,
      context
    )
    const client = new Client({ name: 'startup-history', version: '1' })
    const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
    await server.connect(serverLink)
    try {
      await client.connect(clientLink)
      const review = storage.restaurantStore.productReview
      const delivery = review.delivery(bot.id, ['metro'], ['bullays', 'metro'])!
      const revue = {
        articleId: delivery.article.id,
        revision: delivery.revision,
        localRevision: delivery.localRevision
      }
      review.dispatched(delivery, {
        sessionId: 'native-turn-still-running',
        clientMessageId: 'local-assignment',
        fingerprint: 'local-assignment'
      })
      publishPegolottiGeneralReviewProgress(
        'restaurant',
        review.progress(bot.id, ['metro'], ['bullays', 'metro'])
      )
      expect(readPegolottiProductReviewActivity('restaurant').generalReview).toMatchObject({
        local: { total: 1, completed: 0, pending: 1 },
        activeArticleId: delivery.article.id
      })
      const article = await client.callTool({
        name: 'consulter_article_magasin',
        arguments: { article: delivery.article.id, revue }
      })
      expect(article.isError).toBeUndefined()
      expect(JSON.stringify(article)).toContain('local-duplicates')
      expect(JSON.stringify(article)).not.toContain('superseded')
      const purchases = await client.callTool({
        name: 'consulter_achats_article_magasin',
        arguments: { article: delivery.article.id }
      })
      expect(purchases.isError).toBeUndefined()
      expect(JSON.stringify(purchases)).toContain('OLD-1')
      expect(JSON.stringify(purchases)).toContain('amountHtCents')
      const catalogue = await client.callTool({
        name: 'rechercher_candidats_catalogue',
        arguments: { fournisseur: 'metro', recherche: 'sauce' }
      })
      expect(catalogue.isError).toBeUndefined()
      expect(JSON.stringify(catalogue)).toContain('Catalogue historique')
      const peer = delivery.relatedArticleIds![0]!
      await client.callTool({
        name: 'consulter_article_magasin',
        arguments: { article: peer, revue }
      })
      const conclusionArguments = {
        ...revue,
        phase: 'local-duplicates',
        outcome: 'reviewed',
        examinedSuppliers: ['metro'],
        summary: 'Les deux recettes locales sont distinctes.',
        results: [
          { articleId: peer, outcome: 'distinct', evidence: 'Basilic et recette maison distincts.' }
        ]
      }
      const conclude = () =>
        client.callTool({
          name: 'conclure_revue_article_magasin',
          arguments: conclusionArguments
        })
      const conclusion = await conclude()
      expect(conclusion.isError).toBeUndefined()
      expect(readPegolottiProductReviewActivity('restaurant').generalReview).toMatchObject({
        local: { total: 1, completed: 1, pending: 0 },
        activeArticleId: delivery.article.id
      })
      vi.spyOn(review, 'progress').mockImplementationOnce(() => {
        throw new Error('La lecture de progression est temporairement indisponible.')
      })
      const replay = await conclude()
      expect(replay.isError).toBeUndefined()
      const receipt: unknown = Array.isArray(replay.content) ? replay.content[0] : null
      expect(
        typeof receipt === 'object' &&
          receipt !== null &&
          'text' in receipt &&
          typeof receipt.text === 'string' &&
          JSON.parse(receipt.text)
      ).toMatchObject({ recorded: true })
      expect(review.hasResult(delivery)).toBe(true)
      bot.paused = true
      const stopped = await client.callTool({
        name: 'consulter_article_magasin',
        arguments: { article: delivery.article.id, revue }
      })
      expect(stopped.isError).toBe(true)
      expect(JSON.stringify(stopped)).not.toContain('Sauce tomate')
    } finally {
      await client.close()
      await server.close()
    }
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
