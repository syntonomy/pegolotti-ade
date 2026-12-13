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
import type { ConnectorLiveReadVerification } from './connector-candidate-recipe'
import { createConnectorLiveReadProgress } from './connector-recipe-diagnostic'
import { ConnectorLiveReadBudgetExceeded } from './connector-live-read-budget'
import {
  ConnectorObservedManifestOmissions,
  connectorObservedCapabilityIssues
} from './connector-observed-capabilities'

vi.mock('../worker-thread-child-process/worker-thread-child-process', async (original) => ({
  ...(await original<typeof workerThreadChildProcess>()),
  canSpawnOnWorkerThread: () => false
}))
vi.mock('../google/google-pdf-text-client', async (original) => ({
  ...(await original<typeof pdfClient>()),
  pdfTextViaWorker: (await import('../google/google-pdf-text')).pdfText
}))

async function nativeDelivery(
  verifyLiveRead: ConnectorLiveReadVerification,
  check: (scenario: {
    receipt: PegolottiConnectorReceipt
    store: PegolottiConnectorActivationStore
    taskId: string
    dispatchId: string
    root: string
  }) => Promise<void>
) {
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
    verifyLiveRead,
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
    await expect(store.stageNativeCandidate({ ...identity, blob: '{}' })).rejects.toThrow(
      'Une autre livraison existe pour cette tentative de connecteur.'
    )
    const accepted = once(events, 'receipt', { signal: AbortSignal.timeout(45_000) })
    db.settleWorkerReport({
      taskId: task.id,
      dispatchId: dispatch.id,
      outcome: 'succeeded',
      result: 'Manifeste livré.'
    })
    const receipt: PegolottiConnectorReceipt = (await accepted)[0]
    await check({ receipt, store, taskId, dispatchId: dispatch.id, root })
  } finally {
    activation.stop()
    disposePegolottiConnectorStorage(root)
    db.close()
    await rm(root, { recursive: true, force: true })
  }
}

it('activates a native JSON delivery after its own successful worker report without a Git checkout', async () => {
  await nativeDelivery(
    async () => true,
    async ({ receipt, store, dispatchId }) => {
      expect(receipt).toMatchObject({
        status: 'activated',
        supplierId: 'connector-97850c1158aeaedb',
        recipeProof: { source: 'fixture', orders: 'portal' }
      })
      expect(await store.activeDelivery('connector-97850c1158aeaedb')).toMatchObject({
        dispatchId,
        manifest: { name: 'Grossiste de recette', origin: 'https://grossiste.example.com' },
        commit: expect.stringMatching(/^sha256:[a-f0-9]{64}$/)
      })
    }
  )
})

it('retains the native activation failure and safe last request across a registry reload', async () => {
  await nativeDelivery(
    async () => {
      const progress = createConnectorLiveReadProgress('https://grossiste.example.com')
      return progress.read('catalogue', async () => {
        progress.request('/api/catalogue?page=private-value', 'http')
        throw new ConnectorLiveReadBudgetExceeded()
      })
    },
    async ({ receipt, store, dispatchId, root }) => {
      expect(receipt).toMatchObject({
        status: 'rejected',
        reason: 'recipe-failed',
        diagnostic: {
          stage: 'catalogue',
          code: 'live-read-budget-exceeded',
          lastRequest: { route: '/api/catalogue', queryKeys: ['page'] },
          substep: 'http-read'
        }
      })
      const reread = await new PegolottiConnectorActivationStore(root).read(dispatchId)
      expect(reread).toMatchObject({
        status: 'rejected',
        reason: 'recipe-failed',
        diagnostic: { stage: 'catalogue', code: 'live-read-budget-exceeded' }
      })
      expect(JSON.stringify(reread)).not.toContain('private-value')
      expect(await store.activeDelivery('connector-97850c1158aeaedb')).toBeNull()
    }
  )
})

it('retains which observed capability the activated candidate failed to cover', async () => {
  await nativeDelivery(
    async (_task, candidate) => {
      throw new ConnectorObservedManifestOmissions(
        connectorObservedCapabilityIssues(candidate, [
          { capability: 'quantityStep', state: 'verified', source: '/catalogue' }
        ])
      )
    },
    async ({ receipt }) => {
      expect(receipt).toMatchObject({
        status: 'rejected',
        reason: 'recipe-failed',
        diagnostic: {
          code: 'observed-capability-omitted',
          stage: 'portal',
          issues: [{ code: 'observed-capability-omitted', path: ['quantityStep'] }]
        }
      })
    }
  )
})
