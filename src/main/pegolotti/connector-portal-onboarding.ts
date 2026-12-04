import type { BrowserWindow } from 'electron'
import type { PegolottiConnectorPortalStatus } from '../../shared/pegolotti-connector-checklist'
import {
  connectorLoginObservation,
  createConnectorObservationSession,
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
export { readConnectorDocumentDiagnosisPortal } from './connector-document-observation'

type ConnectorPortalRequest = {
  profileId: string
  taskId: string
  name: string
  origin: string
  portal: string
  isCurrent: () => boolean
  onConnected: () => void | Promise<void>
}

type ConnectorPortalEntry = ReturnType<typeof createConnectorObservationSession> & {
  input: ConnectorPortalRequest
  state: PegolottiConnectorPortalStatus
  sawChallenge: boolean
  homeChallenge?: Promise<Awaited<ReturnType<typeof observePath>> | undefined>
  discovery?: ReturnType<typeof createConnectorPortalDiscovery>
  resumed?: boolean
  resume?: Promise<void>
  checking?: Promise<void>
  lastCheck?: number
  login?: BrowserWindow
}

const portals = new Map<string, ConnectorPortalEntry>()

function portalKey(profileId: string, taskId: string) {
  return JSON.stringify([profileId, taskId])
}

function current(entry: ConnectorPortalEntry): boolean {
  return (
    portals.get(portalKey(entry.input.profileId, entry.input.taskId)) === entry &&
    entry.input.isCurrent()
  )
}

function release(entry: ConnectorPortalEntry): void {
  const key = portalKey(entry.input.profileId, entry.input.taskId)
  if (portals.get(key) === entry) {
    portals.delete(key)
  }
  entry.session.close()
}

function observePath(entry: ConnectorPortalEntry, path: string) {
  return observeConnectorPortalPage(entry, entry.input.origin, path, () => current(entry))
}

function hasVerifiedSession(entry: ConnectorPortalEntry): boolean {
  return entry.state === 'connected' || entry.state === 'resume-failed'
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
    const url = sameSupplierOrigin(contents.getURL(), entry.input.origin)
    if (!url) {
      return
    }
    sampling = true
    try {
      const result = (await contents.executeJavaScript(connectorLoginObservation)) as {
        challenge: boolean
        signOut: boolean
      }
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
  if (!input.isCurrent()) {
    return
  }
  const key = portalKey(input.profileId, input.taskId)
  let entry = portals.get(key)
  if (entry && entry.input.origin === input.origin && entry.input.portal === input.portal) {
    entry.input = input
    if (hasVerifiedSession(entry)) {
      notifyConnected(entry)
      return
    }
    if (entry.login && !entry.login.isDestroyed()) {
      await entry.session.openLogin(() => {})
      return
    }
    release(entry)
  }
  for (const other of portals.values()) {
    if (other.input.profileId === input.profileId && other.input.origin === input.origin) {
      release(other)
    }
  }
  entry = {
    input,
    ...createConnectorObservationSession(input),
    state: 'opening',
    sawChallenge: false
  }
  portals.set(key, entry)
  const opened = entry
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
