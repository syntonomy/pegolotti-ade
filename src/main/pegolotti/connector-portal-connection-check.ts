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
  isDocumentCurrent: () => boolean = () => true,
  // The open window rested on a page of the site with nothing to fill: the agent may judge.
  settle = false
) {
  const valid = () => current(entry) && isDocumentCurrent()
  if (!valid() || hasVerifiedSession(entry) || entry.checking) {
    return entry.checking
  }
  const now = Date.now()
  if (!settle && entry.login && entry.lastCheck && now - entry.lastCheck < 5_000) {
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
    // A proof on the home says nothing about a window opened on another page of the site.
    const pageWindow = entry.loginPage !== undefined
    // Without a proof the agent judges, once the open window rested or the owner closed it.
    const admit = entry.login
      ? settle && entry.onSitePage === true
      : entry.ownerClosed === true && (entry.sawChallenge || pageWindow || entry.reopened === true)
    let observed = await observePath(entry, entry.home)
    if (!valid()) {
      return
    }
    if (observed.challenge) {
      void forgetConnectorSignInCookies(entry.input.profileId, entry.input.origin)
    }
    let adopted = false
    if (observed.challenge || !observed.evidence) {
      const landed = admit ? entry.windowPath : undefined
      const page =
        landed && landed !== entry.home ? await observePath(entry, landed).catch(() => null) : null
      if (!valid()) {
        return
      }
      if (!page || page.challenge || !page.evidence || !landed) {
        unproven('home-requires-login')
        return
      }
      entry.home = landed
      observed = page
      adopted = true
    }
    const { evidence } = observed
    if (!evidence) {
      return
    }
    const proof =
      adopted || pageWindow
        ? null
        : await readConnectionProof(entry, observed, signOut, protectedHome)
    if (!valid()) {
      return
    }
    if (!proof) {
      if (!admit) {
        unproven('no-session-proof')
        return
      }
      console.info('[pegolotti] Connexion du portail fournisseur non vérifiée, jugée par l’agent', {
        reason: adopted ? 'home-requires-login' : pageWindow ? 'page-window' : 'no-session-proof'
      })
      // No credential, cookie baseline or sign-in destination is stored without a proof.
      entry.unverified = true
      entry.state = 'connected'
      entry.discovery ??= createConnectorPortalDiscovery(
        entry,
        entry.input.origin,
        includeConnectorLoginPublicSites(evidence, protectedHome?.publicSites),
        () => current(entry) && hasVerifiedSession(entry)
      )
      if (entry.login && !entry.login.isDestroyed()) {
        entry.login.close()
      }
      notifyConnected(entry)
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
    entry.unverified = undefined
    entry.signInPage = undefined
    entry.loginPage = undefined
    entry.reopened = undefined
    const signIn = entry.session.takeCapturedSignIn()
    if (signIn) {
      void entry.input.rememberSignIn?.(signIn).catch(() => undefined)
    }
    entry.discovery = createConnectorPortalDiscovery(
      entry,
      entry.input.origin,
      includeConnectorLoginPublicSites(evidence, protectedHome?.publicSites),
      () => current(entry) && hasVerifiedSession(entry)
    )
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
