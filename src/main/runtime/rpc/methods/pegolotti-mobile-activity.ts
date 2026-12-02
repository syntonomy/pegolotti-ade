import type {
  PegolottiWebActivity,
  PegolottiWebActivityEvent
} from '../../../../shared/pegolotti-mobile'
import type { RpcContext } from '../core'

type Runtime = RpcContext['runtime']
type ActivityObserver = { refresh: () => void; stop: () => void }
type ActivityBinding = {
  profileId: string
  read: () => Promise<PegolottiWebActivity>
  observers: Set<ActivityObserver>
}

const desktopActivities = new WeakMap<Runtime, ActivityBinding>()
let nextSubscription = 0

export function bindPegolottiWebActivity(
  runtime: Runtime,
  profileId?: string,
  read?: () => Promise<PegolottiWebActivity>
): void {
  const previous = desktopActivities.get(runtime)
  if (profileId && read) {
    desktopActivities.set(runtime, { profileId, read, observers: new Set() })
  } else {
    desktopActivities.delete(runtime)
  }
  for (const observer of previous?.observers ?? []) {
    observer.stop()
  }
}

export function notifyPegolottiWebActivity(runtime: Runtime, profileId: string): void {
  const binding = desktopActivities.get(runtime)
  if (binding?.profileId === profileId) {
    for (const observer of binding.observers) {
      observer.refresh()
    }
  }
}

export async function readPegolottiPairedWebActivity(
  runtime: Runtime,
  profileId: string
): Promise<PegolottiWebActivity | undefined> {
  const binding = desktopActivities.get(runtime)
  if (binding?.profileId !== profileId) {
    return undefined
  }
  const activity = await binding.read()
  if (desktopActivities.get(runtime) !== binding) {
    throw Object.assign(new Error('Le profil Pegolotti a changé.'), { code: 'forbidden' })
  }
  return activity
}

export async function followPegolottiWebActivity(
  { runtime, connectionId, requestId, signal }: RpcContext,
  profileId: string,
  emit: (frame: PegolottiWebActivityEvent) => void
): Promise<void> {
  const binding = desktopActivities.get(runtime)
  if (!connectionId || binding?.profileId !== profileId) {
    throw Object.assign(new Error('L’activité du bureau est indisponible.'), { code: 'forbidden' })
  }
  if (signal?.aborted) {
    return
  }
  const subscriptionId = `pegolotti-web-activity-${connectionId}-${++nextSubscription}`
  await new Promise<void>((resolve) => {
    let pending = false
    let reading = false
    let closed = false
    let previous: string | undefined
    const underBinding = () =>
      !closed && !signal?.aborted && desktopActivities.get(runtime) === binding
    const stop = () => runtime.cleanupSubscription(subscriptionId)
    const readLatest = async () => {
      reading = true
      try {
        while (pending && underBinding()) {
          pending = false
          const activity = await binding.read()
          if (!underBinding()) {
            return
          }
          const key = JSON.stringify(activity)
          if (key !== previous) {
            previous = key
            emit({ type: 'snapshot', activity })
          }
        }
      } catch {
        stop()
      } finally {
        reading = false
      }
    }
    const observer = {
      refresh: () => {
        pending = true
        if (!reading) {
          void readLatest()
        }
      },
      stop
    }
    runtime.registerSubscriptionCleanup(
      subscriptionId,
      () => {
        closed = true
        binding.observers.delete(observer)
        signal?.removeEventListener('abort', stop)
        try {
          if (!signal?.aborted) {
            emit({ type: 'end' })
          }
        } finally {
          resolve()
        }
      },
      connectionId,
      requestId
    )
    signal?.addEventListener('abort', stop, { once: true })
    binding.observers.add(observer)
    observer.refresh()
  })
}
