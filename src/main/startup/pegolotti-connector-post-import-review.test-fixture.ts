import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import { pegolottiDeclarativeSupplierManifestSchema } from '../../shared/pegolotti-connector-manifest'
import { OrcaRuntimeService } from '../runtime/orca-runtime'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { getOrchestrationMutationExecutor } from '../runtime/rpc/orchestration/mutations/orchestration-mutation-executor'
import {
  connectorTaskId,
  checkoutConnectorProtocol
} from '../pegolotti/connector-request-selection'
import type { reviewConnectorPostImport } from './pegolotti-connector-post-import-review'

type Ports = Parameters<typeof reviewConnectorPostImport>[0]

export async function postImportReviewFixture() {
  const directory = await mkdtemp(join(tmpdir(), 'pegolotti-post-import-'))
  const path = join(directory, 'orchestration.sqlite3')
  let db = new OrchestrationDb(path)
  let runtime = new OrcaRuntimeService()
  runtime.setOrchestrationDb(db)
  const coordinatorId = createOrcaSessionId(() => 'e7e51caf-e6a1-4ca7-a423-07d34ef4866d')
  const workerId = createOrcaSessionId(() => 'c0c6b88f-ab92-4842-afc0-812c7806719a')
  const run = db.createRun({
    objective: 'Connecteurs',
    coordinatorHandle: null,
    coordinatorPaneKey: null,
    coordinatorOrcaSessionId: coordinatorId
  })
  const origin = 'https://supplier.example.com'
  const marker = `Connecteur Pegolotti ADE ${origin}`
  const task = db.createTask({
    id: connectorTaskId(marker, run.id, checkoutConnectorProtocol),
    runId: run.id,
    spec: `${marker}\nFournisseur demandé Grossiste`
  })
  const coordinator = {
    sessionId: coordinatorId,
    runId: run.id,
    workspaceId: 'folder:connectors',
    connectorMode: 'native' as const
  }
  const prepare = (id: string) => {
    db.prepareStartingWorkerAuthority({
      dispatchId: id,
      handle: 'structworker_fixture',
      paneKey: 'tab_worker:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      processIncarnation: `structured:${workerId}`,
      worktreeId: coordinator.workspaceId,
      terminalOwnership: 'created',
      effects: [],
      setupState: 'not_configured'
    })
    db.markWorkerDispatchReady(id)
  }
  const started = db.createStartingWorkerDispatch({
    taskId: task.id,
    creator: { kind: 'session', orcaSessionId: coordinatorId },
    maxDepth: 8,
    startOptions: { agent: 'codex' }
  })
  prepare(started.dispatch.id)
  db.settleWorkerReport({
    taskId: task.id,
    dispatchId: started.dispatch.id,
    outcome: 'succeeded',
    result: 'Livraison terminée.'
  })
  const resource = db.getWorkerTerminalResourceByOwner(started.dispatch.id)!
  db.settleDeadWorkerTerminalRelease({
    requestingDispatchId: started.dispatch.id,
    resourceId: resource.id,
    processIncarnation: resource.process_incarnation!
  })
  const at = new Date().toISOString()
  let active: Awaited<ReturnType<Ports['readActive']>> = {
    id: 'connector-0123456789abcdef',
    dispatchId: started.dispatch.id,
    commit: `sha256:${'a'.repeat(64)}`,
    verifiedAccountKey: 'fixture-account',
    manifest: pegolottiDeclarativeSupplierManifestSchema.parse({
      version: 1,
      name: 'Grossiste',
      origin,
      loginPath: '/login',
      routes: {
        account: '/account',
        catalogue: '/catalogue',
        orders: '/orders',
        cart: '/cart',
        cartMutation: '/cart'
      },
      orderSource: 'portal',
      invoiceImport: { mode: 'manual', reason: 'Pas de PDF sur ce portail fictif.' }
    })
  }
  const snapshot: Awaited<ReturnType<Ports['readImport']>> = {
    accountMatches: true,
    catalogue: {
      supplierId: 'connector-0123456789abcdef',
      status: 'running',
      runId: '78ad1405-841e-495a-a280-238d88c56330',
      count: 2,
      batches: 3,
      inspectedCount: 2,
      expectedCount: 2,
      error: null,
      updatedAt: at,
      importAvailable: true,
      cartAvailable: true,
      canChangeVariant: false,
      promotionCoverage: 'partial',
      promotionCheck: null
    },
    supplier: {
      id: 'connector-0123456789abcdef',
      name: 'Grossiste',
      description: '',
      status: 'done',
      lastSyncedAt: at,
      nextRunAt: null,
      monitoring: true,
      error: null
    },
    products: [
      {
        supplierId: 'connector-0123456789abcdef',
        id: 'milk',
        reference: 'L1',
        name: 'Lait',
        observedAt: at,
        format: '1L',
        packaging: '6 briques x 1L',
        amountCents: 599,
        taxBasis: 'HT'
      }
    ]
  }
  let afterRead: (() => void) | undefined
  const ports: Ports = {
    runtime,
    profileId: 'restaurant',
    supplierId: 'connector-0123456789abcdef',
    coordinators: [coordinator],
    current: () => true,
    readActive: async () => active && structuredClone(active),
    readImport: async () => {
      const value = structuredClone(snapshot)
      afterRead?.()
      afterRead = undefined
      return value
    },
    send: async (owner, dispatchId, requestId, instructions, assertCurrent) => {
      assertCurrent()
      await getOrchestrationMutationExecutor(runtime).run(
        {
          id: requestId,
          authToken: '',
          method: 'orchestration.send',
          orchestrationRequestId: requestId,
          params: {
            from: owner.sessionId,
            to: `dispatch:${dispatchId}`,
            type: 'status',
            body: instructions
          }
        },
        { from: owner.sessionId, to: `dispatch:${dispatchId}`, type: 'status', body: instructions },
        (mutation) => {
          if (mutation?.replayedReceipt) {
            return mutation.replayedReceipt
          }
          assertCurrent()
          const follow = db.createTask({ runId: owner.runId, spec: instructions })
          const next = db.createStartingWorkerDispatch({
            taskId: follow.id,
            creator: { kind: 'session', orcaSessionId: coordinatorId },
            maxDepth: 8,
            followUpOf: dispatchId,
            startOptions: { agent: 'codex' }
          })
          prepare(next.dispatch.id)
          return { taskId: follow.id, dispatchId: next.dispatch.id, state: 'ready' }
        }
      )
    }
  }
  return {
    ports,
    coordinator,
    snapshot,
    source: started.dispatch,
    resource,
    get db() {
      return db
    },
    replaceSource() {
      if (active) {
        active = { ...active, commit: `sha256:${'b'.repeat(64)}` }
      }
    },
    afterRead(action: () => void) {
      afterRead = action
    },
    async restart() {
      db.close()
      db = new OrchestrationDb(path)
      runtime = new OrcaRuntimeService()
      runtime.setOrchestrationDb(db)
      ports.runtime = runtime
    },
    async dispose() {
      db.close()
      await rm(directory, { recursive: true, force: true })
    }
  }
}
