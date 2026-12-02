import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { expect, it, vi } from 'vitest'
import { PegolottiService } from '../pegolotti'
import { pegolottiBasketCalculation } from '../pegolotti/basket-calculation'
import { registerPegolottiPurchasingTools } from './pegolotti-purchasing-tools'

vi.mock('electron', () => ({}))

it('keeps an incomplete MCP calculation non-actionable and refuses reading a cart outside the mandate', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-purchasing-tool-'))
  const service = new PegolottiService(root, [])
  const server = new McpServer({ name: 'purchasing-fixture', version: '1' })
  const client = new Client({ name: 'purchasing-fixture', version: '1' })
  const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
  let profileActive = true
  registerPegolottiPurchasingTools(
    server,
    () => {
      if (!profileActive) {
        throw new Error('Internal credential path')
      }
      return service
    },
    () => false,
    'restaurant'
  )
  try {
    await server.connect(serverLink)
    await client.connect(clientLink)
    expect((await client.listTools()).tools.map(({ name }) => name)).toEqual([
      'lire_preparation_commande',
      'proposer_quantite_preparation_commande',
      'chercher_articles_pour_preparation',
      'modifier_article_preparation',
      'calculer_preparation_commande',
      'examiner_paniers_preparation',
      'consulter_panier_fournisseur'
    ])
    const { id } = service.restaurantStore.createProduct({ name: 'Farine', unit: 'kg' })
    const needs = [{ productId: id, quantity: 2, maximumQuantity: 5 }]
    const draft = {
      needs,
      terms: [
        {
          supplierId: 'metro' as const,
          minimumCents: 7590,
          deliveryCents: 3100,
          freeDeliveryFromCents: null,
          immediateDiscounts: []
        }
      ]
    }
    const planner = pegolottiBasketCalculation(service)
    const shown = await planner.calculateFromScreen(draft, { isCurrent: () => profileActive })
    expect(shown).toMatchObject({ status: 'incomplete', productIds: [id] })
    const read = { name: 'lire_preparation_commande', arguments: {} }
    const first = await client.callTool(read)
    expect(first.isError).toBeUndefined()
    expect(
      await client.callTool({
        name: 'consulter_panier_fournisseur',
        arguments: { fournisseur: 'metro' }
      })
    ).toMatchObject({
      isError: true,
      content: [{ text: expect.stringContaining('Autorise la lecture de METRO') }]
    })
    const { revision } = planner.readSavedDraft({ isCurrent: () => profileActive })
    expect(first.content).toEqual([
      {
        type: 'text',
        text: JSON.stringify({
          draftRevision: revision,
          needs: [{ productId: id, quantity: 2, maximumQuantity: 5, name: 'Farine', unit: 'kg' }]
        })
      }
    ])
    const calculate = { name: 'calculer_preparation_commande', arguments: { revision } }
    const quote = await client.callTool(calculate)
    expect(quote.isError).toBeUndefined()
    const [reply] = quote.content as [{ text: string }]
    const recorded = JSON.parse(reply.text)
    expect(recorded).toEqual({
      receiptId: expect.any(String),
      calculatedAt: expect.any(String),
      draftRevision: revision,
      commercialRevision: expect.any(String),
      result: shown
    })
    expect(quote.structuredContent).toEqual({
      pegolottiSupplierResult: {
        kind: 'basket-receipt',
        profileId: 'restaurant',
        receiptId: recorded.receiptId,
        calculatedAt: recorded.calculatedAt
      }
    })
    expect(service.basketDraft.receipts.read(recorded.receiptId, revision)).toEqual({
      status: 'matched',
      receipt: recorded
    })
    const change = {
      name: 'proposer_quantite_preparation_commande',
      arguments: { revision, productId: id, quantity: 3.5 }
    }
    expect((await client.callTool(change)).structuredContent).toEqual({
      pegolottiSupplierResult: {
        kind: 'basket-draft-change',
        profileId: 'restaurant',
        revision,
        productId: id,
        productName: 'Farine',
        unit: 'kg',
        previousQuantity: 2,
        previousMaximumQuantity: 5,
        quantity: 3.5,
        maximumQuantity: 5
      }
    })
    expect(
      (await client.callTool({ ...change, arguments: { ...change.arguments, quantity: 6 } }))
        .isError
    ).toBe(true)
    expect(service.basketDraft.read()).toEqual(draft)
    expect(service.basketDraft.carts.read()).toBeNull()
    const rice = service.restaurantStore.createProduct({ name: 'Riz', unit: 'kg' })
    const add = {
      name: 'modifier_article_preparation',
      arguments: {
        action: 'enregistrer',
        revision,
        productId: rice.id,
        quantity: 4,
        maximumQuantity: 4
      }
    }
    expect((await client.callTool(add)).isError).toBeUndefined()
    expect(service.basketDraft.read()).toEqual({
      ...draft,
      needs: [...needs, { productId: rice.id, quantity: 4, maximumQuantity: 4 }]
    })
    expect((await client.callTool(add)).isError).toBe(true)
    expect(service.basketDraft.carts.read()).toBeNull()
    service.basketDraft.save({ ...draft, needs: [{ ...needs[0], quantity: 3 }] })
    expect((await client.callTool(change)).isError).toBe(true)
    expect((await client.callTool(calculate)).isError).toBe(true)
    profileActive = false
    const refused = await client.callTool(read)
    expect(refused.isError).toBe(true)
    expect(JSON.stringify(refused)).not.toContain('Internal credential path')
  } finally {
    await client.close()
    await server.close()
    service.stop()
    await rm(root, { recursive: true, force: true })
  }
})
