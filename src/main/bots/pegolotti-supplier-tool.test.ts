import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { expect, it, vi } from 'vitest'
import { BotLaunchTools } from './bot-launch-tools'
import { BotToolRelay } from './tool-relay/bot-tool-relay'
import {
  PEGOLOTTI_MCP_NAME,
  PEGOLOTTI_MCP_ROUTE,
  servePegolottiSupplierTool,
  type PegolottiSupplierToolScope
} from './pegolotti-supplier-tool'
import type {
  PegolottiDocumentPriceMovement,
  PegolottiLiveSupplierId,
  PegolottiPriceObservation,
  PegolottiSnapshot,
  PegolottiSupplierId
} from '../../shared/pegolotti'
import type { PegolottiCartChange } from '../../shared/pegolotti-catalogue'
import {
  PEGOLOTTI_PROMOTION_RUN_TOOL,
  type PegolottiPromotionRunCard
} from '../../shared/pegolotti-promotion-run-card'
import { pegolottiPriceVariationDraft } from './pegolotti-price-variation'

const prices: Pick<
  PegolottiPriceObservation,
  'revision' | 'amountCents' | 'unit' | 'taxBasis' | 'observedAt'
>[] = [
  {
    revision: 0,
    amountCents: 280,
    unit: '1 kg',
    taxBasis: 'HT',
    observedAt: '2026-10-30T09:00:00Z'
  },
  {
    revision: 1,
    amountCents: 700,
    unit: '2 kg',
    taxBasis: 'HT',
    observedAt: '2026-10-31T09:00:00Z'
  },
  {
    revision: 2,
    amountCents: 710,
    unit: '1 kg',
    taxBasis: 'TTC',
    observedAt: '2026-10-31T12:00:00Z'
  },
  {
    revision: 3,
    amountCents: 295,
    unit: '1 kg',
    taxBasis: 'HT',
    observedAt: '2026-11-01T09:00:00Z'
  },
  {
    revision: 4,
    amountCents: 320,
    unit: '1 kg',
    taxBasis: 'HT',
    observedAt: '2026-11-02T09:00:00Z'
  }
]
const observations: PegolottiPriceObservation[] = prices.map((row) => ({
  ...row,
  supplierId: 'bullays',
  reference: 'B-13',
  name: 'Farine',
  currency: 'EUR'
}))

it('prepares a draft with the comparable price pair at the selected date', () => {
  const draft = pegolottiPriceVariationDraft(
    observations,
    '2026-11-01T09:00:00Z',
    'Mon fournisseur'
  )
  expect(draft?.context).toContain('B-13')
  expect(draft?.text).toContain('2,80')
  expect(draft?.text).toContain('2,95')
  expect(draft?.context).toContain('2026-10-30T09:00:00Z')
  expect(draft?.context).not.toContain('2026-11-02')
  expect(
    pegolottiPriceVariationDraft(observations, '2026-10-31T09:00:00Z', 'Mon fournisseur')
  ).toBeNull()
})

it('serves only the installed profile suppliers authorized for each bot token', async () => {
  const snapshot: PegolottiSnapshot = {
    suppliers: [
      {
        id: 'bullays',
        name: 'Bullay’s',
        description: '',
        invoiceImport: 'portal',
        lastSyncedAt: null,
        nextRunAt: null,
        monitoring: false,
        status: 'idle',
        error: null
      },
      {
        id: 'halal-food-service',
        name: 'Halal Food Service',
        description: '',
        invoiceImport: 'manual',
        orderHistory: true,
        lastSyncedAt: null,
        nextRunAt: null,
        monitoring: false,
        status: 'done',
        error: null
      }
    ],
    prices: [
      {
        supplierId: 'bullays',
        reference: 'B-13',
        name: 'Farine',
        unit: '1 kg',
        currency: 'EUR',
        amountCents: 295,
        previousAmountCents: 280,
        taxBasis: 'HT',
        observedAt: '2026-11-01T09:00:00Z'
      },
      {
        supplierId: 'demo-marche',
        reference: 'DEMO-1',
        name: 'Farine',
        unit: '1 kg',
        currency: 'EUR',
        amountCents: 300,
        previousAmountCents: null,
        observedAt: '2026-11-01T09:00:00Z'
      }
    ],
    orders: [
      {
        id: 'halal-food-service-order-31',
        supplierId: 'halal-food-service',
        reference: 'TEST-31',
        orderedOn: '2026-11-01',
        status: 'Livrée',
        totalCents: 1990,
        currency: 'EUR',
        detailsStatus: 'available',
        lines: [
          {
            name: 'Pois chiches',
            reference: 'PC-2',
            quantity: 2,
            unitPriceCents: 995,
            totalCents: 1990,
            taxBasis: null
          }
        ]
      }
    ],
    invoices: [
      {
        supplierId: 'bullays',
        id: '55',
        number: 'INV-55',
        issuedOn: '2026-11-01',
        totalCents: null,
        currency: 'EUR'
      }
    ]
  }
  const prepareCartChange = vi.fn(
    async (_supplier: PegolottiLiveSupplierId, _change: PegolottiCartChange) => ({
      intentId: 'cc9221a2-61fc-4cb1-a0f4-c9c5546db77e' as const,
      label: 'Retirer du panier · Farine'
    })
  )
  const documentMovement = vi.fn((): PegolottiDocumentPriceMovement => ({
    supplierId: 'bullays',
    source: 'invoice',
    reference: 'B-13',
    name: 'Farine',
    unit: 'Par unité facturée',
    currency: 'EUR',
    taxBasis: 'HT',
    packaging: '1 kg',
    observedAt: '2026-11-19',
    amountCents: 130.0001,
    previousAmountCents: 130,
    amountMicros: 1_300_001,
    previousAmountMicros: 1_300_000,
    document: {
      id: 'inv-2',
      label: 'FAC-2',
      date: '2026-11-19',
      line: 3,
      page: 4,
      quantity: 1,
      totalCents: 130
    },
    previousDocument: {
      id: 'inv-1',
      label: 'FAC-1',
      date: '2026-11-14',
      line: 2,
      page: 2,
      quantity: 1,
      totalCents: 130
    }
  }))
  const previewRelation = vi.fn(() => ({
    source: { id: '55', hash: 'a'.repeat(64), revision: 3 },
    target: { id: '51', hash: 'b'.repeat(64), revision: 1 },
    sourceTitle: 'AV-55',
    targetTitle: 'F-51',
    expectedEvent: null,
    expectedRevision: 4
  }))
  const preview = vi.fn(async () => ({
    kind: 'invoice-review' as const,
    status: 'ineligible' as const,
    supplierId: 'bullays' as const,
    invoiceId: '55'
  }))
  const readers = {
    snapshot: async () => snapshot,
    supplierDirectory: () => [
      { id: 'bullays' as const, name: 'Bullay’s' },
      { id: 'halal-food-service' as const, name: 'Halal Food Service' },
      { id: 'metro' as const, name: 'Dépôt du restaurant' }
    ],
    priceHistory: async () => observations,
    prices: { documentMovement },
    readSupplierRunHistory: async () => [],
    searchCatalogue: async (supplierId: PegolottiSupplierId) => ({
      total: 1,
      prices: [
        supplierId === 'bullays'
          ? snapshot.prices[0]!
          : { ...snapshot.prices[0]!, supplierId, amountCents: 1234 }
      ]
    }),
    supplierInvoiceDocument: () => new Uint8Array(),
    supplierInvoiceAnalysis: () => null,
    invoiceWorkflow: { previewRelation, preview },
    readSupplierAutomation: async (supplierId: PegolottiSupplierId) => {
      const supplier = snapshot.suppliers.find(({ id }) => id === supplierId)
      if (!supplier) {
        throw new Error('Fournisseur introuvable.')
      }
      return { supplier, runs: [] }
    },
    supplierInvoiceAnalysisProgress: (supplierId: PegolottiLiveSupplierId) => ({
      supplierId,
      stored: 3,
      complete: 1,
      partial: 1,
      unavailable: 0,
      pending: 1,
      reconstructedOrders: 2
    }),
    commerce: {
      list: (supplierId: PegolottiLiveSupplierId) => ({
        state: {
          supplierId,
          status: 'complete' as const,
          count: 1,
          batches: 1,
          inspectedCount: 1,
          expectedCount: 1,
          updatedAt: '2026-11-01T09:00:00Z',
          importAvailable: true,
          cartAvailable: true,
          canChangeVariant: false,
          error: null
        },
        total: 1,
        products: [
          { id: 'four-kg-2', supplierId, observedAt: '2026-11-01T09:00:00Z', name: 'Farine' }
        ]
      }),
      readCart: async (supplierId: PegolottiLiveSupplierId) => ({
        supplierId,
        lines: [{ id: 'line-2', productId: 'four-kg-2', name: 'Farine', quantity: 2 }]
      }),
      prepareCartChange
    }
  }
  const roles = new Map<string, PegolottiSupplierToolScope>([
    ['buyer', 'prices'],
    ['watcher', 'price-watch'],
    ['billing', 'invoices'],
    ['connections', 'connection'],
    ['restaurant-assistant', 'all'],
    ['orders', 'orders']
  ])
  const readPromotionRun = vi.fn(
    (supplierId: PegolottiLiveSupplierId, runId?: string): PegolottiPromotionRunCard | null =>
      supplierId === 'bullays' && runId === 'promotion-check-monday'
        ? {
            kind: 'promotion-run',
            profileId: 'profile-recipe',
            supplierId,
            supplierName: 'Bullay’s',
            automationId: 'promotion-daily',
            runId,
            scheduledAt: '2026-11-02T06:05:00Z',
            nativeStatus: 'completed',
            receipt: {
              status: 'done',
              checkedAt: '2026-11-02T06:06:00Z',
              lastSuccessAt: '2026-11-02T06:06:00Z',
              provenance: 'recorded',
              coverage: 'partial',
              count: 0,
              store: null,
              failure: null
            }
          }
        : null
  )
  const relay = new BotToolRelay(async () => {
    throw new Error('There is no upstream request')
  })
  relay.registerLocalTool({
    name: PEGOLOTTI_MCP_NAME,
    credentialId: PEGOLOTTI_MCP_ROUTE,
    allows: ({ botId }) => roles.has(botId),
    serve: (req, res, { botId }) =>
      servePegolottiSupplierTool(
        req,
        res,
        roles.get(botId)!,
        () => readers,
        (id) =>
          id === 'bullays' ||
          (id === 'halal-food-service' &&
            ['restaurant-assistant', 'orders', 'billing'].includes(botId)),
        undefined,
        undefined,
        undefined,
        botId === 'watcher'
          ? { readPromotionRun }
          : botId === 'billing'
            ? { profileId: 'profile-recipe' }
            : undefined
      )
  })
  const connect = async (botId: string): Promise<Client> => {
    const tools = await BotLaunchTools.for(relay, { botId, folder: '.', agent: 'codex' }, [])
    const tool = tools.servers[0]
    if (!tool || !('url' in tool)) {
      throw new Error('Missing launch tool')
    }
    const client = new Client({ name: 'pegolotti-proof', version: '1' })
    await client.connect(
      new StreamableHTTPClientTransport(new URL(tool.url), {
        requestInit: { headers: tool.headers }
      })
    )
    return client
  }
  try {
    const watcher = await connect('watcher')
    try {
      const tools = (await watcher.listTools()).tools.map(({ name }) => name)
      expect(tools).toContain('historique_prix_fournisseur')
      expect(tools).not.toContain('preparer_modification_panier_fournisseur')
      const promotion = await watcher.callTool({
        name: PEGOLOTTI_PROMOTION_RUN_TOOL,
        arguments: { fournisseur: 'bullays', releve: 'promotion-check-monday' }
      })
      expect(promotion.structuredContent).toMatchObject({
        pegolottiSupplierResult: {
          kind: 'promotion-run',
          profileId: 'profile-recipe',
          automationId: 'promotion-daily',
          runId: 'promotion-check-monday',
          receipt: { coverage: 'partial', count: 0 }
        }
      })
      const foreignPromotion = await watcher.callTool({
        name: PEGOLOTTI_PROMOTION_RUN_TOOL,
        arguments: { fournisseur: 'metro', releve: 'promotion-check-monday' }
      })
      expect(foreignPromotion.isError).toBe(true)
      expect(foreignPromotion.structuredContent).toBeUndefined()
      expect(readPromotionRun).toHaveBeenCalledExactlyOnceWith('bullays', 'promotion-check-monday')
      const revision = await watcher.callTool({
        name: 'historique_prix_fournisseur',
        arguments: { fournisseur: 'bullays', reference: 'B-13', revision: 3 }
      })
      expect(revision.structuredContent).toMatchObject({
        pegolottiSupplierResult: {
          kind: 'price-history',
          supplierId: 'bullays',
          incompatible: true,
          current: { revision: 3, amountCents: 295 },
          previous: { revision: 0, amountCents: 280 }
        }
      })
      const incompatible = await watcher.callTool({
        name: 'historique_prix_fournisseur',
        arguments: { fournisseur: 'bullays', reference: 'B-13', revision: 2 }
      })
      expect(incompatible.structuredContent).toMatchObject({
        pegolottiSupplierResult: { kind: 'price-history', previous: null, incompatible: true }
      })
      const denied = await watcher.callTool({
        name: 'historique_prix_fournisseur',
        arguments: { fournisseur: 'metro', reference: 'B-13', revision: 3 }
      })
      expect(denied.isError).toBe(true)
      expect(denied.structuredContent).toBeUndefined()
      const args = { fournisseur: 'bullays', source: 'invoice', documentId: 'inv-2', line: 3 }
      const proof = await watcher.callTool({
        name: 'historique_prix_document_fournisseur',
        arguments: args
      })
      expect(documentMovement).toHaveBeenCalledExactlyOnceWith({
        supplierId: 'bullays',
        source: 'invoice',
        documentId: 'inv-2',
        line: 3
      })
      expect(proof.structuredContent).toMatchObject({
        pegolottiSupplierResult: {
          kind: 'document-price-history',
          amountMicros: 1_300_001,
          previousAmountMicros: 1_300_000,
          document: { id: 'inv-2', line: 3, page: 4 },
          previousDocument: { id: 'inv-1', line: 2, page: 2 }
        }
      })
      const inaccessible = await watcher.callTool({
        name: 'historique_prix_document_fournisseur',
        arguments: { ...args, fournisseur: 'metro' }
      })
      expect(inaccessible.isError).toBe(true)
      expect(documentMovement).toHaveBeenCalledOnce()
    } finally {
      await watcher.close()
    }
    const orders = await connect('orders')
    try {
      expect((await orders.listTools()).tools.map(({ name }) => name)).toEqual([
        'consulter_commandes_fournisseur'
      ])
      const stored = await orders.callTool({
        name: 'consulter_commandes_fournisseur',
        arguments: {
          fournisseur: 'halal-food-service',
          numero: 'test-31',
          recherche: 'Pois',
          depuis: '2026-11-01',
          jusqua: '2026-11-01',
          source: 'portal'
        }
      })
      expect(JSON.stringify(stored.content)).toContain('TEST-31')
      expect(stored.structuredContent).toMatchObject({
        pegolottiSupplierResult: {
          kind: 'orders',
          supplierId: 'halal-food-service',
          filters: {
            number: 'test-31',
            query: 'Pois',
            from: '2026-11-01',
            to: '2026-11-01',
            source: 'portal'
          },
          orders: [{ id: 'halal-food-service-order-31', reference: 'TEST-31' }]
        }
      })
      const denied = await orders.callTool({
        name: 'consulter_commandes_fournisseur',
        arguments: { fournisseur: 'metro' }
      })
      expect(denied.isError).toBe(true)
    } finally {
      await orders.close()
    }
    const buyer = await connect('buyer')
    expect((await buyer.listTools()).tools.map(({ name }) => name)).toEqual([
      'etat_releve_fournisseur',
      'rechercher_catalogue_fournisseur',
      'consulter_panier_fournisseur',
      'preparer_modification_panier_fournisseur',
      'rechercher_prix_fournisseur',
      'historique_prix_fournisseur'
    ])
    const available = await buyer.callTool({ name: 'etat_releve_fournisseur' })
    expect(JSON.parse((available.content as [{ text: string }])[0].text)).toEqual({
      suppliers: [{ id: 'bullays', name: 'Bullay’s' }]
    })
    const price = await buyer.callTool({
      name: 'rechercher_prix_fournisseur',
      arguments: { fournisseur: 'bullays', recherche: 'Farine' }
    })
    expect(price.structuredContent).toMatchObject({
      pegolottiSupplierResult: {
        kind: 'prices',
        total: 1,
        filters: { query: 'Farine' },
        prices: [{ reference: 'B-13', supplierId: 'bullays', amountCents: 295 }]
      }
    })
    const denied = await buyer.callTool({
      name: 'rechercher_prix_fournisseur',
      arguments: { fournisseur: 'halal-food-service' }
    })
    expect(denied.isError).toBe(true)
    expect(denied.structuredContent).toBeUndefined()
    const catalogue = await buyer.callTool({
      name: 'rechercher_catalogue_fournisseur',
      arguments: { fournisseur: 'bullays', recherche: 'Farine' }
    })
    expect(JSON.parse((catalogue.content as [{ text: string }])[0].text)).toMatchObject({
      products: [{ id: 'four-kg-2', supplierId: 'bullays', name: 'Farine' }]
    })
    const cart = await buyer.callTool({
      name: 'consulter_panier_fournisseur',
      arguments: { fournisseur: 'bullays' }
    })
    expect(JSON.parse((cart.content as [{ text: string }])[0].text)).toMatchObject({
      supplierId: 'bullays',
      lines: [{ id: 'line-2', productId: 'four-kg-2', quantity: 2 }]
    })
    const change = { kind: 'remove', lineId: 'line-2' }
    const deniedCartChange = await buyer.callTool({
      name: 'preparer_modification_panier_fournisseur',
      arguments: { fournisseur: 'halal-food-service', changement: change }
    })
    expect(deniedCartChange.isError).toBe(true)
    expect(prepareCartChange).not.toHaveBeenCalled()
    const cartChange = await buyer.callTool({
      name: 'preparer_modification_panier_fournisseur',
      arguments: { fournisseur: 'bullays', changement: change }
    })
    expect(cartChange.structuredContent).toEqual({
      pegolottiSupplierResult: {
        kind: 'cart-change',
        supplierId: 'bullays',
        intentId: 'cc9221a2-61fc-4cb1-a0f4-c9c5546db77e',
        label: 'Retirer du panier · Farine'
      }
    })
    expect(prepareCartChange).toHaveBeenCalledExactlyOnceWith('bullays', change)
    const history = await buyer.callTool({
      name: 'historique_prix_fournisseur',
      arguments: {
        fournisseur: 'bullays',
        reference: 'B-13',
        observe_le: '2026-11-01T09:00:00Z',
        limite: 2
      }
    })
    const content = history.content as [{ type: 'text'; text: string }]
    expect(JSON.parse(content[0].text)).toMatchObject({
      total: 2,
      observations: [{ amountCents: 280 }, { amountCents: 295 }]
    })
    await buyer.close()

    const billing = await connect('billing')
    const invoice = await billing.callTool({
      name: 'lister_factures_fournisseur',
      arguments: {
        fournisseur: 'bullays',
        numero: 'INV-55',
        depuis: '2026-11-01',
        jusqua: '2026-11-01'
      }
    })
    expect(invoice.structuredContent).toMatchObject({
      pegolottiSupplierResult: {
        kind: 'invoices',
        filters: { query: 'INV-55', from: '2026-11-01', to: '2026-11-01' },
        total: 1,
        invoices: [{ id: '55', number: 'INV-55', totalCents: null }]
      }
    })
    expect((await billing.listTools()).tools.map(({ name }) => name)).toEqual([
      'etat_releve_fournisseur',
      'preparer_rattachement_factures',
      'lister_versions_facture',
      'lire_version_facture',
      'lister_pieces_a_rattacher',
      'consulter_net_documentaire_facture',
      'suivre_rapprochements_du_document',
      'relire_facture_fournisseur',
      'etat_analyse_factures_fournisseur',
      'lister_factures_fournisseur',
      'lire_facture_fournisseur',
      'consulter_commandes_fournisseur'
    ])
    const deniedReview = await billing.callTool({
      name: 'relire_facture_fournisseur',
      arguments: { fournisseur: 'metro', facture: '55' }
    })
    expect(deniedReview.isError).toBe(true)
    expect(preview).not.toHaveBeenCalled()
    const review = await billing.callTool({
      name: 'relire_facture_fournisseur',
      arguments: { fournisseur: 'bullays', facture: '55' }
    })
    expect(preview).toHaveBeenCalledExactlyOnceWith({ supplierId: 'bullays', invoiceId: '55' })
    expect(review.structuredContent).toEqual({
      pegolottiSupplierResult: {
        kind: 'invoice-review',
        profileId: 'profile-recipe',
        status: 'ineligible',
        supplierId: 'bullays',
        invoiceId: '55'
      }
    })
    const request = { facture: '55', pieceLiee: '51', type: 'credit' }
    const deniedRelation = await billing.callTool({
      name: 'preparer_rattachement_factures',
      arguments: { ...request, fournisseur: 'metro' }
    })
    expect(deniedRelation.isError).toBe(true)
    expect(previewRelation).not.toHaveBeenCalled()
    const plan = await billing.callTool({
      name: 'preparer_rattachement_factures',
      arguments: { ...request, fournisseur: 'bullays' }
    })
    expect(previewRelation).toHaveBeenCalledExactlyOnceWith({
      supplierId: 'bullays',
      invoiceId: '55',
      targetId: '51',
      kind: 'credit',
      action: 'attach'
    })
    expect(plan.structuredContent).toEqual({
      pegolottiSupplierResult: {
        kind: 'invoice-relation-proposal',
        profileId: 'profile-recipe',
        supplierId: 'bullays',
        invoiceId: '55',
        targetId: '51',
        relationKind: 'credit',
        action: 'attach',
        sourceHash: 'a'.repeat(64),
        targetHash: 'b'.repeat(64),
        sourceRevision: 3,
        targetRevision: 1,
        expectedEvent: null,
        expectedRevision: 4,
        sourceTitle: 'AV-55',
        targetTitle: 'F-51'
      }
    })
    const progress = await billing.callTool({
      name: 'etat_analyse_factures_fournisseur',
      arguments: { fournisseur: 'bullays' }
    })
    expect(progress.structuredContent).toMatchObject({
      pegolottiSupplierResult: {
        kind: 'invoice-queue',
        profileId: 'profile-recipe',
        supplierId: 'bullays',
        invoiceImport: 'portal',
        stored: 3,
        complete: 1,
        partial: 1,
        unavailable: 0,
        pending: 1,
        reconstructedOrders: 2
      }
    })
    const manualProgress = await billing.callTool({
      name: 'etat_analyse_factures_fournisseur',
      arguments: { fournisseur: 'halal-food-service' }
    })
    expect(manualProgress.structuredContent).toMatchObject({
      pegolottiSupplierResult: {
        kind: 'invoice-queue',
        profileId: 'profile-recipe',
        supplierId: 'halal-food-service',
        invoiceImport: 'manual'
      }
    })
    const deniedProgress = await billing.callTool({
      name: 'etat_analyse_factures_fournisseur',
      arguments: { fournisseur: 'metro' }
    })
    expect(deniedProgress.isError).toBe(true)
    await billing.close()

    const connections = await connect('connections')
    expect((await connections.listTools()).tools.map(({ name }) => name)).toEqual([
      'preparer_connexion_fournisseur'
    ])
    const card = await connections.callTool({
      name: 'preparer_connexion_fournisseur',
      arguments: { fournisseur: 'bullays' }
    })
    expect(card.structuredContent).toEqual({
      pegolottiSupplierResult: {
        kind: 'connection',
        supplierId: 'bullays',
        supplierName: 'Bullay’s',
        connectionStatus: 'needs_login',
        lastSyncedAt: null
      }
    })
    const metroConnection = await connections.callTool({
      name: 'preparer_connexion_fournisseur',
      arguments: { fournisseur: 'metro' }
    })
    expect(metroConnection.structuredContent).toMatchObject({
      pegolottiSupplierResult: {
        kind: 'connection',
        supplierId: 'metro',
        supplierName: 'Dépôt du restaurant'
      }
    })
    expect(
      (
        await connections.callTool({
          name: 'lister_factures_fournisseur',
          arguments: { fournisseur: 'bullays' }
        })
      ).isError
    ).toBe(true)
    await connections.close()

    const assistant = await connect('restaurant-assistant')
    expect((await assistant.listTools()).tools.map(({ name }) => name)).toEqual([
      'preparer_connexion_fournisseur',
      'etat_releve_fournisseur',
      'rechercher_catalogue_fournisseur',
      'consulter_panier_fournisseur',
      'preparer_modification_panier_fournisseur',
      'rechercher_prix_fournisseur',
      'historique_prix_fournisseur',
      'relire_facture_fournisseur',
      'etat_analyse_factures_fournisseur',
      'lister_factures_fournisseur',
      'lire_facture_fournisseur',
      'consulter_commandes_fournisseur'
    ])
    const assistantInvoice = await assistant.callTool({
      name: 'lister_factures_fournisseur',
      arguments: { fournisseur: 'bullays', numero: 'INV-55' }
    })
    expect(JSON.stringify(assistantInvoice.content)).toContain('INV-55')
    const halal = await assistant.callTool({
      name: 'rechercher_prix_fournisseur',
      arguments: { fournisseur: 'halal-food-service' }
    })
    expect(halal.structuredContent).toMatchObject({
      pegolottiSupplierResult: {
        kind: 'prices',
        supplierId: 'halal-food-service',
        prices: [{ amountCents: 1234 }]
      }
    })
    const metro = await assistant.callTool({
      name: 'rechercher_prix_fournisseur',
      arguments: { fournisseur: 'metro' }
    })
    expect(metro.isError).toBe(true)
    expect(metro.structuredContent).toBeUndefined()
    const halalInvoices = await assistant.callTool({
      name: 'lister_factures_fournisseur',
      arguments: { fournisseur: 'halal-food-service' }
    })
    expect(halalInvoices.structuredContent).toMatchObject({
      pegolottiSupplierResult: { kind: 'invoices', invoiceImport: 'manual', total: 0, invoices: [] }
    })
    const halalOrder = await assistant.callTool({
      name: 'consulter_commandes_fournisseur',
      arguments: { fournisseur: 'halal-food-service', commande: 'halal-food-service-order-31' }
    })
    expect(JSON.parse((halalOrder.content as [{ text: string }])[0].text)).toMatchObject({
      commande: { reference: 'TEST-31', lines: [{ reference: 'PC-2', quantity: 2 }] }
    })
    await assistant.close()

    const { token, origin } = await relay.grant('unauthorized', '.')
    const response = await fetch(`${origin}/bot-tools/${PEGOLOTTI_MCP_ROUTE}/mcp`, {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` }
    })
    expect(response.status).toBe(403)
  } finally {
    relay.close()
  }
})
