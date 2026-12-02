import { expect, it } from 'vitest'
import type {
  PegolottiWebActivityEvent,
  PegolottiWebActivity
} from '../../../../shared/pegolotti-mobile'
import { RuntimeSubscriptionRegistry } from '../../client/runtime-subscription-registry'
import type { RpcContext } from '../core'
import { bindPegolottiMobileSuppliers, PEGOLOTTI_MOBILE_METHODS } from './pegolotti-mobile'
import { notifyPegolottiWebActivity } from './pegolotti-mobile-activity'

function mobileContext(profileId: string, signal?: AbortSignal) {
  const subscriptions = new RuntimeSubscriptionRegistry()
  const runtime = {
    registerSubscriptionCleanup: subscriptions.register.bind(subscriptions),
    cleanupSubscription: subscriptions.cleanup.bind(subscriptions)
  } as unknown as RpcContext['runtime']
  return {
    runtime,
    signal,
    connectionId: 'fixture-browser-socket',
    pairedDeviceId: 'fixture-browser-key',
    callerScope: { kind: 'mobile', pegolottiWeb: true, pegolottiWebProfileId: profileId }
  } satisfies RpcContext
}

const subscribe = PEGOLOTTI_MOBILE_METHODS[1]
const suppliers = () => ({}) as ReturnType<Parameters<typeof bindPegolottiMobileSuppliers>[1]>

it('sends committed progress only to the paired profile until the open socket is revoked', async () => {
  const controller = new AbortController()
  const context = mobileContext('profile-a', controller.signal)
  const initial = Promise.withResolvers<void>()
  const changed = Promise.withResolvers<void>()
  let activity: PegolottiWebActivity = {
    metro: { status: 'running', saved: 1, expected: 4 },
    invoiceAnalysis: null,
    productReview: null
  }
  bindPegolottiMobileSuppliers(context.runtime, suppliers, 'profile-a', async () => activity)
  const updates: unknown[] = []
  const subscription = subscribe.handler({}, context, (update) => {
    updates.push(update)
    if (updates.length === 1) {
      initial.resolve()
    } else {
      changed.resolve()
    }
  })
  await initial.promise
  activity = {
    ...activity,
    metro: { status: 'blocked', saved: 2, expected: 4, reason: 'portal-restricted' }
  }
  notifyPegolottiWebActivity(context.runtime, 'another-profile')
  await Promise.resolve()
  expect(updates).toHaveLength(1)
  notifyPegolottiWebActivity(context.runtime, 'profile-a')
  await changed.promise
  controller.abort()
  await subscription
  notifyPegolottiWebActivity(context.runtime, 'profile-a')
  expect(updates).toEqual([
    {
      type: 'snapshot',
      activity: {
        metro: { status: 'running', saved: 1, expected: 4 },
        invoiceAnalysis: null,
        productReview: null
      }
    },
    {
      type: 'snapshot',
      activity: {
        metro: { status: 'blocked', saved: 2, expected: 4, reason: 'portal-restricted' },
        invoiceAnalysis: null,
        productReview: null
      }
    }
  ] satisfies PegolottiWebActivityEvent[])
})

it('fences out reads from a replaced profile before a pending snapshot can be delivered', async () => {
  const context = mobileContext('original-profile')
  const pending = Promise.withResolvers<PegolottiWebActivity>()
  const started = Promise.withResolvers<void>()
  bindPegolottiMobileSuppliers(context.runtime, suppliers, 'original-profile', () => {
    started.resolve()
    return pending.promise
  })
  const frames: unknown[] = []
  const subscription = subscribe.handler({}, context, (frame) => frames.push(frame))
  await started.promise
  bindPegolottiMobileSuppliers(context.runtime, suppliers, 'replacement-profile', async () => ({
    metro: null,
    invoiceAnalysis: null,
    productReview: null
  }))
  pending.resolve({
    metro: { status: 'complete', saved: 14, expected: 14 },
    invoiceAnalysis: null,
    productReview: null
  })
  await subscription
  expect(frames).toEqual([{ type: 'end' }])
  await expect(subscribe.handler({}, context, () => {})).rejects.toMatchObject({
    code: 'forbidden'
  })
})
