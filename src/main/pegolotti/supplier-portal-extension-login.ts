import type { getSupplierBrowserProvider } from './browser-extension/supplier-browser-provider'
import { z } from 'zod'
import { isSupplierLoginComplete } from './supplier-login-completion'
import {
  supplierPortalLoginObservation,
  type SupplierPortalLoginHandle,
  type SupplierPortalLoginObservation
} from './supplier-portal-login-observation'

type SupplierBrowserProvider = NonNullable<ReturnType<typeof getSupplierBrowserProvider>>
export type SupplierPortalExtensionLoginHandle = SupplierPortalLoginHandle & { cancel(): void }

const loginObservation = z.object({
  url: z.string().url(),
  challenge: z.boolean(),
  signOut: z.boolean(),
  signOutHosts: z.array(z.string().max(253)).max(16).optional(),
  loading: z.boolean()
})

export type SupplierPortalExternalLoginObserver = {
  opened(page: SupplierPortalLoginHandle): void
  observed(
    page: SupplierPortalLoginHandle,
    observation: SupplierPortalLoginObservation
  ): Promise<void>
  closed(page: SupplierPortalLoginHandle): void
  failed(page: SupplierPortalLoginHandle): void
}

const observationScript = `(() => ({
  ...(${supplierPortalLoginObservation}),
  url: window.location.href,
  loading: document.readyState === 'loading'
}))()`

export async function openExtensionSupplierLogin(input: {
  provider: SupplierBrowserProvider
  destination: string
  origin: string
  lifetime: AbortSignal
  isCurrent: () => boolean
  onReturn: () => void
  onObservation: (observation: SupplierPortalLoginObservation) => void
  observer?: SupplierPortalExternalLoginObserver
}): Promise<SupplierPortalExtensionLoginHandle> {
  input.lifetime.throwIfAborted()
  const { tabId } = await input.provider.open(input.destination, input.lifetime)
  input.lifetime.throwIfAborted()
  let closed = false
  let sawChallenge = false
  let failures = 0
  let timer: ReturnType<typeof setTimeout> | undefined
  const page: SupplierPortalExtensionLoginHandle = {
    isDestroyed: () => closed,
    cancel() {
      if (closed) {
        return
      }
      input.observer?.failed(page)
      page.close()
    },
    close() {
      if (closed) {
        return
      }
      closed = true
      clearTimeout(timer)
      input.lifetime.removeEventListener('abort', abort)
      input.observer?.closed(page)
      if (!input.lifetime.aborted) {
        input.onReturn()
      }
    }
  }
  const abort = () => page.cancel()
  input.lifetime.addEventListener('abort', abort, { once: true })
  input.observer?.opened(page)

  async function observe(): Promise<void> {
    if (closed) {
      return
    }
    if (!input.isCurrent() || input.lifetime.aborted) {
      page.cancel()
      return
    }
    try {
      const value = await input.provider.evaluate(tabId, observationScript, input.lifetime)
      if (closed || input.lifetime.aborted || !input.isCurrent()) {
        return
      }
      const result = loginObservation.parse(value)
      if (!result.loading) {
        const observation = {
          url: result.url,
          challenge: result.challenge,
          signOut: result.signOut,
          signOutHosts: result.signOutHosts
        }
        sawChallenge ||= observation.challenge
        input.onObservation(observation)
        await input.observer?.observed(page, observation)
        if (!input.observer && isSupplierLoginComplete(observation, sawChallenge, input.origin)) {
          page.close()
        }
      }
      failures = 0
    } catch {
      if (!closed && !input.lifetime.aborted && ++failures >= 3) {
        page.cancel()
      }
    } finally {
      if (!closed && !input.lifetime.aborted) {
        timer = setTimeout(() => void observe(), 1_500)
        timer.unref()
      }
    }
  }

  timer = setTimeout(() => void observe(), 0)
  timer.unref()
  return page
}
