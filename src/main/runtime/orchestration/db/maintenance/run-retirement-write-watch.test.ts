import { expect, it } from 'vitest'
import { OrchestrationDb } from '../orchestration-db'
import {
  forgetRetiringRunWrites,
  isRetiringRunWritten,
  watchRetiringRun
} from './run-retirement-write-watch'

it('retains a write to a retiring Run when an existing stable task is requested again', () => {
  const db = new OrchestrationDb(':memory:')
  try {
    const run = db.createRun({
      objective: 'Retiring connector setup',
      coordinatorHandle: 'coordinator',
      coordinatorPaneKey: null
    })
    const task = {
      id: 'task_retiring_connector',
      runId: run.id,
      spec: 'connector-request:fixture\nPrepare the supplier connector'
    }
    db.createTask(task, { run, stableSpecPrefix: 'connector-request:fixture' })
    watchRetiringRun(db, run.id)
    expect(isRetiringRunWritten(db)).toBe(false)

    db.createTask(task, { run, stableSpecPrefix: 'connector-request:fixture' })
    db.createTask(task, { run, stableSpecPrefix: 'connector-request:fixture' })

    expect(db.getTask('task_retiring_connector')?.spec).toBe(
      'connector-request:fixture\nPrepare the supplier connector'
    )
    expect(isRetiringRunWritten(db)).toBe(true)
    forgetRetiringRunWrites(db)
    expect(isRetiringRunWritten(db)).toBe(false)
  } finally {
    db.close()
  }
})
