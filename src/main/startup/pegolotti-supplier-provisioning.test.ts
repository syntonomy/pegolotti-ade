import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { Store } from '../persistence/loading-store/store'
import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import { PegolottiService } from '../pegolotti'
import { readSupplierAutomation } from '../pegolotti/supplier-automation'
import type { SupplierAdapter } from '../pegolotti/supplier-adapter'
import { provisionConnectedSupplier } from './pegolotti-connector-lifecycle-ipc'

const appState = vi.hoisted<{ store?: Store }>(() => ({}))
vi.mock('./main-process-state', () => ({ mainProcessState: appState }))
vi.mock('./pegolotti-connector-activation', () => ({
  pegolottiConnectorStoreForProfile: () => ({ activeDelivery: async () => null })
}))

it('finishes the first catalogue import and enables following while activation awaits the connection', async () => {
  testState.dir = mkdtempSync(join(tmpdir(), 'pegolotti-first-catalogue-'))
  const store = createStore({ pegolottiDesktop: true })
  appState.store = store
  const supplier: SupplierAdapter = {
    id: 'connector-0123456789abcdef',
    name: 'Fournisseur de recette',
    description: '',
    verifyAccount: async () => 'verified-restaurant',
    collect: async () => ({ prices: [], invoices: [] }),
    catalogue: async () => ({
      products: [{ id: 'rice-5', name: 'Riz 5 kg', amountCents: 2100, taxBasis: 'HT' }],
      nextCursor: null
    })
  }
  const imported = Promise.withResolvers<void>()
  let restoring: Promise<void> | undefined
  const service = new PegolottiService(
    join(testState.dir, 'suppliers'),
    [supplier],
    () => {
      void service.commerce.state(supplier.id).then((state) => {
        if (state.status === 'complete') {
          imported.resolve()
        }
      }, imported.reject)
    },
    undefined,
    (id) => provisionConnectedSupplier('restaurant', id, () => lease)
  )
  const lease = {
    service,
    updatingSchedules: new Set<typeof supplier.id>(),
    deployment: {
      refresh: async () => {
        await restoring
      },
      start: async () => {},
      stop: () => {},
      canArchive: () => false,
      retire: async () => {}
    }
  }
  try {
    await service.ready
    restoring = service.restoreSupplierConnection(supplier.id, {
      refresh: true,
      verifiedAccountKey: 'verified-restaurant'
    })
    await restoring
    await imported.promise
    expect(await service.commerce.product(supplier.id, 'rice-5')).toMatchObject({
      name: 'Riz 5 kg',
      amountCents: 2100,
      taxBasis: 'HT'
    })
    expect(readSupplierAutomation(store, supplier.id)).toMatchObject({
      enabled: true,
      action: { kind: 'supplier-collection', supplierId: 'connector-0123456789abcdef' }
    })
  } finally {
    service.stop()
    appState.store = undefined
    await closeTestStores()
    rmSync(testState.dir, { recursive: true, force: true })
  }
})
