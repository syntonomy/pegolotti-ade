import type { PegolottiConnectorRequestTarget } from '../../shared/pegolotti-connector-requests'
import type { PegolottiConnectorReceipt } from '../../shared/pegolotti-maintenance-validation'
import type { DispatchContextRow, TaskRow } from '../runtime/orchestration/db/orchestration-records'
import { currentRunCoordinatorOrcaSessionId } from '../runtime/orchestration/db/runs/run-coordinator-orca-session'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readPegolottiConnectorTaskRequest } from './connector-onboarding'
import { closeConnectorPortal } from './connector-portal-registry'
import { readConnectorRepairResolution } from './connector-repair-resolution'
import type {
  PegolottiIncidentTaskReference,
  PegolottiMaintenanceCoordinator
} from './incident-orchestration'

import {
  readPegolottiConnectorCancellation as cancellation,
  pegolottiConnectorCancellationResult,
  pegolottiConnectorCancellationSpec,
  isPegolottiConnectorRequestCancelled
} from './connector-request-cancellation'

export function connectorRequestActions(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  task: TaskRow,
  dispatch: DispatchContextRow | undefined,
  receipt: PegolottiConnectorReceipt | null
) {
  const cancelled = cancellation(task.result)
  const intent = isPegolottiConnectorRequestCancelled(task)
  // A repair closed with nothing left to repair is done, whatever its last delivery became.
  const rejected = receipt?.status === 'rejected' && !readConnectorRepairResolution(task.result)
  const state =
    task.status === 'blocked' && cancelled?.confirmed
      ? ('cancelled' as const)
      : task.status === 'completed' && rejected
        ? ('failed' as const)
        : task.status
  const worker = dispatch && runtime.getOrchestrationDb().getWorkerDispatch(dispatch.id)
  const settled =
    !dispatch ||
    (['completed', 'failed'].includes(dispatch.status) &&
      (!worker || ['failed', 'stopped', 'abandoned', 'succeeded'].includes(worker.state)))
  const active = receipt?.status === 'activated'
  return {
    state,
    ...(task.status === 'completed' &&
      !receipt &&
      !intent &&
      !readConnectorRepairResolution(task.result) && { activationPending: true }),
    canCancel: !active && state !== 'cancelled',
    canRetry:
      !active &&
      (!intent || cancelled?.confirmed === true) &&
      settled &&
      (task.status === 'ready' ||
        task.status === 'failed' ||
        task.status === 'blocked' ||
        (task.status === 'completed' && rejected))
  }
}

type RequestMutation = {
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>
  profileId: string
  coordinator: PegolottiMaintenanceCoordinator
  target: PegolottiConnectorRequestTarget
  receipt: PegolottiConnectorReceipt | null
  assertCurrent: () => void
}

export function requireConnectorRequestTarget(context: RequestMutation) {
  context.assertCurrent()
  const { runtime, target, coordinator, profileId } = context
  const db = runtime.getOrchestrationDb()
  const task = db.getTask(target.taskId)
  const request = readPegolottiConnectorTaskRequest(runtime, target.taskId)
  const dispatch = db.getDispatchContext(target.taskId)
  const run = db.getRun(coordinator.runId)
  if (
    target.profileId !== profileId ||
    target.runId !== coordinator.runId ||
    !run ||
    currentRunCoordinatorOrcaSessionId(run) !== coordinator.sessionId ||
    !task ||
    !request ||
    request.repair?.diagnosis ||
    request.runId !== target.runId ||
    (dispatch?.id ?? null) !== target.dispatchId ||
    (dispatch &&
      (dispatch.run_id !== target.runId ||
        dispatch.creator_orca_session_id !== coordinator.sessionId))
  ) {
    throw new Error('La demande a changé. Actualise les fournisseurs avant de continuer.')
  }
  return { task, dispatch }
}

export async function cancelPegolottiConnectorRequest(
  context: RequestMutation & {
    stop: (dispatchId: string, assertCurrent: () => void) => Promise<void>
  }
): Promise<void> {
  const { task, dispatch } = requireConnectorRequestTarget(context)
  if (!connectorRequestActions(context.runtime, task, dispatch, context.receipt).canCancel) {
    throw new Error('Cette demande ne peut plus être annulée.')
  }
  const db = context.runtime.getOrchestrationDb()
  const result = pegolottiConnectorCancellationResult(task)
  const marked = db.updateTaskSpec(task.id, pegolottiConnectorCancellationSpec(task.spec, true), {
    runId: task.run_id,
    spec: task.spec
  })
  if (!marked) {
    throw new Error('La demande a changé avant son annulation.')
  }
  closeConnectorPortal(context.profileId, task.id)
  if (dispatch) {
    await context.stop(dispatch.id, () => {
      requireConnectorRequestTarget(context)
    })
  }
  const latest = requireConnectorRequestTarget(context)
  const worker = dispatch && db.getWorkerDispatch(dispatch.id)
  if (
    latest.dispatch &&
    (['pending', 'dispatched'].includes(latest.dispatch.status) ||
      (worker && !['stopped', 'failed', 'succeeded', 'abandoned'].includes(worker.state)))
  ) {
    throw new Error('L’arrêt de l’Agent Connecteurs n’est pas encore confirmé.')
  }
  const interrupted =
    latest.task.result !== task.result && !cancellation(latest.task.result)
      ? (latest.task.result ?? undefined)
      : undefined
  db.updateTaskStatus(
    task.id,
    'blocked',
    pegolottiConnectorCancellationResult({ result }, true, interrupted)
  )
}

export async function retryPegolottiConnectorRequest(
  context: RequestMutation & {
    prepare: () => Promise<void>
    start: (
      task: PegolottiIncidentTaskReference,
      previousDispatchId: string | undefined,
      assertCurrent: () => void
    ) => Promise<void>
  }
): Promise<void> {
  const { task, dispatch } = requireConnectorRequestTarget(context)
  if (!connectorRequestActions(context.runtime, task, dispatch, context.receipt).canRetry) {
    throw new Error('Cette demande ne peut pas être relancée dans son état actuel.')
  }
  const db = context.runtime.getOrchestrationDb()
  const prior = cancellation(task.result)
  const unmarked = db.updateTaskSpec(
    task.id,
    pegolottiConnectorCancellationSpec(task.spec, false),
    { runId: task.run_id, spec: task.spec }
  )
  if (!unmarked) {
    throw new Error('La demande a changé avant sa relance.')
  }
  const status = !dispatch || task.status === 'completed' ? 'ready' : task.status
  if (prior || status !== task.status) {
    db.updateTaskStatus(task.id, status, prior?.interruptedResult ?? prior?.previousResult ?? '')
  }
  await context.prepare()
  const ready = requireConnectorRequestTarget(context)
  await context.start(
    { taskId: task.id, runId: task.run_id, status: ready.task.status },
    dispatch?.id,
    () => {
      requireConnectorRequestTarget(context)
    }
  )
  context.assertCurrent()
}
