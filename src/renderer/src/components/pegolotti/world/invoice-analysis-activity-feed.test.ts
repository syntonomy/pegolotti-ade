import { expect, it, vi } from 'vitest'
import type { PegolottiInvoiceAnalysisUpdate } from '../../../../../shared/pegolotti-invoice-analysis-activity'
import { subscribeToInvoiceAnalysisActivity } from './invoice-analysis-activity-feed'

const profile = vi.hoisted(() => ({ activeOrcaProfileId: 'restaurant' }))
vi.mock('@/store', () => ({ useAppStore: { getState: () => profile } }))

it('keeps live invoice activity newer than the initial read and discards inactive profiles', async () => {
  const activity = {
    batchId: 'lot-factures',
    supplierId: 'metro',
    startedAt: '2026-11-22T00:00:00.000Z',
    total: 4,
    completed: 1
  } as const
  const initial = Promise.withResolvers<PegolottiInvoiceAnalysisUpdate>()
  const unsubscribe = vi.fn()
  const onChange = vi.fn()
  let publish = (_update: PegolottiInvoiceAnalysisUpdate): void => {}
  vi.stubGlobal('window', {
    api: {
      pegolotti: {
        invoiceAnalysisActivity: () => initial.promise,
        onInvoiceAnalysisActivity: (callback: typeof publish) => {
          publish = callback
          return unsubscribe
        }
      }
    }
  })

  const stop = subscribeToInvoiceAnalysisActivity('restaurant', onChange)
  try {
    publish({ profileId: 'other', activity })
    expect(onChange).not.toHaveBeenCalled()

    publish({ profileId: 'restaurant', activity })
    initial.resolve({ profileId: 'restaurant', activity: { ...activity, completed: 0 } })
    await initial.promise
    expect(onChange.mock.calls).toEqual([[{ profileId: 'restaurant', activity }]])

    const parked = {
      profileId: 'restaurant',
      activity: null,
      backlog: {
        supplierId: 'metro',
        waiting: 1,
        reprocessing: 0,
        parked: 1
      }
    } as const
    publish(parked)
    profile.activeOrcaProfileId = 'other'
    publish({ profileId: 'restaurant', activity })
    expect(onChange.mock.calls).toEqual([[{ profileId: 'restaurant', activity }], [parked]])
  } finally {
    stop()
    profile.activeOrcaProfileId = 'restaurant'
    vi.unstubAllGlobals()
  }

  publish({ profileId: 'restaurant', activity })
  expect(onChange).toHaveBeenCalledTimes(2)
  expect(unsubscribe).toHaveBeenCalled()
})

it('shares the observed activity between visible surfaces until the last reader closes', async () => {
  const activity = {
    batchId: 'lot-metro',
    supplierId: 'metro',
    startedAt: '2026-11-22T00:00:00Z',
    completed: 3,
    total: 5
  } as const
  const initial = { profileId: 'restaurant', activity }
  const read = vi.fn(async () => initial)
  const stopHost = vi.fn()
  const listen = vi.fn(() => stopHost)
  const team = vi.fn()
  const scene = vi.fn()
  vi.stubGlobal('window', {
    api: { pegolotti: { invoiceAnalysisActivity: read, onInvoiceAnalysisActivity: listen } }
  })

  const closeTeam = subscribeToInvoiceAnalysisActivity('restaurant', team)
  await Promise.resolve()
  await Promise.resolve()
  const closeScene = subscribeToInvoiceAnalysisActivity('restaurant', scene)
  try {
    expect(team).toHaveBeenCalledWith(initial)
    expect(scene).toHaveBeenCalledWith(initial)
    expect(read).toHaveBeenCalledTimes(1)
    expect(listen).toHaveBeenCalledTimes(1)
    closeTeam()
    expect(stopHost).not.toHaveBeenCalled()
  } finally {
    closeTeam()
    closeScene()
    vi.unstubAllGlobals()
  }
  expect(stopHost).toHaveBeenCalledOnce()
})
