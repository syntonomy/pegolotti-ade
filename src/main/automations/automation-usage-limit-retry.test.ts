import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  EVENT_ONLY_SCHEDULE,
  type AutomationRunEvent
} from '../../shared/automation-event-triggers'
import { removeTreeSync } from '../../shared/file-write/windows-transient-lock-removal'
import type { AutomationOnceEffects } from './automation-trigger-runs'
import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import { AutomationService } from './automation-service'
import { createBotAutomationDispatcher } from './bot-automation-launch'
import { usageLimitedRunEnd } from './automation-usage-limit-retry'
import {
  fakeResults,
  fakeSessions,
  seedBot,
  seedBotAutomation
} from './bot-automation.test-fixture'

vi.mock('electron', () => ({
  app: { getPath: () => testState.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (plaintext: string) => Buffer.from(`encrypted:${plaintext}`, 'utf-8'),
    decryptString: (ciphertext: Buffer) => ciphertext.toString('utf-8').slice('encrypted:'.length)
  }
}))

const HOUR = 60 * 60_000

describe('usage-limited bot runs', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-usage-limit-retry-test-'))
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-02T08:00:00'))
  })

  afterEach(async () => {
    await closeTestStores()
    vi.useRealTimers()
    removeTreeSync(testState.dir)
  })

  it("runs a wait's event run again in its own row once the limit resets, and only once", async () => {
    const store = await createStore()
    const bot = seedBot(store, { paused: false })
    const automation = seedBotAutomation(
      store,
      bot,
      { runsIn: 'chat' },
      {
        ...EVENT_ONLY_SCHEDULE,
        on: [{ id: 't1', source: 'slack', event: 'message', subject: 'T1:C1:1.01' }],
        once: {}
      }
    )
    const sessions = fakeSessions()
    const { results, endTurn } = fakeResults()
    results.deliver.mockImplementation(async ({ ended, usageLimitAttempt }) =>
      'usageLimited' in ended && ended.usageLimited && usageLimitAttempt
        ? usageLimitedRunEnd(ended.usageLimited, usageLimitAttempt, Date.now())
        : { status: 'completed' }
    )
    const service = new AutomationService(store, {
      tickMs: 60_000,
      botDispatcher: createBotAutomationDispatcher(sessions, results)
    })
    service.once = {
      expire: vi.fn<AutomationOnceEffects['expire']>(),
      remove: vi.fn<AutomationOnceEffects['remove']>(async (id) => store.deleteAutomation(id))
    }
    service.start()
    const event = (key: string): AutomationRunEvent => ({
      triggerId: 't1',
      source: 'slack',
      event: 'message',
      key,
      subject: 'T1:C1:1.01',
      occurredAt: Date.now()
    })

    const run = await service.runForEvent(automation.id, event('K1'))
    endTurn({ outcome: 'failure', message: '', usageLimited: { resetsAt: Date.now() + 2 * HOUR } })
    await vi.waitFor(() =>
      expect(store.listAutomationRuns(automation.id)).toMatchObject([
        { id: run!.id, status: 'skipped_unavailable', errorCode: 'usageLimited' }
      ])
    )
    // The wait keeps its one run: another event starts nothing, and it is not deleted.
    expect(await service.runForEvent(automation.id, event('K2'))).toBeNull()
    await vi.advanceTimersByTimeAsync(HOUR)
    expect(sessions.sendToChat).toHaveBeenCalledOnce()
    expect(store.listAutomations().some((entry) => entry.id === automation.id)).toBe(true)

    await vi.advanceTimersByTimeAsync(HOUR + 2 * 60_000)
    expect(sessions.sendToChat).toHaveBeenCalledTimes(2)
    expect(store.listAutomationRuns(automation.id)).toMatchObject([
      { id: run!.id, status: 'dispatched', event: { key: 'K1' } }
    ])
    await vi.advanceTimersByTimeAsync(3 * HOUR)
    expect(sessions.sendToChat).toHaveBeenCalledTimes(2)

    endTurn({ outcome: 'success', message: 'Done.' })
    await vi.advanceTimersByTimeAsync(60_000)
    expect(store.listAutomations().some((entry) => entry.id === automation.id)).toBe(false)
  })

  it('folds a later event on the same subject into the run waiting out the limit', async () => {
    const store = await createStore()
    const bot = seedBot(store, { paused: false })
    const automation = seedBotAutomation(
      store,
      bot,
      { runsIn: 'chat' },
      {
        ...EVENT_ONLY_SCHEDULE,
        on: [{ id: 't1', source: 'slack', event: 'message', subject: 'T1:C1:1.01' }]
      }
    )
    const sessions = fakeSessions()
    const { results, endTurn } = fakeResults()
    results.deliver.mockImplementation(async ({ ended, usageLimitAttempt }) =>
      'usageLimited' in ended && ended.usageLimited && usageLimitAttempt
        ? usageLimitedRunEnd(ended.usageLimited, usageLimitAttempt, Date.now())
        : { status: 'completed' }
    )
    const service = new AutomationService(store, {
      tickMs: 60_000,
      botDispatcher: createBotAutomationDispatcher(sessions, results)
    })
    service.start()
    const event = (key: string): AutomationRunEvent => ({
      triggerId: 't1',
      source: 'slack',
      event: 'message',
      key,
      subject: 'T1:C1:1.01',
      occurredAt: Date.now()
    })

    const run = await service.runForEvent(automation.id, event('K1'))
    endTurn({ outcome: 'failure', message: '', usageLimited: { resetsAt: Date.now() + HOUR } })
    await vi.waitFor(() =>
      expect(store.listAutomationRuns(automation.id)).toMatchObject([
        { id: run!.id, status: 'skipped_unavailable', errorCode: 'usageLimited' }
      ])
    )
    await vi.advanceTimersByTimeAsync(60_000)
    expect((await service.runForEvent(automation.id, event('K2')))?.id).toBe(run!.id)

    await vi.advanceTimersByTimeAsync(HOUR + 60_000)
    expect(sessions.sendToChat).toHaveBeenCalledTimes(2)
    expect(store.listAutomationRuns(automation.id)).toMatchObject([
      { id: run!.id, status: 'dispatched', event: { key: 'K2' } }
    ])
  })
})
