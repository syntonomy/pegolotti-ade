import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import { readPegolottiConnectorLifecycleChatCard } from '../../shared/pegolotti-connector-lifecycle-chat'
import type { PegolottiConnectorLifecycle } from '../../shared/pegolotti-connector-lifecycle'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { PegolottiService } from '../pegolotti'
import { PegolottiConnectorActivationStore } from '../pegolotti/connector-activation-store'
import { registerPegolottiConnectorLifecycleIpc } from './pegolotti-connector-lifecycle-ipc'

const boundary = vi.hoisted(() => ({ handle: vi.fn() }))
vi.mock('electron', () => ({ ipcMain: { handle: boundary.handle } }))
vi.mock('./pegolotti-main-window', () => ({
  requirePegolottiMainWindow: () => {},
  requirePegolottiActiveProfile: () => 'restaurant'
}))
vi.mock('./main-process-state', () => ({
  mainProcessState: {
    store: {
      isPegolottiDesktopProfile: () => true,
      listAutomations: () => [],
      listAutomationRuns: () => []
    }
  }
}))
let registry: PegolottiConnectorActivationStore
vi.mock('./pegolotti-connector-activation', () => ({
  pegolottiConnectorStoreForProfile: () => registry
}))

it('archives native SHA deliveries through IPC and retains the compatible previous native version', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-native-retirement-'))
  const service = new PegolottiService(join(root, 'suppliers'), [])
  try {
    await service.ready
    registry = new PegolottiConnectorActivationStore(root)
    const manifest = {
      version: 1,
      name: 'Desserts',
      origin: 'https://dessert.example.com',
      loginPath: '/compte',
      orderSource: 'portal',
      routes: {
        account: '/api/compte',
        catalogue: '/api/catalogue',
        orders: '/api/commandes',
        invoices: '/api/factures',
        invoicePdf: '/api/factures/pdf',
        cart: '/api/panier',
        cartMutation: '/api/panier/lignes'
      }
    } as const
    const first = { taskId: 'initial', dispatchId: 'first', commit: `sha256:${'a'.repeat(64)}` }
    const second = {
      taskId: 'replacement',
      dispatchId: 'second',
      commit: `sha256:${'b'.repeat(64)}`
    }
    const accepted = registry.complete(first, manifest)
    if (accepted.status !== 'activated') {
      throw new Error('Fixture connector was not activated')
    }
    registry.complete({ ...second, replacesDispatchId: first.dispatchId }, manifest)
    const lease = {
      deployment: {
        start: async () => {},
        stop: () => {},
        refresh: async () => {},
        canArchive: () => true,
        retire: async () => {}
      },
      updatingSchedules: new Set<PegolottiLiveSupplierId>(),
      service
    } satisfies NonNullable<
      ReturnType<Parameters<typeof registerPegolottiConnectorLifecycleIpc>[0]>
    >
    registerPegolottiConnectorLifecycleIpc(() => lease)
    const read = boundary.handle.mock.calls.find(
      ([channel]) => channel === 'pegolotti:connectorLifecycle'
    )![1]
    const archive = boundary.handle.mock.calls.find(
      ([channel]) => channel === 'pegolotti:archiveConnector'
    )![1]
    const scope = { profileId: 'restaurant', supplierId: accepted.supplierId }
    const lifecycle: PegolottiConnectorLifecycle = await read({}, scope)
    expect(lifecycle).toMatchObject({
      status: 'active',
      version: { dispatchId: 'second', commit: second.commit },
      previous: { dispatchId: 'first', commit: first.commit }
    })
    expect(
      readPegolottiConnectorLifecycleChatCard(
        JSON.stringify({
          kind: 'connector-lifecycle',
          ...scope,
          supplierName: 'Desserts',
          action: 'archiver',
          expected: lifecycle
        })
      )
    ).toBeDefined()
    if (lifecycle.status !== 'active') {
      throw new Error('Fixture connector is not active')
    }
    expect(await archive({}, { ...scope, ...lifecycle.version })).toBe('archived')
    expect(registry.activeDelivery(accepted.supplierId)).toBeNull()
    expect(await read({}, scope)).toEqual({
      status: 'archived',
      origin: 'https://dessert.example.com'
    })
  } finally {
    service.stop()
    rmSync(root, { recursive: true, force: true })
  }
})
