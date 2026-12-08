import { beforeEach, expect, it, vi } from 'vitest'
import type { PegolottiConnectorActivationStatus } from '../../shared/pegolotti-maintenance-validation'
import { readConnectorImportProgress } from './pegolotti-codex-connector-progress'

type ProgressFixture = {
  activation: PegolottiConnectorActivationStatus | null
  catalogue: { status: string; count: number; expectedCount: number }
  supplier: {
    id: string
    status: string
    lastSyncedAt: string | null
    invoiceImport: { mode: string }
  }
}
const fixture = vi.hoisted<ProgressFixture>(() => ({
  activation: null,
  catalogue: { status: 'complete', count: 42, expectedCount: 42 },
  supplier: {
    id: 'connector-0123456789abcdef',
    status: 'running',
    lastSyncedAt: null,
    invoiceImport: { mode: 'manual' }
  }
}))
vi.mock('./pegolotti-connector-activation', () => ({
  readPegolottiConnectorActivation: async () => fixture.activation
}))
vi.mock('./pegolotti-profile-service', () => ({
  getPegolottiServiceForProfile: () => ({
    commerce: { state: async () => fixture.catalogue },
    supplierRecords: async () => ({
      view: 'suppliers',
      suppliers: [fixture.supplier],
      overview: [
        {
          supplierId: 'connector-0123456789abcdef',
          orderCount: 12,
          detailedOrderCount: 12,
          invoiceCount: 0
        }
      ]
    }),
    supportsSupplierOrderPortal: () => true
  })
}))

beforeEach(() => {
  fixture.activation = null
  fixture.catalogue.status = 'complete'
  fixture.supplier.status = 'running'
  fixture.supplier.lastSyncedAt = null
})

it('distinguishes rejected activation, an unfinished first import, and confirmed import results', async () => {
  const read = async () =>
    JSON.parse((await readConnectorImportProgress('restaurant', 'task_0123456789ab')).text)
  expect(await read()).toMatchObject({
    activation: { status: 'pending' },
    import: { status: 'waiting-activation' }
  })
  fixture.activation = { status: 'rejected', reason: 'recipe-failed' }
  expect(await read()).toMatchObject({
    activation: { status: 'rejected', reason: 'recipe-failed' },
    import: { status: 'blocked' }
  })
  fixture.activation = {
    status: 'checks-required',
    worktreeId: 'private-workspace',
    baseCommit: 'private-base',
    commit: 'private-commit'
  }
  const pending = await read()
  expect(pending.activation).toEqual({ status: 'checks-required' })
  expect(JSON.stringify(pending)).not.toContain('private-')
  fixture.activation = {
    status: 'activated',
    commit: 'fixture',
    supplierId: 'connector-0123456789abcdef'
  }
  expect(await read()).toMatchObject({
    import: { status: 'running', catalogue: 'complete', documents: 'running' },
    nextCheckAfterMs: 30_000
  })
  fixture.supplier.status = 'done'
  fixture.supplier.lastSyncedAt = '2026-12-08T14:00:00Z'
  expect(await read()).toMatchObject({
    import: { status: 'complete' },
    commandes: 12,
    commandesAvecDetails: 12,
    factures: 0,
    modeFactures: { mode: 'manual' }
  })
  fixture.catalogue.status = 'failed'
  expect(await read()).toMatchObject({
    import: { status: 'failed', code: 'catalogue-import-failed' }
  })
})
