import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { SupplierStorage } from '../pegolotti/supplier-storage'
import { BotItemsStore } from './bot-items-store'
import { pegolottiProductProposalUid } from './pegolotti-product-proposal-item'
import { rewriteLegacyPegolottiProductRequests } from './pegolotti-product-request-rewrite'

const legacyText =
  'Preuves vo05/165:0 : unit et priceBasis restent null, quantityPerPack null, relevé 2026-12-08T09:14:00Z.'

it('rewrites a long waiting request once into three lines and keeps its original text', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-request-rewrite-'))
  const items = BotItemsStore.open(':memory:')
  try {
    const storage = new SupplierStorage(root, [
      { id: 'bullays', name: 'Bullay’s', description: '' }
    ])
    const proposals = storage.restaurantStore.productProposals
    const article = storage.restaurantStore.createProduct({ name: 'Sauce tomate', unit: 'kg' })
    const uid = pegolottiProductProposalUid('products', article.id)
    const { revision } = proposals.record({
      uid,
      botId: 'products',
      productId: article.id,
      newItem: true,
      candidates: [
        {
          supplierId: 'bullays',
          supplierProductId: 'sauce-1',
          kind: 'identique',
          evidence: 'Sauce tomate 1 kg\nÀ vérifier le poids net.'
        },
        {
          supplierId: 'bullays',
          supplierProductId: 'sauce-6',
          kind: 'identique',
          evidence: 'Sauce tomate 6 x 1 kg\nÀ vérifier le nombre de boîtes par carton.'
        }
      ]
    })
    proposals.decide({
      profileId: 'local-default',
      uid,
      revision,
      supplierId: 'bullays',
      supplierProductId: 'sauce-1',
      decision: 'rejected'
    })
    const actor = { kind: 'bot', botId: 'products', chatId: 'products-chat' } as const
    items.add(
      {
        uid,
        title: 'Rapprochements à vérifier · Sauce tomate',
        description: legacyText,
        ownerBotId: 'products',
        chatId: 'products-chat',
        source: { kind: 'home', title: 'Agent Produits' },
        status: 'working',
        links: []
      },
      actor
    )
    items.set(uid, { status: 'needs_you', comment: 'Les cas ambigus restent à vérifier.' }, actor)
    const inputs = {
      proposals: {
        publishedRequests: async () => proposals.publishedRequests(),
        review: async (proposal: string) => proposals.review(proposal),
        moveNativeVersion: async (proposal: string, from: number, to: number) =>
          proposals.moveNativeVersion(proposal, from, to)
      },
      items: () => ({
        get: async (...args: Parameters<typeof items.get>) => items.get(...args),
        set: async (...args: Parameters<typeof items.set>) => items.set(...args)
      }),
      isCurrent: () => true,
      changed: () => undefined
    }
    await expect(rewriteLegacyPegolottiProductRequests(inputs)).resolves.toBe(1)
    expect(items.get(uid)).toMatchObject({
      status: 'needs_you',
      description: [
        'Article acheté : Sauce tomate',
        'Proposition : Sauce tomate 6 x 1 kg',
        'À décider : le nombre de boîtes par carton. Examinez l’article dans Mon magasin.',
        '',
        '**Texte d’origine**',
        '',
        legacyText
      ].join('\n')
    })
    const version = items.get(uid)?.version
    await expect(rewriteLegacyPegolottiProductRequests(inputs)).resolves.toBe(0)
    expect(items.get(uid)?.version).toBe(version)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
