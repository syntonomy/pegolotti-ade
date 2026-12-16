import {
  includeConnectorLoginPublicSites,
  observeConnectorPortalPage
} from './connector-portal-observation'
import { readConnectionProof } from './connector-portal-connection-proof'
import { isConnectorReadPath } from './connector-portal-route-policy'
import { createConnectorPortalDiscovery } from './connector-portal-discovery'
import {
  forgetConnectorSignInCookies,
  rememberConnectorSignInCookies
} from './connector-portal-sign-in-cookies'
import { restoreConnectorLinkedOrigins } from './connector-portal-linked-origin'
import { current, hasVerifiedSession, type ConnectorPortalEntry } from './connector-portal-registry'

function observePath(entry: ConnectorPortalEntry, path: string) {
  return observeConnectorPortalPage(entry, entry.input.origin, path, () => current(entry))
}

export function notifyConnected(entry: ConnectorPortalEntry): void {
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

function unproven(reason: string, error?: unknown): void {
  const failure =
    error instanceof Error
      ? { failure: error.constructor.name, detail: error.message.slice(0, 160) }
      : undefined
  console.info('[pegolotti] Connexion du portail fournisseur non prouvée', { reason, ...failure })
}

export async function checkConnection(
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
    const signInCookies = entry.cookiesBeforeSignIn
    const protectedHome = await entry.homeChallenge
    if (!valid()) {
      return
    }
    const observed = await observePath(entry, entry.home)
    if (!valid()) {
      return
    }
    if (observed.challenge) {
      void forgetConnectorSignInCookies(entry.input.profileId, entry.input.origin)
    }
    if (observed.challenge || !observed.evidence) {
      unproven('home-requires-login')
      return
    }
    const proof = await readConnectionProof(entry, observed, signOut, protectedHome)
    if (!valid()) {
      return
    }
    if (!proof) {
      unproven('no-session-proof')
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
    await rememberConnectorSignInCookies(entry, signInCookies).catch(() => undefined)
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
    try {
      restoreConnectorLinkedOrigins(entry)
    } catch {
      // An unreadable task record leaves the linked shops for the worker to attach again.
      console.warn(
        '[pegolotti] Les boutiques liées n’ont pas pu être rattachées après la connexion.'
      )
    }
    if (entry.login && !entry.login.isDestroyed()) {
      entry.login.close()
    }
    notifyConnected(entry)
  })()
    .catch((error: unknown) => unproven('check-failed', error))
    .finally(() => {
      entry.checking = undefined
      if (current(entry) && !entry.login && !hasVerifiedSession(entry)) {
        if (entry.recheckOnClose) {
          entry.recheckOnClose = false
          void checkConnection(entry, null, false)
        } else {
          entry.state = 'closed'
        }
      }
    })
  return entry.checking
}
