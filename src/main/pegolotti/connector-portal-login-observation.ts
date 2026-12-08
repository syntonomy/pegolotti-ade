import type { BrowserWindow } from 'electron'
import { z } from 'zod'
import {
  connectorLoginObservation,
  observeConnectorPortalPage
} from './connector-portal-observation'
import {
  current,
  hasVerifiedSession,
  release,
  type ConnectorPortalEntry
} from './connector-portal-registry'
import {
  connectorObservedPath,
  isConnectorReadPath,
  isConnectorSignInPath
} from './connector-portal-route-policy'
import { watchConnectorPortalLogin } from './connector-portal-login-watch'
import { readSupplierPortalIsolatedScript } from './supplier-portal-isolated-script'
import type { SupplierPortalExternalLoginObserver } from './supplier-portal-extension-login'
import type {
  SupplierPortalLoginHandle,
  SupplierPortalLoginObservation
} from './supplier-portal-login-observation'
import { sameSupplierOrigin } from './supplier-portal-origin'
import { createSupplierPortalDocumentReadiness } from './supplier-portal-document-readiness'

type CheckConnection = (
  entry: ConnectorPortalEntry,
  path: string | null,
  signOut: boolean,
  isDocumentCurrent?: () => boolean
) => Promise<unknown>
const loginFlags = z.strictObject({ challenge: z.boolean(), signOut: z.boolean() })

export function createConnectorPortalLoginObserver(
  entry: ConnectorPortalEntry,
  checkConnection: CheckConnection
) {
  async function observed(
    observation: SupplierPortalLoginObservation,
    isDocumentCurrent: () => boolean = () => true
  ): Promise<void> {
    if (!current(entry) || !isDocumentCurrent() || hasVerifiedSession(entry)) {
      return
    }
    const url = URL.parse(observation.url)
    if (!url || url.protocol !== 'https:' || url.username || url.password) {
      return
    }
    if (entry.state === 'opening') {
      entry.state = 'awaiting-login'
    }
    if (observation.challenge || isConnectorSignInPath(url.pathname)) {
      entry.sawChallenge = true
      entry.homeChallenge ??= observeConnectorPortalPage(
        entry,
        entry.input.origin,
        entry.home,
        () => current(entry)
      ).catch(() => undefined)
      return
    }
    if (!sameSupplierOrigin(url.href, entry.input.origin)) {
      return
    }
    if (isConnectorReadPath(url.pathname)) {
      entry.paths.add(url.pathname)
      if (!entry.homeResolved) {
        entry.home = url.pathname
        entry.homeResolved = true
      }
    }
    if (observation.signOut || entry.sawChallenge) {
      await checkConnection(
        entry,
        connectorObservedPath(url.href, url.href),
        observation.signOut,
        isDocumentCurrent
      )
    }
  }

  function closed(page: SupplierPortalLoginHandle): void {
    if (entry.login !== page) {
      return
    }
    entry.login = undefined
    if (current(entry) && !hasVerifiedSession(entry) && !entry.checking) {
      if (entry.sawChallenge && entry.state !== 'failed') {
        void checkConnection(entry, null, false)
      } else if (entry.state !== 'failed') {
        entry.state = 'closed'
      }
    }
  }

  function native(window: BrowserWindow): void {
    entry.login = window
    const owner = entry.input.ownerWindow?.()
    if (owner && owner !== window && !owner.isDestroyed()) {
      window.setParentWindow(owner)
    }
    const contents = window.webContents
    const captureDocument = createSupplierPortalDocumentReadiness(window)
    let sampling = false
    async function observe(): Promise<void> {
      if (!current(entry)) {
        release(entry)
        return
      }
      const isDocumentCurrent = captureDocument()
      if (sampling || !isDocumentCurrent || hasVerifiedSession(entry)) {
        return
      }
      const url = URL.parse(contents.getURL())
      if (!url || url.protocol !== 'https:' || url.username || url.password) {
        return
      }
      sampling = true
      try {
        const result = loginFlags.parse(
          await readSupplierPortalIsolatedScript(contents, connectorLoginObservation)
        )
        if (!current(entry) || !isDocumentCurrent()) {
          return
        }
        await observed({ url: url.href, ...result }, isDocumentCurrent)
      } catch {
        // Navigation can replace the DOM while a login is being submitted.
      } finally {
        sampling = false
      }
    }
    watchConnectorPortalLogin(window, observe, () => hasVerifiedSession(entry))
    window.once('closed', () => closed(window))
  }

  const external: SupplierPortalExternalLoginObserver = {
    opened: (page) => {
      if (!current(entry)) {
        page.close()
        return
      }
      entry.login = page
    },
    observed: async (page, observation) => {
      if (entry.login === page) {
        await observed(observation)
      }
    },
    closed,
    failed: (page) => {
      if (current(entry) && entry.login === page && !hasVerifiedSession(entry)) {
        entry.state = 'failed'
      }
    }
  }
  return { native, external }
}
