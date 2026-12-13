import {
  sessionWorkerIsWorking,
  type OrchestrationSessionWorker
} from '../../shared/orchestration-session-workers'
import type { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import type { OrcaRuntimeService } from '../runtime/orca-runtime'
import { readDispatchWorkers } from '../runtime/rpc/methods/orchestration/worker/session-workers-method'
import { abandonWorkerDispatchWithEffects } from '../runtime/rpc/methods/orchestration/worker/worker-dispatch-abandonment'
import { readPegolottiConnectorTaskRequest } from './connector-task-request'
import type { PegolottiLogReporter } from './pegolotti-logs'

export const PEGOLOTTI_SILENT_TASK_MS = 24 * 60 * 60_000

// Any trace of life counts: start, heartbeat, worker state change, or mail to or from the attempt.
// An open question waits on its answer, however long the owner takes. A blocked task whose last
// attempt already failed has no attempt left to abandon, so it is closed the same way.
const SILENT_DISPATCHES_SQL = `
  SELECT d.id, d.task_id AS taskId, d.run_id AS runId, d.status
  FROM dispatch_contexts d
  JOIN tasks t ON t.id = d.task_id
  LEFT JOIN worker_dispatches w ON w.dispatch_id = d.id
  WHERE d.run_id IN (SELECT value FROM json_each(?1))
    AND (
      d.status IN ('pending', 'dispatched')
      OR (
        d.status = 'failed' AND t.status = 'blocked' AND t.result IS NULL
        AND NOT EXISTS (
          SELECT 1 FROM dispatch_contexts n WHERE n.task_id = d.task_id AND n.rowid > d.rowid
        )
      )
    )
    AND NOT EXISTS (
      SELECT 1 FROM question_threads q WHERE q.dispatch_id = d.id AND q.status = 'pending'
    )
    AND julianday(?2) - MAX(
      julianday(d.created_at),
      COALESCE(julianday(d.dispatched_at), 0),
      COALESCE(julianday(d.completed_at), 0),
      COALESCE(julianday(d.last_heartbeat_at), 0),
      COALESCE(julianday(w.updated_at), 0),
      COALESCE((
        SELECT MAX(julianday(m.created_at)) FROM messages m
        WHERE m.to_handle = 'dispatch:' || d.id
          OR (d.assignee_handle IS NOT NULL AND m.from_handle = d.assignee_handle
            AND m.run_id = d.run_id)
      ), 0)
    ) >= ?3
  ORDER BY d.rowid`

type SilentDispatch = { id: string; taskId: string; runId: string; status: string }

export function findSilentPegolottiDispatches(
  db: OrchestrationDb,
  runIds: readonly string[],
  now: number
): SilentDispatch[] {
  if (runIds.length === 0) {
    return []
  }
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: SILENT_DISPATCHES_SQL projects exactly these columns.
  return db.db
    .prepare(SILENT_DISPATCHES_SQL)
    .all(
      JSON.stringify(runIds),
      new Date(now).toISOString(),
      PEGOLOTTI_SILENT_TASK_MS / 86_400_000
    ) as SilentDispatch[]
}

/** Closes Pegolotti agent work that gave no sign of life for 24 hours; connector requests keep their own recovery. */
export async function closeSilentPegolottiTasks(input: {
  runtime: OrcaRuntimeService
  runIds: readonly string[]
  report?: PegolottiLogReporter
  current: () => boolean
  /** Set while the agent's last turn hit its AI usage limit and its queue waits for the quota. */
  quotaHold?: (sessionId: string) => Promise<{ resetsAt: number | null } | null>
  now?: number
}): Promise<number> {
  const { runtime } = input
  const db = runtime.getOrchestrationDb()
  const now = input.now ?? Date.now()
  const silent = findSilentPegolottiDispatches(db, input.runIds, now).filter(({ taskId }) => {
    const request = readPegolottiConnectorTaskRequest(runtime, taskId)
    return !request || request.repair?.diagnosis
  })
  if (silent.length === 0) {
    return 0
  }
  const workers = await readDispatchWorkers(
    runtime,
    silent.map(({ id }) => id)
  )
  const spared = new Set<string>()
  for (const worker of workers) {
    if (await waitsOnSomething(worker, input.quotaHold)) {
      spared.add(worker.dispatchId)
    }
  }
  let closed = 0
  for (const dispatch of silent) {
    if (!input.current() || spared.has(dispatch.id)) {
      continue
    }
    try {
      const abandoned =
        dispatch.status === 'failed'
          ? null
          : abandonWorkerDispatchWithEffects(
              runtime,
              dispatch.id,
              'Pegolotti after 24 hours without activity'
            )
      if (
        abandoned &&
        abandoned.disposition !== 'abandoned' &&
        abandoned.disposition !== 'context_only'
      ) {
        continue
      }
      if (db.getTask(dispatch.taskId)?.status === 'blocked') {
        db.updateTaskStatus(
          dispatch.taskId,
          'failed',
          JSON.stringify({
            kind: 'pegolotti-silent-task-closed',
            silentForMs: PEGOLOTTI_SILENT_TASK_MS
          })
        )
      }
      closed += 1
      input.report?.({ code: 'agent-task-closed', operation: 'agent', runId: dispatch.runId })
    } catch (error) {
      console.warn('[pegolotti] Une tâche sans signe de vie n’a pas pu être close.', error)
    }
  }
  return closed
}

// Mid-turn, waiting on the owner (question or prompt) or on an AI quota reset is not silence.
async function waitsOnSomething(
  worker: OrchestrationSessionWorker,
  quotaHold: ((sessionId: string) => Promise<unknown>) | undefined
): Promise<boolean> {
  if (
    sessionWorkerIsWorking(worker) ||
    worker.pendingQuestion ||
    worker.activity === 'waiting' ||
    worker.activity === 'blocked'
  ) {
    return true
  }
  return Boolean(
    worker.chatSessionId && (await quotaHold?.(worker.chatSessionId).catch(() => null))
  )
}
