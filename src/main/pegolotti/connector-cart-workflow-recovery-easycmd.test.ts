import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import type { SupplierAdapter } from './supplier-adapter'
import type { PegolottiSupplierCart } from '../../shared/pegolotti-catalogue'
import { recoverConnectorCartBaseline } from './connector-cart-workflow-recovery'
import { mutateConnectorWorkflow } from './connector-workflow-authoring'
import { connectorWorkflowDigest, connectorWorkflowStep } from './connector-workflow-plan'
import { connectorDeliveryManifestSchema } from './connector-delivery-manifest'
import {
  recoveryContextAt,
  recoveryManifest,
  recoveryPortal,
  seedRecovery
} from './connector-cart-workflow-recovery.test-fixture'
import { probeConnectorLiveCart } from './connector-live-cart-probe'
import { createConnectorCartProbeJournal } from './connector-cart-probe-journal'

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

it('discards the empty Easy CMD pending order left by an interrupted probe and lifts the lock', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-easycmd-recovery-'))
  try {
    const manifest = connectorDeliveryManifestSchema.parse({
      version: 4,
      protocol: 'easycmd',
      name: 'Khadispal',
      origin: 'https://grossiste.example.com',
      orderDraft: true
    })
    const context = { ...recoveryContextAt(root), origin: manifest.origin }
    const empty: PegolottiSupplierCart = {
      supplierId: 'connector-0123456789abcdef',
      totalCents: 0,
      lines: []
    }
    const portal: { draft: string; discarded: (string | null)[][] } = { draft: '77', discarded: [] }
    native.adapter = {
      id: 'connector-0123456789abcdef',
      name: 'Khadispal',
      description: '',
      verifyAccount: async () => 'account',
      cart: {
        read: async () => empty,
        readWithContext: async () => ({
          cart: empty,
          contextKey: ['easycmd', 'account', portal.draft, 'no-lines'],
          establishment: 'Compte fournisseur vérifié'
        }),
        async discardEmptyContext(_account, contextKey, authorize) {
          await authorize?.()
          portal.discarded.push([...contextKey])
          portal.draft = 'new'
          return empty
        },
        change: async () => {
          throw new Error('No line write is expected.')
        }
      }
    }
    await mutateConnectorWorkflow(context, (record) => {
      record.draft = { manifest: JSON.stringify(manifest), tests: [] }
      record.cartProbeStarted = false
      Object.assign(connectorWorkflowStep(record, 'recette-portail'), {
        state: 'waiting-user',
        blockedBy: [],
        diagnosticCode: 'cart-restoration-unverified'
      })
      record.cartRecovery = {
        id: '00000000-0000-4000-8000-000000000001',
        profileId: 'restaurant',
        taskId: context.taskId,
        manifestDigest: connectorWorkflowDigest(manifest),
        accountFingerprint: connectorWorkflowDigest('account'),
        baseline: { cart: empty, contextKey: ['easycmd', 'account', 'new', 'no-lines'] },
        product: { id: 'perrier', name: 'Perrier', amountCents: 1104 },
        lastConfirmed: {
          cart: {
            ...empty,
            totalCents: 1104,
            lines: [
              {
                id: 'perrier',
                productId: 'perrier',
                name: 'Perrier',
                quantity: 1,
                amountCents: 1104
              }
            ]
          },
          contextKey: ['easycmd', 'account', '77', 'one-line']
        }
      }
    })

    expect(await recoverConnectorCartBaseline('restaurant', context)).toBe(true)

    expect(portal.discarded).toEqual([['easycmd', 'account', '77', 'no-lines']])
    const record = await context.store.readWorkflow(context.taskId, context.origin)
    expect(record?.cartRecovery?.verifiedAt).toEqual(expect.any(Number))
    expect(connectorWorkflowStep(record!, 'recette-portail').diagnosticCode).toBeUndefined()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('reports an unverified restoration when the probe leaves the cart lines intact but in another container', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-probe-context-'))
  try {
    const context = recoveryContextAt(root)
    await seedRecovery(context)
    const { state, adapter } = recoveryPortal(context)
    state.failResponse = false
    const change = adapter.cart!.change
    adapter.cart!.change = async (...args) => {
      state.draft = 'draft-two'
      return change(...args)
    }
    native.adapter = adapter
    await expect(
      probeConnectorLiveCart(
        'restaurant',
        recoveryManifest,
        context.current,
        undefined,
        undefined,
        createConnectorCartProbeJournal('restaurant', recoveryManifest, context)
      )
    ).rejects.toMatchObject({ proof: { restored: false, recoveryPending: true } })
    expect(state.quantity).toBe(5)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
