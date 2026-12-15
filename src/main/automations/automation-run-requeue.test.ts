import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import {
  EVENT_ONLY_SCHEDULE,
  type AutomationRunEvent
} from '../../shared/automation-event-triggers'
import { removeTreeSync } from '../../shared/file-write/windows-transient-lock-removal'
import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import type { Store } from '../persistence/loading-store/store'
import type { Bot } from '../../shared/bot-types'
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

const slackEvent = (key: string): AutomationRunEvent => ({
  triggerId: 't1',
  source: 'slack',
  event: 'message',
  key,
  subject: 'T1:C1:1.01',
  occurredAt: Date.now()
})

function seedEventAutomation(store: Store, bot: Bot) {
  return seedBotAutomation(
    store,
    bot,
    { runsIn: 'chat' },
    {
      ...EVENT_ONLY_SCHEDULE,
      on: [{ id: 't1', source: 'slack', event: 'message', subject: 'T1:C1:1.01' }]
    }
  )
}

function startService(store: Store) {
  const sessions = fakeSessions()
  const { results, endTurn } = fakeResults()
  results.deliver.mockImplementation(async ({ ended, usageLimitAttempt }) =>
    'usageLimited' in ended && ended.usageLimited && usageLimitAttempt
      ? usageLimitedRunEnd(ended.usageLimited, usageLimitAttempt, Date.now())
      : { status: 'completed' }
  )
  const service = new AutomationService(store, {
    tickMs: 60_000,
    botDispatcher: createBotAutomationDispatcher(sessions, results),
    terminalObserver: {
      resolveRunTerminal: () => null,
      observeCompletion: () => new Promise(() => {})
    }
  })
  service.start()
  return { service, sessions, endTurn }
}

describe('automation runs a restart or a refusal caught', () => {
  beforeEach(() => {
    testState.dir = mkdtempSync(join(tmpdir(), 'orca-run-requeue-test-'))
    vi.useFakeTimers()
    vi.setSystemTime(new Date('2026-11-02T08:00:00'))
  })

  afterEach(async () => {
    await closeTestStores()
    vi.useRealTimers()
    removeTreeSync(testState.dir)
  })

  it('runs once an event run or a retry claimed before its dispatcher was called, never one delivering', async () => {
    const store = await createStore()
    const bot = seedBot(store, { paused: false })
    const claimed = seedEventAutomation(store, bot)
    const delivering = seedEventAutomation(store, bot)
    const lost = store.createAutomationRun(claimed, Date.now(), 'event', slackEvent('K1'))
    store.updateAutomationRun({ runId: lost.id, status: 'dispatching', dispatchPhase: 'claimed' })
    const sent = store.createAutomationRun(delivering, Date.now(), 'event', slackEvent('K2'))
    store.updateAutomationRun({
      runId: sent.id,
      status: 'dispatching',
      dispatchPhase: 'delivering'
    })

    // A retry keeps its first attempt's launch time.
    const retried = seedEventAutomation(store, bot)
    const retry = store.createAutomationRun(retried, Date.now(), 'event', slackEvent('K3'))
    store.updateAutomationRun({
      runId: retry.id,
      status: 'dispatching',
      dispatchPhase: 'claimed',
      launchedAt: Date.now() - HOUR,
      usageLimitAttempt: 2
    })

    const { service, sessions } = startService(store)
    await vi.advanceTimersByTimeAsync(5 * 60_000)

    expect(sessions.sendToChat).toHaveBeenCalledTimes(2)
    expect(store.listAutomationRuns(claimed.id)).toMatchObject([
      { id: lost.id, status: 'dispatched', usageLimitAttempt: 1 }
    ])
    expect(store.listAutomationRuns(retried.id)).toMatchObject([
      { id: retry.id, status: 'dispatched', usageLimitAttempt: 2 }
    ])
    expect(store.listAutomationRuns(delivering.id)).toMatchObject([
      { id: sent.id, status: 'dispatching' }
    ])
    service.stop()
  })

  it('backs off a retry its launch keeps holding, says why it waits, then skips it', async () => {
    const store = await createStore()
    const bot = seedBot(store, { paused: false })
    const automation = seedEventAutomation(store, bot)
    const { service, sessions, endTurn } = startService(store)
    const run = await service.runForEvent(automation.id, slackEvent('K1'))
    endTurn({ outcome: 'failure', message: '', usageLimited: { resetsAt: Date.now() + HOUR } })
    await vi.waitFor(() =>
      expect(store.listAutomationRuns(automation.id)).toMatchObject([
        { id: run!.id, errorCode: 'usageLimited' }
      ])
    )
    // The store says the distro runs, but the runtime holds every launch.
    sessions.sendToChat.mockRejectedValue(new Error('terminal_held_wsl_distro_stopped:Ubuntu'))

    await vi.advanceTimersByTimeAsync(HOUR + 90_000)
    expect(sessions.sendToChat).toHaveBeenCalledTimes(2)
    expect(store.listAutomationRuns(automation.id)).toMatchObject([
      {
        status: 'skipped_unavailable',
        errorCode: 'usageLimited',
        errorParams: { attempt: 1, reason: 'wslDistroStopped', distro: 'Ubuntu' }
      }
    ])

    await vi.advanceTimersByTimeAsync(8 * HOUR)
    expect(sessions.sendToChat).toHaveBeenCalledTimes(14)
    expect(store.listAutomationRuns(automation.id)).toMatchObject([
      { status: 'skipped_unavailable', errorCode: 'wslDistroStopped' }
    ])
    await vi.advanceTimersByTimeAsync(8 * HOUR)
    expect(sessions.sendToChat).toHaveBeenCalledTimes(14)
    service.stop()
  })
})
