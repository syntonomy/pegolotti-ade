import { setTimeout as delay } from 'node:timers/promises'
import type { PegolottiConnectorPortalStatus } from '../../shared/pegolotti-connector-checklist'
import { checkConnection, notifyConnected } from './connector-portal-connection-check'
import {
  CONNECTOR_PORTAL_REST_MS,
  createConnectorPortalLoginObserver
} from './connector-portal-login-observation'
import { ConnectorPortalAgentActionError } from './connector-portal-observation-errors'
import { connectorPathKey, connectorSiteUrl } from './connector-portal-origin-scope'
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

const HIDDEN_SIGN_IN_SPACING_MS = 15 * 60_000
const hiddenSignIns = new Map<string, number>()

// One hidden try with the saved sign-in, spaced like live reconnection so a portal never locks the account.
async function signInWithSavedCredential(entry: ConnectorPortalEntry): Promise<boolean> {
  const key = portalKey(entry.input.profileId, entry.input.origin)
  const last = hiddenSignIns.get(key)
  if (
    !entry.input.storedCredential ||
    (last !== undefined && Date.now() - last < HIDDEN_SIGN_IN_SPACING_MS)
  ) {
    return false
  }
  const outcome = await entry.session.signInAutomatically()
  if (outcome !== 'no_credentials' && outcome !== 'unsupported' && outcome !== 'busy') {
    hiddenSignIns.set(key, Date.now())
  }
  if (!current(entry) || (outcome !== 'signed_in' && outcome !== 'submitted')) {
    return false
  }
  entry.sawChallenge = true
  await checkConnection(entry, null, outcome === 'signed_in')
  return hasVerifiedSession(entry)
}

/** The owner's own opening, the only one that shows a window the owner closed again. */
export async function openConnectorPortal(input: ConnectorPortalRequest): Promise<void> {
  await openPortal(input, true)
}

/** Resolves 'unopened' when a page the agent named could not be shown; the session it started from stays. */
async function openPortal(
  input: ConnectorPortalRequest,
  owner: boolean,
  page?: string
): Promise<void | 'unopened'> {
  const entry = prepareConnectorPortal(input, owner)
  if (!entry) {
    return
  }
  const before = hasVerifiedSession(entry)
    ? { state: entry.state, unverified: entry.unverified, resumed: entry.resumed }
    : undefined
  // The owner returns to the page that asked for credentials; so does the agent's own request.
  const startUrl =
    page ?? (owner && (entry.unverified || entry.loginPage) ? entry.signInPage?.url : undefined)
  if (hasVerifiedSession(entry)) {
    if (!page && !(owner && entry.unverified)) {
      notifyConnected(entry)
      return
    }
    entry.state = 'awaiting-login'
    entry.unverified = undefined
    entry.resumed = undefined
    entry.sawChallenge = false
    entry.onSitePage = false
  }
  if (!owner && entry.ownerClosed) {
    return
  }
  if (entry.login && !entry.login.isDestroyed()) {
    await entry.session.openLogin(() => {})
    return
  }
  const opened = entry
  opened.state = 'opening'
  opened.loginPage = startUrl
  opened.reopened = before ? true : undefined
  try {
    if (!startUrl && ((await signInWithSavedCredential(opened)) || !current(opened))) {
      return
    }
    opened.state = 'opening'
    const observer = createConnectorPortalLoginObserver(opened, checkConnection)
    await opened.session.openLogin(() => {}, observer.native, observer.external, startUrl)
  } catch {
    if (!current(opened) || hasVerifiedSession(opened)) {
      return
    }
    if (startUrl && before) {
      Object.assign(opened, before, { loginPage: undefined })
      return 'unopened'
    }
    opened.state = 'failed'
  }
}

const closedByOwnerNow = (entry: ConnectorPortalEntry) =>
  entry.ownerClosed === true && (!hasVerifiedSession(entry) || entry.unverified === true)

function portalResult(entry: ConnectorPortalEntry) {
  return {
    state: entry.state,
    origin: entry.origin,
    entryPath: entry.home,
    authenticationRequired: entry.sawChallenge && !hasVerifiedSession(entry),
    ...(hasVerifiedSession(entry) && entry.unverified && { session: 'unverified' as const })
  }
}

function ownerClosedResult(entry: ConnectorPortalEntry) {
  return { ...portalResult(entry), authenticationRequired: false, ownerClosed: true as const }
}

// Settles the checks the owner's close started before deciding the window stays closed.
async function closedByOwner(entry: ConnectorPortalEntry): Promise<boolean> {
  while (entry.ownerClosed && !hasVerifiedSession(entry) && entry.checking) {
    await entry.checking
  }
  return closedByOwnerNow(entry)
}

// The owner's window opens only on a page of the site this session observed.
function observedSignInPage(entry: ConnectorPortalEntry, page: string): string {
  const url = connectorSiteUrl(page, entry.origin)
  const known = url && !url.search && !url.hash
  if (known && entry.signInPage?.page === url.origin + url.pathname) {
    return entry.signInPage.url
  }
  if (known && entry.paths.has(connectorPathKey(entry.origin, url))) {
    return url.href
  }
  throw new ConnectorPortalAgentActionError(
    'Cette page n’a pas été observée sur le site du fournisseur. Utilise l’adresse loginPage renvoyée par pageRendue, ou connexion:true.'
  )
}

/** A worker's connexion: it waits on the owner's window and never reopens one the owner closed. */
export async function openPreparedConnectorPortal(
  profileId: string,
  taskId: string,
  signal?: AbortSignal,
  isCurrent = () => true,
  page?: string
) {
  const entry = portals.get(portalKey(profileId, taskId))
  if (!entry || !current(entry)) {
    throw new Error('La demande de connexion a changé.')
  }
  const startUrl = page === undefined ? undefined : observedSignInPage(entry, page)
  const closed = await closedByOwner(entry)
  if (!current(entry) || !isCurrent()) {
    throw new Error('La demande de connexion a changé.')
  }
  if (closed || (startUrl && entry.ownerClosed)) {
    return ownerClosedResult(entry)
  }
  if (startUrl || !entry.login || entry.login.isDestroyed()) {
    if ((await openPortal(entry.input, false, startUrl)) === 'unopened') {
      throw new ConnectorPortalAgentActionError(
        'ADE n’a pas pu ouvrir cette page au propriétaire (chargement impossible). La session en place est conservée : relis la page, ou termine en indiquant cette page et cette raison.'
      )
    }
  } else if (!hasVerifiedSession(entry)) {
    // A window that opened already signed in may have produced no new page to observe.
    void checkConnection(entry, null, false)
  }
  const started = Date.now()
  while (
    signal &&
    !signal.aborted &&
    current(entry) &&
    isCurrent() &&
    !hasVerifiedSession(entry) &&
    entry.state !== 'closed' &&
    entry.state !== 'failed' &&
    Date.now() < started + 120_000
  ) {
    await delay(250, undefined, { signal })
  }
  // A page the agent named that showed no form for the whole wait: the agent judges it.
  if (
    startUrl &&
    signal &&
    !signal.aborted &&
    entry.state === 'awaiting-login' &&
    !entry.sawChallenge &&
    entry.rest &&
    Date.now() - entry.rest.since >= CONNECTOR_PORTAL_REST_MS &&
    entry.login &&
    !entry.login.isDestroyed()
  ) {
    await checkConnection(entry, null, false, undefined, true)
  }
  const closedMeanwhile = await closedByOwner(entry)
  if (signal?.aborted || !current(entry) || !isCurrent()) {
    throw new Error('La demande de connexion a changé.')
  }
  return closedMeanwhile ? ownerClosedResult(entry) : portalResult(entry)
}

/** The owner closed the sign-in window with no proven sign-in: only the owner opens it again. */
export function connectorPortalClosedByOwner(profileId: string, taskId: string): boolean {
  const entry = portals.get(portalKey(profileId, taskId))
  return Boolean(entry && current(entry) && closedByOwnerNow(entry))
}

/** Connected without a deterministic proof: the agent judges, and recovery never assumes a sign-in. */
export function connectorPortalSessionUnverified(profileId: string, taskId: string): boolean {
  const entry = portals.get(portalKey(profileId, taskId))
  return Boolean(entry && current(entry) && hasVerifiedSession(entry) && entry.unverified)
}

export function readConnectorPortalStatus(
  profileId: string,
  taskId: string
): PegolottiConnectorPortalStatus | undefined {
  const entry = portals.get(portalKey(profileId, taskId))
  return entry && current(entry) ? entry.state : undefined
}

/** The status the owner acts on: a window the owner closed stays reopenable even on a verified session. */
export function readConnectorPortalOwnerStatus(
  profileId: string,
  taskId: string
): PegolottiConnectorPortalStatus | undefined {
  return connectorPortalClosedByOwner(profileId, taskId)
    ? 'closed'
    : readConnectorPortalStatus(profileId, taskId)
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
