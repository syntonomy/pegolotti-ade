import type { BrowserWindow } from 'electron'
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
import { rememberConnectorIdentityOrigins } from './connector-portal-identity-origins'
import {
  forgetConnectorSignInCookies,
  snapshotConnectorSignInCookies
} from './connector-portal-sign-in-cookies'
import { readSupplierPortalIsolatedScript } from './supplier-portal-isolated-script'
import type { SupplierPortalExternalLoginObserver } from './supplier-portal-extension-login'
import {
  supplierPortalLoginFlags as loginFlags,
  type SupplierPortalLoginHandle,
  type SupplierPortalLoginObservation
} from './supplier-portal-login-observation'
import { includesSupplierSiteHost, sameSupplierOrigin } from './supplier-portal-origin'
import { createSupplierPortalDocumentReadiness } from './supplier-portal-document-readiness'

type CheckConnection = (
  entry: ConnectorPortalEntry,
  path: string | null,
  signOut: boolean,
  isDocumentCurrent?: () => boolean
) => Promise<unknown>

export function createConnectorPortalLoginObserver(
  entry: ConnectorPortalEntry,
  checkConnection: CheckConnection
) {
  // A new window starts its own before/after comparison.
  function attach(page: SupplierPortalLoginHandle): void {
    entry.login = page
    entry.pageMarkup = new Map()
    entry.markupBeforeLogin = undefined
    entry.cookiesBeforeSignIn = undefined
    entry.signOutMarkup = undefined
    entry.recheckOnClose = false
  }

  async function observed(
    observation: SupplierPortalLoginObservation,
    isDocumentCurrent: () => boolean = () => true,
    loaded = true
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
      // A sign-in form means the remembered session ended; the cookies it finds are not the new sign-in's.
      void forgetConnectorSignInCookies(entry.input.profileId, entry.input.origin)
      snapshotConnectorSignInCookies(entry)
      if (url.origin !== entry.input.origin && !url.port) {
        rememberConnectorIdentityOrigins(entry, [url.origin], true)
      }
      entry.signOutMarkup = undefined
      entry.markupBeforeLogin = new Map(entry.pageMarkup)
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
    const markup = includesSupplierSiteHost(observation.signOutHosts, entry.input.origin)
    const page = connectorObservedPath(url.origin + url.pathname, url.href)
    // An absence counts only once the page has loaded; markup seen while loading always counts.
    if (page && (markup || loaded)) {
      entry.pageMarkup?.set(page, markup)
    }
    const markupPath = markup ? page : null
    entry.signOutMarkup = markupPath && isConnectorReadPath(markupPath) ? markupPath : undefined
    if (observation.signOut || markup || entry.sawChallenge) {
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
    if (!current(entry) || hasVerifiedSession(entry) || entry.state === 'failed') {
      return
    }
    entry.ownerClosed = true
    const signedInSigns = entry.sawChallenge || entry.signOutMarkup !== undefined
    if (entry.checking) {
      // A check bound to the closed window's document gives up; it checks the session once more instead.
      entry.recheckOnClose = signedInSigns
    } else if (signedInSigns) {
      void checkConnection(entry, null, false)
    } else {
      entry.state = 'closed'
    }
  }

  function native(window: BrowserWindow): void {
    attach(window)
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
        await observed({ url: url.href, ...result }, isDocumentCurrent, !contents.isLoading())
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
      attach(page)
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
        // A closed browser tab ends here first, before closed() sees the failed state.
        entry.ownerClosed = !entry.session.access.lifetime.aborted
      }
    }
  }
  return { native, external }
}
