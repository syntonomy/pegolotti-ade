import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { mutateConnectorWorkflow } from './connector-workflow-authoring'
import { connectorWorkflowStep } from './connector-workflow-plan'
import { confirmConnectorCartCheckedByOwner } from './connector-cart-owner-check'
import { connectorRecoveryDecision } from './connector-workflow-recovery-policy'
import { hasOpenConnectorCartRecovery } from './connector-workflow-store'
import { recoveryContextAt, seedRecovery } from './connector-cart-workflow-recovery.test-fixture'

it('resumes a cart-restoration-unverified workflow without a journal once the owner checked the cart', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-cart-owner-check-'))
  try {
    const context = recoveryContextAt(root)
    await seedRecovery(context)
    await mutateConnectorWorkflow(context, (record) => {
      record.cartProbeStarted = false
      Object.assign(connectorWorkflowStep(record, 'recette-portail'), {
        state: 'waiting-user',
        blockedBy: [],
        diagnosticCode: 'cart-restoration-unverified'
      })
      record.recovery = {
        attempts: 0,
        limit: 8,
        signature: 'interrupted-probe',
        nextAt: 1_000,
        state: 'waiting-user',
        code: 'cart-restoration-unverified'
      }
    })
    const locked = (await context.store.readWorkflow(context.taskId, context.origin))!
    expect(locked.cartRecovery).toBeUndefined()
    expect(connectorRecoveryDecision(locked, { key: 'worker', state: 'idle' }, 5_000)).toBe(
      'waiting-user'
    )

    expect(
      await confirmConnectorCartCheckedByOwner({
        store: context.store,
        taskId: context.taskId,
        origin: context.origin,
        current: () => true,
        now: () => 5_000
      })
    ).toBe(true)

    const rebound = { ...context, owner: { ...context.owner, dispatchId: 'ctx_222222222222' } }
    const resumed = await mutateConnectorWorkflow(rebound, () => {})
    expect(resumed.cartOwnerCheckedAt).toBe(5_000)
    expect(resumed.recovery).toMatchObject({ state: 'scheduled', nextAt: 5_000 })
    expect(resumed.recovery?.code).toBeUndefined()
    expect(connectorWorkflowStep(resumed, 'recette-portail').diagnosticCode).toBeUndefined()
    expect(connectorRecoveryDecision(resumed, { key: 'worker', state: 'idle' }, 5_000)).toBe(
      'resume'
    )
    expect(
      await confirmConnectorCartCheckedByOwner({
        store: context.store,
        taskId: context.taskId,
        origin: context.origin,
        current: () => true
      })
    ).toBe(false)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('keeps native recovery in charge of an open cart journal until it needs the owner', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-cart-owner-check-'))
  try {
    const context = recoveryContextAt(root)
    await seedRecovery(context)
    const cart = { supplierId: 'connector-0123456789abcdef', lines: [] }
    const line = { id: 'perrier', productId: 'perrier', name: 'Perrier', quantity: 1 }
    await mutateConnectorWorkflow(context, (record) => {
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
        manifestDigest: 'a'.repeat(64),
        accountFingerprint: 'b'.repeat(64),
        baseline: { cart, contextKey: null },
        product: { id: 'perrier', name: 'Perrier', amountCents: 1104 },
        lastConfirmed: { cart: { ...cart, lines: [line] }, contextKey: null },
        pending: { beforeQuantity: 1, quantity: 0, restoring: true }
      }
    })
    const confirm = () =>
      confirmConnectorCartCheckedByOwner({
        store: context.store,
        taskId: context.taskId,
        origin: context.origin,
        current: () => true,
        now: () => 5_000
      })

    expect(await confirm()).toBe(false)
    const kept = (await context.store.readWorkflow(context.taskId, context.origin))!
    expect(kept.cartRecovery?.pending).toEqual({ beforeQuantity: 1, quantity: 0, restoring: true })
    expect(kept.cartRecovery?.verifiedAt).toBeUndefined()

    await mutateConnectorWorkflow(context, (record) => {
      record.cartRecovery!.manualReviewRequired = true
    })
    expect(await confirm()).toBe(true)
    const settled = (await context.store.readWorkflow(context.taskId, context.origin))!
    expect(settled.cartRecovery?.verifiedAt).toBe(5_000)
    expect(settled.cartOwnerCheckedAt).toBe(5_000)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})

it('releases the cart lock older requests of the same portal hold, except under native recovery', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-cart-owner-check-'))
  try {
    const older = recoveryContextAt(root)
    const newer = { ...older, taskId: 'task_222222222222' }
    const restoring = { ...older, taskId: 'task_333333333333' }
    const cart = { supplierId: 'connector-0123456789abcdef', lines: [] }
    for (const [context, id, manualReviewRequired] of [
      [older, '00000000-0000-4000-8000-000000000001', true],
      [newer, '00000000-0000-4000-8000-000000000002', true],
      [restoring, '00000000-0000-4000-8000-000000000003', false]
    ] as const) {
      await seedRecovery(context)
      await mutateConnectorWorkflow(context, (record) => {
        record.cartProbeStarted = false
        Object.assign(connectorWorkflowStep(record, 'recette-portail'), {
          state: 'waiting-user',
          blockedBy: [],
          diagnosticCode: 'cart-restoration-unverified'
        })
        record.cartRecovery = {
          id,
          profileId: 'restaurant',
          taskId: context.taskId,
          manifestDigest: 'a'.repeat(64),
          accountFingerprint: 'b'.repeat(64),
          baseline: { cart, contextKey: null },
          product: { id: 'perrier', name: 'Perrier', amountCents: 1104 },
          lastConfirmed: { cart, contextKey: null },
          ...(manualReviewRequired && { manualReviewRequired })
        }
      })
    }

    expect(
      await confirmConnectorCartCheckedByOwner({
        store: newer.store,
        taskId: newer.taskId,
        origin: newer.origin,
        current: () => true,
        now: () => 5_000
      })
    ).toBe(true)

    const released = (await older.store.readWorkflow(older.taskId, older.origin))!
    expect(released.cartRecovery?.verifiedAt).toBe(5_000)
    expect(connectorWorkflowStep(released, 'recette-portail').diagnosticCode).toBeUndefined()
    const kept = (await restoring.store.readWorkflow(restoring.taskId, restoring.origin))!
    expect(kept.cartRecovery?.verifiedAt).toBeUndefined()
    expect(hasOpenConnectorCartRecovery(root, older.origin)).toBe(true)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
