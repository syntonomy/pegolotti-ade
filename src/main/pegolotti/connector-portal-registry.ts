import type { SupplierPortalLoginHandle } from './supplier-portal-login-observation'
import type { SupplierPortalSessionOptions } from './supplier-portal-session-options'
import type { CapturedSupplierSignIn } from './supplier-login-credential-capture'
import type { PegolottiConnectorPortalStatus } from '../../shared/pegolotti-connector-checklist'
import type { observeConnectorPortalPage } from './connector-portal-observation'
import { createConnectorObservationSession } from './connector-portal-observation'
import { rememberConnectorIdentityOrigins } from './connector-portal-identity-origins'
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
  // Same-site shops admitted earlier in this task, restored once the session is verified again.
  linkedOrigins?: readonly ConnectorLinkedOriginRecord[]
  onLinkedOriginAdmitted?: (record: ConnectorLinkedOriginRecord) => void
  // Same-site identity hosts seen earlier in this task, kept apart from the linked shops.
  identityOrigins?: readonly string[]
  onIdentityOriginsObserved?: (origins: readonly string[]) => void
  // Latest linked shops and identity hosts saved in the task, read again at each verification.
  readLinkedRecords?: () => {
    linkedOrigins: readonly ConnectorLinkedOriginRecord[]
    identityOrigins: readonly string[]
  } | null
}

export type ConnectorLinkedOriginRecord = { origin: string; url: string; sourceUrl: string }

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
  // Linked shop whose identity provider asked the owner to interact; connexion:true shows it.
  linkedInteraction?: string
  // Linked shop whose window the owner closed: only the owner shows it again.
  linkedClosed?: string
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
      entry.linkedClosed = undefined
    }
    return entry
  }
  const ownerClosed = !owner && entry?.ownerClosed === true && !hasVerifiedSession(entry)
  if (entry) {
    release(entry)
  }
  for (const other of portals.values()) {
    if (other.input.profileId === input.profileId && other.input.origin === input.origin) {
      release(other)
    }
  }
  const created: ConnectorPortalEntry = {
    input,
    ...createConnectorObservationSession(input),
    state: 'ready',
    sawChallenge: false,
    ...(ownerClosed && { ownerClosed })
  }
  created.linked.bind({
    verified: () => hasVerifiedSession(created),
    identity: (origins) => rememberConnectorIdentityOrigins(created, origins)
  })
  entry = created
  portals.set(key, entry)
  return entry
}
export function hasVerifiedSession(entry: ConnectorPortalEntry): boolean {
  return entry.state === 'connected' || entry.state === 'resume-failed'
}

/** Linked shops attached by the task's live verified session, for workflow source checks. */
export function readConnectorPortalLinkedOrigins(profileId: string, taskId: string): string[] {
  const entry = portals.get(portalKey(profileId, taskId))
  return entry && current(entry) && hasVerifiedSession(entry) ? [...entry.linked.origins] : []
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
