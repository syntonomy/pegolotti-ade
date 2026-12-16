import { join, resolve } from 'node:path'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { SupplierStorage } from '../pegolotti/supplier-storage'
import { beforeEach, expect, it, vi } from 'vitest'
import type { Bot } from '../../shared/bot-types'
import {
  PEGOLOTTI_BASKET_PLANNING_TEMPLATE,
  PEGOLOTTI_CONDITIONS_TEMPLATE,
  PEGOLOTTI_INVOICES_TEMPLATE,
  PEGOLOTTI_ORDERS_TEMPLATE,
  PEGOLOTTI_PRICE_WATCH_TEMPLATE,
  PEGOLOTTI_PRODUCTS_TEMPLATE,
  PEGOLOTTI_PURCHASING_TEMPLATE,
  PEGOLOTTI_RECIPES_TEMPLATE,
  PEGOLOTTI_STOCKS_TEMPLATE,
  PEGOLOTTI_SUPPLIERS_TEMPLATE
} from '../../shared/bots/bot-template-catalog/pegolotti'
import type { PegolottiSupplierAutomation } from '../../shared/pegolotti'
import type { BotCreateParams } from '../../shared/rpc-contract/bots-params'
import type { BotOrigin } from '../bots/bot-controller'
import { makeTestBot } from '../bots/bot.test-fixture'
import { registerPegolottiAgentTools } from './pegolotti-agent-tools'
import { pegolottiBasketCalculation } from '../pegolotti/basket-calculation'
import { proposeBasketSupplierAccess } from '../pegolotti/basket-supplier-access-proposals'
import { PegolottiService } from '../pegolotti'
import { authorizePegolottiAgentTool } from './pegolotti-agent-tool-access'
import {
  prepareProductsAssistant,
  startPegolottiMainAssistant
} from './pegolotti-assistant-provisioning'
import { prepareCommercialConditionsAssistant } from './pegolotti-commercial-conditions-assistant'

const fixtures = vi.hoisted(() => {
  const sender = { mainFrame: {} }
  const create = vi.fn()
  const list = vi.fn()
  const update = vi.fn()
  const requestProductReview = vi.fn()
  return {
    sender,
    handle: vi.fn(),
    registerLocalTool: vi.fn(),
    serveSupplierTool: vi.fn(),
    servePurchasingTools: vi.fn(),
    getPegolottiServiceForProfile: vi.fn(),
    runPegolottiSupplierNow: vi.fn(),
    create,
    list,
    update,
    requestProductReview,
    processState: {
      mainWindow: { webContents: sender },
      activeOrcaProfile: { profile: { id: 'restaurant' } },
      runtime: { bots: { enabled: () => true, create, list, update } },
      pluginService: {},
      store: { getFolderWorkspace: vi.fn(), getSettings: () => ({}) }
    }
  }
})

vi.mock('electron', () => ({ ipcMain: { handle: fixtures.handle } }))
vi.mock('./main-process-state', () => ({ mainProcessState: fixtures.processState }))
vi.mock('./pegolotti-profile-service', () => ({
  getPegolottiServiceForProfile: fixtures.getPegolottiServiceForProfile,
  preparePegolottiServiceForProfile: async () => fixtures.getPegolottiServiceForProfile(),
  runPegolottiSupplierNow: fixtures.runPegolottiSupplierNow
}))
vi.mock('./pegolotti-product-review', () => ({
  requestPegolottiProductReview: fixtures.requestProductReview
}))
vi.mock(import('../pegolotti/commercial-extensions'), async (importOriginal) => ({
  ...(await importOriginal()),
  preparePegolottiCommercialExtensionCheck: async (_plugins, id) => () =>
    id === 'preparation' || id === 'stocks'
}))
vi.mock('../bots/bot-tools-revision', () => ({ advanceBotToolsEpoch: vi.fn() }))
vi.mock('../runtime/rpc/methods/bots-share-create-deps', () => ({
  botShareCreateDeps: () => ({
    bots: { delete: async () => {} },
    filesystem: {
      makeDirectory: async () => {},
      writeText: async () => {},
      readText: async () => null
    },
    botsRoot: () => folder,
    createPausedSchedule: async () => {}
  })
}))
vi.mock('../bots/tool-relay/bot-tool-relay', () => ({
  botToolRelay: { registerLocalTool: fixtures.registerLocalTool }
}))
vi.mock('../bots/pegolotti-purchasing-tools', () => ({
  servePegolottiPurchasingTools: fixtures.servePurchasingTools
}))
vi.mock(import('../bots/pegolotti-supplier-tool'), async (importOriginal) => ({
  ...(await importOriginal()),
  servePegolottiSupplierTool: fixtures.serveSupplierTool
}))

const folder = resolve('assistants', 'restaurant')
let bots: Bot[]

beforeEach(() => {
  vi.resetAllMocks()
  fixtures.processState.activeOrcaProfile = { profile: { id: 'restaurant' } }
  bots = []
  fixtures.list.mockImplementation(() => bots)
  fixtures.create.mockImplementation(async (input: BotCreateParams, origin: BotOrigin) => {
    await Promise.resolve()
    const bot = makeTestBot({
      id: `assistant-${bots.length + 1}`,
      name: input.name,
      agent: input.agent,
      permissionMode: input.permissionMode,
      ...origin
    })
    bots.push(bot)
    return bot
  })
  fixtures.update.mockImplementation(
    async (id: string, updates: Partial<Bot> | ((bot: Bot) => Partial<Bot>)) => {
      const bot = bots.find((entry) => entry.id === id)!
      Object.assign(bot, typeof updates === 'function' ? updates(bot) : updates)
      return bot
    }
  )
  fixtures.processState.store.getFolderWorkspace.mockReturnValue({ folderPath: folder })
  fixtures.getPegolottiServiceForProfile.mockReturnValue({
    liveSupplierIds: () => ['bullays', 'halal-food-service', 'metro']
  })
  registerPegolottiAgentTools()
})

function invoke(channel: string, ...args: unknown[]) {
  const [, handler] = fixtures.handle.mock.calls.find(([name]) => name === channel)!
  return handler({ sender: fixtures.sender, senderFrame: fixtures.sender.mainFrame }, ...args)
}

it('creates the same principal assistant for startup and the novice entry point', async () => {
  startPegolottiMainAssistant()
  const opened = await Promise.all([
    invoke('pegolotti:prepareMainAssistant'),
    invoke('pegolotti:prepareMainAssistant')
  ])
  expect(opened).toEqual([bots[0], bots[0]])
  expect(bots).toEqual([
    expect.objectContaining({
      id: 'assistant-1',
      agent: 'codex',
      pegolottiManagedRole: 'main-assistant'
    })
  ])
  expect(bots[0]?.firstRun).toBeUndefined()
  const gate = fixtures.registerLocalTool.mock.lastCall?.[0]
  expect(gate.allows({ botId: 'assistant-1', folder })).toBe(true)
  expect(gate.allows({ botId: 'assistant-1', folder: resolve('another-restaurant') })).toBe(false)
  await gate.serve({}, {}, { botId: 'assistant-1', folder })
  expect(fixtures.serveSupplierTool.mock.lastCall?.[2]).toBe('all')
  const canRead = fixtures.serveSupplierTool.mock.lastCall?.[4]
  expect(canRead('metro')).toBe(true)
  expect(canRead('connector-0123456789abcdef')).toBe(false)
})

it('gives each supplier one dedicated agent that reads that supplier alone', async () => {
  fixtures.getPegolottiServiceForProfile.mockReturnValue({
    liveSupplierIds: () => ['bullays', 'metro'],
    supplierDirectory: () => [
      { id: 'bullays', name: 'Bullay’s' },
      { id: 'metro', name: 'METRO' }
    ]
  })
  const [metro, again, bullays] = await Promise.all([
    invoke('pegolotti:prepareSupplierAgent', 'metro'),
    invoke('pegolotti:prepareSupplierAgent', 'metro'),
    invoke('pegolotti:prepareSupplierAgent', 'bullays')
  ])
  expect(again.id).toBe(metro.id)
  expect(bots.map(({ name }) => name)).toEqual(['METRO', 'Bullay’s'])
  expect(metro).toMatchObject({ agent: 'codex', pegolottiManagedRole: 'supplier-agent' })

  const gate = fixtures.registerLocalTool.mock.lastCall?.[0]
  await gate.serve({}, {}, { botId: metro.id, folder })
  expect(fixtures.serveSupplierTool.mock.lastCall?.[2]).toBe('all')
  const canRead = fixtures.serveSupplierTool.mock.lastCall?.[4]
  expect(canRead('metro')).toBe(true)
  expect(canRead('bullays')).toBe(false)
  await expect(
    invoke('pegolotti:setSupplierAgentAccess', metro.id, true, 'bullays')
  ).rejects.toThrow()
  expect(canRead('bullays')).toBe(false)
  expect(authorizePegolottiAgentTool(bullays.id, folder)?.tools).toBe('all')
  await expect(invoke('pegolotti:prepareSupplierAgent', 'promocash')).rejects.toThrow(
    'Ce fournisseur est indisponible'
  )
})

it('opens the existing Produits assistant from Mon magasin and from delegation', async () => {
  const specialist = makeTestBot({
    id: 'produits-restaurant',
    templateId: PEGOLOTTI_PRODUCTS_TEMPLATE,
    agent: 'codex',
    permissionMode: 'ask'
  })
  bots.push(specialist)

  const fromStore = await invoke('pegolotti:prepareProductsAssistant')
  const delegated = await prepareProductsAssistant('restaurant')
  expect(fromStore.id).toBe('produits-restaurant')
  expect(delegated.id).toBe('produits-restaurant')
})

it('checks existing purchasing access tickets without storing redundant read flags', async () => {
  const buyer = await invoke('pegolotti:preparePurchasingAssistant')
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-purchasing-consent-'))
  const suppliers = ['bullays', 'metro', 'halal-food-service'] as const
  const adapters = suppliers.map((id) => ({ id, name: id, description: '' }))
  const service = new PegolottiService(directory, adapters)
  try {
    await service.ready
    const storage = new SupplierStorage(directory, adapters)
    const { id: productId } = await service.restaurantStore.createProduct({
      name: 'Farine',
      unit: 'kg'
    })
    for (const id of suppliers) {
      const { scanId } = storage.catalogueProducts.begin(id)
      storage.catalogueProducts.commitPage(id, scanId, {
        products: [
          { id: 'flour', name: 'Farine', amountCents: 500, packaging: '5 kg', taxBasis: 'HT' }
        ],
        nextCursor: null
      })
      await service.restaurantStore.linkOffer({
        productId,
        supplierId: id,
        supplierProductId: 'flour',
        kind: id === 'halal-food-service' ? 'alternative' : 'exact',
        quantityPerPack: 5
      })
    }
    const save = (quantity: number) =>
      service.basketDraft.save({
        needs: [{ productId, quantity, maximumQuantity: 5 }],
        terms: []
      })
    await save(2)
    fixtures.getPegolottiServiceForProfile.mockReturnValue(service)
    const authority = { isCurrent: () => true, canReadSupplier: () => false }
    const { revision } = await pegolottiBasketCalculation(service).readSavedDraft(authority)
    const card = await proposeBasketSupplierAccess(
      service,
      { profileId: 'restaurant', botId: buyer.id, revision },
      authority
    )
    expect(card?.suppliers.map(({ supplierId }) => supplierId).sort()).toEqual(['bullays', 'metro'])
    const approval = { profileId: 'restaurant', proposalId: card?.proposalId }
    const channel = 'pegolotti:approvePurchasingAccess'
    const [, process] = fixtures.handle.mock.calls.find(([name]) => name === channel)!
    await expect(process({ sender: fixtures.sender, senderFrame: {} }, approval)).rejects.toThrow(
      'fenêtre principale'
    )
    await expect(invoke(channel, { ...approval, profileId: 'other' })).rejects.toThrow()
    await save(3)
    await expect(invoke(channel, approval)).rejects.toThrow('préparation a changé')
    await save(2)
    await invoke(channel, approval)
    expect(bots.find(({ id }) => id === buyer.id)?.pegolottiConnectorReadAccess).toBeUndefined()
    await expect(invoke(channel, approval)).rejects.toThrow()
  } finally {
    service.stop()
    await rm(directory, { recursive: true, force: true })
  }
})

it('admits a custom assistant to the supplier relay only after profile consent and revokes it', async () => {
  const supplier = 'connector-0123456789abcdef'
  fixtures.getPegolottiServiceForProfile.mockReturnValue({ liveSupplierIds: () => [supplier] })
  const bot = await invoke('pegolotti:createAssistant', {
    name: 'Achats de la semaine',
    instructions: 'Aide-moi à repérer les écarts de prix.'
  })
  const gate = fixtures.registerLocalTool.mock.lastCall?.[0]
  const caller = { botId: bot.id, folder }
  expect(gate.allows(caller)).toBe(false)

  await expect(invoke('pegolotti:setSupplierAgentAccess', bot.id, true)).rejects.toThrow()
  await invoke('pegolotti:setSupplierAgentAccess', bot.id, true, supplier)
  expect(gate.allows(caller)).toBe(true)
  expect(gate.allows({ ...caller, folder: resolve('another-restaurant') })).toBe(false)

  await invoke('pegolotti:setSupplierAgentAccess', bot.id, false, supplier)
  expect(gate.allows(caller)).toBe(false)
})

it('provisions the same Stock assistant for concurrent opens and grants only the managed bot', async () => {
  bots.push(makeTestBot({ id: 'copied-template', templateId: PEGOLOTTI_STOCKS_TEMPLATE }))
  const [first, second] = await Promise.all([
    invoke('pegolotti:prepareStocksAssistant'),
    invoke('pegolotti:prepareStocksAssistant')
  ])
  expect(first).toMatchObject({
    id: 'assistant-2',
    templateId: 'pegolotti-stocks',
    pegolottiManagedRole: 'stocks',
    agent: 'codex'
  })
  expect(second.id).toBe('assistant-2')
  expect((await invoke('pegolotti:prepareStocksAssistant')).id).toBe('assistant-2')

  const gate = fixtures.registerLocalTool.mock.lastCall?.[0]
  const caller = { botId: 'assistant-2', folder }
  expect(gate.allows(caller)).toBe(true)
  expect(gate.allows({ ...caller, botId: 'copied-template' })).toBe(false)
  expect(gate.allows({ ...caller, folder: resolve('another-restaurant') })).toBe(false)
  bots[1].paused = true
  expect(gate.allows(caller)).toBe(false)
})

it('lets an existing native Factures assistant read METRO with a previous disabled flag', async () => {
  const bot = makeTestBot({
    id: 'invoices',
    agent: 'codex',
    templateId: PEGOLOTTI_INVOICES_TEMPLATE,
    pegolottiConnectorReadAccess: { metro: false }
  })
  bots.push(bot)
  const gate = fixtures.registerLocalTool.mock.lastCall?.[0]
  await gate.serve({}, {}, { botId: bot.id, folder })
  const canReadSupplier = fixtures.serveSupplierTool.mock.lastCall?.[4]

  expect(canReadSupplier('bullays')).toBe(true)
  expect(canReadSupplier('halal-food-service')).toBe(true)
  expect(canReadSupplier('metro')).toBe(true)
  expect(canReadSupplier('__proto__')).toBe(false)
  await expect(
    invoke('pegolotti:setSupplierAgentAccess', bot.id, true, '__proto__')
  ).rejects.toThrow()

  await expect(invoke('pegolotti:setSupplierAgentAccess', bot.id, false, 'metro')).rejects.toThrow()
})

it('allows the native product agent to read the available suppliers while it is active', async () => {
  const bot = makeTestBot({ templateId: PEGOLOTTI_PRODUCTS_TEMPLATE })
  bots.push(bot)
  const gate = fixtures.registerLocalTool.mock.lastCall?.[0]
  const caller = { botId: bot.id, folder }
  expect(gate.allows(caller)).toBe(true)
  await gate.serve({}, {}, caller)
  expect(fixtures.serveSupplierTool.mock.lastCall?.[2]).toBe('products')
  const canRead = fixtures.serveSupplierTool.mock.lastCall?.[4]
  expect(canRead('bullays')).toBe(true)
  expect(canRead('halal-food-service')).toBe(true)
  expect(canRead('metro')).toBe(true)
  bot.paused = true
  expect(gate.allows(caller)).toBe(false)
})

it('provisions one orders bot and scopes its supplier access independently from invoices', async () => {
  const [orders, repeated, invoices] = await Promise.all([
    invoke('pegolotti:prepareOrdersAssistant'),
    invoke('pegolotti:prepareOrdersAssistant'),
    invoke('pegolotti:prepareInvoicesAssistant')
  ])
  expect(repeated.id).toBe(orders.id)
  expect(invoices.id).not.toBe(orders.id)
  expect(orders).toMatchObject({
    templateId: PEGOLOTTI_ORDERS_TEMPLATE,
    pegolottiManagedRole: 'orders'
  })
  const gate = fixtures.registerLocalTool.mock.lastCall?.[0]
  await gate.serve({}, {}, { botId: orders.id, folder })
  expect(fixtures.serveSupplierTool.mock.lastCall?.[2]).toBe('orders')
  expect(fixtures.serveSupplierTool.mock.lastCall?.[4]('metro')).toBe(true)
  await gate.serve({}, {}, { botId: invoices.id, folder })
  expect(fixtures.serveSupplierTool.mock.lastCall?.[2]).toBe('invoices')
  expect(fixtures.serveSupplierTool.mock.lastCall?.[4]('metro')).toBe(true)
})

it('opens the same price watcher with native supplier reads', async () => {
  const legacy = makeTestBot({ id: 'old-buyer', pegolottiManagedRole: 'supplier-watch' })
  bots.push(legacy)
  const [first, second] = await Promise.all([
    invoke('pegolotti:preparePriceWatchAssistant'),
    invoke('pegolotti:preparePriceWatchAssistant')
  ])
  expect(first.id).toBe(second.id)
  expect(first.id).not.toBe(legacy.id)
  expect(bots).toContain(legacy)
  expect(first).toMatchObject({
    templateId: PEGOLOTTI_PRICE_WATCH_TEMPLATE,
    pegolottiManagedRole: 'price-watch'
  })
  const gate = fixtures.registerLocalTool.mock.lastCall?.[0]
  await gate.serve({}, {}, { botId: first.id, folder })
  expect(fixtures.serveSupplierTool.mock.lastCall?.[2]).toBe('price-watch')
  const canRead = fixtures.serveSupplierTool.mock.lastCall?.[4]
  expect(canRead('metro')).toBe(true)
  expect(canRead('bullays')).toBe(true)
})

it('admits a single managed supplier agent and dispatches only suppliers in the active profile', async () => {
  const id = 'connector-0123456789abcdef'
  const unlisted = 'connector-fedcba9876543210'
  let liveSuppliers = [id]
  const status: PegolottiSupplierAutomation = {
    supplier: {
      id,
      name: 'Marché de recette',
      description: '',
      status: 'idle',
      monitoring: true,
      nextRunAt: null,
      lastSyncedAt: null,
      connectionStatus: 'connected',
      error: null
    },
    runs: []
  }
  const service = {
    liveSupplierIds: () => liveSuppliers,
    supportsSupplierCollection: () => true,
    readSupplierAutomation: vi.fn(async () => status)
  }
  fixtures.getPegolottiServiceForProfile.mockReturnValue(service)
  const receipt = {
    kind: 'automation',
    run: { id: 'run-1', automationId: 'auto-1', status: 'pending' }
  }
  fixtures.runPegolottiSupplierNow.mockResolvedValue(receipt)
  const [first, second] = await Promise.all([
    invoke('pegolotti:prepareSuppliersAssistant'),
    invoke('pegolotti:prepareSuppliersAssistant')
  ])
  expect(second.id).toBe(first.id)
  expect(first).toMatchObject({
    templateId: PEGOLOTTI_SUPPLIERS_TEMPLATE,
    pegolottiManagedRole: 'suppliers'
  })

  const copied = makeTestBot({ id: 'copied', templateId: PEGOLOTTI_SUPPLIERS_TEMPLATE })
  bots.push(copied)
  const gate = fixtures.registerLocalTool.mock.lastCall?.[0]
  expect(gate.allows({ botId: copied.id, folder })).toBe(false)
  expect(gate.allows({ botId: first.id, folder: resolve('another-restaurant') })).toBe(false)
  await gate.serve({}, {}, { botId: first.id, folder })
  expect(fixtures.serveSupplierTool.mock.lastCall?.[2]).toBe('suppliers')
  const launch = (supplierId = id) =>
    fixtures.serveSupplierTool.mock.lastCall?.[7].start(supplierId, new AbortController().signal)
  await expect(launch(unlisted)).rejects.toThrow()
  await expect(
    invoke('pegolotti:setSupplierAgentAccess', first.id, true, unlisted)
  ).rejects.toThrow()

  await expect(launch()).resolves.toEqual(receipt)

  status.supplier.connectionStatus = 'needs_login'
  await expect(launch()).resolves.toMatchObject({ kind: 'unavailable', reason: 'connection' })
  status.supplier.connectionStatus = 'connected'

  const directoryChange = Promise.withResolvers<PegolottiSupplierAutomation>()
  service.readSupplierAutomation.mockReturnValueOnce(directoryChange.promise)
  const removed = expect(launch()).rejects.toThrow()
  liveSuppliers = []
  directoryChange.resolve(status)
  await removed

  liveSuppliers = [id]
  const profileChange = Promise.withResolvers<PegolottiSupplierAutomation>()
  service.readSupplierAutomation.mockReturnValueOnce(profileChange.promise)
  const moved = expect(launch()).rejects.toThrow()
  fixtures.processState.activeOrcaProfile = { profile: { id: 'another-restaurant' } }
  profileChange.resolve(status)
  await moved
})

it('routes the single managed purchasing assistant to the preparation surface with a current supplier mandate', async () => {
  const historical = makeTestBot({
    id: 'historical-bullays',
    templateId: PEGOLOTTI_PURCHASING_TEMPLATE,
    chatSessionId: 'historical-thread'
  })
  bots.push(historical)
  let ids = ['metro']
  const service = { liveSupplierIds: () => ids }
  fixtures.getPegolottiServiceForProfile.mockReturnValue(service)
  const [first, second] = await Promise.all([
    invoke('pegolotti:preparePurchasingAssistant'),
    invoke('pegolotti:preparePurchasingAssistant')
  ])
  expect(first).toMatchObject({
    templateId: PEGOLOTTI_BASKET_PLANNING_TEMPLATE,
    pegolottiManagedRole: 'purchasing',
    agent: 'codex'
  })
  expect(second.id).toBe(first.id)
  expect(historical.chatSessionId).toBe('historical-thread')
  const gate = fixtures.registerLocalTool.mock.lastCall?.[0]
  const copy = makeTestBot({ id: 'copy', templateId: PEGOLOTTI_BASKET_PLANNING_TEMPLATE })
  bots.push(copy)
  expect(gate.allows({ botId: copy.id, folder })).toBe(false)
  await gate.serve({}, {}, { botId: historical.id, folder })
  expect(fixtures.serveSupplierTool.mock.lastCall?.[2]).toBe('prices')

  await gate.serve({}, {}, { botId: first.id, folder })
  const [, , activeService, canRead] = fixtures.servePurchasingTools.mock.lastCall!
  expect(activeService()).toBe(service)
  expect(canRead('metro')).toBe(true)
  expect(canRead('bullays')).toBe(false)
  ids = []
  expect(canRead('metro')).toBe(false)
  fixtures.processState.activeOrcaProfile = { profile: { id: 'another-restaurant' } }
  expect(activeService).toThrow()
})

it('opens one local conditions specialist and grants only its native role the declarations surface', async () => {
  let revision = 4
  fixtures.getPegolottiServiceForProfile.mockReturnValue({
    liveSupplierIds: () => ['metro'],
    supplierName: () => 'METRO',
    declaredCommercialConditions: { read: () => ({ revision }) }
  })
  const open = () => prepareCommercialConditionsAssistant('restaurant', 'metro', 4)
  const [{ bot }, repeated] = await Promise.all([open(), open()])
  expect(repeated.bot.id).toBe(bot.id)
  expect(bot).toMatchObject({
    templateId: PEGOLOTTI_CONDITIONS_TEMPLATE,
    pegolottiManagedRole: 'conditions',
    agent: 'codex'
  })
  expect(authorizePegolottiAgentTool(bot.id, folder)?.tools).toBe('conditions')
  await expect(invoke('pegolotti:setSupplierAgentAccess', bot.id, true, 'metro')).rejects.toThrow()

  const copy = makeTestBot({ id: 'copy', templateId: PEGOLOTTI_CONDITIONS_TEMPLATE })
  bots.push(copy)
  expect(authorizePegolottiAgentTool(copy.id, folder)).toBeNull()
  revision = 5
  await expect(open()).rejects.toThrow('la déclaration ou le profil a changé')
})

it('denies recipe tools when the restaurant has not enabled Carte et recettes', async () => {
  await expect(invoke('pegolotti:prepareRecipesAssistant')).rejects.toThrow(
    'Activez cette extension'
  )
  const recipes = makeTestBot({
    id: 'recipes',
    templateId: PEGOLOTTI_RECIPES_TEMPLATE,
    pegolottiManagedRole: 'recipes',
    agent: 'codex',
    permissionMode: 'ask'
  })
  const copy = makeTestBot({ id: 'copy', templateId: PEGOLOTTI_RECIPES_TEMPLATE })
  bots.push(recipes, copy)
  const gate = fixtures.registerLocalTool.mock.lastCall?.[0]
  expect(gate.allows({ botId: copy.id, folder })).toBe(false)
  const end = vi.fn()
  const writeHead = vi.fn(() => ({ end }))
  await gate.serve({}, { writeHead }, { botId: recipes.id, folder })
})
