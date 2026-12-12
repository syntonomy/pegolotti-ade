import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { PegolottiConnectorActivationStore } from './connector-activation-store'
import { mutateConnectorWorkflow } from './connector-workflow-authoring'
import { connectorWorkflowStep } from './connector-workflow-plan'
import { createConnectorCartProbeJournal } from './connector-cart-probe-journal'
import { confirmConnectorCartCheckedByOwner } from './connector-cart-owner-check'
import { connectorDeliveryManifestSchema } from './connector-delivery-manifest'
import { recoveryManifest, seedRecovery } from './connector-cart-workflow-recovery.test-fixture'

it('continues the previous dossier of a supplier and keeps its unverified cart lock', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-workflow-inheritance-'))
  try {
    const store = new PegolottiConnectorActivationStore(root)
    const origin = recoveryManifest.origin
    const first = {
      store,
      taskId: 'task_111111111111',
      origin,
      owner: { dispatchId: 'ctx_111111111111', sessionId: 'worker', fence: 1 },
      current: () => true
    }
    const cart = { supplierId: 'connector-0123456789abcdef', lines: [] }
    const product = { id: 'dessert', name: 'Dessert', amountCents: 100 }
    await seedRecovery(first)
    await mutateConnectorWorkflow(first, (record) => {
      record.observedPaths = ['/compte']
      record.cartProbeStarted = false
      record.cartRecovery = {
        id: '00000000-0000-4000-8000-000000000001',
        profileId: 'restaurant',
        taskId: first.taskId,
        manifestDigest: 'a'.repeat(64),
        accountFingerprint: 'b'.repeat(64),
        baseline: { cart, contextKey: null },
        product,
        lastConfirmed: { cart, contextKey: null },
        pending: { beforeQuantity: 0, quantity: 5, restoring: false },
        manualReviewRequired: true
      }
    })
    const next = {
      ...first,
      taskId: 'task_222222222222',
      owner: { dispatchId: 'ctx_222222222222', sessionId: 'worker-2', fence: 1 }
    }
    const journal = createConnectorCartProbeJournal(
      'restaurant',
      connectorDeliveryManifestSchema.parse(recoveryManifest),
      next
    )
    const begin = () => journal.begin('account', cart, product, { cart, contextKey: null })

    await expect(begin()).rejects.toThrow('cart-restoration-unverified')
    const inherited = await mutateConnectorWorkflow(next, () => {})
    expect(inherited.draft?.manifest).toBe(JSON.stringify(recoveryManifest))
    expect(inherited.observedPaths).toEqual(['/compte'])
    expect(inherited.owner.dispatchId).toBe('ctx_222222222222')
    expect(inherited.cartRecovery).toMatchObject({ taskId: 'task_222222222222' })
    expect(connectorWorkflowStep(inherited, 'decouvrir').state).toBe('verified')
    expect(connectorWorkflowStep(inherited, 'recette-portail')).toMatchObject({
      state: 'waiting-user',
      diagnosticCode: 'cart-restoration-unverified'
    })
    await expect(begin()).rejects.toThrow('cart-restoration-unverified')

    expect(
      await confirmConnectorCartCheckedByOwner({
        store,
        taskId: next.taskId,
        origin,
        current: () => true
      })
    ).toBe(true)
    await expect(begin()).resolves.toBeUndefined()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('refuses a live cart probe while another dossier of the same portal holds an unverified journal', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-workflow-origin-lock-'))
  try {
    const store = new PegolottiConnectorActivationStore(root)
    const origin = recoveryManifest.origin
    const repair = {
      store,
      taskId: 'task_333333333333',
      origin,
      owner: { dispatchId: 'ctx_333333333333', sessionId: 'repair', fence: 1 },
      current: () => true
    }
    const update = {
      ...repair,
      taskId: 'task_444444444444',
      owner: { dispatchId: 'ctx_444444444444', sessionId: 'update', fence: 1 }
    }
    const cart = { supplierId: 'connector-0123456789abcdef', lines: [] }
    const product = { id: 'dessert', name: 'Dessert', amountCents: 100 }
    await seedRecovery(repair)
    await seedRecovery(update)
    await mutateConnectorWorkflow(update, (record) => {
      record.cartRecovery = {
        id: '00000000-0000-4000-8000-000000000002',
        profileId: 'restaurant',
        taskId: update.taskId,
        manifestDigest: 'a'.repeat(64),
        accountFingerprint: 'b'.repeat(64),
        baseline: { cart, contextKey: null },
        product,
        lastConfirmed: { cart, contextKey: null },
        pending: { beforeQuantity: 0, quantity: 5, restoring: false }
      }
    })
    const journal = createConnectorCartProbeJournal(
      'restaurant',
      connectorDeliveryManifestSchema.parse(recoveryManifest),
      repair
    )

    await expect(
      journal.begin('account', cart, product, { cart, contextKey: null })
    ).rejects.toThrow('cart-restoration-unverified')
    expect((await store.readWorkflow(repair.taskId, origin))?.cartRecovery).toBeUndefined()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
