import type Database from '../../../../sqlite/sync-database'
import type { TaskStatus, TaskRow } from '../orchestration-records'
import { buildOrchestrationTaskDisplayMetadata } from '../../../../../shared/orchestration/orchestration-task-display'
import { generateId } from '../generated-id'
import type { TaskRuntimeLineageRow } from '../run-list-page'
import type { OrchestrationDb } from '../orchestration-db'
import { transitionLifecycleWithDb } from '../lifecycle-transition'
import { selectColumns, TASK_COLUMNS } from '../row-column-lists'
import {
  OrchestrationTaskCreationRefused,
  type OrchestrationTaskCreationInput,
  type OrchestrationTaskCreationPolicy
} from './task-creation-contract'

export function createTask(
  this: OrchestrationDb,
  task: OrchestrationTaskCreationInput,
  policy?: OrchestrationTaskCreationPolicy
): TaskRow {
  const runId = task.runId
  if (!runId) {
    throw new Error('Run is required')
  }
  this.requireRun(runId)
  const expectedRun = policy?.run
  const stablePrefix = policy?.stableSpecPrefix
  if (expectedRun && expectedRun.id !== runId) {
    throw new Error('Task authorization belongs to another Run')
  }
  if (stablePrefix !== undefined && (!task.id || !task.spec.startsWith(`${stablePrefix}\n`))) {
    throw new Error('Task identity does not match its stable request')
  }
  if (task.parentId) {
    const parent = this.getTask(task.parentId)
    if (!parent || parent.run_id !== runId) {
      throw new Error(`Parent task ${task.parentId} must belong to run ${runId}`)
    }
  }
  for (const depId of task.deps ?? []) {
    const dependency = this.getTask(depId)
    if (!dependency || dependency.run_id !== runId) {
      throw new Error(`Dependency task ${depId} must belong to run ${runId}`)
    }
  }
  const id = task.id ?? generateId('task')
  const depsJson = JSON.stringify(task.deps ?? [])
  const display = buildOrchestrationTaskDisplayMetadata({
    spec: task.spec,
    taskTitle: task.taskTitle,
    displayName: task.displayName
  })
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: RETURNING uses the schema-owned TaskRow projection; an absent row means the fenced INSERT was refused.
  const created = this.db
    .prepare(
      `INSERT INTO tasks (
         id, run_id, parent_id, created_by_terminal_handle, created_by_pane_key,
         created_by_process_incarnation, created_by_run_generation,
         task_title, display_name, spec, status, deps
       ) SELECT
         ?, ?, ?, ?, ?, ?, ?, ?, ?, ?,
         CASE WHEN EXISTS (
           SELECT 1
           FROM json_each(?) requested
           LEFT JOIN tasks dependency ON dependency.id = requested.value
           WHERE dependency.id IS NULL
              OR dependency.run_id <> ?
              OR dependency.status <> 'completed'
         ) THEN 'pending' ELSE 'ready' END,
         ?
       WHERE (? IS NULL OR EXISTS (
         SELECT 1 FROM runs
         WHERE id = ? AND consumer_generation = ?
           AND coordinator_handle IS ? AND coordinator_pane_key IS ?
           AND coordinator_orca_session_id IS ?
           AND coordinator_orca_session_id_generation IS ?
           AND objective = ? AND legacy = ?
       ))
       ${
         stablePrefix === undefined
           ? ''
           : `ON CONFLICT(id) DO UPDATE SET id = excluded.id
         WHERE tasks.run_id = excluded.run_id AND substr(tasks.spec, 1, ?) = ?`
       }
       RETURNING ${TASK_COLUMN_LIST}`
    )
    .get(
      id,
      runId,
      task.parentId ?? null,
      task.createdByTerminalHandle ?? null,
      task.createdByPaneKey ?? null,
      task.createdByProcessIncarnation ?? null,
      task.createdByRunGeneration ?? null,
      display.taskTitle || null,
      display.displayName || null,
      task.spec,
      depsJson,
      runId,
      depsJson,
      expectedRun?.id ?? null,
      runId,
      expectedRun?.consumer_generation ?? null,
      expectedRun?.coordinator_handle ?? null,
      expectedRun?.coordinator_pane_key ?? null,
      expectedRun?.coordinator_orca_session_id ?? null,
      expectedRun?.coordinator_orca_session_id_generation ?? null,
      expectedRun?.objective ?? null,
      expectedRun?.legacy ?? null,
      ...(stablePrefix === undefined ? [] : [stablePrefix.length + 1, `${stablePrefix}\n`])
    ) as TaskRow | undefined
  if (!created) {
    throw new OrchestrationTaskCreationRefused(
      'Task identity or authorization changed before its write'
    )
  }
  return created
}

// Explicit projections make hot task lookups and coordinator polls cacheable.
const TASK_COLUMN_LIST = selectColumns(TASK_COLUMNS)

// Hoist the explicit lineage query to reuse its statement-cache entry.
const TASK_RUNTIME_LINEAGE_SQL = `SELECT ${selectColumns(TASK_COLUMNS, 't')},
         creator.id AS creator_dispatch_id,
         creator.run_id AS creator_dispatch_run_id,
         creator.assignee_pane_key AS creator_dispatch_pane_key,
         creator.process_incarnation AS creator_dispatch_process_incarnation
       FROM tasks t
       LEFT JOIN dispatch_contexts creator ON creator.rowid = (
         SELECT candidate.rowid
         FROM dispatch_contexts candidate
         WHERE candidate.assignee_handle = t.created_by_terminal_handle
           AND candidate.run_id = ?
           AND candidate.status IN ('pending', 'dispatched')
         ORDER BY candidate.rowid DESC
         LIMIT 1
       )
       WHERE t.id = ?`

// Read creator Dispatch proof with the Task; runtime still verifies current pane/process identity.
export function getTask(this: OrchestrationDb, id: string): TaskRow | undefined
export function getTask(
  this: OrchestrationDb,
  id: string,
  dispatchRunId: string
): TaskRuntimeLineageRow | undefined
export function getTask(
  this: OrchestrationDb,
  id: string,
  dispatchRunId?: string
): TaskRow | TaskRuntimeLineageRow | undefined {
  if (dispatchRunId === undefined) {
    return this.db.prepare(`SELECT ${TASK_COLUMN_LIST} FROM tasks WHERE id = ?`).get(id) as
      | TaskRow
      | undefined
  }
  return this.db.prepare(TASK_RUNTIME_LINEAGE_SQL).get(dispatchRunId, id) as
    | TaskRuntimeLineageRow
    | undefined
}

export function updateTaskSpec(
  this: OrchestrationDb,
  id: string,
  spec: string,
  expected: { runId: string; spec: string }
): TaskRow | undefined {
  const result = this.db
    .prepare('UPDATE tasks SET spec = ? WHERE id = ? AND run_id = ? AND spec = ?')
    .run(spec, id, expected.runId, expected.spec)
  return result.changes === 1 ? this.getTask(id) : undefined
}

export function listTasks(
  this: OrchestrationDb,
  filter?: { status?: TaskStatus; ready?: boolean; runId?: string }
): TaskRow[] {
  const runWhere = filter?.runId ? 'run_id = ? AND ' : ''
  const runParams: Database.BindValue[] = filter?.runId ? [filter.runId] : []
  if (filter?.ready) {
    return this.db
      .prepare(
        `SELECT ${TASK_COLUMN_LIST} FROM tasks WHERE ${runWhere}status = 'ready' ORDER BY created_at`
      )
      .all(...runParams) as TaskRow[]
  }
  if (filter?.status) {
    return this.db
      .prepare(
        `SELECT ${TASK_COLUMN_LIST} FROM tasks WHERE ${runWhere}status = ? ORDER BY created_at`
      )
      .all(...runParams, filter.status) as TaskRow[]
  }
  if (filter?.runId) {
    return this.db
      .prepare(`SELECT ${TASK_COLUMN_LIST} FROM tasks WHERE run_id = ? ORDER BY created_at`)
      .all(filter.runId) as TaskRow[]
  }
  return this.db
    .prepare(`SELECT ${TASK_COLUMN_LIST} FROM tasks ORDER BY created_at`)
    .all() as TaskRow[]
}

// Use an indexed correlated lookup instead of materializing every retained Dispatch.
export function listTasksWithDispatch(
  this: OrchestrationDb,
  filter?: {
    status?: TaskStatus
    ready?: boolean
    runId?: string
  }
): (TaskRow & {
  assignee_handle: string | null
  dispatch_id: string | null
})[] {
  const whereClauses: string[] = []
  const params: Database.BindValue[] = []
  if (filter?.runId) {
    whereClauses.push('t.run_id = ?')
    params.push(filter.runId)
  }
  if (filter?.ready) {
    whereClauses.push("t.status = 'ready'")
  } else if (filter?.status) {
    whereClauses.push('t.status = ?')
    params.push(filter.status)
  }
  const where = whereClauses.length > 0 ? `WHERE ${whereClauses.join(' AND ')}` : ''
  const sql = `
    SELECT
      t.*,
      d.assignee_handle AS assignee_handle,
      d.id              AS dispatch_id
    FROM tasks t
    LEFT JOIN dispatch_contexts d ON d.rowid = (
      SELECT candidate.rowid
      FROM dispatch_contexts candidate
      WHERE candidate.task_id = t.id
        AND candidate.status IN ('pending', 'dispatched')
      ORDER BY candidate.rowid DESC
      LIMIT 1
    )
    ${where}
    ORDER BY t.created_at
  `
  return this.db.prepare(sql).all(...params) as (TaskRow & {
    assignee_handle: string | null
    dispatch_id: string | null
  })[]
}

// Promote children inside the completion transaction so ready work cannot be stranded.
export function promoteReadyTasks(this: OrchestrationDb, completedTaskId: string): void {
  // oxlint-disable-next-line typescript/consistent-type-assertions -- SAFETY: the tasks schema supplies the same TEXT id/deps columns as TaskRow.
  const candidates = this.db
    .prepare("SELECT id, deps FROM tasks WHERE status = 'pending'")
    .all() as Pick<TaskRow, 'id' | 'deps'>[]

  for (const task of candidates) {
    const deps: string[] = JSON.parse(task.deps)
    if (!deps.includes(completedTaskId)) {
      continue
    }

    const allDepsCompleted = deps.every((depId) => {
      const dep = this.getTask(depId)
      return dep?.status === 'completed'
    })
    if (allDepsCompleted) {
      transitionLifecycleWithDb(this.db, {
        entity: 'task',
        id: task.id,
        from: 'pending',
        to: 'ready'
      })
    }
  }
}

export type TaskStoreMethods = {
  updateTaskSpec: typeof updateTaskSpec
  createTask: typeof createTask
  getTask: typeof getTask
  listTasks: typeof listTasks
  listTasksWithDispatch: typeof listTasksWithDispatch
  promoteReadyTasks: typeof promoteReadyTasks
}

export function attachTaskStore(ctor: { prototype: object }): void {
  Object.assign(ctor.prototype, {
    updateTaskSpec,
    createTask,
    getTask,
    listTasks,
    listTasksWithDispatch,
    promoteReadyTasks
  })
}
