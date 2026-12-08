import { expect, it } from 'vitest'
import { newConnectorWorkflow } from '../pegolotti/connector-workflow-plan'
import { readConnectorWorkflowOverview } from './pegolotti-connector-workflow-overview'

it('projects a rejected native activation as needing repair and blocks import for the same attempt', async () => {
  const record = newConnectorWorkflow('task_111111111111', 'https://supplier.example.com', {
    dispatchId: 'ctx_111111111111',
    sessionId: 'worker',
    fence: 7
  })
  record.steps.find((step) => step.phase === 'activer')!.state = 'ready'
  const input = {
    taskId: record.taskId,
    origin: record.origin,
    dispatchId: record.owner.dispatchId,
    store: { readWorkflow: async () => record },
    receipt: {
      status: 'rejected' as const,
      reason: 'recipe-failed' as const,
      diagnostic: {
        stage: 'catalogue' as const,
        code: 'live-read-budget-exceeded',
        message: 'Budget exceeded.'
      }
    },
    current: () => {},
    readImport: async (): Promise<never> => {
      throw new Error('Rejected activation has no import.')
    }
  }
  const result = await readConnectorWorkflowOverview(input)
  expect(result?.steps.filter((step) => ['activer', 'importer'].includes(step.phase))).toEqual([
    {
      phase: 'activer',
      state: 'needs-fix',
      blockedBy: [],
      diagnosticCode: 'live-read-budget-exceeded'
    },
    { phase: 'importer', state: 'locked', blockedBy: ['activer'] }
  ])
  expect(
    await readConnectorWorkflowOverview({ ...input, dispatchId: 'ctx_222222222222' })
  ).toBeNull()
})
