import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import Database from '../sqlite/sync-database'
import { PegolottiService } from './index'
import {
  createSupplierAutomation,
  dispatchSupplierCollection,
  migrateSupplierAutomation,
  provisionConnectedSupplierAutomation,
  readSupplierAutomation
} from './supplier-automation'
import { SupplierStorage } from './supplier-storage'
import { SupplierLoginRequired, type SupplierAdapter } from './supplier-adapter'
import { SupplierPortalHttpError } from './supplier-failure-log'
import {
  dispatchSupplierPromotionCheck,
  provisionSupplierPromotionAutomation,
  recoverSupplierPromotionCheck
} from './supplier-promotion-automation'
import {
  initializeSupplierNativeSchedules,
  provisionLinkedSupplierSchedules
} from './supplier-native-schedules'
import { readSupplierPromotionRun } from './supplier-promotion-run-view'

const adapter: SupplierAdapter = {
  id: 'bullays',
  name: 'Bullay’s',
  description: '',
  collect: async () => ({ prices: [], invoices: [], notice: 'Prix indisponibles.' })
}

const recordedAt = Date.parse('2026-11-18T12:00:00.000Z')
const services = new Set<PegolottiService>()
function supplierTestService(
  ...args: ConstructorParameters<typeof PegolottiService>
): PegolottiService {
  const service = new PegolottiService(...args)
  services.add(service)
  return service
}

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] })
  vi.setSystemTime(recordedAt)
  testState.dir = mkdtempSync(join(tmpdir(), 'pegolotti-bullays-native-'))
})

afterEach(async () => {
  for (const service of services) {
    service.stop()
  }
  services.clear()
  await closeTestStores()
  vi.useRealTimers()
  rmSync(testState.dir, { recursive: true, force: true })
})

it('stores provider stock through manual collection and keeps the daily refresh cadence', async () => {
  let stock = 17
  const supplier: SupplierAdapter = {
    id: 'connector-0123456789abcdef',
    name: 'Fournisseur de recette',
    description: '',
    catalogueStockPublished: true,
    verifyAccount: async () => 'linked-account',
    collect: async () => ({ prices: [], invoices: [] }),
    catalogue: async () => ({
      nextCursor: null,
      products: [
        {
          id: 'reference-5kg',
          name: 'Riz 5 kg',
          stockEvidence: {
            reportedQuantity: stock,
            orderAllowed: true,
            outOfStockOrderAllowed: null
          }
        }
      ]
    })
  }
  const root = join(testState.dir, 'suppliers')
  const storage = new SupplierStorage(root, [supplier])
  storage.bindAccount(supplier.id, 'linked-account')
  const service = supplierTestService(root, [supplier])
  try {
    await service.runSupplierCollection(supplier.id, 'manual-run', 'manual')
    await vi.waitFor(async () =>
      expect(
        await service.commerce.stockHistory('connector-0123456789abcdef', 'reference-5kg')
      ).toMatchObject([{ reportedQuantity: 17, orderAllowed: true, outOfStockOrderAllowed: null }])
    )
    await vi.waitFor(() => expect(service.commerce.isBusy(supplier.id)).toBe(false))
    stock = 22
    vi.setSystemTime(recordedAt + 60_000)
    await service.runSupplierCollection(supplier.id, 'scheduled-run', 'scheduled')
    await vi.waitFor(() => expect(service.commerce.isBusy(supplier.id)).toBe(false))
    expect(await service.commerce.stockHistory(supplier.id, 'reference-5kg')).toMatchObject([
      { reportedQuantity: 17 }
    ])
  } finally {
    service.stop()
  }
})

it('refreshes catalogue prices through manual and scheduled following without published stock', async () => {
  let amountCents = 2550
  const supplier: SupplierAdapter = {
    id: 'connector-0123456789abcdef',
    name: 'Fournisseur de recette',
    description: '',
    catalogueStockPublished: false,
    verifyAccount: async () => 'linked-account',
    collect: async () => ({ prices: [], invoices: [] }),
    catalogue: async () => ({
      nextCursor: null,
      products: [{ id: 'rice-5', name: 'Riz 5 kg', amountCents, taxBasis: 'HT' }]
    })
  }
  const root = join(testState.dir, 'suppliers')
  const storage = new SupplierStorage(root, [supplier])
  storage.bindAccount(supplier.id, 'linked-account')
  const scan = storage.catalogueProducts.begin(supplier.id)
  storage.catalogueProducts.commitPage(
    supplier.id,
    scan.scanId,
    {
      products: [{ id: 'rice-5', name: 'Riz 5 kg', amountCents: 2100, taxBasis: 'HT' }],
      nextCursor: null
    },
    'linked-account',
    { checksStock: false }
  )
  const service = supplierTestService(root, [supplier])
  await service.runSupplierCollection(supplier.id, 'manual-catalogue', 'manual')
  await vi.waitFor(async () =>
    expect(await service.commerce.product(supplier.id, 'rice-5')).toMatchObject({
      amountCents: 2550,
      taxBasis: 'HT'
    })
  )
  await vi.waitFor(() => expect(service.commerce.isBusy(supplier.id)).toBe(false))
  amountCents = 2950
  await service.runSupplierCollection(supplier.id, 'scheduled-catalogue', 'scheduled')
  await vi.waitFor(async () =>
    expect(await service.commerce.product(supplier.id, 'rice-5')).toMatchObject({
      amountCents: 2950,
      taxBasis: 'HT'
    })
  )
})

it('automatically checks a new connector’s live preview when its account is linked', async () => {
  const proof = Promise.withResolvers<void>()
  const image = Promise.withResolvers<{ jpegBase64: string; url: string }>()
  let receivedAccount: string | undefined
  const supplier: SupplierAdapter = {
    id: 'connector-0123456789abcdef',
    name: 'Fournisseur de recette',
    description: '',
    connect: async () => {},
    verifyAccount: async () => 'linked-restaurant',
    openCataloguePreview: async (account) => {
      receivedAccount = account
      return {
        catalogue: {
          title: 'Catalogue',
          products: ['Farine'],
          url: 'https://fournisseur.test/catalogue'
        },
        currentFrame: () => image.promise,
        close: () => {}
      }
    }
  }
  const service = supplierTestService(join(testState.dir, 'suppliers'), [supplier], () => {
    void service.snapshot().then(({ suppliers }) => {
      if (suppliers[0]?.portalPreview === 'ready') {
        proof.resolve()
      }
    }, proof.reject)
  })
  expect((await service.snapshot()).suppliers[0]?.portalPreview).toBe('awaiting-connection')
  await service.checkConnection(supplier.id)
  expect((await service.snapshot()).suppliers[0]?.portalPreview).toBe('checking')
  expect(receivedAccount).toBe('linked-restaurant')
  image.resolve({ jpegBase64: '/9j/2Q==', url: 'https://fournisseur.test/catalogue' })
  await proof.promise
  service.stop()
})

it('keeps an active supplier run and its history while replacing only the connector adapter', async () => {
  const root = join(testState.dir, 'suppliers')
  const id = 'connector-0123456789abcdef'
  const entered = Promise.withResolvers<void>()
  const previous =
    Promise.withResolvers<Awaited<ReturnType<NonNullable<SupplierAdapter['collect']>>>>()
  const supplier: SupplierAdapter = {
    id,
    name: 'Fournisseur',
    description: 'Version initiale',
    catalogueSourceVersion: 1,
    verifyAccount: async () => 'compte-existant',
    collect: () => {
      entered.resolve()
      return previous.promise
    }
  }
  const replacement: SupplierAdapter = {
    ...supplier,
    description: 'Version corrigée',
    catalogueSourceVersion: 3,
    collect: async (_revision, { accountKey }) => {
      expect(accountKey).toBe('compte-existant')
      return {
        prices: [{ reference: 'F-1', name: 'Farine 10 kg', unit: 'sac', amountCents: 1234 }],
        invoices: []
      }
    },
    catalogue: async (account, cursor) => {
      expect(account).toBe('compte-existant')
      expect(cursor).toBeNull()
      return { products: [{ id: '1', name: 'Farine 10 kg' }], nextCursor: null }
    }
  }
  const service = supplierTestService(root, [supplier])
  const storage = new SupplierStorage(root, [supplier])
  storage.bindAccount(id, 'compte-existant')
  const { scanId } = storage.catalogueProducts.begin(id, 1)
  storage.catalogueProducts.commitPage(id, scanId, {
    products: [{ id: '1', name: 'Farine' }],
    nextCursor: 'ancien-curseur'
  })
  const running = service.runSupplierCollection(id, 'avant-redéploiement', 'manual')
  await entered.promise
  try {
    await expect(service.replaceSupplier(replacement)).rejects.toThrow('redéploiement')
    previous.resolve({ prices: [], invoices: [] })
    expect(await running).toMatchObject({ status: 'done' })

    await service.replaceSupplier(replacement)
    expect((await service.commerce.product(id, '1'))?.name).toBe('Farine')
    await service.restoreSupplierConnection(id, { refresh: true })
    await vi.waitFor(async () =>
      expect((await service.commerce.product(id, '1'))?.name).toBe('Farine 10 kg')
    )
    expect(await service.snapshot()).toMatchObject({
      suppliers: [{ id, description: 'Version corrigée', connectionStatus: 'connected' }],
      prices: [{ reference: 'F-1', amountCents: 1234 }]
    })
    expect(await service.readSupplierRun(id, 'avant-redéploiement')).toMatchObject({
      status: 'done'
    })
  } finally {
    previous.resolve({ prices: [], invoices: [] })
    await running.catch(() => {})
    service.stop()
  }
})

it('keeps original supplier history and does not recreate a deleted schedule on restart', async () => {
  let store = createStore({ pegolottiDesktop: true })
  const root = join(testState.dir, 'suppliers')
  const service = supplierTestService(root, [adapter])
  const storage = new SupplierStorage(root, [adapter])
  await service.sync('bullays')
  const legacy = (await service.readSupplierRunHistory('bullays'))[0]!
  storage.setMonitoring('bullays', true, '2040-01-15T13:00:00.000Z')
  storage.beginRun('bullays', 'interrupted-legacy-run', 'scheduled')

  await migrateSupplierAutomation(store, service, 'bullays')

  const automation = readSupplierAutomation(store, 'bullays')!
  expect(automation).toMatchObject({
    action: { kind: 'supplier-collection', supplierId: 'bullays' },
    enabled: true
  })
  expect(store.listAutomationRuns(automation.id)).toEqual(
    expect.arrayContaining([
      expect.objectContaining({
        id: legacy.id,
        startedAt: Date.parse(legacy.startedAt),
        status: 'completed',
        supplierCollection: {
          supplierId: 'bullays',
          status: 'partial',
          priceCount: 0,
          priceChanges: 0,
          invoiceCount: 0,
          finishedAt: Date.parse(legacy.finishedAt!)
        }
      }),
      expect.objectContaining({
        id: 'interrupted-legacy-run',
        status: 'dispatch_failed'
      })
    ])
  )
  expect(await service.readSupplierRun('bullays', legacy.id)).toEqual(legacy)

  store.deleteAutomation(automation.id)
  await store.flushPendingOrThrowAsync()
  await closeTestStores()
  store = createStore({ pegolottiDesktop: true })
  const restarted = supplierTestService(root, [adapter])
  await migrateSupplierAutomation(store, restarted, 'bullays')
  expect(restarted.hasMigratedSupplierScheduler('bullays')).toBe(true)
  expect(readSupplierAutomation(store, 'bullays')).toBeUndefined()
})

it.each([
  ['bullays', 'FREQ=WEEKLY;BYDAY=MO;BYHOUR=9;BYMINUTE=25', /^FREQ=DAILY;/],
  ['halal-food-service', 'FREQ=HOURLY;BYMINUTE=21', /^FREQ=DAILY;/],
  ['metro', '10,25,40,55 * * * *', /^FREQ=DAILY;/],
  ['metro', '11 14 * * *', /^11 14 \* \* \*$/]
] as const)(
  'migrates the existing cadence of %s once and preserves its run history',
  async (id, oldRule, dailyRule) => {
    let store = createStore({ pegolottiDesktop: true })
    const root = join(testState.dir, 'suppliers')
    const supplier = { ...adapter, id }
    new SupplierStorage(root, [supplier])
    const db = new Database(join(root, 'suppliers.sqlite3'))
    try {
      db.exec(
        'ALTER TABLE supplierSchedulerMigrations DROP COLUMN dailyCadence; PRAGMA user_version = 5;'
      )
      db.prepare('INSERT INTO supplierSchedulerMigrations (supplierId) VALUES (?)').run(id)
    } finally {
      db.close()
    }
    const original = createSupplierAutomation(store, id, false)
    store.updateAutomation(original.id, { rrule: oldRule, timezone: 'UTC', timezoneExplicit: true })
    const run = store.createAutomationRun(original, recordedAt, 'manual')
    store.updateAutomationRun({ runId: run.id, status: 'completed' })
    const history = store.listAutomationRuns(original.id)
    const service = supplierTestService(root, [supplier])
    await migrateSupplierAutomation(store, service, id)
    expect(readSupplierAutomation(store, id)).toMatchObject({
      id: original.id,
      enabled: false
    })
    expect(readSupplierAutomation(store, id)?.rrule).toMatch(dailyRule)
    expect(store.listAutomationRuns(original.id)).toEqual(history)

    const userRule = 'FREQ=WEEKLY;BYDAY=FR;BYHOUR=14;BYMINUTE=0'
    store.updateAutomation(original.id, { rrule: userRule })
    await store.flushPendingOrThrowAsync()
    await closeTestStores()
    store = createStore({ pegolottiDesktop: true })
    await migrateSupplierAutomation(store, supplierTestService(root, [supplier]), id)
    expect(readSupplierAutomation(store, id)).toMatchObject({ id: original.id, rrule: userRule })
    expect(store.listAutomationRuns(original.id)).toEqual(history)
  }
)

it('recovers Halal Food Service’s committed result without replaying it or touching Bullay’s history', async () => {
  let store = createStore({ pegolottiDesktop: true })
  const root = join(testState.dir, 'suppliers')
  const halal: SupplierAdapter = {
    ...adapter,
    id: 'halal-food-service',
    name: 'Halal Food Service'
  }
  const service = supplierTestService(root, [adapter, halal])
  await migrateSupplierAutomation(store, service, 'halal-food-service')
  expect(readSupplierAutomation(store, 'halal-food-service')).toBeUndefined()
  const bullays = createSupplierAutomation(store, 'bullays', false)
  const automation = createSupplierAutomation(store, 'halal-food-service', false)
  expect(bullays.id).not.toBe(automation.id)
  const pending = store.createAutomationRun(
    automation,
    recordedAt,
    'manual',
    undefined,
    'native-run'
  )
  store.updateAutomationRun({ runId: pending.id, status: 'dispatching', error: null })
  await store.flushPendingOrThrowAsync()

  await Promise.all([
    dispatchSupplierCollection(service, 'halal-food-service', pending),
    dispatchSupplierCollection(service, 'halal-food-service', pending)
  ])
  await closeTestStores()

  store = createStore({ pegolottiDesktop: true })
  const restarted = supplierTestService(root, [adapter, halal])
  await migrateSupplierAutomation(store, restarted, 'halal-food-service')
  expect(await restarted.readSupplierRunHistory('bullays')).toEqual([])
  expect(store.listAutomationRuns(bullays.id)).toEqual([])
  expect(await restarted.readSupplierRunHistory('halal-food-service')).toMatchObject([
    { id: 'native-run', trigger: 'manual', status: 'partial' }
  ])
  expect(store.listAutomationRuns(automation.id)).toMatchObject([
    {
      id: 'native-run',
      status: 'completed',
      supplierCollection: { supplierId: 'halal-food-service', status: 'partial', invoiceCount: 0 }
    }
  ])
})

it('hydrates orders and the matching catalogue from an attached account on cold startup', async () => {
  const store = createStore({ pegolottiDesktop: true })
  const root = join(testState.dir, 'suppliers')
  const supplierId = 'halal-food-service'
  const supplier: SupplierAdapter = {
    ...adapter,
    id: supplierId,
    orderSource: 'portal',
    verifyAccount: async () => 'hfs-fixture',
    collect: async () => ({
      prices: [],
      invoices: [],
      orders: [
        {
          id: 'invoice-101',
          reference: 'C101',
          orderedOn: '2026-11-19',
          status: null,
          totalCents: 240,
          currency: 'EUR',
          detailsStatus: 'available',
          lines: [
            {
              name: 'Moutarde douce',
              reference: 'G-17',
              quantity: 1,
              unitPriceCents: 240,
              totalCents: 240,
              taxBasis: 'HT'
            }
          ]
        }
      ]
    }),
    catalogue: async () => ({
      products: [{ id: 'g17:0', name: 'Moutarde douce', reference: 'G-17' }],
      nextCursor: null
    })
  }
  const catalogueReady = Promise.withResolvers<void>()
  const service = supplierTestService(
    root,
    [supplier],
    () => {
      void service.commerce.state(supplierId).then((state) => {
        if (state.status === 'complete') {
          catalogueReady.resolve()
        }
      }, catalogueReady.reject)
    },
    undefined,
    async (id) => {
      await provisionConnectedSupplierAutomation(store, service, id)
    }
  )
  new SupplierStorage(root, [supplier]).bindAccount(supplierId, 'hfs-fixture')
  await migrateSupplierAutomation(store, service, supplierId)
  expect(readSupplierAutomation(store, supplierId)).toBeUndefined()

  await service.restoreSupplierConnection(supplierId)
  await catalogueReady.promise
  const persisted = new Database(join(root, 'suppliers.sqlite3'), { readonly: true })
  try {
    expect(
      persisted
        .prepare(`
        SELECT product.name, offer.supplierProductId FROM restaurantProductOffers AS offer
        JOIN restaurantProducts AS product ON product.id = offer.productId
        WHERE offer.supplierId = ? AND offer.kind = 'exact' AND offer.endedAt IS NULL
      `)
        .all(supplierId)
    ).toMatchObject([{ name: 'Moutarde douce', supplierProductId: 'g17:0' }])
  } finally {
    persisted.close()
  }
  expect(await service.snapshot()).toMatchObject({
    suppliers: [{ connectionStatus: 'connected', monitoring: true }],
    orders: [
      {
        reference: 'C101',
        lines: [{ catalogueMatch: { status: 'matched', productId: 'g17:0' } }]
      }
    ]
  })
  const automation = readSupplierAutomation(store, supplierId)!
  expect(automation).toMatchObject({
    action: { kind: 'supplier-collection', supplierId },
    enabled: true
  })
  store.deleteAutomation(automation.id)
  await store.flushPendingOrThrowAsync()
  await service.restoreSupplierConnection(supplierId)
  expect(readSupplierAutomation(store, supplierId)).toBeUndefined()
  expect((await service.snapshot()).suppliers[0]?.monitoring).toBe(false)
})

it('runs daily promotions separately and preserves the last result when the session expires', async () => {
  const store = createStore({ pegolottiDesktop: true })
  const root = join(testState.dir, 'suppliers')
  let signedIn = true
  let limited = false
  const readPromotions = vi.fn(async () => {
    if (limited) {
      throw new SupplierPortalHttpError('fixture retry', 429, '60')
    }
    return {
      coverage: 'partial' as const,
      products: [
        {
          id: 'listing:42',
          name: 'Poivron jaune',
          amountCents: 800,
          promotion: 'active' as const,
          promotionEvidence: { kind: 'struck-price' as const, previousAmountCents: 1100 }
        }
      ]
    }
  })
  const supplier: SupplierAdapter = {
    ...adapter,
    verifyAccount: async () => {
      if (!signedIn) {
        throw new SupplierLoginRequired('Session expired')
      }
      return 'bullays-fixture'
    },
    promotions: readPromotions
  }
  const service = supplierTestService(root, [supplier])
  new SupplierStorage(root, [supplier]).bindAccount('bullays', 'bullays-fixture')
  const collection = createSupplierAutomation(store, 'bullays', false)
  await provisionSupplierPromotionAutomation(store, service, 'bullays')
  const promotion = readSupplierAutomation(store, 'bullays', 'promotions')!
  expect(readSupplierAutomation(store, 'bullays')?.id).toBe(collection.id)
  expect(promotion.id).not.toBe(collection.id)

  const first = store.createAutomationRun(promotion, recordedAt, 'scheduled')
  const complete = await dispatchSupplierPromotionCheck(service, 'bullays', first)
  expect(complete.status).toBe('completed')
  store.updateAutomationRun({ ...complete, runId: first.id })
  expect(await recoverSupplierPromotionCheck(service, 'bullays', first.id)).toEqual(complete)
  expect(await service.readSupplierRunHistory('bullays')).toEqual([])

  vi.setSystemTime(first.scheduledFor + 1)
  const interrupted = store.createAutomationRun(promotion, first.scheduledFor + 1, 'manual')
  const interruptedProof = await dispatchSupplierPromotionCheck(service, 'bullays', interrupted)
  expect(interruptedProof.status).toBe('completed')
  expect(
    store.listAutomationRuns(promotion.id).find(({ id }) => id === interrupted.id)?.status
  ).toBe('pending')

  limited = true
  vi.setSystemTime(first.scheduledFor + 2)
  const delayed = store.createAutomationRun(promotion, first.scheduledFor + 2, 'manual')
  expect((await dispatchSupplierPromotionCheck(service, 'bullays', delayed)).status).toBe(
    'dispatch_failed'
  )

  signedIn = false
  vi.setSystemTime(first.scheduledFor + 3)
  const second = store.createAutomationRun(promotion, first.scheduledFor + 3, 'manual')
  const disconnected = await dispatchSupplierPromotionCheck(service, 'bullays', second)
  expect(disconnected.status).toBe('skipped_needs_interactive_auth')
  store.updateAutomationRun({ ...disconnected, runId: second.id })
  expect(
    await service.commerce.list('bullays', 'poivron', 0, 20, undefined, { promotionOnly: true })
  ).toMatchObject({
    total: 1,
    state: { promotionCheck: { status: 'needs_login', count: 1 } },
    products: [{ id: 'listing:42', amountCents: 800 }]
  })

  const restarted = supplierTestService(root, [supplier])
  const receipts = restarted.commerce.promotions?.observations
  await initializeSupplierNativeSchedules(store, restarted)
  expect(
    store.listAutomationRuns(promotion.id).find(({ id }) => id === interrupted.id)
  ).toMatchObject({ status: 'completed', outputSnapshot: interruptedProof.outputSnapshot })
  expect(store.listAutomationRuns(promotion.id).find(({ id }) => id === delayed.id)?.status).toBe(
    'dispatch_failed'
  )
  expect(await receipts?.receipt('bullays', delayed.id)).toMatchObject({
    status: 'failed',
    coverage: null,
    count: null,
    failure: { code: 'temporary-unavailable', httpStatus: 429 }
  })
  expect(await receipts?.receipt('bullays', second.id)).toMatchObject({
    status: 'needs_login',
    count: null,
    failure: { code: 'login-required' }
  })
  expect(await recoverSupplierPromotionCheck(restarted, 'bullays', first.id)).toEqual(complete)
  expect(await dispatchSupplierPromotionCheck(restarted, 'bullays', first)).toEqual(complete)
  expect(await receipts?.latest('bullays')).toMatchObject({
    runId: second.id,
    status: 'needs_login',
    count: 1
  })
  expect(
    await readSupplierPromotionRun(store, restarted, 'fixture-profile', 'bullays', first.id)
  ).toMatchObject({
    profileId: 'fixture-profile',
    automationId: promotion.id,
    runId: first.id,
    nativeStatus: 'completed',
    receipt: { status: 'done', count: 1, coverage: 'partial' }
  })
  expect(
    await readSupplierPromotionRun(store, restarted, 'fixture-profile', 'bullays')
  ).toMatchObject({
    runId: second.id,
    nativeStatus: 'skipped_needs_interactive_auth',
    receipt: { status: 'needs_login', count: null }
  })
  const nonPromotion = store.createAutomationRun(collection, first.scheduledFor + 4, 'manual')
  expect(
    await readSupplierPromotionRun(store, restarted, 'fixture-profile', 'bullays', nonPromotion.id)
  ).toBeNull()
  const nativeOnly = store.createAutomationRun(promotion, first.scheduledFor + 5, 'manual')
  store.updateAutomationRun({ runId: nativeOnly.id, status: 'completed' })
  expect(
    await readSupplierPromotionRun(store, restarted, 'fixture-profile', 'bullays', nativeOnly.id)
  ).toMatchObject({
    nativeStatus: 'completed',
    receipt: null
  })

  store.deleteAutomation(promotion.id)
  await provisionSupplierPromotionAutomation(store, restarted, 'bullays')
  expect(readSupplierAutomation(store, 'bullays', 'promotions')).toBeUndefined()
  restarted.stop()
})

it('signs in again with stored credentials and records the scheduled promotions', async () => {
  const store = createStore({ pegolottiDesktop: true })
  const root = join(testState.dir, 'suppliers')
  let signedIn = true
  const supplier: SupplierAdapter = {
    ...adapter,
    verifyAccount: async () => {
      if (!signedIn) {
        throw new SupplierLoginRequired('Session expired')
      }
      return 'bullays-fixture'
    },
    signInAutomatically: async () => {
      signedIn = true
      return 'submitted'
    },
    promotions: async () => ({
      coverage: 'listed',
      products: [
        {
          id: 'listing:42',
          name: 'Poivron jaune',
          amountCents: 800,
          promotion: 'active',
          promotionEvidence: { kind: 'struck-price', previousAmountCents: 1100 }
        }
      ]
    })
  }
  new SupplierStorage(root, [supplier]).bindAccount('bullays', 'bullays-fixture')
  const service = supplierTestService(root, [supplier])
  await provisionSupplierPromotionAutomation(store, service, 'bullays')
  const promotion = readSupplierAutomation(store, 'bullays', 'promotions')!
  signedIn = false

  const run = store.createAutomationRun(promotion, recordedAt, 'scheduled')
  expect((await dispatchSupplierPromotionCheck(service, 'bullays', run)).status).toBe('completed')
  expect(await service.commerce.promotions?.observations.receipt('bullays', run.id)).toMatchObject({
    status: 'done',
    count: 1
  })
})

it('provisions one native promotions schedule per connected capable adapter and preserves user choices', async () => {
  const store = createStore({ pegolottiDesktop: true })
  const root = join(testState.dir, 'connected-catalogues')
  const activeId = 'connector-0123456789abcdef'
  const unsupportedId = 'connector-0123456789abcdea'
  const readPromotions = vi.fn(async () => ({ coverage: 'listed' as const, products: [] }))
  const collect = async () => ({ prices: [], invoices: [] })
  const adapter: SupplierAdapter = {
    id: activeId,
    name: 'Marché de recette',
    description: '',
    verifyAccount: async () => 'restaurant-test',
    collect,
    promotions: readPromotions
  }
  const unsupported: SupplierAdapter = {
    id: unsupportedId,
    name: 'Comptoir de recette',
    description: '',
    verifyAccount: async () => 'restaurant-test'
  }
  const adapters = [adapter, unsupported]
  const storage = new SupplierStorage(root, adapters)
  storage.bindAccount(activeId, 'restaurant-test')
  storage.bindAccount(unsupportedId, 'restaurant-test')
  const openService = (): PegolottiService => {
    const service = supplierTestService(root, adapters, undefined, undefined, async (id) => {
      if (id === activeId || id === unsupportedId) {
        await provisionLinkedSupplierSchedules(store, service, id, () => true)
      }
    })
    return service
  }
  const first = openService()
  await first.restoreSupplierConnection(unsupportedId)
  expect(readSupplierAutomation(store, unsupportedId, 'promotions')).toBeUndefined()
  expect(readSupplierAutomation(store, unsupportedId)).toBeUndefined()
  await first.restoreSupplierConnection(activeId)
  const follow = readSupplierAutomation(store, activeId)
  const promo = readSupplierAutomation(store, activeId, 'promotions')!
  expect(follow?.enabled).toBe(true)
  expect(promo).toMatchObject({ name: 'Promotions · Marché de recette', enabled: true })

  const firstRun = store.createAutomationRun(promo, recordedAt, 'scheduled')
  expect((await dispatchSupplierPromotionCheck(first, activeId, firstRun)).status).toBe('completed')
  first.stop()
  const restarted = openService()
  await restarted.restoreSupplierConnection(activeId)
  expect(readSupplierAutomation(store, activeId, 'promotions')?.id).toBe(promo.id)
  expect((await recoverSupplierPromotionCheck(restarted, activeId, firstRun.id)).status).toBe(
    'completed'
  )

  await restarted.replaceSupplier({ ...adapter, promotions: undefined })
  const unavailable = store.createAutomationRun(promo, recordedAt, 'manual')
  expect((await dispatchSupplierPromotionCheck(restarted, activeId, unavailable)).status).toBe(
    'skipped_unavailable'
  )
  store.deleteAutomation(promo.id)
  await restarted.replaceSupplier(adapter)
  await restarted.restoreSupplierConnection(activeId)
  expect(readSupplierAutomation(store, activeId, 'promotions')).toBeUndefined()
  expect(readSupplierAutomation(store, activeId)?.id).toBe(follow?.id)
  restarted.stop()
})
