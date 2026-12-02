import { afterEach, expect, it, vi } from 'vitest'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeTestStores, createStore, testState } from '../persistence/persistence-test-harness'
import { AutomationService } from './automation-service'

vi.mock('electron', () => ({ app: { getPath: () => testState.dir } }))

afterEach(async () => {
  vi.useRealTimers()
  await closeTestStores()
  rmSync(testState.dir, { recursive: true, force: true })
})

it('retains one native collection when a manual run overlaps the hourly slot', async () => {
  testState.dir = mkdtempSync(join(tmpdir(), 'pegolotti-automation-overlap-'))
  vi.useFakeTimers()
  vi.setSystemTime(new Date('2026-05-13T09:59:40Z'))
  const store = await createStore()
  const automation = store.createAutomation({
    action: { kind: 'supplier-collection', supplierId: 'bullays' },
    name: 'Collecte Bullay’s',
    prompt: '',
    agentId: 'codex',
    projectId: '',
    workspaceMode: 'existing',
    timezone: 'UTC',
    timezoneExplicit: true,
    dtstart: Date.parse('2026-05-13T10:00:00Z'),
    rrule: 'FREQ=HOURLY;INTERVAL=1'
  })
  const collectionStarted = Promise.withResolvers<void>()
  const finishCollection = Promise.withResolvers<void>()
  const service = new AutomationService(store, {
    actionDispatcher: async () => {
      collectionStarted.resolve()
      await finishCollection.promise
      return {
        status: 'completed',
        supplierCollection: {
          supplierId: 'bullays',
          priceCount: 12,
          invoiceCount: 2,
          priceChanges: 3
        }
      }
    }
  })
  try {
    service.start()
    const manual = await service.runNow(automation.id)
    await collectionStarted.promise
    await vi.advanceTimersByTimeAsync(60_000)
    expect((await service.runNow(automation.id)).id).toBe(manual.id)
    finishCollection.resolve()
    await vi.waitFor(() => {
      expect(store.listAutomationRuns(automation.id)).toMatchObject([
        { id: manual.id, status: 'completed', supplierCollection: { invoiceCount: 2 } }
      ])
      expect(store.listAutomations()[0]?.nextRunAt).toBe(Date.parse('2026-05-13T11:00:00Z'))
    })
  } finally {
    finishCollection.resolve()
    service.stop()
  }
})
