import { mkdtempSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { isPegolottiConnectorId } from '../../shared/pegolotti'
import { pegolottiConnectorManifestSchema } from '../../shared/pegolotti-connector-manifest'
import type * as PdfTextClient from '../google/google-pdf-text-client'
import { bullaysOrigin } from './odoo-portal.test-fixture'
import {
  PegolottiConnectorActivationStore,
  readActivatedPegolottiConnectors
} from './connector-activation-store'
import { easyCmdActivationVersion } from './connector-easycmd-activation'
import { readConnectorLifecycle, restoreActiveConnector } from './connector-lifecycle'
import { connectorRepairTaskId, readConnectorRepairHeader } from './connector-repair-task'
import Database from '../sqlite/sync-database'

vi.mock('../google/google-pdf-text-client', async (importOriginal) => ({
  ...(await importOriginal<typeof PdfTextClient>()),
  pdfTextViaWorker: (await import('../google/google-pdf-text')).pdfText
}))

it('adds durable activation diagnostics to an existing registry without changing legacy receipts', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-activation-diagnostic-'))
  try {
    const database = new Database(join(root, 'connector-activation.sqlite3'))
    database.exec(`CREATE TABLE pegolottiConnectorDeliveries (
      dispatchId TEXT PRIMARY KEY, taskId TEXT NOT NULL, commitHash TEXT NOT NULL,
      status TEXT NOT NULL, reason TEXT, origin TEXT, manifest TEXT, recipeProof TEXT
    ); INSERT INTO pegolottiConnectorDeliveries VALUES
      ('ctx_111111111111', 'task_111111111111', 'old', 'rejected', 'manifest-invalid', NULL, NULL, NULL)`)
    database.close()
    const store = new PegolottiConnectorActivationStore(root)
    store.complete(
      { taskId: 'task_222222222222', dispatchId: 'ctx_222222222222', commit: 'new' },
      'recipe-failed',
      undefined,
      {
        stage: 'catalogue',
        code: 'live-read-budget-exceeded',
        message: 'Budget exceeded.'
      }
    )
    const reread = new PegolottiConnectorActivationStore(root)
    expect(reread.read('ctx_111111111111')).toEqual({
      status: 'rejected',
      reason: 'manifest-invalid'
    })
    expect(reread.read('ctx_222222222222')).toMatchObject({
      status: 'rejected',
      reason: 'recipe-failed',
      diagnostic: { stage: 'catalogue', code: 'live-read-budget-exceeded' }
    })
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})

it('stores a verified native binding on the existing task and reloads it for that profile', () => {
  const tempRoot = realpathSync(tmpdir())
  const root = mkdtempSync(join(tempRoot, 'pegolotti-native-connector-'))
  try {
    const store = new PegolottiConnectorActivationStore(root)
    const manifest = {
      version: 4,
      protocol: 'easycmd',
      name: 'Grossiste de recette',
      origin: 'https://grossiste.example.com'
    } as const
    const proof = {
      source: 'portal',
      protocol: 'easycmd',
      session: 'verified',
      catalogue: 'sample-verified',
      orderEntry: 'direct'
    } as const
    const taskId = 'task_4ad41a457095'
    const commit = easyCmdActivationVersion(manifest)
    expect(
      store.complete({ taskId, dispatchId: 'ctx_123456789abc', commit }, manifest, proof)
    ).toEqual({ status: 'rejected', reason: 'manifest-invalid' })
    store.complete({ taskId, dispatchId: 'bundled:task_4ad41a457095', commit }, manifest, proof)
    expect(
      new PegolottiConnectorActivationStore(root).read('bundled:task_4ad41a457095')
    ).toMatchObject({
      status: 'activated',
      supplierId: 'connector-97850c1158aeaedb',
      portalProof: proof
    })
    expect(readActivatedPegolottiConnectors(root)).toEqual([
      { id: 'connector-97850c1158aeaedb', manifest }
    ])
  } finally {
    if (dirname(root) === tempRoot) {
      rmSync(root, { force: true, recursive: true })
    }
  }
})

it('activates an authored connector without a baseline and isolates its origin to the profile', () => {
  const tempRoot = realpathSync(tmpdir())
  const root = mkdtempSync(join(tempRoot, 'pegolotti-builtin-withdrawal-'))
  try {
    const manifest = pegolottiConnectorManifestSchema.parse({
      version: 1,
      name: 'Bullay’s',
      origin: bullaysOrigin,
      loginPath: '/web/login',
      routes: {
        account: '/my/site',
        catalogue: '/shop',
        invoices: '/my/invoices',
        invoicePdf: '/my/invoice/pdf',
        orders: '/my/orders',
        cart: '/shop/cart',
        cartMutation: '/shop/cart/add'
      },
      orderSource: 'portal'
    })
    const fixture = { taskId: 'task', dispatchId: 'first-delivery', commit: 'a'.repeat(40) }
    const defaultFolder = join(root, 'default-profile')
    const isolatedFolder = join(root, 'isolated-profile')
    const standard = new PegolottiConnectorActivationStore(defaultFolder)
    const isolated = new PegolottiConnectorActivationStore(isolatedFolder)
    expect(standard.activeDelivery('bullays')).toBeNull()
    expect(readActivatedPegolottiConnectors(defaultFolder)).toEqual([])
    expect(readActivatedPegolottiConnectors(isolatedFolder)).toEqual([])

    const activation = isolated.complete(fixture, manifest)
    expect(activation).toEqual({
      status: 'activated',
      supplierId: 'connector-fb12e7f721450b4a',
      commit: fixture.commit
    })
    expect(readActivatedPegolottiConnectors(isolatedFolder)).toEqual([
      { id: 'connector-fb12e7f721450b4a', manifest }
    ])
    expect(readActivatedPegolottiConnectors(defaultFolder)).toEqual([])

    const ordersDispatch = 'ctx_bbbbbbbbbbbb'
    const invoicesDispatch = 'ctx_cccccccccccc'
    isolated.complete(
      {
        ...fixture,
        dispatchId: ordersDispatch,
        replacesDispatchId: fixture.dispatchId,
        documentRecovery: 'orders'
      },
      manifest
    )
    isolated.complete(
      {
        ...fixture,
        dispatchId: invoicesDispatch,
        replacesDispatchId: ordersDispatch,
        documentRecovery: 'invoice-list'
      },
      manifest
    )
    isolated.complete(
      {
        ...fixture,
        dispatchId: 'ctx_dddddddddddd',
        replacesDispatchId: invoicesDispatch
      },
      manifest
    )
    expect(readActivatedPegolottiConnectors(isolatedFolder)).toEqual([
      {
        id: 'connector-fb12e7f721450b4a',
        manifest,
        revision: 3,
        catalogueRevision: 0,
        documentRecoveries: [
          { operation: 'orders', runId: 'connector-repair-ctx_bbbbbbbbbbbb' },
          { operation: 'invoice-list', runId: 'connector-repair-ctx_cccccccccccc' }
        ]
      }
    ])
    isolated.complete(
      {
        ...fixture,
        dispatchId: 'ctx_eeeeeeeeeeee',
        replacesDispatchId: 'ctx_dddddddddddd',
        documentRecovery: 'orders'
      },
      manifest
    )
    expect(readActivatedPegolottiConnectors(isolatedFolder)).toMatchObject([
      {
        documentRepair: true,
        documentRecoveries: [
          { operation: 'invoice-list', runId: 'connector-repair-ctx_cccccccccccc' },
          { operation: 'orders', runId: 'connector-repair-ctx_eeeeeeeeeeee' }
        ]
      }
    ])
    const retiring = isolated.activeDelivery('connector-fb12e7f721450b4a')!
    expect(isolated.archiveOrigin(manifest.origin, { ...retiring, revision: 2 })).toBe(false)
    expect(
      isolated.archiveOrigin(manifest.origin, { ...retiring, revision: retiring.revision ?? 0 })
    ).toBe(true)
    isolated.complete({ ...fixture, dispatchId: 'ctx_ffffffffffff' }, manifest)
    expect(readActivatedPegolottiConnectors(isolatedFolder)).toEqual([
      { id: 'connector-fb12e7f721450b4a', manifest, revision: 5 }
    ])
  } finally {
    if (dirname(root) === tempRoot) {
      rmSync(root, { force: true, recursive: true })
    }
  }
})

it('keeps the catalogue revision across deliveries that only change documents', () => {
  const tempRoot = realpathSync(tmpdir())
  const root = mkdtempSync(join(tempRoot, 'pegolotti-catalogue-revision-'))
  try {
    const delivery = (catalogue: string, invoices: string, orders = '/my/orders') =>
      pegolottiConnectorManifestSchema.parse({
        version: 1,
        name: 'Bullay’s',
        origin: bullaysOrigin,
        loginPath: '/web/login',
        routes: {
          account: '/my/site',
          catalogue,
          invoices,
          invoicePdf: '/my/invoice/pdf',
          orders,
          cart: '/shop/cart',
          cartMutation: '/shop/cart/add'
        },
        orderSource: 'portal'
      })
    const store = new PegolottiConnectorActivationStore(join(root, 'profile'))
    const complete = (
      dispatchId: string,
      replacesDispatchId: string | undefined,
      manifest: ReturnType<typeof delivery>
    ) =>
      store.complete(
        {
          taskId: 'task',
          dispatchId,
          commit: 'a'.repeat(40),
          ...(replacesDispatchId && { replacesDispatchId })
        },
        manifest
      )
    const active = () => store.activeDelivery('connector-fb12e7f721450b4a')
    complete('ctx_aaaaaaaaaaaa', undefined, delivery('/shop', '/my/invoices'))
    complete(
      'ctx_bbbbbbbbbbbb',
      'ctx_aaaaaaaaaaaa',
      delivery('/shop', '/my/bills', '/my/purchases')
    )
    expect(active()).toMatchObject({ revision: 1, catalogueRevision: 0 })
    complete(
      'ctx_cccccccccccc',
      'ctx_bbbbbbbbbbbb',
      delivery('/catalogue', '/my/bills', '/my/purchases')
    )
    expect(active()).toMatchObject({ revision: 2 })
    expect(active()?.catalogueRevision).toBeUndefined()
    complete('ctx_dddddddddddd', 'ctx_cccccccccccc', delivery('/catalogue', '/my/invoices'))
    expect(active()).toMatchObject({ revision: 3, catalogueRevision: 2 })
  } finally {
    if (dirname(root) === tempRoot) {
      rmSync(root, { force: true, recursive: true })
    }
  }
})

it('restores a compatible previous connector under a new revision and rejects stale consent', async () => {
  const tempRoot = realpathSync(tmpdir())
  const root = mkdtempSync(join(tempRoot, 'pegolotti-connector-restore-'))
  try {
    const registry = new PegolottiConnectorActivationStore(root)
    const manifest = pegolottiConnectorManifestSchema.parse({
      version: 1,
      name: 'Fournisseur de recette',
      origin: 'https://grossiste.example.net',
      loginPath: '/login',
      routes: {
        account: '/account',
        catalogue: '/catalogue',
        invoices: '/invoices',
        invoicePdf: '/invoices/pdf',
        orders: '/orders',
        cart: '/cart',
        cartMutation: '/cart/update'
      },
      orderSource: 'portal'
    })
    const initial = { taskId: 'initial', dispatchId: 'first-delivery', commit: 'a'.repeat(40) }
    const repaired = { taskId: 'repair', dispatchId: 'repair-delivery', commit: 'b'.repeat(40) }
    const activated = registry.complete(initial, manifest)
    if (activated.status !== 'activated') {
      throw new Error('Initial version could not be activated')
    }
    const supplierId = activated.supplierId
    if (!isPegolottiConnectorId(supplierId)) {
      throw new Error('Expected declarative connector')
    }
    registry.complete(
      { ...repaired, replacesDispatchId: initial.dispatchId },
      pegolottiConnectorManifestSchema.parse({
        ...manifest,
        routes: { ...manifest.routes, catalogue: '/catalogue-repaired' }
      })
    )
    const scope = { profileId: 'isolated', supplierId }
    const request = {
      ...scope,
      dispatchId: repaired.dispatchId,
      commit: repaired.commit,
      revision: 1,
      previousDispatchId: initial.dispatchId
    }
    expect(await readConnectorLifecycle(registry, scope)).toEqual({
      status: 'active',
      origin: 'https://grossiste.example.net',
      version: { dispatchId: 'repair-delivery', commit: 'b'.repeat(40), revision: 1 },
      previous: { dispatchId: 'first-delivery', commit: 'a'.repeat(40) }
    })

    const store = { listAutomations: () => [], listAutomationRuns: () => [] }
    const deployment = { canArchive: () => true, refresh: async () => {} }
    const restore = (liveRead = true) =>
      restoreActiveConnector(
        registry,
        store,
        deployment,
        request,
        () => true,
        () => false,
        async () => liveRead
      )
    expect(await restore(false)).toBe('recipe-failed')
    expect(await readConnectorLifecycle(registry, scope)).toEqual({
      status: 'active',
      origin: 'https://grossiste.example.net',
      version: { dispatchId: 'repair-delivery', commit: 'b'.repeat(40), revision: 1 },
      previous: { dispatchId: 'first-delivery', commit: 'a'.repeat(40) }
    })
    expect(await restore()).toBe('restored')
    const restored = registry.activeDelivery(supplierId)!
    expect(restored).toMatchObject({
      commit: 'a'.repeat(40),
      revision: 2,
      manifest: { routes: { catalogue: '/catalogue' } }
    })
    const incident = 'eacf2a67-eaf8-4ea0-87cc-9ea7fe3500a2'
    const runId = 'run_restore'
    expect(
      readConnectorRepairHeader(
        `Réparation du connecteur ${supplierId} ${incident} ${restored.dispatchId}`,
        'Opération catalogue',
        manifest.origin,
        runId,
        connectorRepairTaskId(runId, supplierId, incident)
      )
    ).toMatchObject({ supplierId, incidentId: incident, operation: 'catalogue' })
    expect(await restore()).toBe('changed')
  } finally {
    if (dirname(root) === tempRoot) {
      rmSync(root, { force: true, recursive: true })
    }
  }
})
