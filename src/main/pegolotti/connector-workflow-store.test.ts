import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import {
  connectorWorkflowRecordSchema,
  connectorWorkflowRecoverySchema
} from '../../shared/pegolotti-connector-workflow'
import Database from '../sqlite/sync-database'
import { connectorRegistryPath } from './connector-activation-schema'
import { newConnectorWorkflow } from './connector-workflow-plan'
import {
  readConnectorRecoveryPauses,
  readConnectorWorkflowRecord,
  saveConnectorWorkflowRecord
} from './connector-workflow-store'

const taskId = 'task_111111111111'
const origin = 'https://grossiste.example.com'
const owner = { dispatchId: 'ctx_111111111111', sessionId: 'worker', fence: 1 }
const recovery = {
  attempts: 8,
  limit: 8,
  signature: 'spent',
  nextAt: 0,
  state: 'blocked' as const,
  code: 'app-correction-required'
}

it('keeps the build marker out of the record an older build parses strictly', () => {
  const root = mkdtempSync(join(tmpdir(), 'pegolotti-workflow-build-'))
  try {
    const record = newConnectorWorkflow(taskId, origin, owner)
    record.recovery = { ...recovery, build: 'aaaaaaaaaaaa' }
    saveConnectorWorkflowRecord(root, record, 0)
    const db = new Database(connectorRegistryPath(root))
    const stored = JSON.parse(
      String(db.prepare('SELECT record FROM pegolottiConnectorWorkflows').get()?.record)
    )
    expect(connectorWorkflowRecoverySchema.safeParse(stored.recovery).success).toBe(true)
    expect(readConnectorWorkflowRecord(root, taskId, origin)?.recovery?.build).toBe('aaaaaaaaaaaa')
    expect(readConnectorRecoveryPauses(root)).toEqual([
      { origin, state: 'blocked', code: 'app-correction-required' }
    ])

    // An older build saves the next revision without knowing the marker.
    db.prepare('UPDATE pegolottiConnectorWorkflows SET revision=2, record=?').run(
      JSON.stringify({ ...stored, revision: 2 })
    )
    expect(readConnectorWorkflowRecord(root, taskId, origin)?.recovery?.build).toBeUndefined()

    // A record written with the marker inline is still read, then moved out on its next save.
    const inline = { ...stored, revision: 2, recovery: { ...recovery, build: 'bbbbbbbbbbbb' } }
    db.prepare('UPDATE pegolottiConnectorWorkflows SET record=?').run(JSON.stringify(inline))
    const legacy = readConnectorWorkflowRecord(root, taskId, origin)!
    expect(legacy.recovery?.build).toBe('bbbbbbbbbbbb')
    saveConnectorWorkflowRecord(root, connectorWorkflowRecordSchema.parse(legacy), 2)
    const moved = JSON.parse(
      String(db.prepare('SELECT record FROM pegolottiConnectorWorkflows').get()?.record)
    )
    expect(moved.recovery.build).toBeUndefined()
    expect(readConnectorWorkflowRecord(root, taskId, origin)?.recovery?.build).toBe('bbbbbbbbbbbb')
    db.close()
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
