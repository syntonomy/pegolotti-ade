import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  recordConnectorWorkflowObservation,
  recordConnectorWorkflowSource,
  saveConnectorWorkflowDraft
} from './connector-workflow-authoring'
import {
  readConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from './connector-workflow-store'

it('binds only authenticated native sources to the exact draft catalogue route in either arrival order', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-workflow-source-'))
  const origin = 'https://supplier.example.com'
  const manifest = {
    version: 1,
    name: 'Fixture supplier',
    origin,
    loginPath: '/login',
    routes: {
      account: '/account',
      catalogue: '/catalogue',
      orders: '/orders',
      cart: '/cart',
      cartMutation: '/cart'
    },
    invoiceImport: { mode: 'manual', reason: 'No invoice area in this fixture.' },
    orderSource: 'portal'
  }
  const store = {
    readWorkflow: (taskId: string, value: string) =>
      readConnectorWorkflowRecord(root, taskId, value),
    saveWorkflow: (record: Parameters<typeof saveConnectorWorkflowRecord>[1], revision: number) =>
      saveConnectorWorkflowRecord(root, record, revision)
  }
  const context = {
    store,
    origin,
    taskId: 'task_111111111111',
    owner: { dispatchId: 'ctx_111111111111', sessionId: 'worker-one', fence: 1 },
    current: () => true
  }
  try {
    await recordConnectorWorkflowObservation({ ...context, role: 'account', state: 'verified' })
    await saveConnectorWorkflowDraft({ ...context, blob: JSON.stringify(manifest) })
    expect(
      store.readWorkflow(context.taskId, origin)?.steps.find(({ phase }) => phase === 'construire')
        ?.state
    ).toBe('locked')
    await expect(
      recordConnectorWorkflowSource({
        ...context,
        sourceUrl: `${origin}/catalogue`,
        authenticated: false
      })
    ).rejects.toThrow('connector-workflow-source-unverified')
    await expect(
      recordConnectorWorkflowSource({
        ...context,
        sourceUrl: 'https://other.example.com/catalogue',
        authenticated: true
      })
    ).rejects.toThrow('connector-workflow-source-unverified')
    await recordConnectorWorkflowSource({
      ...context,
      sourceUrl: `${origin}/orders?private=not-retained`,
      authenticated: true
    })
    expect(
      store.readWorkflow(context.taskId, origin)?.steps.find(({ phase }) => phase === 'decouvrir')
        ?.state
    ).toBe('ready')
    expect(store.readWorkflow(context.taskId, origin)?.observedPaths).toEqual(['/orders'])
    await recordConnectorWorkflowSource({
      ...context,
      sourceUrl: `${origin}/catalogue?page=1`,
      authenticated: true
    })
    const observed = store.readWorkflow(context.taskId, origin)
    expect(
      observed?.roles
        .find(({ role }) => role === 'catalogue')
        ?.steps.find(({ phase }) => phase === 'decouvrir')
    ).toMatchObject({ state: 'verified', proofKind: 'native-observation' })
    expect(observed?.steps.find(({ phase }) => phase === 'decouvrir')?.state).toBe('ready')
    expect(
      observed?.roles
        .find(({ role }) => role === 'cart')
        ?.steps.find(({ phase }) => phase === 'construire')
    ).toMatchObject({ state: 'locked', blockedBy: ['decouvrir'] })
    await recordConnectorWorkflowSource({
      ...context,
      sourceUrl: `${origin}/cart?action=show`,
      authenticated: true
    })
    const complete = store.readWorkflow(context.taskId, origin)
    expect(complete?.steps.find(({ phase }) => phase === 'recette-fictive')?.state).toBe('ready')
    expect(
      complete?.roles
        .find(({ role }) => role === 'orderConditions')
        ?.steps.find(({ phase }) => phase === 'decouvrir')
    ).toMatchObject({ state: 'verified', proofKind: 'native-observation' })
    expect(observed?.steps.find(({ phase }) => phase === 'recette-portail')?.state).toBe('locked')
    const revised = { ...manifest, routes: { ...manifest.routes, catalogue: '/products' } }
    await saveConnectorWorkflowDraft({ ...context, blob: JSON.stringify(revised) })
    expect(
      store.readWorkflow(context.taskId, origin)?.steps.find(({ phase }) => phase === 'construire')
        ?.state
    ).toBe('locked')
    await recordConnectorWorkflowSource({
      ...context,
      sourceUrl: `${origin}/products`,
      authenticated: true
    })
    expect(
      store.readWorkflow(context.taskId, origin)?.steps.find(({ phase }) => phase === 'decouvrir')
        ?.state
    ).toBe('verified')
    const prior = { ...context, taskId: 'task_222222222222' }
    await recordConnectorWorkflowSource({
      ...prior,
      sourceUrl: `${origin}/catalogue`,
      authenticated: true
    })
    await recordConnectorWorkflowSource({
      ...prior,
      sourceUrl: `${origin}/orders`,
      authenticated: true
    })
    await recordConnectorWorkflowSource({
      ...prior,
      sourceUrl: `${origin}/cart`,
      authenticated: true
    })
    expect(
      store
        .readWorkflow(prior.taskId, origin)
        ?.roles.find(({ role }) => role === 'account')
        ?.steps.find(({ phase }) => phase === 'decouvrir')
    ).toMatchObject({ state: 'verified', proofKind: 'native-observation' })
    await saveConnectorWorkflowDraft({ ...prior, blob: JSON.stringify(manifest) })
    expect(
      store.readWorkflow(prior.taskId, origin)?.steps.find(({ phase }) => phase === 'decouvrir')
        ?.state
    ).toBe('verified')
    expect(store.readWorkflow(prior.taskId, origin)?.fixture).toBeUndefined()
    expect(store.readWorkflow(prior.taskId, origin)?.portal).toBeUndefined()
  } finally {
    rmSync(root, { force: true, recursive: true })
  }
})
