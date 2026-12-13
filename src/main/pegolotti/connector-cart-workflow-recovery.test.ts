import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { SupplierAdapter } from './supplier-adapter'
import { probeConnectorLiveCart } from './connector-live-cart-probe'
import {
  createConnectorCartProbeJournal,
  readConnectorCartSnapshot
} from './connector-cart-probe-journal'
import { recoverConnectorCartBaseline } from './connector-cart-workflow-recovery'
import { recoverConnectorWorkflowTask } from './connector-workflow-recovery-task'
import {
  mutateConnectorWorkflow,
  type ConnectorWorkflowContext
} from './connector-workflow-authoring'
import { recoveryFixture } from './connector-workflow-recovery.test-fixture'
import { connectorWorkflowHasNativeCartRecovery } from '../../shared/pegolotti-connector-workflow'
import { readConnectorWorkflowSummary } from './connector-workflow-plan'

import {
  recoveryManifest as manifest,
  seedRecovery,
  recoveryPortal,
  recoveryStoreAt as storeAt,
  recoveryContextAt as contextAt
} from './connector-cart-workflow-recovery.test-fixture'

const native = vi.hoisted<{ adapter?: SupplierAdapter }>(() => ({}))
vi.mock('./supplier-connectors', () => ({
  createSupplierConnector: (
    _profile: string,
    _manifest: unknown,
    _options: unknown,
    capture: (cart: SupplierAdapter['cart']) => void
  ) => {
    capture(native.adapter?.cart)
    return { adapter: native.adapter, session: { close() {} } }
  }
}))

async function interrupted(context: ConnectorWorkflowContext, profile = 'restaurant') {
  await seedRecovery(context)
  const { state, adapter } = recoveryPortal(context)
  native.adapter = adapter
  await expect(
    probeConnectorLiveCart(
      profile,
      manifest,
      context.current,
      undefined,
      undefined,
      createConnectorCartProbeJournal(profile, manifest, context)
    )
  ).rejects.toMatchObject({ proof: { restored: false } })
  await mutateConnectorWorkflow(context, (record) => {
    record.cartProbeStarted = false
    const step = record.steps.find((step) => step.phase === 'recette-portail')!
    Object.assign(step, {
      state: 'waiting-user',
      diagnosticCode: 'cart-restoration-unverified',
      blockedBy: []
    })
  })
  expect(state.quantity).toBe(10)
  const pending = await context.store.readWorkflow(context.taskId, context.origin)
  expect(
    pending && connectorWorkflowHasNativeCartRecovery(readConnectorWorkflowSummary(pending))
  ).toBe(true)
  expect(
    (await context.store.readWorkflow(context.taskId, context.origin))?.cartRecovery
  ).toMatchObject({
    lastConfirmed: { cart: { totalCents: 600 } },
    pending: { beforeQuantity: 5, quantity: 10, restoring: false }
  })
  state.offline = false
  return state
}

it('journals before a real mutation and restores only that line after a lost response and durable reopening', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-cart-recovery-'))
  try {
    const context = contextAt(root)
    const state = await interrupted(context)
    const reopened = { ...context, store: storeAt(root), owner: { ...context.owner, fence: 2 } }
    await mutateConnectorWorkflow(reopened, () => {})
    expect(await recoverConnectorCartBaseline('restaurant', reopened)).toBe(true)
    expect(state.quantity).toBe(5)
    expect(state.other).toBe(2)
    const restored = reopened.store.readWorkflow(context.taskId, context.origin)
    expect(await restored).toMatchObject({
      cartProbeStarted: false,
      cartRecovery: { verifiedAt: expect.any(Number) },
      steps: expect.arrayContaining([{ phase: 'recette-portail', state: 'ready', blockedBy: [] }])
    })
    expect((await restored)?.portal).toBeUndefined()
    const finished = await restored
    expect(
      finished && connectorWorkflowHasNativeCartRecovery(readConnectorWorkflowSummary(finished))
    ).toBe(false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('clears uncertainty by reading an already restored cart without writing or declaring the recipe verified', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-cart-restored-'))
  try {
    const context = contextAt(root)
    const state = await interrupted(context)
    state.quantity = 5
    state.rejectWrites = true
    expect(await recoverConnectorCartBaseline('restaurant', context)).toBe(true)
    expect(
      (await context.store.readWorkflow(context.taskId, context.origin))?.portal
    ).toBeUndefined()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('restores a confirmed changed line after interruption between confirmation and cleanup', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-cart-confirmed-recovery-'))
  try {
    const context = contextAt(root)
    await seedRecovery(context)
    const { state, adapter } = recoveryPortal(context)
    native.adapter = adapter
    const report = vi.fn()
    const journal = createConnectorCartProbeJournal('restaurant', manifest, context, report)
    await expect(
      probeConnectorLiveCart('restaurant', manifest, context.current, undefined, undefined, journal)
    ).rejects.toMatchObject({ proof: { restored: false } })
    state.offline = false
    report.mockClear()
    await journal.confirmed(await readConnectorCartSnapshot(adapter.cart!, 'account'))
    expect(report).toHaveBeenCalledWith({
      code: 'cart-changed',
      operation: 'cart',
      supplierId: 'connector-0123456789abcdef'
    })
    await mutateConnectorWorkflow(context, (record) => {
      Object.assign(
        record.steps.find((step) => step.phase === 'recette-portail')!,
        {
          state: 'waiting-user',
          diagnosticCode: 'cart-restoration-unverified',
          blockedBy: []
        }
      )
      record.cartProbeStarted = false
    })
    expect(await recoverConnectorCartBaseline('restaurant', context)).toBe(true)
    expect(state.quantity).toBe(5)
    expect(state.other).toBe(2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('removes only the added SKU after a lost add response when the native draft context stayed exact', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-cart-add-recovery-'))
  try {
    const context = contextAt(root)
    await seedRecovery(context)
    const { state, adapter } = recoveryPortal(context, 0)
    native.adapter = adapter
    await expect(
      probeConnectorLiveCart(
        'restaurant',
        manifest,
        context.current,
        undefined,
        undefined,
        createConnectorCartProbeJournal('restaurant', manifest, context)
      )
    ).rejects.toMatchObject({ proof: { restored: false } })
    await mutateConnectorWorkflow(context, (record) => {
      Object.assign(
        record.steps.find((step) => step.phase === 'recette-portail')!,
        {
          state: 'waiting-user',
          diagnosticCode: 'cart-restoration-unverified',
          blockedBy: []
        }
      )
      record.cartProbeStarted = false
    })
    state.offline = false
    expect(await recoverConnectorCartBaseline('restaurant', context)).toBe(true)
    expect(state.quantity).toBe(0)
    expect(state.other).toBe(2)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it.each([
  'other-line',
  'unexpected-quantity',
  'price',
  'draft',
  'account',
  'profile',
  'legacy',
  'source'
] as const)('keeps the guard and cart intact after %s changes', async (change) => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-cart-refusal-'))
  try {
    const context = contextAt(root)
    const state = await interrupted(context)
    if (change === 'other-line') {
      state.other = 3
    }
    if (change === 'unexpected-quantity') {
      state.quantity = 7
    }
    if (change === 'price') {
      state.price = 200
    }
    if (change === 'draft') {
      state.draft = 'other-draft'
    }
    if (change === 'account') {
      state.account = 'other-account'
    }
    if (change === 'legacy' || change === 'source') {
      await mutateConnectorWorkflow(context, (record) => {
        if (change === 'legacy') {
          delete record.cartRecovery
        } else {
          record.draft!.manifest = JSON.stringify({ ...manifest, name: 'Autre source' })
        }
      })
    }
    expect(
      await recoverConnectorCartBaseline(
        change === 'profile' ? 'another-profile' : 'restaurant',
        context
      )
    ).toBe(false)
    expect(state.quantity).toBe(change === 'unexpected-quantity' ? 7 : 10)
    expect(
      (await context.store.readWorkflow(context.taskId, context.origin))?.steps
    ).toContainEqual({
      phase: 'recette-portail',
      state: 'waiting-user',
      blockedBy: [],
      diagnosticCode: 'cart-restoration-unverified'
    })
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('uses the existing workflow recovery to schedule the recipe again only after native restoration', async () => {
  const fixture = await recoveryFixture()
  try {
    const owner = { dispatchId: fixture.started.dispatch.id, sessionId: 'worker', fence: 1 }
    const context = {
      store: fixture.store,
      taskId: fixture.task.id,
      origin: manifest.origin,
      owner,
      current: () => true
    }
    const state = await interrupted(context)
    expect(
      await recoverConnectorWorkflowTask({
        ...fixture.ports,
        coordinator: fixture.coordinator,
        taskId: fixture.task.id,
        origin: manifest.origin,
        observe: async () => ({ state: 'settled', key: 'finished-turn', owner })
      })
    ).toBe('resumed')
    expect(state.quantity).toBe(5)
    expect(fixture.db.getTask(fixture.task.id)?.status).toBe('dispatched')
    expect(fixture.store.readWorkflow(fixture.task.id, manifest.origin)?.portal).toBeUndefined()
  } finally {
    await fixture.dispose()
  }
})
