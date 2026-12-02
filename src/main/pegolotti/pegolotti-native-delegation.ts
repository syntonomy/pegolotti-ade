import { createHash, randomUUID } from 'node:crypto'
import type { OrcaSessionId } from '../../shared/agent-session/identity/orca-session-address'
import type { Bot } from '../../shared/bot-types'
import { botOfHomeWorkspace } from '../../shared/bots/bot-homes'
import { LOCAL_EXECUTION_HOST_ID } from '../../shared/execution-host/execution-host'
import { ORCHESTRATION_CONTRACT_VERSION } from '../../shared/orchestration/orchestration-runtime-capabilities'
import { TaskCreateParams } from '../../shared/rpc-contract/orchestration/orchestration-params'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { OrchestrationSessionCaller } from '../runtime/orchestration/addressing/orchestration-caller-identity'
import { resolveOrcaSessionParty } from '../runtime/orchestration/addressing/orchestration-party'
import { runLifecycleWriteTransaction } from '../runtime/orchestration/db/lifecycle-write-transaction-runner'
import type { DispatchContextRow, TaskRow } from '../runtime/orchestration/db/orchestration-records'
import { OrchestrationError } from '../runtime/orchestration/orchestration-error'
import { taskCreateAccess } from '../runtime/rpc/methods/orchestration/access/run-access-rules'
import { chatTaskOperationId } from '../runtime/rpc/methods/orchestration/chat-task-delivery'
import { createOrchestrationTask } from '../runtime/rpc/methods/orchestration/messaging/create-orchestration-task'
import { createBoundRun } from '../runtime/rpc/methods/orchestration/runs/runs'
import { readActingSessionRecord } from '../runtime/rpc/orchestration/callers/orchestration-session-caller'

export type PegolottiNativeDelegationScope = {
  runtime: OrcaRuntimeService
  profileId: string
  isCurrentProfile: () => boolean
  recordAssignment?: (assignment: PegolottiNativeDelegationAssignment) => void
}

export type PegolottiNativeDelegationAssignment = {
  profileId: string
  runId: string
  taskId: string
  dispatchId: string
  marker: string
  operationId: string
  senderBotId: string
  senderSessionId: OrcaSessionId
  coordinatorSessionId: OrcaSessionId
  recipientBotId: string
  recipientRootSessionId: OrcaSessionId
  recipientSessionId: OrcaSessionId
  recipientWorktreeId: string
}

export type PegolottiNativeDelegationRequest = {
  caller: OrchestrationSessionCaller
  requestId: string
}

export type PegolottiNativeDelegationReceipt = {
  runId: string
  taskId: string
  taskStatus: TaskRow['status']
  dispatchId: string | null
  dispatchStatus: DispatchContextRow['status'] | null
  recipientSessionId: OrcaSessionId
}

type DelegationTask = {
  key: string
  subject: string
  marker: string
  objective: string
  title: string
  instructions: readonly string[]
  dispatchPrefix: string
  noRecipient: string
  notDispatched: string
  participants: () => { principal: Bot; recipient: Bot }
}

function digest(value: readonly string[]): string {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex')
}

function requireLocalBotChat(
  bot: Bot,
  session: Awaited<ReturnType<typeof readActingSessionRecord>>,
  runtime: OrcaRuntimeService
): ReturnType<typeof resolveOrcaSessionParty> {
  const { provider, location } = session.record
  if (
    location.executionHostId !== LOCAL_EXECUTION_HOST_ID ||
    location.workspaceKind !== 'folder' ||
    location.wslDistro !== null ||
    provider !== bot.agent ||
    !botOfHomeWorkspace([bot], location.workspaceId)
  ) {
    throw new Error('La conversation ne correspond pas à cet assistant sur ce poste.')
  }
  const party = resolveOrcaSessionParty(session.sessionId, runtime.getOrchestrationDb())
  if (party.terminalHandle !== null || party.paneKey !== null) {
    throw new Error('La demande doit passer par les conversations natives des assistants.')
  }
  return party
}

function prepareTask(
  runtime: OrcaRuntimeService,
  caller: OrchestrationSessionCaller,
  taskId: string,
  marker: string,
  action: DelegationTask
): TaskRow {
  const db = runtime.getOrchestrationDb()
  const existing = db.getTask(taskId)
  if (existing) {
    if (
      !existing.spec.startsWith(`${marker}\n`) ||
      !db.getCoordinatedRun(caller, existing.run_id)
    ) {
      throw new OrchestrationError('request_mismatch', 'Cette demande référence une autre tâche.')
    }
    return existing
  }
  const run =
    db.getCurrentRunForCoordinator(caller) ??
    createBoundRun(runtime, caller, caller.address, action.objective)
  const ctx = { runtime, orchestrationCaller: caller }
  const params = TaskCreateParams.parse({
    spec: [marker, ...action.instructions].join('\n'),
    taskTitle: action.title,
    callerTerminalHandle: caller.address,
    run: run.id
  })
  return runLifecycleWriteTransaction(db.db, 'pegolotti_native_delegation', () =>
    createOrchestrationTask(
      params,
      ctx,
      taskCreateAccess({ params, ctx, caller: caller.address }),
      taskId
    )
  )
}

export async function delegatePegolottiNativeTask(
  scope: PegolottiNativeDelegationScope,
  request: PegolottiNativeDelegationRequest,
  action: DelegationTask
): Promise<PegolottiNativeDelegationReceipt> {
  if (!/^[a-zA-Z0-9][a-zA-Z0-9_.:-]{0,127}$/.test(request.requestId)) {
    throw new Error('La référence de demande est invalide.')
  }
  const { runtime } = scope
  const currentParticipants = () => {
    if (!scope.isCurrentProfile() || !runtime.bots.enabled()) {
      throw new Error('Le profil Pegolotti a changé ou ses assistants sont indisponibles.')
    }
    return action.participants()
  }
  const { principal, recipient } = currentParticipants()
  if (!recipient.chatSessionId) {
    throw new Error(action.noRecipient)
  }
  const [source, target] = await Promise.all([
    readActingSessionRecord(runtime, request.caller.sessionId, 'orchestration.dispatch'),
    readActingSessionRecord(runtime, recipient.chatSessionId, 'orchestration.dispatch')
  ])
  const from = requireLocalBotChat(principal, source, runtime)
  const to = requireLocalBotChat(recipient, target, runtime)
  if (
    request.caller.terminalHandle !== null ||
    request.caller.paneKey !== null ||
    request.caller.address !== from.address ||
    request.caller.orcaSessionId !== from.orcaSessionId ||
    request.caller.workspaceId !== source.record.location.workspaceId ||
    from.orcaSessionId === to.orcaSessionId
  ) {
    throw new Error('La session de l’Assistant Pegolotti n’est plus valable pour cette demande.')
  }
  const validate = () => {
    const current = currentParticipants()
    if (
      current.principal.id !== principal.id ||
      current.principal.agent !== principal.agent ||
      current.recipient.id !== recipient.id ||
      current.recipient.chatSessionId !== target.sessionId ||
      current.recipient.folderWorkspaceId !== recipient.folderWorkspaceId ||
      current.recipient.agent !== recipient.agent
    ) {
      throw new Error('Les conversations des assistants ont changé.')
    }
  }
  const [{ RpcDispatcher }, { ORCHESTRATION_DISPATCH_METHODS }] = await Promise.all([
    import('../runtime/rpc/dispatcher'),
    import('../runtime/rpc/methods/orchestration/runs/dispatch-methods')
  ])
  validate()
  const key = digest([action.key, scope.profileId, source.sessionId, request.requestId])
  const marker = `${action.marker} · ${digest([key, action.subject, recipient.id, to.orcaSessionId])}`
  const task = prepareTask(runtime, request.caller, `task_${key.slice(0, 12)}`, marker, action)
  const db = runtime.getOrchestrationDb()
  const receipt = (): PegolottiNativeDelegationReceipt => {
    const saved = db.getTask(task.id)
    const dispatch = db.getDispatchContext(task.id)
    if (
      saved?.spec !== task.spec ||
      saved.run_id !== task.run_id ||
      (dispatch &&
        (dispatch.run_id !== task.run_id ||
          dispatch.creator_orca_session_id !== from.orcaSessionId ||
          dispatch.assignee_orca_session_id !== to.orcaSessionId))
    ) {
      throw new Error('La délégation native a changé.')
    }
    return {
      runId: task.run_id,
      taskId: task.id,
      taskStatus: saved.status,
      dispatchId: dispatch?.id ?? null,
      dispatchStatus: dispatch?.status ?? null,
      recipientSessionId: target.sessionId
    }
  }
  const record = (value: PegolottiNativeDelegationReceipt): PegolottiNativeDelegationReceipt => {
    if (!scope.recordAssignment || !value.dispatchId) {
      return value
    }
    const dispatch = db.getDispatchContextById(value.dispatchId)
    if (!dispatch || dispatch.task_id !== task.id || dispatch.run_id !== task.run_id) {
      throw new Error('L’affectation native de la tâche a changé.')
    }
    scope.recordAssignment({
      profileId: scope.profileId,
      runId: task.run_id,
      taskId: task.id,
      dispatchId: dispatch.id,
      marker,
      operationId: chatTaskOperationId(dispatch),
      senderBotId: principal.id,
      senderSessionId: source.sessionId,
      coordinatorSessionId: from.orcaSessionId,
      recipientBotId: recipient.id,
      recipientRootSessionId: to.orcaSessionId,
      recipientSessionId: target.sessionId,
      recipientWorktreeId: target.record.location.workspaceId
    })
    return value
  }
  const prior = receipt()
  if (prior.taskStatus !== 'ready' || (prior.dispatchId && prior.dispatchStatus !== 'failed')) {
    return record(prior)
  }
  const attemptKey = prior.dispatchId ? digest([key, prior.dispatchId]) : key
  const dispatcher = new RpcDispatcher({ runtime, methods: ORCHESTRATION_DISPATCH_METHODS })
  const response = await dispatcher.dispatch(
    {
      id: randomUUID(),
      authToken: '',
      method: 'orchestration.dispatch',
      orchestrationRequestId: `${action.dispatchPrefix}-${attemptKey}`,
      orchestrationContractVersion: ORCHESTRATION_CONTRACT_VERSION,
      orchestrationCompatibilityEvidence: { agentSessionId: source.sessionId },
      params: { from: from.address, to: to.address, run: task.run_id, task: task.id, inject: true }
    },
    {
      beforeInvoke: (admitted) => {
        validate()
        if (
          admitted?.kind === 'peer' ||
          admitted?.sessionId !== source.sessionId ||
          admitted.address !== from.address ||
          admitted.workspaceId !== request.caller.workspaceId
        ) {
          throw new Error('La session de l’Assistant Pegolotti ne peut plus déléguer cette tâche.')
        }
      }
    }
  )
  validate()
  const delegated = receipt()
  if (!delegated.dispatchId || delegated.dispatchId === prior.dispatchId) {
    throw new OrchestrationError(
      response.ok ? 'dispatch_missing' : response.error.code,
      action.notDispatched,
      delegated
    )
  }
  return record(delegated)
}
