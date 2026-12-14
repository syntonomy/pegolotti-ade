import { setTimeout as delay } from 'node:timers/promises'
import type { PegolottiConnectorPortalStatus } from '../../shared/pegolotti-connector-checklist'
import {
  includeConnectorLoginPublicSites,
  observeConnectorPortalPage,
  type PegolottiConnectorPortalEvidence
} from './connector-portal-observation'
import { isConnectorReadPath } from './connector-portal-route-policy'
import { createConnectorPortalDiscovery } from './connector-portal-discovery'
import { createConnectorPortalLoginObserver } from './connector-portal-login-observation'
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

const odooAccountPath = '/my/home'

async function readsOdooAccountPage(entry: ConnectorPortalEntry): Promise<boolean> {
  const added = !entry.paths.has(odooAccountPath)
  entry.paths.add(odooAccountPath)
  try {
    const page = await observePath(entry, odooAccountPath)
    return (
      !page.challenge &&
      'odooAccount' in page &&
      page.odooAccount &&
      page.evidence.path === odooAccountPath
    )
  } catch {
    return false
  } finally {
    if (added) {
      entry.paths.delete(odooAccountPath)
    }
  }
}

// A sign-out link alone can be hidden markup on a public page; require a login seen here or an account page.
async function readConnectionProof(
  entry: ConnectorPortalEntry,
  evidence: PegolottiConnectorPortalEvidence,
  odooAccount: boolean,
  signOut: boolean,
  protectedHome: Awaited<ConnectorPortalEntry['homeChallenge']>
) {
  if (entry.sawChallenge && signOut) {
    return 'sign-out-after-login'
  }
  if (entry.sawChallenge && protectedHome?.challenge) {
    return 'protected-home-readable'
  }
  // A catch-all route also answers /my/home; only an Odoo signed-in session marker proves the account.
  if (evidence.prestashop?.accountMarker || odooAccount || (await readsOdooAccountPage(entry))) {
    return 'account-page'
  }
  return undefined
}

async function checkConnection(
  entry: ConnectorPortalEntry,
  page: string | null,
  signOut: boolean,
  isDocumentCurrent: () => boolean = () => true
) {
  const valid = () => current(entry) && isDocumentCurrent()
  if (!valid() || hasVerifiedSession(entry) || entry.checking) {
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
    if (!valid()) {
      return
    }
    const observed = await observePath(entry, entry.home)
    if (!valid() || observed.challenge || !observed.evidence) {
      return
    }
    const proof = await readConnectionProof(
      entry,
      observed.evidence,
      observed.odooAccount,
      signOut,
      protectedHome
    )
    if (!proof || !valid()) {
      return
    }
    console.info('[pegolotti] Connexion du portail fournisseur confirmée', { proof })
    await entry.session.confirmLoginDestination(() => {
      if (!valid()) {
        throw new Error('La demande de connexion a changé.')
      }
    })
    if (!valid()) {
      return
    }
    entry.state = 'connected'
    const signIn = entry.session.takeCapturedSignIn()
    if (signIn) {
      void entry.input.rememberSignIn?.(signIn).catch(() => undefined)
    }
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
  // A worker waits on the owner's open sign-in window without pulling it to the front.
  if (!entry.login || entry.login.isDestroyed()) {
    await openConnectorPortal(entry.input)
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
