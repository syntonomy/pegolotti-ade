import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { SupplierAdapter } from './supplier-adapter'
import { connectorDeliveryManifestSchema } from './connector-delivery-manifest'
import { createConnectorCartProbeJournal } from './connector-cart-probe-journal'
import { probeConnectorLiveCart } from './connector-live-cart-probe'
import { recoverConnectorCartBaseline } from './connector-cart-workflow-recovery'
import { mutateConnectorWorkflow } from './connector-workflow-authoring'
import {
  recoveryManifest,
  seedRecovery,
  recoveryPortal,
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

const draft = {
  ...recoveryManifest,
  programs: {
    catalogue: {
      reads: [{ path: '/catalogue' }],
      source: '\nreturn { products: [], nextCursor: null };\n'
    }
  },
  orderRequirements: [],
  recipe: {
    account: {},
    catalogueFirst: {},
    catalogueNext: {},
    orders: [],
    cart: [{}, {}, {}, {}, {}]
  },
  checkout: { cartPath: '/basket', reviewPath: '/review', state: 'supported' }
}
const manifest = connectorDeliveryManifestSchema.parse(draft)

it('keeps the native journal and restores a lost mutation when an equivalent draft puts checkout last', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-cart-manifest-'))
  try {
    const context = recoveryContextAt(root)
    await seedRecovery(context)
    await mutateConnectorWorkflow(context, (record) => {
      record.draft!.manifest = JSON.stringify(draft)
    })
    const { state, adapter } = recoveryPortal(context)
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
    expect(state.quantity).toBe(10)
    const interrupted = await context.store.readWorkflow(context.taskId, context.origin)
    expect(interrupted?.cartRecovery?.pending).toMatchObject({
      beforeQuantity: 5,
      quantity: 10,
      restoring: false
    })
    state.offline = false
    await mutateConnectorWorkflow(context, (record) => {
      record.draft!.manifest = JSON.stringify(
        Object.fromEntries(Object.entries(draft).toReversed())
      )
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
    const recovered = await context.store.readWorkflow(context.taskId, context.origin)
    expect(recovered?.cartRecovery).toMatchObject({
      id: interrupted!.cartRecovery!.id,
      manifestDigest: interrupted!.cartRecovery!.manifestDigest,
      verifiedAt: expect.any(Number)
    })
    expect(recovered?.portal).toBeUndefined()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it.each(['route', 'program'] as const)(
  'rejects a changed %s before modifying the native cart',
  async (change) => {
    const root = mkdtempSync(join(tmpdir(), 'pegolotti-cart-manifest-drift-'))
    try {
      const context = recoveryContextAt(root)
      await seedRecovery(context)
      await mutateConnectorWorkflow(context, (record) => {
        const changed = structuredClone(draft)
        if (change === 'route') {
          changed.routes.catalogue = '/changed-catalogue'
        } else {
          changed.programs.catalogue.source = 'return { products: [], nextCursor: "/next" };'
        }
        record.draft!.manifest = JSON.stringify(changed)
      })
      const { state, adapter } = recoveryPortal(context)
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
      ).rejects.toMatchObject({
        proof: { operations: ['read'], restored: true },
        diagnostic: { code: 'journal-scope-changed' }
      })
      expect(state.quantity).toBe(5)
      expect(state.other).toBe(2)
      expect(
        (await context.store.readWorkflow(context.taskId, context.origin))?.cartRecovery
      ).toBeUndefined()
    } finally {
      rmSync(root, { recursive: true, force: true })
    }
  }
)
