import { expect, it } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { PegolottiConnectorActivationStore } from './connector-activation-store'
import { pegolottiConnectorCancellationSpec } from './connector-request-cancellation'
import {
  nextConnectorRequestTask,
  connectorTaskId,
  checkoutConnectorProtocol,
  type ConnectorRequestRevisions
} from './connector-request-selection'

it('opens a new attempt when the user corrects the entry URL of a failed portal', async () => {
  const taskId = 'task_e30a42047d91'
  const db = {
    getTask: (id: string) =>
      id === taskId
        ? {
            status: 'failed',
            spec: 'Adresse de départ du portail https://supplier.example/'
          }
        : undefined,
    getDispatchContext: (id: string) =>
      id === taskId ? { id: 'dispatch_1', status: 'failed' } : undefined,
    getWorkerDispatch: () => ({ state: 'failed' })
  }
  const runtime = { getOrchestrationDb: () => db } as unknown as Parameters<
    typeof nextConnectorRequestTask
  >[0]
  const store: ConnectorRequestRevisions = {
    revisionForOrigin: () => 0,
    read: () => null,
    activeDelivery: () => null
  }

  expect(
    await nextConnectorRequestTask(
      runtime,
      'https://supplier.example',
      'run_demo',
      'https://supplier.example/account',
      store
    )
  ).toEqual({ id: 'task_b2eee59031ff', revision: 1 })
  expect(
    await nextConnectorRequestTask(
      runtime,
      'https://supplier.example',
      'run_demo',
      'https://supplier.example/',
      store
    )
  ).toEqual({ id: taskId, revision: 0 })
})

it('resumes the active integrated reader but creates a new revision after archival or replacement', async () => {
  const db = {
    getTask: (id: string) => {
      if (id === 'task_e30a42047d91') {
        return { status: 'blocked', spec: pegolottiConnectorCancellationSpec('', true) }
      }
      return id === 'task_b2eee59031ff' ? { status: 'completed', spec: '' } : undefined
    },
    getDispatchContext: (id: string) =>
      id === 'task_b2eee59031ff' ? { id: 'ctx_111111111111', status: 'completed' } : undefined
  }
  const runtime = { getOrchestrationDb: () => db } as unknown as Parameters<
    typeof nextConnectorRequestTask
  >[0]
  let archived = false
  let owner: string | null = 'bundled:task_b2eee59031ff'
  const store: ConnectorRequestRevisions = {
    revisionForOrigin: () => (archived ? 1 : 0),
    read: (id) =>
      id === 'bundled:task_b2eee59031ff'
        ? {
            status: 'activated',
            supplierId: 'connector-1111111111111111',
            commit: 'a'.repeat(64),
            portalProof: {
              source: 'portal',
              protocol: 'easycmd',
              session: 'verified',
              catalogue: 'sample-verified',
              orderEntry: 'direct'
            }
          }
        : null,
    activeDelivery: () =>
      owner
        ? {
            id: 'connector-1111111111111111',
            dispatchId: owner,
            commit: 'a'.repeat(64),
            manifest: {
              version: 4,
              protocol: 'easycmd',
              name: 'Fournisseur',
              origin: 'https://supplier.example'
            }
          }
        : null
  }
  const select = () =>
    nextConnectorRequestTask(
      runtime,
      'https://supplier.example',
      'run_demo',
      'https://supplier.example/',
      store
    )

  expect(await select()).toEqual({ id: 'task_b2eee59031ff', revision: 1 })
  archived = true
  owner = null
  expect(await select()).toEqual({ id: 'task_81395b118fd5', revision: 2 })
  owner = 'ctx_222222222222'
  expect(await select()).toEqual({ id: 'task_81395b118fd5', revision: 2 })
})

it('creates revision two after a cancelled first task and an activated then archived second task', async () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-request-archive-'))
  const db = new OrchestrationDb(':memory:')
  try {
    const coordinator = createOrcaSessionId(() => 'c612c7a6-7393-480b-b951-7ecb94886376')
    const run = db.createRun({
      objective: 'Connecteurs',
      coordinatorHandle: null,
      coordinatorPaneKey: null,
      coordinatorOrcaSessionId: coordinator
    })
    const origin = 'https://dessert.example.com'
    const marker = `Connecteur Pegolotti ADE ${origin}`
    const cancelled = db.createTask({
      id: connectorTaskId(marker, run.id, checkoutConnectorProtocol),
      runId: run.id,
      spec: pegolottiConnectorCancellationSpec(`${marker}\nFournisseur demandé Desserts`, true)
    })
    db.updateTaskStatus(cancelled.id, 'blocked')
    const task = db.createTask({
      id: connectorTaskId(marker, run.id, checkoutConnectorProtocol, 1),
      runId: run.id,
      spec: `${marker}\nFournisseur demandé Desserts\nRévision du connecteur 1`
    })
    const dispatch = db.createDispatchContext({
      taskId: task.id,
      assigneeHandle: 'worker',
      creator: { kind: 'session', orcaSessionId: coordinator },
      maxDepth: 8
    })
    db.updateTaskStatus(task.id, 'completed')
    const store = new PegolottiConnectorActivationStore(root)
    const activated = store.complete(
      { taskId: task.id, dispatchId: dispatch.id, commit: `sha256:${'a'.repeat(64)}` },
      {
        version: 1,
        name: 'Desserts',
        origin,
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
      }
    )
    if (activated.status !== 'activated') {
      throw new Error('Fixture connector was not activated')
    }
    const runtime = { getOrchestrationDb: () => db }
    expect(await nextConnectorRequestTask(runtime, origin, run.id, `${origin}/`, store)).toEqual({
      id: task.id,
      revision: 1
    })
    const update = await nextConnectorRequestTask(
      runtime,
      origin,
      run.id,
      `${origin}/`,
      store,
      true
    )
    expect(update.revision).toBe(2)
    expect(update.id).not.toBe(task.id)
    expect(
      store.archiveOrigin(origin, {
        dispatchId: dispatch.id,
        commit: activated.commit!,
        revision: 0
      })
    ).toBe(true)
    expect(store.read(dispatch.id)?.status).toBe('activated')
    const next = await nextConnectorRequestTask(runtime, origin, run.id, `${origin}/`, store)
    expect(next.revision).toBe(2)
    expect(next.id).not.toBe(task.id)
    expect(next.id).not.toBe(cancelled.id)
  } finally {
    db.close()
    rmSync(root, { recursive: true, force: true })
  }
})
