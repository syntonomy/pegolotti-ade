import type { IpcMainInvokeEvent } from 'electron'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { PluginService } from '../plugins/plugin-service'
import { installPegolottiCommercialExtension } from './commercial-extensions'
import { expect, it, vi } from 'vitest'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketInput, PegolottiBasketResult } from '../../shared/pegolotti-basket'
import type {
  PegolottiBasketCartActivityUpdate,
  PegolottiBasketCartApplication,
  PegolottiBasketCartReview,
  PegolottiBasketDraftState
} from '../../shared/pegolotti-basket-carts'
import { pegolottiBasketReceiptCardSchema } from '../../shared/pegolotti-basket-receipt'
import type { PegolottiCartChange, PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { PEGOLOTTI_PROPOSE_TREASURY_TOOL } from '../../shared/pegolotti-treasury-budget'
import type { PegolottiTreasuryProjectionView } from '../../shared/pegolotti-treasury-projection'
import { registerPegolottiBasketIpc } from '../startup/pegolotti-basket-ipc'
import { registerPegolottiPurchasingTools } from '../bots/pegolotti-purchasing-tools'
import { registerPegolottiTreasuryTools } from '../bots/pegolotti-treasury-tools'
import { pegolottiBasketCalculation } from './basket-calculation'
import type { DispatchCommercialResolver } from './gpt-basket-current'
import { prepareGptCommercialProgram, type GptDispatchData } from './gpt-dispatch/engine'
import { PegolottiService } from './index'
import type { SupplierAdapter, SupplierCatalogueProduct } from './supplier-adapter'
import { assertPegolottiCartQuantity } from './supplier-cart-expectation'
import { SupplierStorage } from './supplier-storage'

const fixture = vi.hoisted(() => {
  const state: {
    activeOrcaProfile: { profile: { id: string } }
    store: { getSettings: () => Record<string, never> }
    pluginService?: PluginService
  } = {
    activeOrcaProfile: { profile: { id: 'restaurant' } },
    store: { getSettings: () => ({}) }
  }
  return { handle: vi.fn(), commercial: vi.fn(), state }
})
vi.mock('electron', () => ({ ipcMain: { handle: fixture.handle } }))
vi.mock('../startup/main-process-state', () => ({ mainProcessState: fixture.state }))
vi.mock('../ipc/dialogs/single-flight-open-dialog', () => ({ showSingleFlightOpenDialog: vi.fn() }))
vi.mock('./gpt-basket-commercial-evidence', () => ({
  loadPegolottiDispatchCommercialEvidence: fixture.commercial
}))

const date = '2026-11-20'
const rows = [
  { id: 'bullays', name: 'Bullay’s', article: 'Farine' },
  { id: 'halal-food-service', name: 'Halal Food Service', article: 'Coulis' },
  { id: 'metro', name: 'METRO', article: 'Riz' }
] as const
const sku = 'article-recette'

function simulatedPortals() {
  const reserved = new Map<PegolottiLiveSupplierId, PegolottiSupplierCart['lines']>()
  const sent: { supplierId: PegolottiLiveSupplierId; change: PegolottiCartChange }[] = []
  const secondWrite = Promise.withResolvers<void>()
  const secondReply = Promise.withResolvers<void>()
  let delayed: PegolottiSupplierCart['lines'] | null = null
  const failedReads = new Set<PegolottiLiveSupplierId>()
  let halle = '001'
  async function readCart(supplierId: PegolottiLiveSupplierId): Promise<PegolottiSupplierCart> {
    if (failedReads.has(supplierId)) {
      throw new Error('The fixture portal is unavailable')
    }
    return { supplierId, lines: structuredClone(reserved.get(supplierId) ?? []) }
  }
  const item = (productId: string, quantity: number) => ({
    id: `line-${productId}`,
    productId,
    name: 'Colis',
    quantity
  })
  reserved.set('bullays', [item('unrelated', 4), { ...item(sku, 1), variant: 'Fin' }])
  const products = new Map<PegolottiLiveSupplierId, SupplierCatalogueProduct>(
    rows.map(({ id, article }) => [
      id,
      {
        id: sku,
        name: article,
        reference: 'REF-RECETTE',
        packaging: '2,5 kg',
        variant: id === 'bullays' ? 'Fin' : null,
        amountCents: 250,
        taxBasis: 'HT',
        availability: 'available'
      }
    ])
  )
  const adapters: SupplierAdapter[] = rows.map(({ id, name }) => ({
    id,
    name,
    description: '',
    verifyAccount: async () => `test-account-${id}`,
    readDispatchOffer: async (_account, previous) => ({
      product: { ...previous, ...products.get(id)!, observedAt: new Date().toISOString() },
      stockPacks: 2,
      vatRate: 10,
      availableOn: date,
      deliveryOn: '2026-11-23',
      validThrough: '2026-11-25'
    }),
    cart: {
      read: () => readCart(id),
      ...(id === 'metro' && {
        readWithContext: async () => ({
          cart: await readCart(id),
          contextKey: [halle],
          establishment: `Halle ${halle}`
        })
      }),
      change: async (_account, change, _product, expected) => {
        const lines = structuredClone(reserved.get(id) ?? [])
        assertPegolottiCartQuantity({ supplierId: id, lines }, expected)
        if (change.kind === 'set-quantity') {
          lines.find(({ id: lineId }) => lineId === change.lineId)!.quantity = change.quantity
        } else if (change.kind === 'add') {
          lines.push(item(change.productId, change.quantity))
        } else {
          throw new Error('Unexpected checkout or cart operation')
        }
        sent.push({ supplierId: id, change })
        if (id === 'halal-food-service') {
          delayed = lines
          secondWrite.resolve()
          await secondReply.promise
          throw new Error('Response lost before cart read catches up')
        }
        reserved.set(id, lines)
        return { supplierId: id, lines }
      }
    }
  }))
  return {
    adapters,
    products,
    reserved,
    sent,
    failedReads,
    changeHalle: (value: string) => {
      halle = value
    },
    secondWrite: secondWrite.promise,
    loseSecondReply: secondReply.resolve,
    publishDelayedCart: () => {
      if (!delayed) {
        throw new Error('No pending cart write to publish')
      }
      reserved.set('halal-food-service', delayed)
    }
  }
}

const commercial: DispatchCommercialResolver = (input) => {
  const suppliers = input.scenario.suppliers.map((supplier) => ({
    ...supplier,
    agreementText: 'Paiement à réception. Livraison offerte. Aucun minimum, remise ni RFA.'
  }))
  const data: GptDispatchData = {
    ...input,
    scenario: { ...input.scenario, suppliers },
    commercialWorkspace: {
      format: 'commercial-v7',
      buyer: { paymentDays: 0, horizonDays: 90 },
      offerFacts: []
    },
    invoiceContext: {
      reports: suppliers.map(({ id }) => ({
        supplier: id,
        status: 'COMPLETE',
        totals: { eligibleTurnoverHt: 0 },
        rebate: { mode: 'none', tiers: [] }
      }))
    }
  }
  const programs = suppliers.map(({ id: supplierId }) => {
    const program = prepareGptCommercialProgram(data, supplierId, {
      supplier: supplierId,
      status: 'supported',
      rules: [],
      generalCitationIds: ['AGREEMENT_001'],
      unsupported: [],
      ambiguities: [],
      rebate: {
        basis: 'net',
        selector: { allTags: [], anyTags: [], excludeTags: [], offerIds: [] },
        timing: { anchor: 'order', days: 0, certain: true },
        citationIds: ['AGREEMENT_001']
      }
    })
    if (!program.supported || !program.program || !program.sourceKey) {
      throw new Error('Invalid recipe agreement')
    }
    return { supplierId, sourceKey: program.sourceKey, program: program.program }
  })
  const refs = data.scenario.compatibilities
  return {
    data: { ...data, registry: { ...data.registry, commercialPrograms: programs } },
    settings: {
      treasury: { enabled: true, availableAmount: 18, reserveAmount: 1, taxBasis: 'TTC' },
      stock: {
        enabled: true,
        zones: [
          {
            id: 'room',
            name: 'Réserve',
            capacity: 17,
            occupied: 2,
            unit: 'kg',
            storageRegime: 'ambient'
          }
        ],
        offerFootprints: refs.map(({ offerId, needId }) => ({
          offerId,
          productId: needId,
          zoneId: 'room',
          perPack: 2.5,
          storageRegime: 'ambient'
        })),
        productStorage: data.scenario.items.map(({ id }) => ({
          productId: id,
          allowedZoneIds: ['room'],
          allowedRegimes: ['ambient']
        }))
      }
    },
    blockers: []
  }
}

function invoke<T>(method: string, argument?: unknown): Promise<T> {
  const handle = fixture.handle.mock.calls.find(([name]) => name === `pegolotti:${method}`)?.[1]
  if (!handle) {
    throw new Error(`Unregistered fixture method ${method}`)
  }
  return Promise.resolve(handle({} satisfies Partial<IpcMainInvokeEvent>, argument))
}

it('reopens the current plan and reconciles an uncertain write without duplicating any of three carts', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-basket-recovery-'))
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(new Date(`${date}T12:00:00.000Z`))
  fixture.commercial.mockResolvedValue({
    revision: 'recipe-conditions',
    apply: commercial,
    treasury: {
      status: 'recorded',
      budget: {
        revision: 1,
        origin: 'declared',
        currency: 'EUR',
        updatedAt: `${date}T11:00:00Z`,
        settings: { availableAmount: 18, reserveAmount: 1, taxBasis: 'TTC' }
      }
    }
  })
  const launchRoot = fileURLToPath(new URL('../../../resources/plugins/launch/', import.meta.url))
  const consents: Record<string, string> = {}
  const plugins = new PluginService({
    userDataPath: root,
    bundledPluginRoot: launchRoot,
    hostVersion: '1.4.268',
    isPluginSystemEnabled: () => true,
    getPluginConsents: () => consents,
    getDisabledPlugins: () => [],
    getDevPluginPaths: () => []
  })
  await plugins.initialize()
  for (const id of ['preparation', 'treasury'] as const) {
    const key = await installPegolottiCommercialExtension(plugins, launchRoot, id, () => {})
    const installed = plugins.findValidPlugin(key)
    if (!installed) {
      throw new Error('Missing preparation extension')
    }
    consents[key] = installed.consentFingerprint
  }
  await plugins.reconcileActivationState()
  fixture.state.pluginService = plugins
  const portal = simulatedPortals()
  let service = new PegolottiService(root, portal.adapters)
  let other: PegolottiService | undefined
  const register = () => {
    fixture.handle.mockClear()
    registerPegolottiBasketIpc(() => service)
  }
  try {
    const storage = new SupplierStorage(root, portal.adapters)
    const needs = await Promise.all(
      rows.map(async ({ id, article }) => {
        storage.bindAccount(id, `test-account-${id}`)
        const { scanId } = storage.catalogueProducts.begin(id)
        storage.catalogueProducts.commitPage(id, scanId, {
          products: [portal.products.get(id)!],
          nextCursor: null
        })
        const product = await service.restaurantStore.createProduct({ name: article, unit: 'kg' })
        await service.restaurantStore.linkOffer({
          productId: product.id,
          supplierId: id,
          supplierProductId: sku,
          kind: 'exact',
          quantityPerPack: 2.5
        })
        return { productId: product.id, quantity: 5, maximumQuantity: 5 }
      })
    )
    let draft: PegolottiBasketInput = { needs, terms: [] }
    const calculate = async () => {
      const result = await invoke<PegolottiBasketResult>('calculateBasket', draft)
      expect(result).toMatchObject({
        directCashTtcCents: 1650,
        stockUses: [{ zone: 'Réserve', quantity: 15, unit: 'kg' }]
      })
      if (!('lines' in result) || !result.cartPlanId) {
        throw new Error('The preparation has no usable cart plan')
      }
      return result.cartPlanId
    }
    register()
    let plan = await calculate()
    const profileId = 'restaurant'
    const review = (planId: string) =>
      invoke<PegolottiBasketCartReview>('previewBasketCarts', { planId, profileId })
    const confirm = (planId: string, view: PegolottiBasketCartReview) => {
      if (!view.confirmation) {
        throw new Error('This fixture requires a complete cart review')
      }
      return invoke<PegolottiBasketCartApplication>('applyBasketCarts', {
        planId,
        profileId,
        confirmationId: view.confirmation.id
      })
    }
    const apply = async (planId: string) => confirm(planId, await review(planId))
    await expect(invoke('applyBasketCarts', plan)).rejects.toThrow()

    portal.failedReads.add('halal-food-service')
    const unavailable = await review(plan)
    expect(unavailable.confirmation).toBeUndefined()
    expect(
      unavailable.suppliers.find(({ supplierId }) => supplierId === 'halal-food-service')
    ).toMatchObject({
      existing: null,
      issue: expect.any(String)
    })
    portal.failedReads.clear()

    const existingTarget = portal.reserved.get('bullays')![1]!
    existingTarget.variant = 'Épais'
    const mismatched = await review(plan)
    expect(mismatched.confirmation).toBeUndefined()
    expect(mismatched.suppliers.find(({ supplierId }) => supplierId === 'bullays')).toMatchObject({
      issue: expect.stringContaining('La variante présente'),
      targets: [{ supplierProductId: sku, currentPacks: null, plannedPacks: 2 }]
    })
    delete existingTarget.variant
    expect((await review(plan)).confirmation).toBeUndefined()
    expect(portal.sent).toEqual([])
    existingTarget.variant = 'Fin'

    const planned = await review(plan)
    expect(planned.suppliers.find(({ supplierId }) => supplierId === 'bullays')).toMatchObject({
      existing: {
        lines: [
          { productId: 'unrelated', quantity: 4 },
          { productId: sku, quantity: 1 }
        ]
      },
      targets: [{ supplierProductId: sku, currentPacks: 1, plannedPacks: 2 }]
    })
    expect(planned.suppliers.find(({ supplierId }) => supplierId === 'metro')).toMatchObject({
      establishment: 'Halle 001'
    })
    expect(JSON.stringify(planned)).not.toContain('test-account')

    const unrelated = portal.reserved.get('bullays')![0]!
    unrelated.quantity = 5
    await expect(confirm(plan, planned)).resolves.toMatchObject({
      status: 'blocked',
      issue: expect.stringContaining('a changé')
    })
    await expect(confirm(plan, planned)).rejects.toThrow('Vérifie de nouveau')
    unrelated.quantity = 4

    const metroReview = await review(plan)
    portal.changeHalle('002')
    await expect(confirm(plan, metroReview)).resolves.toMatchObject({
      status: 'blocked',
      issue: expect.stringContaining('a changé')
    })
    portal.changeHalle('001')

    portal.products.get('metro')!.amountCents = 275
    await expect(apply(plan)).resolves.toMatchObject({
      status: 'blocked',
      issue: expect.stringContaining('prix')
    })
    portal.products.get('metro')!.amountCents = 250
    fixture.commercial.mockResolvedValueOnce({
      revision: 'changed-recipe-conditions',
      apply: commercial
    })
    await expect(apply(plan)).resolves.toMatchObject({
      status: 'blocked',
      issue: expect.stringContaining('trésorerie')
    })
    expect(portal.sent).toEqual([])
    const planning = pegolottiBasketCalculation(service)
    const originalProfile = service
    const authority = { isCurrent: () => service === originalProfile, canReadSupplier: () => true }
    const saved = await planning.readSavedDraft(authority)
    expect(saved.draft).toEqual(draft)
    await expect(planning.recalculateSaved('other-revision', authority)).rejects.toThrow(
      'Relis le brouillon enregistré.'
    )
    await expect(
      planning.recalculateSaved(saved.revision, {
        ...authority,
        canReadSupplier: (supplierId) => supplierId !== 'metro'
      })
    ).rejects.toThrow('tous les fournisseurs de cette préparation')
    const receipt = await (async () => {
      const server = new McpServer({ name: 'purchasing-fixture', version: '1' })
      const client = new Client({ name: 'purchasing-fixture', version: '1' })
      const [clientTransport, serverTransport] = InMemoryTransport.createLinkedPair()
      registerPegolottiPurchasingTools(server, () => service, authority.canReadSupplier, profileId)
      try {
        await server.connect(serverTransport)
        await client.connect(clientTransport)
        const calculated = await client.callTool({
          name: 'calculer_preparation_commande',
          arguments: { revision: saved.revision }
        })
        const { pegolottiSupplierResult } = (calculated.structuredContent ?? {}) as {
          pegolottiSupplierResult?: unknown
        }
        const card = pegolottiBasketReceiptCardSchema.parse(pegolottiSupplierResult)
        const reviewed = await client.callTool({
          name: 'examiner_paniers_preparation',
          arguments: { receiptId: card.receiptId }
        })
        const first = (reviewed.content as { type: string; text: string }[])[0]
        const view = JSON.parse(first?.text ?? '')
        expect(view).toMatchObject({
          status: 'awaiting-user',
          suppliers: expect.arrayContaining([
            expect.objectContaining({
              supplierId: 'bullays',
              existingLines: [
                { name: 'Colis', quantity: 4 },
                { name: 'Colis', quantity: 1, variant: 'Fin' }
              ],
              targets: [expect.objectContaining({ currentPacks: 1, plannedPacks: 2 })]
            })
          ])
        })
        expect(view).not.toHaveProperty('confirmation')
        expect(JSON.stringify(view)).not.toContain('test-account')
        expect(portal.sent).toEqual([])
        return (await service.basketDraft.receipts.find(card.receiptId))!
      } finally {
        await client.close()
        await server.close()
      }
    })()
    const assistantPlan = await service.basketDraft.carts.read()
    expect(assistantPlan).toMatchObject({ receiptId: receipt.receiptId })
    expect(assistantPlan?.id).not.toBe(plan)
    plan = assistantPlan!.id
    expect(receipt).toMatchObject({
      draftRevision: saved.revision,
      commercialRevision: 'recipe-conditions',
      result: (await service.basketDraft.carts.read())?.result
    })
    const readReceipt = (requestedProfileId: string) =>
      invoke('basketReceipt', { profileId: requestedProfileId, receiptId: receipt.receiptId })
    const readProjection = (requestedProfileId = profileId) =>
      invoke<PegolottiTreasuryProjectionView>('treasuryProjection', {
        profileId: requestedProfileId,
        receiptId: receipt.receiptId
      })
    expect(await readReceipt('restaurant')).toEqual({
      status: 'matched',
      draft,
      draftRevision: saved.revision,
      receipt,
      cartResume: { result: { ...assistantPlan!.result, cartPlanId: plan }, application: null }
    })
    await expect(readReceipt('different-profile')).rejects.toThrow()
    const audited = await readProjection()
    expect(audited).toMatchObject({
      status: 'current',
      projection: {
        status: 'checked',
        budget: { revision: 1 },
        remainingTtcEur: 1.5,
        directCashTtcEur: 16.5
      }
    })
    const server = new McpServer({ name: 'treasury-receipt', version: '1' })
    const client = new Client({ name: 'treasury-reader', version: '1' })
    let metroGranted = true
    registerPegolottiTreasuryTools(
      server,
      () => service,
      (id) => id !== 'metro' || metroGranted,
      profileId
    )
    await service.commercialModules.saveTreasury({
      expectedRevision: 0,
      availableAmount: 18,
      reserveAmount: 1,
      commandId: 'treasury-fixture'
    })
    try {
      const [clientLink, serverLink] = InMemoryTransport.createLinkedPair()
      await server.connect(serverLink)
      await client.connect(clientLink)
      const readBudget = () => client.callTool({ name: 'lire_budget_tresorerie', arguments: {} })
      const budget = await readBudget()
      const content = budget.content
      const first = Array.isArray(content) ? content[0] : null
      const declared = JSON.parse(first?.type === 'text' ? first.text : 'null')
      expect(declared).toMatchObject({
        status: 'recorded',
        profileId: 'restaurant',
        budget: { revision: 1, settings: { availableAmount: 18, reserveAmount: 1 } }
      })
      const proposal = (expectedView: string, patch: Record<string, unknown>) =>
        client.callTool({
          name: PEGOLOTTI_PROPOSE_TREASURY_TOOL,
          arguments: { expectedView, patch }
        })
      const sameView = declared.version
      expect(await proposal(sameView, { availableAmount: 0 })).toMatchObject({
        structuredContent: {
          pegolottiSupplierResult: {
            kind: 'treasury-budget-proposal',
            profileId: 'restaurant',
            expectedView: sameView,
            patch: { availableAmount: 0 }
          }
        }
      })
      expect(await proposal(sameView, { reserveAmount: -2 })).toMatchObject({ isError: true })
      const stale = await proposal('5'.repeat(64), { availableAmount: null })
      expect(stale).not.toHaveProperty('structuredContent')
      expect(stale).toMatchObject({ content: [{ type: 'text', text: '{"status":"stale"}' }] })
      expect(await readBudget()).toEqual(budget)
      const tool = () =>
        client.callTool({
          name: 'consulter_projection_tresorerie',
          arguments: { receiptId: receipt.receiptId }
        })
      expect(await tool()).toMatchObject({
        content: [{ type: 'text', text: JSON.stringify(audited) }],
        structuredContent: {
          pegolottiSupplierResult: {
            kind: 'basket-receipt',
            profileId,
            receiptId: receipt.receiptId
          }
        }
      })
      metroGranted = false
      expect(await tool()).toMatchObject({
        content: [{ type: 'text', text: '{"status":"unavailable"}' }]
      })
    } finally {
      await client.close()
      await server.close()
    }
    await expect(readProjection('different-profile')).rejects.toThrow('profil a changé')
    fixture.commercial.mockResolvedValueOnce({ revision: 'new-budget', apply: commercial })
    expect(await readProjection()).toEqual({ ...audited, status: 'historical' })
    const evidenceStarted = Promise.withResolvers<void>()
    const returnEvidence = Promise.withResolvers<void>()
    let mandate = true
    fixture.commercial.mockImplementationOnce(async () => {
      evidenceStarted.resolve()
      await returnEvidence.promise
      return { revision: 'recipe-conditions', apply: commercial }
    })
    const lostMandate = expect(
      planning.recalculateSaved(saved.revision, { ...authority, canReadSupplier: () => mandate })
    ).rejects.toThrow('La préparation ou le profil a changé')
    await evidenceStarted.promise
    mandate = false
    returnEvidence.resolve()
    await lostMandate
    expect((await service.basketDraft.carts.read())?.id).toBe(plan)
    expect(portal.sent).toEqual([])
    expect(portal.reserved.get('bullays')?.map(({ quantity }) => quantity)).toEqual([4, 1])
    const filling = apply(plan)
    const readCartActivity = () => invoke<PegolottiBasketCartActivityUpdate>('basketCartActivity')
    await Promise.race([portal.secondWrite, filling])
    try {
      expect(await readCartActivity()).toMatchObject({
        profileId,
        activity: {
          phase: 'running',
          receiptId: receipt.receiptId,
          targets: 3,
          currentStep: {
            supplierId: 'halal-food-service',
            operation: 'update-cart'
          },
          verified: [{ supplierId: 'bullays', name: 'Farine', packs: 2 }]
        }
      })
      await expect(planning.recalculateSaved(saved.revision, authority)).rejects.toThrow(
        'Tes paniers sont déjà en cours de remplissage.'
      )
      await expect(
        invoke('saveBasketDraft', {
          profileId: 'restaurant',
          expectedRevision: saved.revision,
          needs: []
        })
      ).rejects.toThrow()
      expect(
        (await invoke<PegolottiBasketDraftState>('basketDraft')).cartResume?.application
      ).toMatchObject({
        status: 'partial',
        supplierId: 'halal-food-service',
        confirmed: [{ supplierId: 'bullays', packs: 2 }]
      })
    } finally {
      portal.loseSecondReply()
    }
    const first = await filling
    expect(first).toMatchObject({
      status: 'partial',
      supplierId: 'halal-food-service',
      confirmed: [{ supplierId: 'bullays', packs: 2 }]
    })
    expect((await readCartActivity()).activity).toMatchObject({
      phase: 'partial',
      supplierId: 'halal-food-service',
      issue: expect.stringContaining('reste à vérifier')
    })
    expect((await readCartActivity()).activity).not.toHaveProperty('currentStep')
    expect(portal.reserved.get('bullays')?.map(({ quantity }) => quantity)).toEqual([4, 2])
    expect(portal.reserved.get('metro')).toBeUndefined()

    service.stop()
    service = new PegolottiService(root, portal.adapters)
    register()
    expect((await invoke<PegolottiBasketDraftState>('basketDraft')).cartResume).toMatchObject({
      result: { cartPlanId: plan },
      application: first
    })
    expect(await readReceipt('restaurant')).toEqual({
      status: 'matched',
      draft,
      draftRevision: saved.revision,
      receipt,
      cartResume: { result: { ...assistantPlan!.result, cartPlanId: plan }, application: first }
    })
    const waiting = await review(plan)
    expect(waiting.confirmation).toBeUndefined()
    expect(
      waiting.suppliers.find(({ supplierId }) => supplierId === 'halal-food-service')
    ).toMatchObject({
      issue: expect.stringContaining('attend la confirmation de 2 colis')
    })

    vi.setSystemTime(new Date(`${date}T23:01:00.000Z`))
    expect(
      (await invoke<PegolottiBasketDraftState>('basketDraft')).cartResume?.result.cartPlanId
    ).toBeUndefined()
    await expect(apply(plan)).rejects.toThrow('Recalcule')
    // The fixture's offers are dated for this day only.
    vi.setSystemTime(new Date(`${date}T12:11:00.000Z`))

    const changedNeeds = [{ ...needs[0]!, quantity: 4 }, ...needs.slice(1)]
    const change = {
      profileId: 'restaurant',
      expectedRevision: saved.revision,
      needs: changedNeeds
    }
    await expect(invoke('saveBasketDraft', { ...change, profileId: 'other' })).rejects.toThrow()
    const revised = await invoke<{ draft: PegolottiBasketInput; revision: string }>(
      'saveBasketDraft',
      change
    )
    draft = { ...draft, needs: changedNeeds }
    expect(revised.draft).toEqual(draft)
    expect(revised.revision).not.toBe(saved.revision)
    await expect(invoke('saveBasketDraft', change)).rejects.toThrow()
    expect((await invoke<PegolottiBasketDraftState>('basketDraft')).cartResume).toBeUndefined()
    expect(await readReceipt('restaurant')).toEqual({
      status: 'draft-changed',
      draft,
      draftRevision: revised.revision
    })
    expect(await readProjection()).toEqual({ ...audited, status: 'historical' })
    expect((await service.restaurantStore.product(needs[0]!.productId))?.offers[0]).toMatchObject({
      supplierId: 'bullays',
      supplierProductId: sku,
      quantityPerPack: 2.5
    })

    const replacement = await calculate()
    expect(replacement).not.toBe(plan)
    expect((await review(replacement)).confirmation).toBeUndefined()
    expect(portal.sent).toEqual([
      {
        supplierId: 'bullays',
        change: { kind: 'set-quantity', lineId: `line-${sku}`, quantity: 2 }
      },
      { supplierId: 'halal-food-service', change: { kind: 'add', productId: sku, quantity: 2 } }
    ])

    portal.publishDelayedCart()
    const finished = await apply(replacement)
    expect(finished).toMatchObject({
      status: 'completed',
      confirmed: expect.arrayContaining(
        rows.map(({ id }) => ({ supplierId: id, supplierProductId: sku, packs: 2 }))
      )
    })
    expect((await readCartActivity()).activity).toMatchObject({
      phase: 'completed',
      verified: expect.arrayContaining(
        rows.map(({ id, article }) =>
          expect.objectContaining({ supplierId: id, name: article, packs: 2 })
        )
      )
    })
    expect(rows.map(({ id }) => portal.reserved.get(id)?.map(({ quantity }) => quantity))).toEqual([
      [4, 2],
      [2],
      [2]
    ])
    expect(portal.sent.at(-1)).toEqual({
      supplierId: 'metro',
      change: { kind: 'add', productId: sku, quantity: 2 }
    })
    await expect(apply(replacement)).resolves.toEqual(finished)
    other = new PegolottiService(join(root, 'other-profile'), portal.adapters)
    service.stop()
    service = other
    register()
    await expect(planning.readSavedDraft(authority)).rejects.toThrow()
    expect((await invoke<PegolottiBasketDraftState>('basketDraft')).cartResume).toBeUndefined()
    await expect(apply(replacement)).rejects.toThrow('Recalcule')
  } finally {
    fixture.state.pluginService = undefined
    await plugins.dispose()
    service.stop()
    other?.stop()
    vi.useRealTimers()
    await rm(root, { recursive: true, force: true })
  }
})
