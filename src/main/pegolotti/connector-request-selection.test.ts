import { expect, it } from 'vitest'
import {
  nextConnectorRequestTask,
  type ConnectorRequestRevisions
} from './connector-request-selection'

it('opens a new attempt when the user corrects the entry URL of a failed portal', async () => {
  const taskId = 'task_e30a42047d91'
  const db = {
    getTask: (id: string) =>
      id === taskId
        ? {
            status: 'failed',
            spec: 'Adresse de départ du portail https://supplier.example/'
          }
        : undefined,
    getDispatchContext: (id: string) =>
      id === taskId ? { id: 'dispatch_1', status: 'failed' } : undefined,
    getWorkerDispatch: () => ({ state: 'failed' })
  }
  const runtime = { getOrchestrationDb: () => db } as unknown as Parameters<
    typeof nextConnectorRequestTask
  >[0]
  const store: ConnectorRequestRevisions = { revisionForOrigin: () => 0, read: () => null }

  expect(
    await nextConnectorRequestTask(
      runtime,
      'https://supplier.example',
      'run_demo',
      'https://supplier.example/account',
      store
    )
  ).toEqual({ id: 'task_b2eee59031ff', revision: 1 })
  expect(
    await nextConnectorRequestTask(
      runtime,
      'https://supplier.example',
      'run_demo',
      'https://supplier.example/',
      store
    )
  ).toEqual({ id: taskId, revision: 0 })
})
