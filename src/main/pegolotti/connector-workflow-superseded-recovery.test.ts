import { expect, it } from 'vitest'
import type { ConnectorWorkflowRecord } from '../../shared/pegolotti-connector-workflow'
import type { TaskRow } from '../runtime/orchestration/db/orchestration-records'
import { newConnectorWorkflow } from './connector-workflow-plan'
import { retireSupersededConnectorRecoveries } from './connector-workflow-superseded-recovery'

const origin = 'https://halalfs.com'
const recovery = {
  attempts: 3,
  signature: 'a'.repeat(64),
  nextAt: 1,
  state: 'running' as const,
  code: 'workflow-incomplete'
}

function dossier(taskId: string, updatedAt: number, extra: Partial<ConnectorWorkflowRecord>) {
  const record = newConnectorWorkflow(taskId, origin, {
    dispatchId: 'ctx_111111111111',
    sessionId: 'worker',
    fence: 1
  })
  return { ...record, revision: 4, updatedAt, ...extra }
}

it('retires recovery of closed dossiers an activated dossier of the same portal superseded', async () => {
  const activated = dossier('task_aaaaaaaaaaaa', 300, {})
  activated.steps.find(({ phase }) => phase === 'activer')!.state = 'verified'
  const records = [
    activated,
    dossier('task_bbbbbbbbbbbb', 100, { recovery }),
    dossier('task_cccccccccccc', 100, { recovery }),
    dossier('task_dddddddddddd', 400, { recovery })
  ]
  const statuses: Record<string, TaskRow['status']> = {
    task_aaaaaaaaaaaa: 'completed',
    task_bbbbbbbbbbbb: 'completed',
    task_cccccccccccc: 'dispatched',
    task_dddddddddddd: 'failed'
  }
  const saved: ConnectorWorkflowRecord[] = []

  const retired = await retireSupersededConnectorRecoveries({
    readTask: (id) => ({ status: statuses[id]!, spec: '', result: null }),
    store: {
      readWorkflow: () => null,
      readOriginWorkflows: () => records,
      saveWorkflow: (record, revision) => {
        saved.push(record)
        return { ...record, revision: revision + 1 }
      }
    },
    origin,
    assertCurrent: () => {}
  })

  expect(retired).toBe(1)
  expect(saved).toHaveLength(1)
  expect(saved[0]).toMatchObject({ taskId: 'task_bbbbbbbbbbbb', updatedAt: 100 })
  expect(saved[0]!.recovery).toBeUndefined()
})
