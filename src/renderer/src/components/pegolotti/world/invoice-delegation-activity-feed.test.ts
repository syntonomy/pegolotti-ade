import { expect, it, vi } from 'vitest'
import { createOrcaSessionId } from '../../../../../shared/agent-session/identity/orca-session-address'
import type { PegolottiInvoiceDelegationActivityUpdate } from '../../../../../shared/pegolotti-invoice-delegation-link'
import { subscribeToInvoiceDelegationActivity } from './invoice-delegation-activity-feed'

const profile = vi.hoisted(() => ({ activeOrcaProfileId: 'restaurant' }))
vi.mock('@/store', () => ({ useAppStore: { getState: () => profile } }))
vi.mock('@/lib/bot-catalog-snapshot', () => ({ subscribeToBotChanges: () => () => {} }))

it('shares a scoped native completion after the assignment has been recorded', async () => {
  const active = {
    profileId: 'restaurant' as const,
    runId: 'native-run',
    taskId: 'native-task',
    dispatchId: 'native-assignment',
    supplierId: 'metro' as const,
    supplierName: 'METRO',
    recipientBotId: 'bot-invoices',
    recipientSessionId: '25d15038-a4f7-4cde-9816-a313b4dc4e7c',
    senderSessionId: createOrcaSessionId(() => 'e68ac866-a5c1-47fa-86b0-b34ed7d43f8d'),
    coordinatorSessionId: 'e68ac866-a5c1-47fa-86b0-b34ed7d43f8d',
    taskStatus: 'dispatched' as const,
    dispatchStatus: 'dispatched' as const
  }
  let available: PegolottiInvoiceDelegationActivityUpdate = {
    profileId: 'restaurant',
    activity: null
  }
  let record = (_profile: string) => {}
  let worker = (_event: { sessionId: string }) => {}
  const team = vi.fn()
  const scene = vi.fn()
  vi.stubGlobal('window', {
    api: {
      pegolotti: {
        invoiceDelegationActivity: async () => available,
        onInvoiceDelegationRecorded: (listener: typeof record) => {
          record = listener
          return () => {}
        }
      },
      runtime: {
        onOrchestrationSessionWorkersChanged: (listener: typeof worker) => {
          worker = listener
          return () => {}
        }
      }
    }
  })
  const closeTeam = subscribeToInvoiceDelegationActivity('restaurant', team)
  const closeScene = subscribeToInvoiceDelegationActivity('restaurant', scene)
  try {
    await vi.waitFor(() => expect(scene).toHaveBeenLastCalledWith(null))
    available = { profileId: 'restaurant', activity: active }
    record('another-restaurant')
    await Promise.resolve()
    expect(scene).toHaveBeenLastCalledWith(null)

    record('restaurant')
    await vi.waitFor(() =>
      expect(team).toHaveBeenLastCalledWith(
        expect.objectContaining({ dispatchId: 'native-assignment', taskStatus: 'dispatched' })
      )
    )
    const completed = {
      ...active,
      taskStatus: 'completed' as const,
      dispatchStatus: 'completed' as const
    }
    available = { profileId: 'restaurant', activity: completed }
    worker({ sessionId: active.recipientSessionId })
    await Promise.resolve()
    expect(scene).toHaveBeenLastCalledWith(expect.objectContaining({ taskStatus: 'dispatched' }))
    worker({ sessionId: active.coordinatorSessionId })
    await vi.waitFor(() =>
      expect(scene).toHaveBeenLastCalledWith(
        expect.objectContaining({ dispatchId: 'native-assignment', taskStatus: 'completed' })
      )
    )
    expect(team).toHaveBeenLastCalledWith(completed)

    profile.activeOrcaProfileId = 'another-restaurant'
    available = { profileId: 'restaurant', activity: null }
    worker({ sessionId: active.coordinatorSessionId })
    await Promise.resolve()
    expect(team).toHaveBeenLastCalledWith(completed)
  } finally {
    closeTeam()
    closeScene()
    profile.activeOrcaProfileId = 'restaurant'
    vi.unstubAllGlobals()
  }
})
