import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import Database from '../sqlite/sync-database'
import type { SupplierAdapter } from './supplier-adapter'
import { assertPegolottiCartQuantity } from './supplier-cart-expectation'
import { projectSupplierCartRead } from './supplier-cart-intents'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { SupplierCommerce } from './supplier-commerce'
import { SupplierPortalHttpError } from './supplier-failure-log'
import { initializeSupplierSchema } from './supplier-schema'
import { SupplierStorage } from './supplier-storage'

const bullays = { id: 'bullays', name: 'Bullay’s', description: '' } as const
const halal = { id: 'halal-food-service', name: 'Halal Food Service', description: '' } as const
const metro = { id: 'metro', name: 'METRO', description: '' } as const

it('separates unique variants, imported packs, and missing details after a METRO resume', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(metro.id)
    const products = new SupplierCatalogueProducts((work) => work(db))
    const first = products.begin(metro.id)
    products.commitPage(metro.id, first.scanId, {
      products: [
        { id: 'pack-1', name: '1 sac de farine' },
        { id: 'pack-2', name: '5 sacs de farine' }
      ],
      nextCursor: 'scope-2',
      partialReason: 'missing-details',
      progress: {
        expected: 4,
        variants: [
          { id: 'ref-farine', incomplete: false },
          { id: 'ref-creme', incomplete: true }
        ]
      }
    })
    expect(products.progress(metro.id)).toMatchObject({
      status: 'running',
      inspectedCount: 2,
      expectedCount: 4,
      importedCount: 2,
      missingCount: 1,
      progressUnit: 'variants'
    })
    products.mark(metro.id, first.scanId, 'paused', null)
    const resumed = products.begin(metro.id)
    expect(resumed).toEqual({ scanId: first.scanId, cursor: 'scope-2' })
    products.commitPage(metro.id, resumed.scanId, {
      products: [{ id: 'pack-3', name: 'Crème' }],
      nextCursor: null,
      progress: { expected: 4, variants: [{ id: 'ref-creme', incomplete: false }] }
    })
    expect(products.progress(metro.id)).toMatchObject({
      status: 'partial',
      partialReason: 'portal-limit',
      progressUnit: 'variants',
      inspectedCount: 2,
      expectedCount: 4,
      importedCount: 3,
      missingCount: 0
    })
  } finally {
    db.close()
  }
})

it('rechecks a previously unmeasured METRO import once and stores the reported interruption', async () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(metro.id)
    const products = new SupplierCatalogueProducts((work) => work(db))
    const first = products.begin(metro.id)
    products.commitPage(metro.id, first.scanId, {
      products: [{ id: 'pack-1', name: 'Farine' }],
      nextCursor: null,
      incomplete: true
    })
    db.exec('UPDATE supplierCatalogueImports SET partialReason = NULL')
    const catalogue = vi.fn(async () => {
      throw new SupplierPortalHttpError('Requête limitée', 429, 'Fri, 05 Dec 2036 13:00:00 GMT')
    })
    const adapter: SupplierAdapter = {
      ...metro,
      verifyAccount: async () => 'verified-account',
      catalogue
    }
    const commerce = new SupplierCommerce(
      products,
      () => adapter,
      async () => 'verified-account'
    )
    expect(await commerce.state(metro.id)).toMatchObject({
      status: 'partial',
      count: 1,
      importedCount: 1,
      expectedCount: null,
      inspectedCount: 0
    })
    await commerce.beginFirstImport(adapter, 'verified-account')
    await vi.waitFor(() => expect(commerce.isBusy(metro.id)).toBe(false))
    expect(await commerce.state(metro.id)).toMatchObject({
      status: 'failed',
      count: 1,
      failureReason: 'rate-limited',
      retryAt: '2036-12-05T13:00:00.000Z'
    })
    await commerce.beginFirstImport(adapter, 'verified-account')
    expect(catalogue).toHaveBeenCalledTimes(1)
  } finally {
    db.close()
  }
})

it('rechecks a legacy partial catalogue and requests repair only for a diagnosed format change', async () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(halal.id)
    const products = new SupplierCatalogueProducts((work) => work(db))
    const oldImport = products.begin(halal.id)
    products.commitPage(halal.id, oldImport.scanId, {
      products: [{ id: 'old', name: 'Farine' }],
      nextCursor: null,
      incomplete: true,
      progress: { inspected: 3, expected: 3 }
    })
    db.exec('UPDATE supplierCatalogueImports SET partialReason = NULL')

    const adapter: SupplierAdapter = {
      ...halal,
      verifyAccount: async () => 'verified-account',
      catalogue: async (_account, cursor) =>
        cursor === null
          ? {
              products: [{ id: 'new', name: 'Beurre' }],
              nextCursor: '2',
              partialReason: 'unrecognized-format',
              progress: { inspected: 2, expected: 3 }
            }
          : { products: [{ id: 'second', name: 'Riz' }], nextCursor: null }
    }
    const report = vi.fn()
    const commerce = new SupplierCommerce(
      products,
      () => adapter,
      async () => 'verified-account',
      undefined,
      report
    )
    await commerce.beginFirstImport(adapter, 'verified-account')
    await vi.waitFor(() => expect(commerce.isBusy(halal.id)).toBe(false), { timeout: 2500 })

    expect(await commerce.state(halal.id)).toMatchObject({
      status: 'partial',
      partialReason: 'unrecognized-format'
    })
    expect((await commerce.product(halal.id, 'old'))?.name).toBe('Farine')
    expect(report).toHaveBeenCalledWith({
      code: 'incompatible-response',
      operation: 'catalogue',
      supplierId: halal.id,
      runId: expect.any(String)
    })
    await commerce.beginFirstImport(adapter, 'verified-account')
    expect((await commerce.state(halal.id)).status).toBe('partial')
  } finally {
    db.close()
  }
})

it('keeps an interrupted import checkpoint and replaces absent products only after a complete scan', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-catalogue-test-'))
  try {
    const store = new SupplierStorage(root, [bullays, halal]).catalogueProducts
    const first = store.begin('bullays')
    store.commitPage('bullays', first.scanId, {
      products: [{ id: '71', name: 'Farine' }],
      nextCursor: null
    })
    const other = store.begin('halal-food-service')
    store.commitPage('halal-food-service', other.scanId, {
      products: [{ id: '71', name: 'Beurre' }],
      nextCursor: null
    })
    const partial = store.begin('bullays')
    store.commitPage('bullays', partial.scanId, {
      products: [{ id: '72', name: 'Crème' }],
      nextCursor: '/page/2'
    })
    store.mark('bullays', partial.scanId, 'failed', 'Session expirée')

    const reopened = new SupplierStorage(root, [bullays, halal]).catalogueProducts
    expect(reopened.list('bullays', '', 0, 5).products.map(({ name }) => name)).toEqual([
      'Crème',
      'Farine'
    ])
    const resumed = reopened.begin('bullays')
    expect(resumed.cursor).toBe('/page/2')
    reopened.commitPage('bullays', resumed.scanId, {
      products: [{ id: '73', name: 'Oignons' }],
      nextCursor: null
    })
    expect(reopened.list('bullays', '', 0, 5).products.map(({ name }) => name)).toEqual([
      'Crème',
      'Oignons'
    ])
    expect(reopened.list('halal-food-service', '', 0, 5).products.map(({ name }) => name)).toEqual([
      'Beurre'
    ])
    expect(reopened.list('bullays', 'creme', 0, 5).products[0]?.id).toBe('72')
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('binds each cart proposal to the account, establishment and exact line independently of other lines', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-cart-test-'))
  try {
    const unrelated = { id: 'line-8', productId: 'p-8', name: 'Huile', quantity: 7 }
    let cart: PegolottiSupplierCart = { supplierId: 'bullays', lines: [unrelated] }
    let account = 'checked-account'
    let establishment = 'Comptoir 1'
    let cartIdentity: string | undefined
    const adapter: SupplierAdapter = {
      ...bullays,
      cart: {
        read: async () => cart,
        readWithContext: async () => ({
          cart,
          contextKey: [cartIdentity ?? null, establishment],
          establishment,
          cartIdentity
        }),
        change: async (_account, change, product, expected, authorizeWrite) => {
          assertPegolottiCartQuantity(cart, expected)
          await authorizeWrite?.()
          if (change.kind === 'add' && product) {
            cart = {
              ...cart,
              lines: [
                ...cart.lines,
                {
                  id: 'line-10',
                  productId: product.id,
                  name: product.name,
                  variant: product.variant,
                  quantity: change.quantity
                }
              ]
            }
          } else if (change.kind === 'remove') {
            cart = { ...cart, lines: cart.lines.filter(({ id }) => id !== change.lineId) }
          }
          return cart
        }
      }
    }
    const store = new SupplierStorage(root, [adapter]).catalogueProducts
    const scan = store.begin('bullays')
    store.commitPage('bullays', scan.scanId, {
      products: [{ id: 'p-70', name: 'Riz', variant: 'Sachet 5 kg' }],
      nextCursor: null
    })
    const commerce = new SupplierCommerce(
      store,
      () => adapter,
      async () => account
    )
    const add = (fingerprint?: string) =>
      commerce.prepareCartChange(
        'bullays',
        { kind: 'add', productId: 'p-70', quantity: 2 },
        undefined,
        fingerprint === undefined ? undefined : { profileId: 'local-default', fingerprint }
      )
    const foreignAccount = await add()
    account = 'changed-account'
    await expect(commerce.confirmCartChange(foreignAccount.intentId)).rejects.toThrow('compte')
    account = 'checked-account'
    const foreignEstablishment = await add()
    establishment = 'Comptoir 2'
    await expect(commerce.confirmCartChange(foreignEstablishment.intentId)).rejects.toThrow(
      'contexte'
    )
    const closedProfile = await add()
    await expect(
      commerce.confirmCartChange(closedProfile.intentId, () => {
        throw new Error('Profil fermé')
      })
    ).rejects.toThrow('Profil fermé')
    expect(cart.lines).toEqual([unrelated])
    await expect(add('a'.repeat(64))).rejects.toThrow('contexte')
    cartIdentity = 'native-cart-1'
    const initial = await commerce.readCartEvidence('bullays')
    const scope = projectSupplierCartRead('local-default', initial).proof.scopeFingerprint!
    const foreignProfile = projectSupplierCartRead('profile-B', initial).proof.scopeFingerprint!
    await expect(add(foreignProfile)).rejects.toThrow('contexte')
    const replacement = await add(scope)
    cartIdentity = 'native-cart-2'
    await expect(commerce.confirmCartChange(replacement.intentId)).rejects.toThrow('contexte')
    await expect(add(scope)).rejects.toThrow('contexte')
    expect(cart.lines).toEqual([unrelated])
    cartIdentity = 'native-cart-1'
    const addition = await add(scope)
    expect(addition.label).toContain('Sachet 5 kg × 2 · Comptoir 2')
    const otherQuantity = { ...unrelated, quantity: 9 }
    cart = { ...cart, lines: [otherQuantity] }
    await commerce.confirmCartChange(addition.intentId)
    expect(cart.lines).toEqual([
      otherQuantity,
      { id: 'line-10', productId: 'p-70', name: 'Riz', variant: 'Sachet 5 kg', quantity: 2 }
    ])
    await expect(commerce.confirmCartChange(addition.intentId)).rejects.toThrow('expiré')
    const removal = await commerce.prepareCartChange('bullays', {
      kind: 'remove',
      lineId: 'line-10'
    })
    const changedVariant = { ...cart.lines[1]!, variant: 'Sachet 10 kg' }
    cart = { ...cart, lines: [otherQuantity, changedVariant] }
    await expect(commerce.confirmCartChange(removal.intentId)).rejects.toThrow('Le panier a changé')
    expect(cart.lines).toEqual([otherQuantity, changedVariant])
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})

it('refreshes an old source index once and keeps the measured progress on a resume', async () => {
  const root = await mkdtemp(join(tmpdir(), 'pegolotti-catalogue-version-'))
  try {
    const store = new SupplierStorage(root, [halal]).catalogueProducts
    const first = store.begin('halal-food-service')
    store.commitPage('halal-food-service', first.scanId, {
      products: [{ id: 'old', name: 'Farine' }],
      nextCursor: null
    })

    expect(store.progress('halal-food-service', 1)).toMatchObject({ status: 'paused', count: 1 })
    const refreshed = store.begin('halal-food-service', 1)
    store.commitPage('halal-food-service', refreshed.scanId, {
      products: [{ id: 'new', name: 'Beurre' }],
      nextCursor: '200',
      progress: { inspected: 3, expected: 6 }
    })
    store.mark('halal-food-service', refreshed.scanId, 'paused', null)

    const reopened = new SupplierStorage(root, [halal]).catalogueProducts
    const resumed = reopened.begin('halal-food-service', 1)
    expect(resumed.cursor).toBe('200')
    expect(reopened.progress('halal-food-service', 1)).toMatchObject({
      count: 2,
      batches: 1,
      inspectedCount: 3,
      expectedCount: 6
    })
    reopened.commitPage('halal-food-service', resumed.scanId, {
      products: [{ id: 'second', name: 'Oignons' }],
      nextCursor: null,
      progress: { inspected: 3, expected: 6 }
    })
    expect(reopened.progress('halal-food-service', 1)).toMatchObject({
      status: 'complete',
      count: 2,
      inspectedCount: 6,
      expectedCount: 6
    })
  } finally {
    await rm(root, { recursive: true, force: true })
  }
})
