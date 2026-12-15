import { setTimeout as delay } from 'node:timers/promises'
import { session, type WebContents } from 'electron'
import { isAbortedNavigationError } from '../browser/agent-browser/commands/agent-browser-navigation-settle'
import { settleSupplierPortalLoad } from './supplier-portal-automatic-login'
import { readSupplierPortalIsolatedScript } from './supplier-portal-isolated-script'
import {
  supplierPortalLoginFlags,
  supplierPortalLoginObservation
} from './supplier-portal-login-observation'
import { includesSupplierSiteHost, supplierSite } from './supplier-portal-origin'
import { createSupplierPortalWindow } from './supplier-portal-window'

/** ok: the anonymous visitor got the same path and is offered a sign-in on the supplier's site. */
export type AnonymousPortalBaseline = { ok: boolean; signOutMarkup: boolean }

const BASELINE_TIMEOUT_MS = 20_000
const QUIET_MS = 1_500
// A refused render (bot check, gate page) is retried rarely, so a waiting window never floods the portal.
const FAILED_RETRY_MS = 3 * 60_000
// A kept render expires, so one odd anonymous variant cannot stand as proof for the whole app run.
const KEPT_MS = 10 * 60_000
const failed: AnonymousPortalBaseline = { ok: false, signOutMarkup: false }
const baselines = new Map<string, Promise<AnonymousPortalBaseline>>()
let rendering: Promise<unknown> = Promise.resolve()

// Bot-protection interstitials reload themselves; wait until the page stays idle.
async function settleRenderedPage(contents: WebContents, signal: AbortSignal): Promise<void> {
  while (!signal.aborted && !contents.isDestroyed()) {
    if (contents.isLoading()) {
      await settleSupplierPortalLoad(contents, signal, BASELINE_TIMEOUT_MS)
    }
    await delay(QUIET_MS, undefined, { signal }).catch(() => undefined)
    if (!contents.isDestroyed() && !contents.isLoading()) {
      return
    }
  }
}

async function render(target: URL, signal: AbortSignal): Promise<AnonymousPortalBaseline> {
  const site = supplierSite(target.href)
  if (!site) {
    return failed
  }
  // One in-memory partition, emptied after each render; its user agent is the login window's app-wide one.
  const anonymous = session.fromPartition('pegolotti-anonymous-portal-baseline', { cache: false })
  anonymous.setPermissionCheckHandler(() => false)
  anonymous.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
  anonymous.removeAllListeners('will-download')
  anonymous.on('will-download', (event) => event.preventDefault())
  await Promise.allSettled([anonymous.clearStorageData(), anonymous.clearCache()])
  const window = createSupplierPortalWindow('Pegolotti', anonymous, ({ url, isMainFrame }) =>
    isMainFrame ? supplierSite(url) === site : URL.parse(url)?.protocol === 'https:'
  )
  const contents = window.webContents
  let status = 0
  contents.on('did-navigate', (_event, _url, code) => {
    status = code
  })
  const aborted = new Promise<AnonymousPortalBaseline>((resolve) => {
    signal.addEventListener('abort', () => resolve(failed), { once: true })
  })
  const read = async (): Promise<AnonymousPortalBaseline> => {
    await window.loadURL(target.href).catch((error: unknown) => {
      if (!isAbortedNavigationError(error)) {
        throw error
      }
    })
    await settleRenderedPage(contents, signal)
    const landed = URL.parse(contents.getURL())
    // A gate, interstitial or redirect is another page; only the same path is comparable.
    if (
      signal.aborted ||
      status !== 200 ||
      landed?.origin + (landed?.pathname ?? '') !== target.href
    ) {
      return failed
    }
    const flags = supplierPortalLoginFlags.parse(
      await readSupplierPortalIsolatedScript(contents, supplierPortalLoginObservation)
    )
    const offersSignIn =
      flags.challenge || includesSupplierSiteHost(flags.signInHosts, target.origin)
    if (signal.aborted || !offersSignIn) {
      return failed
    }
    return { ok: true, signOutMarkup: includesSupplierSiteHost(flags.signOutHosts, target.origin) }
  }
  try {
    return await Promise.race([read(), aborted])
  } finally {
    if (!window.isDestroyed()) {
      window.destroy()
    }
    await Promise.allSettled([anonymous.clearStorageData(), anonymous.clearCache()])
  }
}

/** Renders an origin path without cookies in a window never shown; one render at a time, kept a few minutes. */
export function renderAnonymousPortalBaseline(
  origin: string,
  path: string
): Promise<AnonymousPortalBaseline> {
  const target = URL.parse(path, origin)
  if (!target || target.origin !== origin || target.protocol !== 'https:') {
    return Promise.resolve(failed)
  }
  const key = target.origin + target.pathname
  const cached = baselines.get(key)
  if (cached) {
    return cached
  }
  const result = rendering
    .catch(() => undefined)
    .then(() => render(new URL(key), AbortSignal.timeout(BASELINE_TIMEOUT_MS)))
    .catch(() => failed)
    .then((baseline) => {
      const timer = setTimeout(
        () => {
          if (baselines.get(key) === result) {
            baselines.delete(key)
          }
        },
        baseline.ok ? KEPT_MS : FAILED_RETRY_MS
      )
      timer.unref()
      return baseline
    })
  rendering = result
  baselines.set(key, result)
  return result
}
