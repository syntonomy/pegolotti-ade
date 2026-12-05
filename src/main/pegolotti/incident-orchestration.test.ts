import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { agentSessionConversationView } from '../../shared/agent-session/lifecycle/leases/agent-session-conversation-view'
import {
  agentSessionLeaseFixture,
  agentSessionRecordFixture
} from '../../shared/agent-session/lifecycle/records/agent-session-record.test-fixture'
import type { PegolottiLog } from '../../shared/pegolotti-logs'
import { isOrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import type { OrchestrationSessionWorker } from '../../shared/orchestration-session-workers'
import { createRootDispatch } from '../runtime/orchestration/db/root-dispatch-test-fixture'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readPegolottiConnectorTask, requestPegolottiConnector } from './connector-onboarding'
import {
  openPegolottiIncidentTask,
  provisionPegolottiMaintenanceCoordinator,
  readPegolottiIncidentTask,
  startPegolottiIncidentWorker
} from './incident-orchestration'
import { projectPegolottiOrchestratedWork } from './orchestrated-work'

const hostRef = vi.hoisted((): { current: unknown } => ({ current: null }))
vi.mock('../native-chat/agent-session-wire/host/structured-agent-session-registry', () => ({
  getStructuredAgentSessionHost: () => hostRef.current
}))

const otherSessionId = '8935d889-5152-465c-9b9a-0199df167cb2'
const workerSessionId = 'ffb92bbb-89e1-4302-a313-040b51b277d6'
const workerWorkspaceId = 'repo_1::/maintenance-worker'
const chat = {
  sessionId: 'dffe8466-0379-4352-b22e-9225746c0cb1',
  workspaceId: 'repo_1::/maintenance'
}
const incident: PegolottiLog = {
  id: '43055727-ed15-4141-98e8-cf20ca4c2675',
  code: 'incompatible-response',
  operation: 'catalogue',
  supplierId: 'metro',
  category: 'incident',
  build: '1.4.265',
  firstAt: '2026-11-20T12:00:00.000Z',
  lastAt: '2026-11-20T12:00:00.000Z',
  occurrences: 1,
  runId: null,
  httpStatus: 406,
  retryAt: null
}

describe('Pegolotti incident tasks in native orchestration', () => {
  let db: OrchestrationDb
  let runtime: OrcaRuntimeService

  beforeEach(() => {
    db = new OrchestrationDb(':memory:')
    const records = new Map(
      [chat.sessionId, otherSessionId, workerSessionId].map((sessionId) => {
        const record = agentSessionRecordFixture(agentSessionLeaseFixture({ sessionId }))
        record.location.workspaceId =
          sessionId === workerSessionId ? workerWorkspaceId : chat.workspaceId
        record.provider = 'codex'
        return [sessionId, record]
      })
    )
    hostRef.current = {
      deps: {
        store: {
          getRecord: (sessionId: string) => records.get(sessionId),
          requireWritableRecord: (sessionId: string) => records.get(sessionId),
          getConversation: (sessionId: string) => {
            const record = records.get(sessionId)
            return record ? agentSessionConversationView(record) : null
          },
          listConversations: () => [...records.values()].map(agentSessionConversationView)
        }
      }
    }
    // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: only these native runtime dependencies are used in the in-memory tests.
    runtime = {
      getOrchestrationDb: () => db,
      ensureStructuredAgentSessionHost: async () => {},
      showManagedWorktree: async () => ({ id: chat.workspaceId, head: '' }),
      cancelMessageWaiters: () => {}
    } as unknown as OrcaRuntimeService
  })

  afterEach(() => {
    db.close()
    hostRef.current = null
  })

  it('creates and reads one native task across repeated incident delivery', async () => {
    const coordinator = await provisionPegolottiMaintenanceCoordinator(runtime, chat)
    expect(await provisionPegolottiMaintenanceCoordinator(runtime, chat)).toEqual(coordinator)
    const [first, replay] = await Promise.all([
      openPegolottiIncidentTask(runtime, coordinator, incident),
      openPegolottiIncidentTask(runtime, coordinator, { ...incident, occurrences: 2 })
    ])

    expect(first).toMatchObject({ runId: coordinator.runId, status: 'ready' })
    expect(replay).toEqual(first)
    expect(db.listTasks({ runId: coordinator.runId })).toHaveLength(1)
    db.updateTaskStatus(first.taskId, 'completed')
    expect(readPegolottiIncidentTask(runtime, incident.id)).toEqual({
      ...first,
      status: 'completed'
    })
  })

  it('keeps ordinary supplier events and unbound sessions outside the maintenance Run', async () => {
    const coordinator = await provisionPegolottiMaintenanceCoordinator(runtime, chat)
    await expect(
      openPegolottiIncidentTask(runtime, coordinator, {
        ...incident,
        category: 'warning',
        code: 'product-unavailable'
      })
    ).rejects.toThrow()
    await expect(
      openPegolottiIncidentTask(
        runtime,
        {
          ...coordinator,
          sessionId: otherSessionId
        },
        incident
      )
    ).rejects.toMatchObject({ code: 'consumer_fenced' })
    expect(db.listTasks({ runId: coordinator.runId })).toHaveLength(0)
  })

  it('retains a ready task when its source is absent and resumes the recorded dispatch', async () => {
    const coordinator = await provisionPegolottiMaintenanceCoordinator(runtime, chat)
    await expect(startPegolottiIncidentWorker(runtime, coordinator, incident)).rejects.toThrow()
    const task = readPegolottiIncidentTask(runtime, incident.id)
    expect(task?.status).toBe('ready')
    expect(db.getDispatchContext(task!.taskId)).toBeUndefined()

    const dispatch = createRootDispatch(db, task!.taskId, 'term_maintenance')
    await expect(startPegolottiIncidentWorker(runtime, coordinator, incident)).resolves.toEqual({
      runId: coordinator.runId,
      taskId: task!.taskId,
      status: 'dispatched',
      dispatchId: dispatch.id,
      workerState: null
    })
  })

  it('keeps the same prepared connector request queued for public discovery', async () => {
    const coordinator = await provisionPegolottiMaintenanceCoordinator(runtime, chat)
    const ask = (portal: string) =>
      requestPegolottiConnector(
        runtime,
        coordinator,
        { name: 'Mon fournisseur', portal },
        '1.4.265',
        () => true,
        undefined,
        undefined,
        { waitForPortal: true }
      )

    await expect(ask('https://localhost')).rejects.toThrow()
    const request = await ask('https://portail.exemple.fr/catalogue')
    expect(request).toMatchObject({
      task: { runId: coordinator.runId, status: 'ready' },
      agent: 'waiting'
    })
    await expect(ask('https://portail.exemple.fr/catalogue')).resolves.toEqual(request)
  })

  it('retains the first connector request when a different maintenance run requests the same portal', async () => {
    const previous = await provisionPegolottiMaintenanceCoordinator(runtime, chat)
    const current = await provisionPegolottiMaintenanceCoordinator(runtime, {
      ...chat,
      sessionId: otherSessionId
    })
    const request = { name: 'Du champ à la table', portal: 'https://achat.exemple.fr' }
    const first = await requestPegolottiConnector(
      runtime,
      previous,
      request,
      '1.4.265',
      () => false
    )
    const second = await requestPegolottiConnector(
      runtime,
      current,
      request,
      '1.4.265',
      () => false
    )

    expect('task' in first && first.task.runId).toEqual(previous.runId)
    expect('task' in second && second.task.runId).toEqual(current.runId)
    expect('task' in first && readPegolottiConnectorTask(runtime, first.task.taskId)).toMatchObject(
      {
        runId: previous.runId,
        status: 'ready'
      }
    )
  })

  it('projects current connector and developer dispatches under their owner, with a native task fallback', async () => {
    const coordinator = await provisionPegolottiMaintenanceCoordinator(runtime, chat)
    const request = await requestPegolottiConnector(
      runtime,
      coordinator,
      {
        name: 'Commerce de recette',
        portal: 'https://commerce.example.com'
      },
      '1.4.265',
      () => false
    )
    if (!('task' in request) || !isOrcaSessionId(chat.sessionId)) {
      throw new Error('La demande de recette et son coordinateur doivent exister.')
    }
    const task = await openPegolottiIncidentTask(runtime, coordinator, incident)
    const sessionId = chat.sessionId
    function start(taskId: string, assigneeHandle: string) {
      return db.createDispatchContext({
        taskId,
        assigneeHandle,
        creator: { kind: 'session', orcaSessionId: sessionId },
        maxDepth: 8
      })
    }
    const connector = start(request.task.taskId, 'term_connector')
    const developer = start(task.taskId, 'term_developer')
    const context = {
      runtime,
      coordinator,
      profileId: 'restaurant-demo',
      canReadMaintenance: true,
      logs: { get: (id: string) => (id === incident.id ? incident : null) }
    }
    const reading: OrchestrationSessionWorker = {
      dispatchId: developer.id,
      taskId: task.taskId,
      runId: task.runId,
      title: 'worker',
      agent: 'codex',
      state: 'working',
      activity: 'unknown',
      liveness: 'live',
      host: 'local',
      worktreeId: null,
      paneKey: null,
      chatSessionId: null,
      startedAt: 1,
      settledAt: null
    }
    const connectorReading: OrchestrationSessionWorker = {
      ...reading,
      dispatchId: connector.id,
      taskId: request.task.taskId,
      pendingQuestion: true,
      chatSessionId: workerSessionId,
      worktreeId: workerWorkspaceId
    }
    expect(await projectPegolottiOrchestratedWork(context, connectorReading)).toMatchObject({
      profileId: 'restaurant-demo',
      role: 'connectors',
      state: 'awaiting-answer',
      conversation: { sessionId: workerSessionId, worktreeId: workerWorkspaceId },
      task: {
        kind: 'connector-request',
        card: { name: 'Commerce de recette', task: { ...request.task, status: 'dispatched' } }
      }
    })
    expect(await projectPegolottiOrchestratedWork(context, reading)).toMatchObject({
      role: 'developer',
      state: 'live',
      conversation: null,
      task: { kind: 'incident', log: { id: incident.id, task: { dispatchId: developer.id } } }
    })
    expect(
      await projectPegolottiOrchestratedWork({ ...context, canReadMaintenance: false }, reading)
    ).toBeNull()
    expect(
      await projectPegolottiOrchestratedWork(
        { ...context, coordinator: { ...coordinator, sessionId: otherSessionId } },
        reading
      )
    ).toBeNull()
    expect(
      await projectPegolottiOrchestratedWork(context, { ...reading, dispatchId: connector.id })
    ).toBeNull()
    expect(
      await projectPegolottiOrchestratedWork(context, {
        ...connectorReading,
        worktreeId: chat.workspaceId
      })
    ).toMatchObject({ conversation: null })
    db.failDispatch(developer.id, 'incident simulé')
    const resumed = start(task.taskId, 'term_reprise')
    expect(await projectPegolottiOrchestratedWork(context, reading)).toBeNull()
    expect(
      await projectPegolottiOrchestratedWork(context, {
        ...reading,
        dispatchId: resumed.id,
        liveness: 'unverifiable'
      })
    ).toMatchObject({ state: 'unverified' })
  })
})
