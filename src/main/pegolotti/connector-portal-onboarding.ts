import { setTimeout as delay } from 'node:timers/promises'
import type { PegolottiConnectorPortalStatus } from '../../shared/pegolotti-connector-checklist'
import { checkConnection, notifyConnected } from './connector-portal-connection-check'
import { createConnectorPortalLoginObserver } from './connector-portal-login-observation'
import {
  authenticateConnectorLinkedOrigin,
  openConnectorLinkedInteraction
} from './connector-portal-linked-origin'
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
export {
  prepareConnectorPortal,
  expireConnectorPortalSession,
  readConnectorPortalLinkedOrigins
} from './connector-portal-registry'
export {
  attachConnectorLinkedPortal,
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
export function openConnectorPortal(input: ConnectorPortalRequest): Promise<void> {
  return openPortal(input, true)
}

async function openPortal(input: ConnectorPortalRequest, owner: boolean): Promise<void> {
  const reopened = owner && connectorPortalClosedByOwner(input.profileId, input.taskId)
  const entry = prepareConnectorPortal(input, owner)
  if (!entry) {
    return
  }
  if (hasVerifiedSession(entry)) {
    const linked = owner ? entry.linkedInteraction : undefined
    if (linked) {
      const lifetime = entry.session.access.lifetime
      void authenticateConnectorLinkedOrigin(entry, linked, lifetime, () => current(entry), true)
        .then(() => {
          // The worker stopped when the owner closed this shop; the owner's sign-in resumes it.
          if (reopened) {
            entry.resumed = undefined
            notifyConnected(entry)
          }
        })
        // The worker's next connexion:true reports the outcome.
        .catch(() => undefined)
    }
    notifyConnected(entry)
    return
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
  try {
    if ((await signInWithSavedCredential(opened)) || !current(opened)) {
      return
    }
    opened.state = 'opening'
    const observer = createConnectorPortalLoginObserver(opened, checkConnection)
    await opened.session.openLogin(() => {}, observer.native, observer.external)
  } catch {
    if (current(opened) && !hasVerifiedSession(opened)) {
      opened.state = 'failed'
    }
  }
}

function ownerClosedResult(entry: ConnectorPortalEntry, linkedOrigin?: string) {
  return {
    state: linkedOrigin ? ('awaiting-login' as const) : entry.state,
    origin: entry.origin,
    entryPath: entry.home,
    authenticationRequired: false,
    ...(linkedOrigin && { linkedOrigin }),
    ownerClosed: true as const
  }
}

// Settles the checks the owner's close started before deciding the window stays closed.
async function closedByOwner(entry: ConnectorPortalEntry): Promise<boolean> {
  while (entry.ownerClosed && !hasVerifiedSession(entry) && entry.checking) {
    await entry.checking
  }
  return entry.ownerClosed === true && !hasVerifiedSession(entry)
}

/** A worker's connexion:true: it waits on the owner's window and never reopens one the owner closed. */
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
  const linked = hasVerifiedSession(entry) ? entry.linkedInteraction : undefined
  if (linked && signal) {
    if (entry.linkedClosed === linked) {
      return ownerClosedResult(entry, linked)
    }
    // The verified account stays; only the linked shop's identity step is shown to the owner.
    const result = await openConnectorLinkedInteraction(
      entry,
      linked,
      signal,
      () => current(entry) && isCurrent()
    )
    return entry.linkedClosed === linked ? ownerClosedResult(entry, linked) : result
  }
  const closed = await closedByOwner(entry)
  if (!current(entry) || !isCurrent()) {
    throw new Error('La demande de connexion a changé.')
  }
  if (closed) {
    return ownerClosedResult(entry)
  }
  if (!entry.login || entry.login.isDestroyed()) {
    await openPortal(entry.input, false)
  } else if (!hasVerifiedSession(entry)) {
    // A window that opened already signed in may have produced no new page to observe.
    void checkConnection(entry, null, false)
  }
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
  const closedMeanwhile = await closedByOwner(entry)
  if (signal?.aborted || !current(entry) || !isCurrent()) {
    throw new Error('La demande de connexion a changé.')
  }
  if (closedMeanwhile) {
    return ownerClosedResult(entry)
  }
  return {
    state: entry.state,
    origin: entry.origin,
    entryPath: entry.home,
    authenticationRequired: entry.sawChallenge && !hasVerifiedSession(entry)
  }
}

/** The owner closed the sign-in window, or a linked shop's, with no proven sign-in. */
export function connectorPortalClosedByOwner(profileId: string, taskId: string): boolean {
  const entry = portals.get(portalKey(profileId, taskId))
  if (!entry || !current(entry)) {
    return false
  }
  return hasVerifiedSession(entry)
    ? entry.linkedClosed !== undefined && entry.linkedClosed === entry.linkedInteraction
    : entry.ownerClosed === true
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
