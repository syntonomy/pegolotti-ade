import { expect, it } from 'vitest'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { findSilentPegolottiDispatches } from './silent-task-closing'

it('finds open attempts of Pegolotti runs that showed no activity for 24 hours', () => {
  const db = new OrchestrationDb(':memory:')
  try {
    const task = db.db.prepare(
      "INSERT INTO tasks (id, run_id, task_title, spec, status) VALUES (?, ?, 'New messages', '{}', ?)"
    )
    const dispatch = db.db.prepare(
      `INSERT INTO dispatch_contexts (id, run_id, task_id, assignee_handle, status, dispatched_at, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?)`
    )
    for (const [id, run, status, at, taskStatus = 'dispatched'] of [
      ['silent', 'run-pegolotti', 'dispatched', '2026-12-07T22:44:56.000Z'],
      ['messaged', 'run-pegolotti', 'dispatched', '2026-12-07T22:44:56.000Z'],
      ['asking', 'run-pegolotti', 'dispatched', '2026-12-07T22:44:56.000Z'],
      ['recent', 'run-pegolotti', 'dispatched', '2026-12-09T20:00:00.000Z'],
      ['settled', 'run-pegolotti', 'completed', '2026-12-07T22:44:56.000Z'],
      ['elsewhere', 'run-other', 'dispatched', '2026-12-07T22:44:56.000Z'],
      ['stranded', 'run-pegolotti', 'failed', '2026-12-07T22:44:56.000Z', 'blocked'],
      ['failed', 'run-pegolotti', 'failed', '2026-12-07T22:44:56.000Z', 'failed']
    ]) {
      task.run(`task-${id}`, run, taskStatus)
      dispatch.run(id, run, `task-${id}`, `handle-${id}`, status, at, '2026-12-07 22:44:56')
    }
    task.run('task-just-failed', 'run-pegolotti', 'blocked')
    db.db
      .prepare(
        `INSERT INTO dispatch_contexts (id, run_id, task_id, status, dispatched_at, created_at, completed_at)
        VALUES ('just-failed', 'run-pegolotti', 'task-just-failed', 'failed', ?1, ?1, '2026-12-09T23:00:00.000Z')`
      )
      .run('2026-12-07T22:44:56.000Z')
    db.db
      .prepare(
        `INSERT INTO messages (id, run_id, from_handle, to_handle, subject, created_at)
        VALUES ('msg-1', 'run-pegolotti', 'handle-messaged', 'coordinator', 'Avancement', '2026-12-09 18:00:00')`
      )
      .run()
    db.db
      .prepare(
        `INSERT INTO question_threads (message_id, run_id, dispatch_id, asker_handle, created_at)
        VALUES ('question-1', 'run-pegolotti', 'asking', 'handle-asking', '2026-12-07 22:50:00')`
      )
      .run()

    expect(
      findSilentPegolottiDispatches(db, ['run-pegolotti'], Date.parse('2026-12-10T00:00:00.000Z'))
    ).toEqual([
      { id: 'silent', taskId: 'task-silent', runId: 'run-pegolotti', status: 'dispatched' },
      { id: 'stranded', taskId: 'task-stranded', runId: 'run-pegolotti', status: 'failed' }
    ])
  } finally {
    db.close()
  }
})
