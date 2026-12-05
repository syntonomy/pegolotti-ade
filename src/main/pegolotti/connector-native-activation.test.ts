import { once, EventEmitter } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtemp, realpath, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it, vi } from 'vitest'
import {
  createOrcaSessionId,
  formatOrcaSessionAddress
} from '../../shared/agent-session/identity/orca-session-address'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import type * as pdfClient from '../google/google-pdf-text-client'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type * as workerThreadChildProcess from '../worker-thread-child-process/worker-thread-child-process'
import { followPegolottiConnectorActivations } from './connector-candidate-activation'
import {
  PegolottiConnectorActivationStore,
  disposePegolottiConnectorStorage
} from './database-worker/connector-storage-client'
import { runtimeStub } from '../runtime/rpc/methods/agent-launch/agent-launch.test-fixture'

vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))
vi.mock('../google/google-pdf-text-client', async (original) => ({
  ...(await original<typeof pdfClient>()),
  pdfTextViaWorker: (await import('../google/google-pdf-text')).pdfText
}))

it('activates a native JSON delivery after its own successful worker report without a Git checkout', async () => {
  const root = await mkdtemp(join(await realpath(tmpdir()), 'pegolotti-native-delivery-'))
  const db = new OrchestrationDb(':memory:')
  const store = new PegolottiConnectorActivationStore(root)
  const coordinatorId = createOrcaSessionId(() => 'c612c7a6-7393-480b-b951-7ecb94886376')
  const workerId = createOrcaSessionId(() => 'ff6547a4-e984-481e-bd2c-c10eb7a08a6b')
  const run = db.createRun({
    objective: 'Connecteur natif',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: coordinatorId
  })
  const coordinator = {
    sessionId: coordinatorId,
    runId: run.id,
    workspaceId: 'folder:connectors',
    connectorMode: 'native' as const
  }
  const runtime = {
    ...runtimeStub(),
    getOrchestrationDb: () => db,
    showManagedWorktree: async (): Promise<never> => {
      throw new Error('Git is unavailable in this native connector profile.')
    }
  }
  const events = new EventEmitter()
  const activation = followPegolottiConnectorActivations({
    runtime,
    store,
    coordinator: () => coordinator,
    verifyLiveRead: async () => true,
    onReceipt: (receipt) => events.emit('receipt', receipt)
  })
  try {
    const marker = 'Connecteur Pegolotti ADE https://grossiste.example.com'
    const taskId = `task_${createHash('sha256')
      .update(JSON.stringify([run.id, marker, 'portal-adapter-v3']))
      .digest('hex')
      .slice(0, 12)}`
    const task = db.createTask({
      id: taskId,
      runId: run.id,
      spec: 'Connecteur Pegolotti ADE https://grossiste.example.com\nFournisseur demandé Grossiste de recette'
    })
    const { dispatch } = db.createStartingWorkerDispatch({
      taskId: task.id,
      creator: { kind: 'session', orcaSessionId: coordinatorId },
      maxDepth: 8,
      startOptions: { worktree: 'id:folder:connectors', agent: 'codex', setup: 'skip' }
    })
    db.prepareStartingWorkerAuthority({
      dispatchId: dispatch.id,
      handle: formatOrcaSessionAddress(workerId),
      paneKey: null,
      processIncarnation: null,
      worktreeId: 'folder:connectors',
      setupState: 'not_applicable',
      effects: []
    })
    db.markWorkerDispatchReady(dispatch.id)
    const blob = JSON.stringify({
      version: 1,
      name: 'Grossiste de recette',
      origin: 'https://grossiste.example.com',
      loginPath: '/compte',
      routes: {
        account: '/api/me',
        catalogue: '/api/catalogue',
        orders: '/api/orders',
        invoices: '/api/invoices',
        invoicePdf: '/api/invoice/pdf',
        cart: '/api/cart',
        cartMutation: '/api/cart/lines'
      },
      orderSource: 'portal',
      portalPreview: { kind: 'unsupported', reason: 'Portail fictif sans aperçu.' },
      checkout: { state: 'unavailable', reason: 'Aucun paiement sur le portail fictif.' }
    })
    const identity = { taskId: task.id, dispatchId: dispatch.id, sessionId: workerId, blob }
    await store.stageNativeCandidate(identity)
    expect(await store.activeDelivery('connector-97850c1158aeaedb')).toBeNull()
    await expect(store.stageNativeCandidate({ ...identity, blob: '{}' })).rejects.toThrow()
    const accepted = once(events, 'receipt', { signal: AbortSignal.timeout(45_000) })
    db.settleWorkerReport({
      taskId: task.id,
      dispatchId: dispatch.id,
      outcome: 'succeeded',
      result: 'Manifeste livré.'
    })
    const receipt: PegolottiConnectorReceipt = (await accepted)[0]
    expect(receipt).toMatchObject({
      status: 'activated',
      supplierId: 'connector-97850c1158aeaedb',
      recipeProof: { source: 'fixture', orders: 'portal' }
    })
    expect(await store.activeDelivery('connector-97850c1158aeaedb')).toMatchObject({
      dispatchId: dispatch.id,
      manifest: { name: 'Grossiste de recette', origin: 'https://grossiste.example.com' },
      commit: expect.stringMatching(/^sha256:[a-f0-9]{64}$/)
    })
  } finally {
    activation.stop()
    disposePegolottiConnectorStorage(root)
    db.close()
    await rm(root, { recursive: true, force: true })
  }
})
