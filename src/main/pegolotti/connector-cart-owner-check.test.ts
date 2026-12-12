import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { mutateConnectorWorkflow } from './connector-workflow-authoring'
import { connectorWorkflowStep } from './connector-workflow-plan'
import { confirmConnectorCartCheckedByOwner } from './connector-cart-owner-check'
import { connectorRecoveryDecision } from './connector-workflow-recovery-policy'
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
