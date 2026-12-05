import type { BrowserWindow } from 'electron'
import { setTimeout as delay } from 'node:timers/promises'
import type { PegolottiConnectorPortalStatus } from '../../shared/pegolotti-connector-checklist'
import {
  connectorLoginObservation,
  includeConnectorLoginPublicSites,
  observeConnectorPortalPage
} from './connector-portal-observation'
import {
  connectorObservedPath,
  isConnectorReadPath,
  isConnectorSignInPath
} from './connector-portal-route-policy'
import { createConnectorPortalDiscovery } from './connector-portal-discovery'
import { watchConnectorPortalLogin } from './connector-portal-login-watch'
import { sameSupplierOrigin } from './supplier-portal-session'
import { SUPPLIER_PORTAL_DOM_WORLD_ID } from './supplier-portal-dom-world'
import {
  portals,
  portalKey,
  current,
  release,
  prepareConnectorPortal,
  hasVerifiedSession,
  type ConnectorPortalEntry,
  type ConnectorPortalRequest
} from './connector-portal-registry'
export { prepareConnectorPortal, expireConnectorPortalSession } from './connector-portal-registry'
export {
  inspectConnectorPublicPortal,
  observeConnectorRenderedPortal
} from './connector-portal-agent-observation'
export { readConnectorDocumentDiagnosisPortal } from './connector-document-observation'

function observePath(entry: ConnectorPortalEntry, path: string) {
  return observeConnectorPortalPage(entry, entry.input.origin, path, () => current(entry))
}

function notifyConnected(entry: ConnectorPortalEntry): void {
  if (!current(entry) || entry.resumed || entry.resume) {
    return
  }
  entry.resume = Promise.resolve()
    .then(async () => {
      if (current(entry)) {
        entry.state = 'connected'
        await entry.input.onConnected()
        entry.resumed = true
      }
    })
    .catch(() => {
      if (current(entry)) {
        entry.state = 'resume-failed'
      }
      console.warn('[pegolotti] La reprise du connecteur après connexion reste à vérifier.')
    })
    .finally(() => {
      entry.resume = undefined
    })
}

async function checkConnection(entry: ConnectorPortalEntry, page: string | null, signOut: boolean) {
  if (!current(entry) || hasVerifiedSession(entry) || entry.checking) {
    return entry.checking
  }
  const now = Date.now()
  if (entry.login && entry.lastCheck && now - entry.lastCheck < 5_000) {
    return undefined
  }
  entry.lastCheck = now
  if (page && isConnectorReadPath(page)) {
    entry.paths.add(page)
  }
  entry.checking = (async () => {
    const protectedHome = await entry.homeChallenge
    const observed = await observePath(entry, entry.home)
    if (
      !current(entry) ||
      observed.challenge ||
      !observed.evidence ||
      !(observed.signOut || signOut || protectedHome?.challenge)
    ) {
      return
    }
    await entry.session.confirmLoginDestination(() => {
      if (!current(entry)) {
        throw new Error('La demande de connexion a changé.')
      }
    })
    if (!current(entry)) {
      return
    }
    entry.state = 'connected'
    entry.discovery = createConnectorPortalDiscovery(
      entry,
      entry.input.origin,
      includeConnectorLoginPublicSites(observed.evidence, protectedHome?.publicSites),
      () => current(entry) && hasVerifiedSession(entry)
    )
    if (entry.login && !entry.login.isDestroyed()) {
      entry.login.close()
    }
    notifyConnected(entry)
  })()
    .catch(() => undefined)
    .finally(() => {
      entry.checking = undefined
      if (current(entry) && !entry.login && !hasVerifiedSession(entry)) {
        entry.state = 'closed'
      }
    })
  return entry.checking
}

function observeLogin(entry: ConnectorPortalEntry, window: BrowserWindow): void {
  entry.login = window
  const contents = window.webContents
  let sampling = false
  async function observe() {
    if (!current(entry)) {
      release(entry)
      return
    }
    if (
      sampling ||
      contents.isDestroyed() ||
      contents.isLoadingMainFrame() ||
      hasVerifiedSession(entry)
    ) {
      return
    }
    const url = URL.parse(contents.getURL())
    if (!url || url.protocol !== 'https:' || url.username || url.password) {
      return
    }
    sampling = true
    try {
      const result: { challenge: boolean; signOut: boolean } =
        await contents.executeJavaScriptInIsolatedWorld(SUPPLIER_PORTAL_DOM_WORLD_ID, [
          { code: connectorLoginObservation }
        ])
      if (!current(entry) || contents.isDestroyed() || contents.getURL() !== url.href) {
        return
      }
      if (entry.state === 'opening') {
        entry.state = 'awaiting-login'
      }
      if (result.challenge || isConnectorSignInPath(url.pathname)) {
        entry.sawChallenge = true
        entry.homeChallenge ??= observePath(entry, entry.home).catch(() => undefined)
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
      if (result.signOut || entry.sawChallenge) {
        await checkConnection(entry, connectorObservedPath(url.href, url.href), result.signOut)
      }
    } catch {
      // Navigation can replace the DOM while a login is being submitted.
    } finally {
      sampling = false
    }
  }
  watchConnectorPortalLogin(window, observe, () => hasVerifiedSession(entry))
  window.once('closed', () => {
    entry.login = undefined
    if (current(entry) && !hasVerifiedSession(entry) && !entry.checking) {
      if (entry.sawChallenge) {
        void checkConnection(entry, null, false)
      } else if (entry.state !== 'failed') {
        entry.state = 'closed'
      }
    }
  })
}

export async function openConnectorPortal(input: ConnectorPortalRequest): Promise<void> {
  const entry = prepareConnectorPortal(input)
  if (!entry) {
    return
  }
  if (hasVerifiedSession(entry)) {
    notifyConnected(entry)
    return
  }
  if (entry.login && !entry.login.isDestroyed()) {
    return
  }
  const opened = entry
  opened.state = 'opening'
  try {
    await opened.session.openLogin(
      () => {},
      (window) => observeLogin(opened, window)
    )
  } catch {
    if (current(opened)) {
      opened.state = 'failed'
    }
  }
}

export async function openPreparedConnectorPortal(
  profileId: string,
  taskId: string,
  signal?: AbortSignal,
  isCurrent = () => true
) {
  const entry = portals.get(portalKey(profileId, taskId))
  if (!entry || !current(entry)) {
    throw new Error('La demande de connexion a changé.')
  }
  await openConnectorPortal(entry.input)
  const deadline = Date.now() + 120_000
  while (
    signal &&
    !signal.aborted &&
    current(entry) &&
    isCurrent() &&
    !hasVerifiedSession(entry) &&
    entry.state !== 'closed' &&
    entry.state !== 'failed' &&
    Date.now() < deadline
  ) {
    await delay(250, undefined, { signal })
  }
  if (signal?.aborted || !current(entry) || !isCurrent()) {
    throw new Error('La demande de connexion a changé.')
  }
  return {
    state: entry.state,
    origin: entry.origin,
    entryPath: entry.home,
    authenticationRequired: entry.sawChallenge && !hasVerifiedSession(entry)
  }
}

export function readConnectorPortalStatus(
  profileId: string,
  taskId: string
): PegolottiConnectorPortalStatus | undefined {
  const entry = portals.get(portalKey(profileId, taskId))
  return entry && current(entry) ? entry.state : undefined
}

export function hasConnectedConnectorPortal(profileId: string, origin: string): boolean {
  return [...portals.values()].some(
    (entry) =>
      entry.input.profileId === profileId &&
      entry.input.origin === origin &&
      hasVerifiedSession(entry) &&
      current(entry)
  )
}

export function releaseConnectorPortal(profileId: string, origin: string): void {
  for (const entry of portals.values()) {
    if (entry.input.profileId === profileId && entry.input.origin === origin) {
      release(entry)
    }
  }
}

export function releaseConnectorPortalsForProfile(profileId: string): void {
  for (const entry of portals.values()) {
    if (entry.input.profileId === profileId) {
      release(entry)
    }
  }
}

export function getConnectorPortalDiscovery(profileId: string, taskId: string) {
  const entry = portals.get(portalKey(profileId, taskId))
  return entry && current(entry) && hasVerifiedSession(entry) ? entry.discovery : undefined
}

export async function readConnectorPortalEvidence(
  profileId: string,
  taskId: string,
  path?: string,
  isCurrent = () => true
) {
  const discovery = getConnectorPortalDiscovery(profileId, taskId)
  if (!discovery) {
    throw new Error('Le portail attend une connexion vérifiée pour ce fournisseur.')
  }
  return discovery.readEvidence(path, isCurrent)
}
