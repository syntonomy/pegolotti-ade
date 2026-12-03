import { expect, it } from 'vitest'
import { mergeWorldOrchestratedActors } from './world-orchestrated-work'
import type { PegolottiOrchestratedWork } from '../../../../../shared/pegolotti-orchestrated-work'

it('keeps the browser bound to the unique verified task conversation of the active profile', () => {
  const work: PegolottiOrchestratedWork = {
    profileId: 'restaurant',
    runId: 'run_connectors',
    taskId: 'task_aa1122334455',
    dispatchId: 'ctx_0123456789ab',
    role: 'connectors',
    state: 'working',
    conversation: { sessionId: 'chat-connector', worktreeId: 'worktree-connector' },
    task: {
      kind: 'connector-request',
      card: {
        kind: 'connector-request',
        profileId: 'restaurant',
        name: 'Comptoir de recette',
        agent: 'started',
        task: { runId: 'run_connectors', taskId: 'task_aa1122334455', status: 'dispatched' }
      }
    }
  }
  expect(mergeWorldOrchestratedActors([], 'restaurant', [work])[0]?.taskBrowser).toEqual({
    profileId: 'restaurant',
    runId: 'run_connectors',
    taskId: 'task_aa1122334455',
    dispatchId: 'ctx_0123456789ab',
    sessionId: 'chat-connector',
    worktreeId: 'worktree-connector'
  })
  const alsoActive = {
    ...work,
    dispatchId: 'ctx_abcdef012345',
    conversation: { sessionId: 'other-chat', worktreeId: 'other-worktree' }
  }
  expect(
    mergeWorldOrchestratedActors([], 'restaurant', [work, alsoActive])[0]?.taskBrowser
  ).toBeUndefined()
  expect(mergeWorldOrchestratedActors([], 'autre-restaurant', [work])).toEqual([])
})
