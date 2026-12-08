import { expect, it } from 'vitest'
import type { AgentJournalRenderItem } from '../../shared/agent-session/journal/agent-session-journal-types'
import { createConnectorProgressReader } from './connector-progress-reader'
import { page, scope, tool } from './connector-progress.test-fixture'

function plan(sequence: number, status: string): AgentJournalRenderItem {
  const head = JSON.stringify({ plan: [{ step: 'Préparer les lecteurs', status }] })
  return {
    itemId: `plan-${sequence}`,
    sequence,
    revision: 1,
    observedAt: sequence * 100,
    body: {
      kind: 'status',
      text: 'codex · notification:turn/plan/updated',
      providerFrame: {
        provider: 'codex',
        kind: 'notification:turn/plan/updated',
        payload: { head, digest: 'fictional', truncated: false, byteLength: head.length }
      }
    }
  }
}

it('projects the lead’s native checklist across journal updates without promoting claims to supplier proof', async () => {
  const initial = plan(1, 'in_progress')
  const child = { ...plan(2, 'completed'), agentId: 'native-child' }
  const completed = plan(3, 'completed')
  const revised = { ...completed, revision: 2 }
  if (revised.body.kind === 'status' && revised.body.providerFrame) {
    revised.body = {
      ...revised.body,
      providerFrame: {
        ...revised.body.providerFrame,
        payload: { ...revised.body.providerFrame.payload, truncated: true }
      }
    }
  }
  const first = page('worker', [initial, child])
  const second = page('worker', [completed], 'after')
  second.page.removedItemIds = [initial.itemId]
  const third = page('worker', [revised], 'after')
  const pages = [first, second, third, page('another-worker', [])]
  let now = 0
  const read = createConnectorProgressReader(
    async () => pages.shift()!,
    () => now
  )
  expect((await read(scope)).agentPlan?.tasks).toEqual([
    { content: 'Préparer les lecteurs', status: 'in_progress' }
  ])
  now += 3_001
  const updated = await read(scope)
  expect(updated.agentPlan?.tasks).toEqual([
    { content: 'Préparer les lecteurs', status: 'completed' }
  ])
  expect(updated.capabilities.find((entry) => entry.id === 'catalogue')?.state).toBe('pending')
  now += 3_001
  expect((await read(scope)).agentPlan).toBeUndefined()
  expect(
    (await read({ ...scope, dispatchId: 'ctx_222222222222', sessionId: 'another-worker' }))
      .agentPlan
  ).toBeUndefined()
})

it('projects only an acknowledged Pegolotti plan when the provider has no native plan tool', async () => {
  const input = { plan: [{ step: 'Corriger le lecteur', status: 'in_progress' }] }
  const refused = tool(1, 'mettre_a_jour_plan_connecteur', { code: 'unavailable' }, input)
  const accepted = tool(
    2,
    'functions.mettre_a_jour_plan_connecteur',
    { status: 'plan-recorded' },
    input
  )
  const read = createConnectorProgressReader(async () => page('worker', [refused, accepted]))
  expect((await read(scope)).agentPlan?.tasks).toEqual([
    { content: 'Corriger le lecteur', status: 'in_progress' }
  ])
  const refusedOnly = createConnectorProgressReader(async () => page('worker', [refused]))
  expect((await refusedOnly(scope)).agentPlan).toBeUndefined()
})
