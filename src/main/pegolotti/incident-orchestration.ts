import { createHash, randomUUID } from 'node:crypto'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import {
  PEGOLOTTI_LOG_CATEGORIES,
  PEGOLOTTI_LOG_OPERATIONS,
  type PegolottiLog
} from '../../shared/pegolotti-logs'
import { isPegolottiLiveSupplierId } from '../../shared/pegolotti'
import { PEGOLOTTI_CONNECTOR_CHECKLIST } from '../../shared/pegolotti-connector-checklist'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../shared/orchestration/orchestration-runtime-capabilities'
import { TaskCreateParams } from '../../shared/rpc-contract/orchestration/orchestration-params'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { OrchestrationSessionCaller } from '../runtime/orchestration/addressing/orchestration-caller-identity'
import { resolveOrcaSessionParty } from '../runtime/orchestration/addressing/orchestration-party'
import { runLifecycleWriteTransaction } from '../runtime/orchestration/db/lifecycle-write-transaction-runner'
import type { TaskRow, WorkerDispatchRow } from '../runtime/orchestration/db/orchestration-records'
import { taskCreateAccess } from '../runtime/rpc/methods/orchestration/access/run-access-rules'
import { createOrchestrationTask } from '../runtime/rpc/methods/orchestration/messaging/create-orchestration-task'
import { createBoundRun } from '../runtime/rpc/methods/orchestration/runs/runs'
import { readActingSessionRecord } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'
import { readPegolottiMaintenanceSourceCommit } from './maintenance-source-commit'

type MaintenanceChat = {
  sessionId: string
  workspaceId: string
  connectorSource?: { repoId: string; baseCommit: string }
}

export type PegolottiMaintenanceCoordinator = MaintenanceChat & { runId: string }
export type PegolottiIncidentTaskReference = {
  runId: string
  taskId: string
  status: TaskRow['status']
}
export type PegolottiIncidentWorkerReference = PegolottiIncidentTaskReference & {
  dispatchId: string
  workerState: WorkerDispatchRow['state'] | null
}

const objective = (chat: MaintenanceChat) =>
  chat.connectorSource ? 'Création des connecteurs Pegolotti' : 'Maintenance de Pegolotti ADE'
const incidentIdPattern = /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/
const incidentTitlePrefix = 'Incident Pegolotti ADE '

export async function requireMaintenanceChat(
  runtime: OrcaRuntimeService,
  chat: MaintenanceChat
): Promise<OrchestrationSessionCaller> {
  const { sessionId, record } = await readActingSessionRecord(
    runtime,
    chat.sessionId,
    'orchestration.taskCreate'
  )
  if (
    record.provider !== 'codex' ||
    record.location.workspaceId !== chat.workspaceId ||
    record.location.workspaceKind !== 'git-worktree'
  ) {
    throw new Error('Choisis une conversation Codex locale dans l’espace Git de maintenance.')
  }
  const caller = resolveOrcaSessionParty(sessionId, runtime.getOrchestrationDb())
  if (caller.terminalHandle !== null) {
    throw new Error('Choisis une conversation de coordination pour la maintenance.')
  }
  return { ...caller, sessionId, workspaceId: chat.workspaceId }
}

export async function provisionPegolottiMaintenanceCoordinator<T extends MaintenanceChat>(
  runtime: OrcaRuntimeService,
  chat: T,
  assertCurrent = () => {}
): Promise<T & { runId: string }> {
  const worktree = await runtime.showManagedWorktree(
    `id:${chat.workspaceId}`,
    LOCAL_EXECUTION_HOST_ID
  )
  if (worktree.id !== chat.workspaceId || worktree.isArchived) {
    throw new Error('L’espace Git de maintenance est introuvable.')
  }
  const caller = await requireMaintenanceChat(runtime, chat)
  assertCurrent()
  const db = runtime.getOrchestrationDb()
  const current = db.getCurrentRunForCoordinator(caller)
  if (current && current.objective !== objective(chat)) {
    throw new Error('Choisis une conversation dédiée à la maintenance de Pegolotti.')
  }
  const run = current ?? createBoundRun(runtime, caller, caller.address, objective(chat))
  return { ...chat, runId: run.id }
}

function incidentTitle(id: string): string {
  return `${incidentTitlePrefix}${id}`
}

function incidentTaskId(id: string): string {
  return `task_${createHash('sha256').update(incidentTitle(id)).digest('hex').slice(0, 12)}`
}

export function pegolottiIncidentIdForTask(task: Pick<TaskRow, 'id' | 'spec'>): string | null {
  const end = task.spec.indexOf('\n')
  const id =
    end > 0 && task.spec.startsWith(incidentTitlePrefix)
      ? task.spec.slice(incidentTitlePrefix.length, end)
      : ''
  return incidentIdPattern.test(id) && incidentTaskId(id) === task.id ? id : null
}

function incidentSpec(log: PegolottiLog): string {
  const build = /^[\w.+-]{1,64}$/.test(log.build) ? log.build : 'inconnue'
  const httpStatus = log.httpStatus
  const status =
    httpStatus !== null && Number.isInteger(httpStatus) && httpStatus >= 100 && httpStatus < 600
      ? String(httpStatus)
      : 'inconnu'
  return [
    incidentTitle(log.id),
    `Opération ${log.operation}`,
    `Code de diagnostic ${log.code}`,
    `Fournisseur ${log.supplierId ?? 'aucun'}`,
    `Version ${build}`,
    `Statut HTTP ${status}`,
    '',
    'Reproduis l’incident sur des données fictives. Prépare le correctif dans ton espace Git isolé, enregistre-le dans un commit local puis indique le commit et les contrôles réalisés dans le résultat de la tâche.',
    ...(log.supplierId &&
    (log.operation === 'collection' ||
      log.operation === 'catalogue' ||
      log.operation === 'promotions')
      ? [
          'Applique les étapes pertinentes de la recette du connecteur.',
          PEGOLOTTI_CONNECTOR_CHECKLIST
        ]
      : [])
  ].join('\n')
}

function incidentReference(task: TaskRow, logId: string): PegolottiIncidentTaskReference | null {
  return task.spec.startsWith(`${incidentTitle(logId)}\n`)
    ? { runId: task.run_id, taskId: task.id, status: task.status }
    : null
}

export function readPegolottiIncidentTask(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  logId: string
): PegolottiIncidentTaskReference | null {
  if (!incidentIdPattern.test(logId)) {
    return null
  }
  const task = runtime.getOrchestrationDb().getTask(incidentTaskId(logId))
  return task ? incidentReference(task, logId) : null
}

export async function openPegolottiIncidentTask(
  runtime: OrcaRuntimeService,
  coordinator: PegolottiMaintenanceCoordinator,
  log: PegolottiLog,
  assertCurrent = () => {}
): Promise<PegolottiIncidentTaskReference> {
  if (
    !incidentIdPattern.test(log.id) ||
    log.category !== 'incident' ||
    PEGOLOTTI_LOG_CATEGORIES[log.code] !== 'incident' ||
    !PEGOLOTTI_LOG_OPERATIONS.includes(log.operation) ||
    (log.supplierId !== null && !isPegolottiLiveSupplierId(log.supplierId))
  ) {
    throw new Error('Ce journal ne correspond pas à un incident de maintenance.')
  }
  const request = {
    id: incidentTaskId(log.id),
    title: `Incident ${log.supplierId ?? 'Pegolotti'} · ${log.operation}`,
    spec: incidentSpec(log),
    marker: incidentTitle(log.id)
  }
  return queuePegolottiMaintenanceTask(runtime, coordinator, request, assertCurrent)
}

export async function queuePegolottiMaintenanceTask(
  runtime: OrcaRuntimeService,
  coordinator: PegolottiMaintenanceCoordinator,
  request: { id: string; title: string; spec: string; marker: string },
  assertCurrent = () => {}
): Promise<PegolottiIncidentTaskReference> {
  const caller = await requireMaintenanceChat(runtime, coordinator)
  const ctx = { runtime, orchestrationCaller: caller }
  const params = TaskCreateParams.parse({
    spec: request.spec,
    taskTitle: request.title,
    callerTerminalHandle: caller.address,
    run: coordinator.runId
  })
  const db = runtime.getOrchestrationDb()
  return runLifecycleWriteTransaction(db.db, 'pegolotti_maintenance_task', () => {
    assertCurrent()
    const grant = taskCreateAccess({ params, ctx, caller: caller.address })
    if (grant.run.objective !== objective(coordinator)) {
      throw new Error('La conversation ne coordonne plus le suivi de maintenance.')
    }
    const task = db.getTask(request.id) ?? createOrchestrationTask(params, ctx, grant, request.id)
    if (!task.spec.startsWith(`${request.marker}\n`) || task.run_id !== grant.run.id) {
      throw new Error('Une autre tâche utilise déjà cette référence de maintenance.')
    }
    return { runId: task.run_id, taskId: task.id, status: task.status }
  })
}

export function readPegolottiIncidentWorker(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  logId: string
): PegolottiIncidentWorkerReference | null {
  const task = readPegolottiIncidentTask(runtime, logId)
  return task && readPegolottiMaintenanceWorker(runtime, task)
}

export function readPegolottiMaintenanceWorker(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  task: PegolottiIncidentTaskReference
): PegolottiIncidentWorkerReference | null {
  const db = runtime.getOrchestrationDb()
  const dispatch = db.getDispatchContext(task.taskId)
  return dispatch?.run_id === task.runId
    ? {
        ...task,
        dispatchId: dispatch.id,
        workerState: db.getWorkerDispatch(dispatch.id)?.state ?? null
      }
    : null
}

export async function startPegolottiIncidentWorker(
  runtime: OrcaRuntimeService,
  coordinator: PegolottiMaintenanceCoordinator,
  log: PegolottiLog
): Promise<PegolottiIncidentWorkerReference> {
  const task = await openPegolottiIncidentTask(runtime, coordinator, log)
  return startPegolottiMaintenanceWorker(runtime, coordinator, task, log.build)
}

export async function startPegolottiMaintenanceWorker(
  runtime: OrcaRuntimeService,
  coordinator: PegolottiMaintenanceCoordinator,
  task: PegolottiIncidentTaskReference,
  build: string,
  assertCurrent = () => {},
  previousDispatchId?: string
): Promise<PegolottiIncidentWorkerReference> {
  const prior = readPegolottiMaintenanceWorker(runtime, task)
  if (prior && prior.dispatchId !== previousDispatchId) {
    return prior
  }
  const retryOf = ['blocked', 'failed'].includes(task.status) ? previousDispatchId : undefined
  if (task.status !== 'ready' && !retryOf) {
    throw new Error('La tâche doit être prête avant de lancer l’Agent développeur.')
  }
  const caller = await requireMaintenanceChat(runtime, coordinator)
  const worktree = await runtime.showManagedWorktree(
    `id:${coordinator.workspaceId}`,
    LOCAL_EXECUTION_HOST_ID
  )
  if (worktree.id !== caller.workspaceId || worktree.isArchived) {
    throw new Error('L’espace Git de maintenance est introuvable.')
  }
  const source = coordinator.connectorSource
  if (source && (worktree.repoId !== source.repoId || worktree.head !== source.baseCommit)) {
    throw new Error('La base du connecteur a changé. Recommence la préparation.')
  }
  const commit = source?.baseCommit ?? (await readPegolottiMaintenanceSourceCommit(worktree, build))
  const [{ RpcDispatcher }, { createOrchestrationWorkerStartMethods }] = await Promise.all([
    import('../runtime/rpc/dispatcher'),
    import('../runtime/rpc/methods/orchestration/worker/worker-start-method')
  ])
  const response = await new RpcDispatcher({
    runtime,
    methods: createOrchestrationWorkerStartMethods('chat')
  }).dispatch(
    {
      id: randomUUID(),
      authToken: '',
      method: 'orchestration.workerStart',
      orchestrationRequestId: `pegolotti-worker-${task.taskId}${previousDispatchId ? `-${previousDispatchId}` : ''}`,
      orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION,
      orchestrationCompatibilityEvidence: { agentSessionId: caller.sessionId },
      params: {
        from: caller.address,
        run: task.runId,
        task: task.taskId,
        ...(retryOf && { retryOf }),
        agent: 'codex',
        worktree: 'new-child',
        repo: `id:${worktree.repoId}`,
        baseBranch: commit,
        setup: 'skip'
      }
    },
    {
      beforeInvoke: (admitted) => {
        assertCurrent()
        if (
          !admitted ||
          admitted.kind === 'peer' ||
          admitted.terminalHandle !== null ||
          admitted.workspaceId !== coordinator.workspaceId
        ) {
          throw new Error('La conversation de maintenance a changé d’espace de travail.')
        }
      }
    }
  )
  const started = readPegolottiMaintenanceWorker(runtime, task)
  if (!started || started.dispatchId === previousDispatchId) {
    throw new Error(
      response.ok
        ? 'Pegolotti n’a pas confirmé le démarrage de l’agent.'
        : 'Pegolotti n’a pas pu démarrer l’agent. Vérifie Codex et son espace de travail.'
    )
  }
  return started
}
