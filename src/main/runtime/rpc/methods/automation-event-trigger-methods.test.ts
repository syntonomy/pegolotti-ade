import '../dispatch/testing/unused-default-rpc-methods.test-fixture'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { removeTreeSync } from '../../../../shared/file-write/windows-transient-lock-removal'
import { seedBot } from '../../../automations/bot-automation.test-fixture'
import {
  closeTestStores,
  createStore,
  testState
} from '../../../persistence/persistence-test-harness'
import { RpcDispatcher } from '../dispatcher'
import type { RpcRequest } from '../core'
import { OrcaRuntimeService } from '../../orca-runtime'
import { AUTOMATION_METHODS } from './automations/automations'

const ON = [{ id: 'on-1', source: 'slack', event: 'mentioned', in: ['C1'] }]
const CREATE = {
  name: 'Deploy pings',
  prompt: 'Answer it',
  agentId: 'codex',
  bot: { botId: 'bot-1', runsIn: 'new', resultsTo: 'chat' },
  rrule: 'FREQ=DAILY;BYHOUR=0;BYMINUTE=0',
  dtstart: 1
}

function request(method: string, params: unknown): RpcRequest {
  return { id: 'req-1', authToken: 'tok', method, params }
}

function setup() {
  const store = createStore()
  seedBot(store, { slack: { appId: 'A1', teamId: 'T1' } })
  const runtime = new OrcaRuntimeService(store)
  return { store, dispatcher: new RpcDispatcher({ runtime, methods: AUTOMATION_METHODS }) }
}

describe('automation event triggers over RPC', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-automation-event-rpc-'))
  })

  afterEach(async () => {
    await closeTestStores()
    removeTreeSync(testState.dir)
  })

  it('persists event rules and removes them when the caller clears the set', async () => {
    const { store, dispatcher } = setup()

    const created = await dispatcher.dispatch(request('automation.create', { ...CREATE, on: ON }))
    expect(created).not.toHaveProperty('error')
    const [saved] = store.listAutomations()
    expect(saved).toMatchObject({
      name: 'Deploy pings',
      on: [{ id: 'on-1', source: 'slack', event: 'mentioned', in: ['C1'] }]
    })

    const updated = await dispatcher.dispatch(
      request('automation.update', { id: saved!.id, updates: { on: [] } })
    )
    expect(updated).not.toHaveProperty('error')
    expect(store.listAutomations().find((entry) => entry.id === saved!.id)).not.toHaveProperty('on')
  })

  it.each([
    ['an event it does not know', { event: 'pinged' }],
    ['a filter it cannot read', { from: 'members' }],
    ['a filter that is not text', { subject: 123 }]
  ])('refuses %s rather than widening the rule', async (_, change) => {
    const { store, dispatcher } = setup()
    await expect(
      dispatcher.dispatch(
        request('automation.create', { ...CREATE, on: [{ ...ON[0], ...change }] })
      )
    ).resolves.toMatchObject({ ok: false, error: { code: 'invalid_argument' } })
    expect(store.listAutomations()).toEqual([])
  })
})
