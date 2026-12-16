import type { SupplierPortalLoginHandle } from './supplier-portal-login-observation'
import type { SupplierPortalSessionOptions } from './supplier-portal-session-options'
import type { CapturedSupplierSignIn } from './supplier-login-credential-capture'
import type { PegolottiConnectorPortalStatus } from '../../shared/pegolotti-connector-checklist'
import type { observeConnectorPortalPage } from './connector-portal-observation'
import { createConnectorObservationSession } from './connector-portal-observation'
import { forgetConnectorSignInCookies } from './connector-portal-sign-in-cookies'
import type { createConnectorPortalDiscovery } from './connector-portal-discovery'
import type {
  SupplierCommercialCandidate,
  SupplierCommercialResolution
} from './supplier-login-commercial-destination'

export type ConnectorPortalRequest = {
  profileId: string
  taskId: string
  name: string
  origin: string
  portal: string
  isCurrent: () => boolean
  onConnected: () => void | Promise<void>
  onDestinationSelected?: (candidate: SupplierCommercialCandidate) => void
  // Saved sign-in of the connector for this origin, tried hidden before the portal window opens.
  storedCredential?: SupplierPortalSessionOptions['storedCredential']
  // Receives the owner's sign-in once the portal proved the session; must not throw values.
  rememberSignIn?: (signIn: CapturedSupplierSignIn) => Promise<unknown>
}

export type ConnectorPortalEntry = ReturnType<typeof createConnectorObservationSession> & {
  input: ConnectorPortalRequest
  state: PegolottiConnectorPortalStatus
  sawChallenge: boolean
  // Path of the latest same-origin page in the window carrying logout markup, visible or not.
  signOutMarkup?: string
  // Logout markup per supplier path loaded in this window, and its copy taken at the latest sign-in form.
  pageMarkup?: Map<string, boolean>
  markupBeforeLogin?: ReadonlyMap<string, boolean>
  // Portal-host session cookies present when the latest sign-in form showed, to tell which ones the sign-in set.
  cookiesBeforeSignIn?: Promise<ReadonlySet<string> | undefined>
  recheckOnClose?: boolean
  // The owner closed the sign-in window unproven: only the owner opens it again.
  ownerClosed?: boolean
  homeChallenge?: Promise<Awaited<ReturnType<typeof observeConnectorPortalPage>> | undefined>
  discovery?: ReturnType<typeof createConnectorPortalDiscovery>
  resumed?: boolean
  resume?: Promise<void>
  checking?: Promise<void>
  lastCheck?: number
  homeResolved?: true
  login?: SupplierPortalLoginHandle
  commercial?: SupplierCommercialResolution
  // Connected without a deterministic proof: the agent judges the session on an account page.
  unverified?: true
  // The sign-in window sits on a loaded page of the supplier's site that is not a sign-in page.
  onSitePage?: boolean
  // The page that window rests on, and since when, while nothing is being typed.
  rest?: { page: string; since: number }
  // Read path of the primary-origin page that window shows.
  windowPath?: string
  // Latest page of the site that ended on a credential form; `url` keeps its query in memory only.
  signInPage?: { page: string; url: string }
  // The current or last sign-in window was opened over a session that was already connected.
  reopened?: true
  // Address the current or last sign-in window was opened on, when it was not the sign-in destination.
  loginPage?: string
}

export const portals = new Map<string, ConnectorPortalEntry>()

export function portalKey(profileId: string, taskId: string) {
  return JSON.stringify([profileId, taskId])
}

export function current(entry: ConnectorPortalEntry): boolean {
  return (
    portals.get(portalKey(entry.input.profileId, entry.input.taskId)) === entry &&
    entry.input.isCurrent()
  )
}

export function hasActiveConnectorPortalForProfile(profileId: string): boolean {
  return [...portals.values()].some(
    (entry) =>
      entry.input.profileId === profileId &&
      current(entry) &&
      Boolean(
        (entry.login && !entry.login.isDestroyed()) || entry.checking || entry.session.isBusy()
      )
  )
}

export function release(entry: ConnectorPortalEntry): void {
  const key = portalKey(entry.input.profileId, entry.input.taskId)
  if (portals.get(key) === entry) {
    portals.delete(key)
  }
  entry.session.close()
}

export function closeConnectorPortal(profileId: string, taskId: string): void {
  const entry = portals.get(portalKey(profileId, taskId))
  if (entry) {
    release(entry)
  }
}

/** `owner` marks the owner's own action, the only one that lifts a window the owner closed. */
export function prepareConnectorPortal(
  input: ConnectorPortalRequest,
  owner = false
): ConnectorPortalEntry | undefined {
  if (!input.isCurrent()) {
    return
  }
  const key = portalKey(input.profileId, input.taskId)
  let entry = portals.get(key)
  if (entry && entry.input.origin === input.origin && entry.input.portal === input.portal) {
    entry.input = input
    if (owner) {
      entry.ownerClosed = false
    }
    return entry
  }
  const ownerClosed =
    !owner && entry?.ownerClosed === true && (!hasVerifiedSession(entry) || entry.unverified)
  if (entry) {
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
    state: 'ready',
    sawChallenge: false,
    ...(ownerClosed && { ownerClosed })
  }
  portals.set(key, entry)
  return entry
}
export function hasVerifiedSession(entry: ConnectorPortalEntry): boolean {
  return entry.state === 'connected' || entry.state === 'resume-failed'
}

export function expireConnectorPortalSession(
  profileId: string,
  taskId: string,
  origin: string
): void {
  const entry = portals.get(portalKey(profileId, taskId))
  if (!entry || !current(entry) || entry.origin !== origin || !hasVerifiedSession(entry)) {
    return
  }
  void forgetConnectorSignInCookies(profileId, entry.input.origin)
  const input = entry.input
  release(entry)
  const next = prepareConnectorPortal(input)
  if (next) {
    next.state = 'closed'
  }
}

export function readPreparedConnectorPortalState(profileId: string, taskId: string) {
  const entry = portals.get(portalKey(profileId, taskId))
  return entry && current(entry)
    ? {
        state: entry.state,
        origin: entry.origin,
        entryPath: entry.home
      }
    : undefined
}
