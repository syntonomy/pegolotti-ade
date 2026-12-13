import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import type { DispatchContextRow, TaskRow } from '../runtime/orchestration/db/orchestration-records'
import type { StructuredWorkerIdentity } from '../runtime/orchestration/terminal-authority/structured-sessions/structured-worker-identity'
import { isPegolottiConnectorRequestCancelled } from './connector-request-cancellation'
import { readPegolottiConnectorTaskRequest } from './connector-onboarding'

function historicalWorkerFailure(dispatch: DispatchContextRow, task: TaskRow): boolean {
  if (
    dispatch.status !== 'failed' ||
    task.status !== 'failed' ||
    !dispatch.completed_at ||
    !task.completed_at ||
    dispatch.termination_reason !== null ||
    !task.result ||
    dispatch.last_failure !== task.result
  ) {
    return false
  }
  try {
    const report: unknown = JSON.parse(task.result)
    return (
      report !== null &&
      typeof report === 'object' &&
      'provenance' in report &&
      report.provenance === 'worker_report' &&
      'outcome' in report &&
      report.outcome === 'failed' &&
      'reportedBy' in report &&
      report.reportedBy === dispatch.assignee_handle
    )
  } catch {
    return false
  }
}

/** The app-created connector request behind this worker's current dispatch, followed through its
 *  mail follow-ups; undefined for a task the coordinator created itself. */
export function readConnectorWorkerRequest(
  runtime: Pick<OrcaRuntimeService, 'getOrchestrationDb'>,
  identity: StructuredWorkerIdentity,
  allowCompleted: boolean
) {
  const db = runtime.getOrchestrationDb()
  const head =
    db.getActiveDispatchForIdentity(identity.handle, identity.paneKey) ??
    (allowCompleted
      ? db.getLatestDispatchForTerminal(identity.handle, identity.paneKey)
      : undefined)
  const seen = new Set<string>()
  let crossedFailedFollowUp = false
  for (let dispatch = head; head && dispatch && seen.size < 16;) {
    if (
      seen.has(dispatch.id) ||
      dispatch.creator_dispatch_id ||
      dispatch.run_id !== head.run_id ||
      dispatch.creator_orca_session_id !== head.creator_orca_session_id ||
      dispatch.assignee_orca_session_id !== identity.sessionId ||
      dispatch.assignee_handle !== head.assignee_handle ||
      dispatch.assignee_pane_key !== head.assignee_pane_key ||
      dispatch.process_incarnation !== head.process_incarnation
    ) {
      return
    }
    seen.add(dispatch.id)
    const request = readPegolottiConnectorTaskRequest(runtime, dispatch.task_id)
    if (request) {
      if (
        crossedFailedFollowUp &&
        (request.status !== 'completed' || dispatch.status !== 'completed')
      ) {
        return
      }
      return dispatch.id === head.id || request.status === 'completed'
        ? { head, dispatch, request, crossedFailedFollowUp }
        : undefined
    }
    const task = db.getTask(dispatch.task_id, dispatch.run_id)
    const failedFollowUp =
      dispatch.id !== head.id &&
      head.status === 'dispatched' &&
      !head.capability_revoked_at &&
      task !== undefined &&
      historicalWorkerFailure(dispatch, task)
    if (
      !allowCompleted ||
      !dispatch.follow_up_of_dispatch_id ||
      !task ||
      isPegolottiConnectorRequestCancelled(task) ||
      !(
        (task.status === 'dispatched' &&
          ['pending', 'dispatched'].includes(dispatch.status) &&
          !dispatch.capability_revoked_at) ||
        (task.status === 'completed' && dispatch.status === 'completed') ||
        failedFollowUp
      )
    ) {
      return
    }
    crossedFailedFollowUp ||= failedFollowUp
    dispatch = db.getDispatchContextById(dispatch.follow_up_of_dispatch_id)
  }
  return undefined
}
