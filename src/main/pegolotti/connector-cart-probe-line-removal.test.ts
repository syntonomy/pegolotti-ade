import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, expect, it, vi } from 'vitest'
import type { SupplierAdapter } from './supplier-adapter'
import { probeConnectorLiveCart } from './connector-live-cart-probe'
import { createConnectorCartProbeJournal } from './connector-cart-probe-journal'
import { createConnectorProbeLineRemoval } from './connector-cart-probe-line-removal'
import { readOpenCartRecoveryWorkflows } from './connector-workflow-store'
import {
  recoveryManifest as manifest,
  seedRecovery,
  recoveryPortal,
  recoveryStoreAt,
  recoveryContextAt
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

const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) {
    rmSync(root, { recursive: true, force: true })
  }
})

/** A probe whose process ended after its write, leaving the dossier unlocked and still running. */
async function endedProbe(baselineQuantity: number) {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-probe-line-'))
  roots.push(root)
  const context = recoveryContextAt(root)
  await seedRecovery(context)
  const { state, adapter } = recoveryPortal(context, baselineQuantity)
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
  state.offline = false
  const publish = vi.fn()
  const removal = createConnectorProbeLineRemoval({
    profileId: 'restaurant',
    store: {
      ...recoveryStoreAt(root),
      readOpenCartRecoveryWorkflows: () => readOpenCartRecoveryWorkflows(root)
    },
    current: () => true,
    publish,
    processStartedAt: Number.MAX_SAFE_INTEGER
  })
  const read = () => recoveryStoreAt(root).readWorkflow(context.taskId, context.origin)
  return { state, removal, publish, read }
}

it('removes the line its own probe added without any agent and releases the dossier', async () => {
  const { state, removal, publish, read } = await endedProbe(0)
  expect(state.quantity).toBe(5)
  await removal()
  expect(state.quantity).toBe(0)
  expect(state.other).toBe(2)
  expect(publish).toHaveBeenCalledTimes(1)
  expect(read()?.cartRecovery?.verifiedAt).toEqual(expect.any(Number))
  expect(read()?.steps.find((step) => step.phase === 'recette-portail')?.state).toBe('ready')
})

it('leaves a line that existed before the probe for the agent instead of setting its quantity', async () => {
  const { state, removal, publish, read } = await endedProbe(5)
  expect(state.quantity).toBe(10)
  state.rejectWrites = true
  await removal()
  expect(state.quantity).toBe(10)
  expect(publish).not.toHaveBeenCalled()
  expect(read()?.cartRecovery?.verifiedAt).toBeUndefined()
  expect(read()?.cartRecovery?.manualReviewRequired).toBeUndefined()
})
