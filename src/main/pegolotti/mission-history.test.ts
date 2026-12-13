import { expect, it, vi } from 'vitest'
import { OrchestrationDb } from '../runtime/orchestration/db/orchestration-db'
import { readMissionDispatchPage } from './mission-history'

vi.mock('../i18n/main-i18n', () => ({
  translateMain: (_key: string, fallback: string) => fallback
}))

it('paginates recorded role work and excludes unrelated dispatches', () => {
  const db = new OrchestrationDb(':memory:')
  try {
    const task = db.db.prepare("INSERT INTO tasks (id, task_title, spec) VALUES (?, ?, '{}')")
    const dispatch = db.db.prepare(
      `INSERT INTO dispatch_contexts (
        id, task_id, creator_orca_session_id, assignee_orca_session_id, creator_dispatch_id,
        status, last_failure, created_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    )
    task.run('collection', 'Relevé des factures')
    task.run('decision', 'Écart de prix')
    for (let i = 0; i < 21; i += 1) {
      dispatch.run(
        `document-${i}`,
        'collection',
        'assistant-factures',
        null,
        null,
        'completed',
        null,
        '2026-11-10 08:00:00'
      )
    }
    dispatch.run(
      'delegation',
      'decision',
      'assistant-principal',
      'assistant-factures',
      null,
      'completed',
      null,
      '2026-11-20T08:00:00.000Z'
    )
    dispatch.run(
      'worker-subtask',
      'decision',
      'worker-session',
      null,
      'delegation',
      'failed',
      'stopped',
      '2026-11-21 08:00:00'
    )
    dispatch.run(
      'unrelated',
      'decision',
      'worker-session',
      null,
      null,
      'completed',
      null,
      '2026-11-21 08:00:00'
    )
    const sessions = ['assistant-principal', 'assistant-factures']
    const query = { profileId: 'test-profile' }
    const first = readMissionDispatchPage(db, sessions, query)
    expect(first.rows.map(({ id }) => id).slice(0, 3)).toEqual([
      'worker-subtask',
      'delegation',
      'document-20'
    ])
    expect(first.rows.map(({ id }) => id)).not.toContain('unrelated')
    expect(first.next).toBe(4)
    dispatch.run(
      'new-document',
      'collection',
      'assistant-factures',
      null,
      null,
      'completed',
      null,
      '2026-11-21 09:00:00'
    )
    const second = readMissionDispatchPage(db, sessions, { ...query, before: first.next ?? 0 })
    expect(second.rows.map(({ id }) => id)).toEqual(['document-2', 'document-1', 'document-0'])
    expect(second.next).toBeNull()

    const filtered = readMissionDispatchPage(
      db,
      ['assistant-factures'],
      { ...query, days: 7, state: 'stopped', search: 'ecart' },
      Date.parse('2026-11-22T08:00:00.000Z')
    )
    expect(filtered.rows.map(({ id }) => id)).toEqual(['worker-subtask'])

    db.db
      .prepare("UPDATE dispatch_contexts SET run_id = 'connector-run' WHERE id = 'unrelated'")
      .run()
    const coordinator = {
      sessionId: 'worker-session',
      workspaceId: 'native-workspace',
      runId: 'connector-run'
    }
    const ownedRun = readMissionDispatchPage(
      db,
      [],
      query,
      Date.parse('2026-11-22T08:00:00.000Z'),
      [coordinator]
    )
    expect(ownedRun.rows.map(({ id }) => id)).toEqual(['unrelated'])
  } finally {
    db.close()
  }
})

it('searches the title the owner sees, not the stored maintenance label', () => {
  const db = new OrchestrationDb(':memory:')
  try {
    db.db
      .prepare("INSERT INTO tasks (id, task_title, spec) VALUES ('incident', ?, '{}')")
      .run('Incident metro · catalogue')
    db.db
      .prepare(
        `INSERT INTO dispatch_contexts (id, task_id, creator_orca_session_id, status, created_at)
        VALUES ('diagnosis', 'incident', 'assistant-principal', 'completed', '2026-11-20 08:00:00')`
      )
      .run()
    const search = (text: string) =>
      readMissionDispatchPage(db, ['assistant-principal'], {
        profileId: 'test-profile',
        search: text
      }).rows.map(({ id }) => id)
    expect(search('diagnose a fault')).toEqual(['diagnosis'])
    expect(search('metro')).toEqual([])
  } finally {
    db.close()
  }
})

it('shows the last attempt of a cancelled connector request as cancelled', () => {
  const db = new OrchestrationDb(':memory:')
  try {
    db.db
      .prepare(
        "INSERT INTO tasks (id, task_title, spec, status, result) VALUES ('request', 'Connecteur HFS', '{}', 'blocked', ?)"
      )
      .run(
        JSON.stringify({
          kind: 'pegolotti-connector-request-cancelled',
          previousResult: null,
          confirmed: true
        })
      )
    db.db
      .prepare(
        "INSERT INTO tasks (id, spec, status, result) VALUES ('other', '{}', 'blocked', 'texte')"
      )
      .run()
    const dispatch = db.db.prepare(
      `INSERT INTO dispatch_contexts (id, task_id, creator_orca_session_id, status, last_failure, created_at)
      VALUES (?, ?, 'assistant-principal', ?, ?, '2026-12-08 17:38:00')`
    )
    dispatch.run('first', 'request', 'completed', null)
    dispatch.run('second', 'request', 'failed', 'stopped')
    dispatch.run('plain', 'other', 'failed', 'stopped')
    const states = readMissionDispatchPage(db, ['assistant-principal'], {
      profileId: 'test-profile'
    }).rows.map(({ id, state }) => [id, state])
    expect(states).toEqual([
      ['plain', 'stopped'],
      ['second', 'cancelled'],
      ['first', 'completed']
    ])
  } finally {
    db.close()
  }
})

it('filters connector attempts by the outcome of their activation receipt', () => {
  const db = new OrchestrationDb(':memory:')
  try {
    const dispatch = db.db.prepare(
      `INSERT INTO dispatch_contexts (id, task_id, creator_orca_session_id, status, created_at)
      VALUES (?, ?, 'assistant-principal', ?, '2026-12-08 17:38:00')`
    )
    dispatch.run('worker-failed', 'hfs', 'failed')
    dispatch.run('worker-done', 'promocash', 'completed')
    dispatch.run('easy-earlier', 'easy-task', 'failed')
    dispatch.run('easy-latest', 'easy-task', 'failed')
    const receipts = [
      { key: 'worker-failed', state: 'completed' as const },
      { key: 'worker-done', state: 'failed' as const },
      { key: 'bundled:easy-task', state: 'completed' as const }
    ]
    const ids = (state: 'completed' | 'failed') =>
      readMissionDispatchPage(
        db,
        ['assistant-principal'],
        { profileId: 'test-profile', state },
        Date.parse('2026-12-09T09:00:00Z'),
        [],
        receipts
      ).rows.map(({ id }) => id)
    expect(ids('completed')).toEqual(['easy-latest', 'worker-failed'])
    expect(ids('failed')).toEqual(['easy-earlier', 'worker-done'])
  } finally {
    db.close()
  }
})
