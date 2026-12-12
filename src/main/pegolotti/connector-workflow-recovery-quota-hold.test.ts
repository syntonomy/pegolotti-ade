import { expect, it } from 'vitest'
import type { ConnectorWorkflowContext } from './connector-workflow-authoring'
import { newConnectorWorkflow } from './connector-workflow-plan'
import { holdConnectorRecoveryForQuota } from './connector-workflow-recovery-status'

const owner = { dispatchId: 'ctx_111111111111', sessionId: 'worker', fence: 3 }
const context: ConnectorWorkflowContext = {
  store: { readWorkflow: () => null, saveWorkflow: () => null },
  taskId: 'task_111111111111',
  origin: 'https://grossiste.example.com',
  owner,
  current: () => true
}
const now = 1_800_000_000_000

function held(nextAt: number) {
  const record = newConnectorWorkflow('task_111111111111', 'https://grossiste.example.com', owner)
  record.recovery = {
    attempts: 1,
    limit: 8,
    signature: 'quota',
    nextAt,
    state: 'scheduled',
    code: 'ai-usage-limit'
  }
  return record
}

it('lets the owner retry and an expired quota hold fall back to the normal recovery', async () => {
  const ports = { publish: () => {}, quotaHold: async () => ({ resetsAt: null }) }
  const hold = (nextAt: number, manual?: true) =>
    holdConnectorRecoveryForQuota(
      {
        context,
        record: held(nextAt),
        evidence: { key: 'quota', state: 'settled' },
        now,
        ports: { ...ports, manual }
      },
      () => {}
    )

  expect(await hold(now + 60_000)).toBe(true)
  expect(await hold(now + 60_000, true)).toBe(false)
  expect(await hold(now - 1)).toBe(false)
})
