import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import Database from '../sqlite/sync-database'
import { PegolottiService } from './index'
import { SupplierStorage } from './supplier-storage'
import { SupplierCatalogueProducts } from './supplier-catalogue-products'
import { scanSupplierCatalogue, SupplierCatalogueInterrupted } from './supplier-catalogue-import'
import { supplierCatalogueRetryAt } from './supplier-catalogue-retry'
import { initializeSupplierSchema } from './supplier-schema'
import {
  SupplierPortalTransportError,
  SupplierPortalHttpError,
  SupplierPortalContractError
} from './supplier-failure-log'
import { waitForConnectorRecipeChange } from './connector-recipe-runtime'
import type { SupplierAdapter } from './supplier-adapter'
import { SupplierCommerce } from './supplier-commerce'

const id = 'connector-1111111111111111'
const firstPage = {
  products: [{ id: 'flour', name: 'Farine', amountCents: 500, taxBasis: 'HT' as const }],
  nextCursor: 'remaining'
}

it('resumes an old failed transport checkpoint without retryAt after restart, including native-scheduled suppliers', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'))
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-catalogue-resume-'))
  const changes = new EventEmitter()
  let service: PegolottiService | undefined
  const adapter: SupplierAdapter = {
    id,
    name: 'Fournisseur',
    description: '',
    catalogueSourceVersion: 7,
    verifyAccount: async () => 'linked-account',
    catalogue: async (account, cursor) => {
      expect(account).toBe('linked-account')
      expect(cursor).toBe('remaining')
      return {
        products: [{ id: 'rice', name: 'Riz', amountCents: 600, taxBasis: 'HT' }],
        nextCursor: null
      }
    }
  }
  try {
    const seed = new SupplierStorage(root, [adapter])
    seed.bindAccount(id, 'linked-account')
    const checkpoint = seed.catalogueProducts.begin(id, 7)
    seed.catalogueProducts.commitPage(id, checkpoint.scanId, firstPage)
    seed.catalogueProducts.mark(id, checkpoint.scanId, 'failed', 'Transport indisponible.', {
      code: 'temporary-unavailable'
    })
    expect(seed.catalogueProducts.progress(id, 7)).toMatchObject({
      status: 'failed',
      runId: checkpoint.scanId,
      importedCount: 1
    })
    vi.setSystemTime(new Date('2026-12-10T10:05:00.000Z'))
    service = new PegolottiService(root, [adapter], () => changes.emit('change'))
    await service.useNativeSupplierScheduling(id, () => ({
      monitoring: true,
      nextRunAt: '2026-12-11T10:00:00.000Z'
    }))
    await service.start()
    const resumed = service
    const complete = waitForConnectorRecipeChange(changes, async () => {
      const state = await resumed.commerce.state(id)
      return state.status === 'complete' ? state : undefined
    })
    await vi.advanceTimersByTimeAsync(1)
    expect(await complete).toMatchObject({
      status: 'complete',
      runId: checkpoint.scanId,
      importedCount: 2
    })
    expect(
      (await service.commerce.list(id, '', 0, 20)).products.map((product) => product.name).sort()
    ).toEqual(['Farine', 'Riz'])
    expect(await service.readSupplierRunHistory(id)).toEqual([])
  } finally {
    service?.stop()
    vi.useRealTimers()
    rmSync(root, { recursive: true, force: true })
  }
})

async function failedRead(error: Error) {
  const db = new Database(':memory:')
  initializeSupplierSchema(db)
  db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(id)
  const products = new SupplierCatalogueProducts((work) => work(db))
  const supplier: SupplierAdapter = {
    id,
    name: 'Fournisseur',
    description: '',
    catalogueSourceVersion: 7,
    catalogue: async () => {
      throw error
    }
  }
  const checkpoint = products.begin(id, 7)
  await scanSupplierCatalogue({
    supplierId: id,
    supplier,
    catalogue: supplier.catalogue!,
    checkpoint,
    signal: new AbortController().signal,
    products,
    account: async () => 'linked-account',
    state: async () => ({
      ...products.progress(id, 7),
      supplierId: id,
      importAvailable: true,
      cartAvailable: false,
      canChangeVariant: false,
      promotionCoverage: 'unavailable'
    })
  })
  const state = products.progress(id, 7)
  db.close()
  return state
}

it('persists the native delay for transport failures and excludes authentication, conflict and malformed contracts', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'))
  try {
    expect(
      await failedRead(new SupplierPortalTransportError('Lecture interrompue.'))
    ).toMatchObject({
      status: 'failed',
      failureReason: 'temporary-unavailable',
      retryAt: '2026-12-10T10:05:00.000Z'
    })
    expect(
      await failedRead(new SupplierPortalHttpError('Service indisponible.', 503, '600'))
    ).toMatchObject({ retryAt: '2026-12-10T10:10:00.000Z' })
    for (const error of [
      new SupplierPortalHttpError('Connexion requise.', 401),
      new SupplierPortalHttpError('Conflit.', 409),
      new SupplierPortalContractError('Contrat invalide.')
    ]) {
      expect(supplierCatalogueRetryAt(await failedRead(error))).toBeNull()
    }
  } finally {
    vi.useRealTimers()
  }
})

it.each(['source', 'cancel'] as const)(
  'discards an in-flight response after %s changes and forbids its automatic retry',
  async (change) => {
    const db = new Database(':memory:')
    try {
      initializeSupplierSchema(db)
      db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(id)
      const products = new SupplierCatalogueProducts((work) => work(db))
      const entered = Promise.withResolvers<void>()
      const release = Promise.withResolvers<void>()
      const supplier: SupplierAdapter = {
        id,
        name: 'Fournisseur',
        description: '',
        catalogueSourceVersion: 7,
        catalogue: async () => {
          entered.resolve()
          await release.promise
          return firstPage
        }
      }
      const checkpoint = products.begin(id, 7)
      const controller = new AbortController()
      const job = scanSupplierCatalogue({
        supplierId: id,
        supplier,
        catalogue: supplier.catalogue!,
        checkpoint,
        signal: controller.signal,
        products,
        account: async () => 'linked-account',
        state: async () => ({
          ...products.progress(id, 7),
          supplierId: id,
          importAvailable: true,
          cartAvailable: false,
          canChangeVariant: false,
          promotionCoverage: 'unavailable'
        })
      })
      await entered.promise
      if (change === 'source') {
        supplier.catalogueSourceVersion = 8
      } else {
        controller.abort()
      }
      release.resolve()
      await job
      expect(products.progress(id, 7)).toMatchObject({ status: 'paused', count: 0 })
      expect(supplierCatalogueRetryAt(products.progress(id, 7))).toBeNull()
    } finally {
      db.close()
    }
  }
)

it('requires the same account, activation source and failed scan before a resumed write', () => {
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(id)
    db.prepare('INSERT INTO supplierAccounts VALUES (?, ?)').run(id, 'linked-account')
    const products = new SupplierCatalogueProducts((work) => work(db))
    const checkpoint = products.begin(id, 7)
    products.commitPage(id, checkpoint.scanId, firstPage)
    products.mark(id, checkpoint.scanId, 'failed', 'Transport.', { code: 'temporary-unavailable' })
    expect(() =>
      products.begin(id, 7, { resume: { scanId: checkpoint.scanId, accountKey: 'other-account' } })
    ).toThrow('a changé')
    expect(() =>
      products.begin(id, 8, { resume: { scanId: checkpoint.scanId, accountKey: 'linked-account' } })
    ).toThrow('a changé')
    products.mark(id, checkpoint.scanId, 'paused', null)
    products.invalidate(id)
    expect(() =>
      products.begin(id, 7, { resume: { scanId: checkpoint.scanId, accountKey: 'linked-account' } })
    ).toThrow('a changé')
    expect(products.progress(id, 7)).toMatchObject({ status: 'idle', count: 1 })
  } finally {
    db.close()
  }
})

it.each(['manual-supplier', 'inactive-profile'] as const)(
  'rejects automatic recovery after the %s guard',
  async (guard) => {
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'))
    const db = new Database(':memory:')
    try {
      initializeSupplierSchema(db)
      db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(id)
      db.prepare('INSERT INTO supplierAccounts VALUES (?, ?)').run(id, 'linked-account')
      const products = new SupplierCatalogueProducts((work) => work(db))
      const checkpoint = products.begin(id, 7)
      products.commitPage(id, checkpoint.scanId, firstPage)
      products.mark(id, checkpoint.scanId, 'failed', 'Transport.', {
        code: 'temporary-unavailable'
      })
      vi.setSystemTime(new Date('2026-12-10T10:05:00.000Z'))
      let active = true
      const manual: SupplierAdapter = {
        id,
        name: 'Fournisseur manuel',
        description: '',
        catalogueSourceVersion: 7,
        verifyAccount: guard === 'manual-supplier' ? undefined : async () => 'linked-account',
        catalogue: async () => ({ products: [], nextCursor: null })
      }
      const commerce = new SupplierCommerce(
        products,
        () => manual,
        async () => 'linked-account',
        undefined,
        undefined,
        undefined,
        undefined,
        async () => {
          if (guard === 'inactive-profile') {
            active = false
          }
          return 'linked-account'
        },
        undefined,
        () => active
      )
      await expect(commerce.retryImport(id)).resolves.toBeUndefined()
      expect(products.progress(id, 7)).toMatchObject({
        status: 'failed',
        runId: checkpoint.scanId,
        importedCount: 1
      })
    } finally {
      db.close()
      vi.useRealTimers()
    }
  }
)

it('resumes a reading cut short by quitting the app from its cursor', async () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'))
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(id)
    db.prepare('INSERT INTO supplierAccounts VALUES (?, ?)').run(id, 'linked-account')
    const products = new SupplierCatalogueProducts((work) => work(db))
    const controller = new AbortController()
    const supplier: SupplierAdapter = {
      id,
      name: 'Fournisseur',
      description: '',
      catalogueSourceVersion: 7,
      catalogue: async () => {
        controller.abort(new SupplierCatalogueInterrupted())
        return firstPage
      }
    }
    const checkpoint = products.begin(id, 7)
    await scanSupplierCatalogue({
      supplierId: id,
      supplier,
      catalogue: supplier.catalogue!,
      checkpoint,
      signal: controller.signal,
      products,
      account: async () => 'linked-account',
      state: async () => ({
        ...products.progress(id, 7),
        supplierId: id,
        importAvailable: true,
        cartAvailable: false,
        canChangeVariant: false,
        promotionCoverage: 'unavailable'
      })
    })
    const interrupted = products.progress(id, 7)
    expect(interrupted).toMatchObject({ status: 'paused', failureReason: 'interrupted' })
    expect(supplierCatalogueRetryAt(interrupted)).toBe('2026-12-10T10:01:00.000Z')
    expect(
      products.begin(id, 7, { resume: { scanId: checkpoint.scanId, accountKey: 'linked-account' } })
    ).toEqual({ scanId: checkpoint.scanId, cursor: null })
  } finally {
    db.close()
    vi.useRealTimers()
  }
})

it('backs off and then stops resuming a reading that keeps dying without progress', () => {
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-12-10T10:00:00.000Z'))
  const db = new Database(':memory:')
  try {
    initializeSupplierSchema(db)
    db.prepare('INSERT INTO suppliers(id) VALUES (?)').run(id)
    db.prepare('INSERT INTO supplierAccounts VALUES (?, ?)').run(id, 'linked-account')
    const products = new SupplierCatalogueProducts((work) => work(db))
    const { scanId } = products.begin(id, 7)
    const retryAt = () =>
      supplierCatalogueRetryAt(products.importProgress(id, { catalogueSourceVersion: 7 }, false))
    const resume = () => products.begin(id, 7, { resume: { scanId, accountKey: 'linked-account' } })
    expect(retryAt()).toBe('2026-12-10T10:01:00.000Z')
    resume()
    expect(retryAt()).toBe('2026-12-10T10:04:00.000Z')
    for (let resumes = 2; resumes <= 5; resumes++) {
      resume()
    }
    expect(retryAt()).toBeNull()
    products.commitPage(id, scanId, firstPage)
    expect(retryAt()).toBe('2026-12-10T10:01:00.000Z')
  } finally {
    db.close()
    vi.useRealTimers()
  }
})
