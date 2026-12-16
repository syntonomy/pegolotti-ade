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
import {
  includesSupplierSiteHost,
  sameSupplierOrigin,
  sameSupplierSite
} from './supplier-portal-origin'
import { createSupplierPortalDocumentReadiness } from './supplier-portal-document-readiness'

type CheckConnection = (
  entry: ConnectorPortalEntry,
  path: string | null,
  signOut: boolean,
  isDocumentCurrent?: () => boolean,
  settle?: boolean
) => Promise<unknown>

export const CONNECTOR_PORTAL_REST_MS = 30_000
const pageOf = (url: URL) => url.origin + url.pathname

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
    entry.onSitePage = false
    entry.windowPath = undefined
    entry.rest = undefined
  }

  // The window stayed on one loaded page of the site, with no field in use, long enough for the owner to act.
  function rested(url: URL, observation: SupplierPortalLoginObservation): boolean {
    const page = pageOf(url)
    if (!entry.onSitePage || observation.editing) {
      entry.rest = undefined
    } else if (entry.rest?.page !== page) {
      entry.rest = { page, since: Date.now() }
    }
    const opened = entry.loginPage ? URL.parse(entry.loginPage) : null
    return (
      entry.rest !== undefined &&
      Date.now() - entry.rest.since >= CONNECTOR_PORTAL_REST_MS &&
      // A window opened on a page the agent named waits there for the owner.
      (!opened || entry.sawChallenge || pageOf(opened) !== page)
    )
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
      entry.onSitePage = false
      entry.windowPath = undefined
      entry.rest = undefined
      // A sign-in form means the remembered session ended; the cookies it finds are not the new sign-in's.
      void forgetConnectorSignInCookies(entry.input.profileId, entry.input.origin)
      snapshotConnectorSignInCookies(entry)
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
      // Another origin of the site: the owner left the sign-in form, the session is checked from there.
      entry.onSitePage = loaded && sameSupplierSite(url.href, entry.input.origin) !== null
      entry.windowPath = undefined
      const settle = rested(url, observation)
      if (entry.onSitePage && (entry.sawChallenge || settle)) {
        await checkConnection(entry, null, false, isDocumentCurrent, settle)
      }
      return
    }
    entry.onSitePage = loaded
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
    entry.windowPath = page && isConnectorReadPath(page) ? page : undefined
    const markupPath = markup ? page : null
    entry.signOutMarkup = markupPath && isConnectorReadPath(markupPath) ? markupPath : undefined
    const settle = rested(url, observation)
    if (observation.signOut || markup || entry.sawChallenge || settle) {
      await checkConnection(
        entry,
        connectorObservedPath(url.href, url.href),
        observation.signOut,
        isDocumentCurrent,
        settle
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
    // A window opened from a connected session, or on a page the agent named, leaves the agent to judge.
    const signedInSigns =
      entry.sawChallenge ||
      entry.signOutMarkup !== undefined ||
      entry.loginPage !== undefined ||
      entry.reopened === true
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
