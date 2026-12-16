import { session as electronSession } from 'electron'
import { createHash } from 'node:crypto'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { isConnectorSignInPath } from './connector-portal-route-policy'
import { connectorAuthorizationPath } from './connector-portal-origin-scope'
import { allowsSupplierLoginDisplayResource } from './supplier-login-static-resources'
import {
  createSupplierLinkedJourney,
  supplierLinkedPageFlags,
  supplierLinkedPageObservation,
  supplierLinkedProof,
  type SupplierLinkedProof
} from './supplier-portal-linked-handoff-proof'
import { readSupplierPortalIsolatedScript } from './supplier-portal-isolated-script'
import { sameSupplierOrigin, supplierSite } from './supplier-portal-origin'
import { registerSupplierHandoffRequest } from './supplier-portal-readonly-registry'
import { createSupplierPortalWindow } from './supplier-portal-window'

export function supplierPortalPartition(profileId: string, partition: string): string {
  const profileKey = createHash('sha256').update(profileId).digest('hex')
  return `persist:pegolotti-${partition}-${profileKey}`
}

// `closed`: the owner closed the visible window.
export type SupplierLinkedHandoffOutcome = 'authenticated' | 'interaction' | 'cancelled' | 'closed'
export type SupplierLinkedHandoffResult = {
  outcome: SupplierLinkedHandoffOutcome
  // Same-site sign-in hosts this relay reached, never admissible as linked shops.
  reached: string[]
  proof?: SupplierLinkedProof
}

// Where an identity provider returns the account to a shop (SAML or OIDC POST bindings).
const callbackPath =
  /(?:^|\/)(?:callback|signin-oidc|acs|saml\d*|oidc|sso|login|auth\w*)(?:[/.\-_]|$)/i
const tokenPath = /(?:^|\/)token(?:\/|$)/i
const displayTypes = new Set(['stylesheet', 'font', 'image', 'script'])

/** Opens a recorded linked-shop page on the supplier's partition; shown only for owner interaction. */
export function runSupplierLinkedHandoff(handoff: {
  profileId: string
  partition: string
  name: string
  url: string
  origins: readonly string[]
  identityOrigins: readonly string[]
  visible: boolean
  // After a page proof already failed a read, only the owner's own closing of the window confirms.
  ownerConfirms?: boolean
  signal: AbortSignal
}): Promise<SupplierLinkedHandoffResult> {
  const target = new URL(handoff.url)
  const site = supplierSite(target.origin)
  const reached = new Set<string>()
  // Only an observed hop through sign-in lets hidden logout markup count as proof.
  let hopped = false
  const admitted = (url: URL, origins: Iterable<string>) =>
    [...origins].some((origin) => sameSupplierOrigin(url.href, origin))
  const identity = (url: URL) => admitted(url, [...handoff.identityOrigins, ...reached])
  const navigates = (value: string) => {
    const url = URL.parse(value)
    if (!url) {
      return false
    }
    if (admitted(url, handoff.origins) || identity(url)) {
      return true
    }
    // A same-site sign-in page joins this relay window only, never the partition's read gates.
    if (
      reached.size < 4 &&
      url.protocol === 'https:' &&
      !url.port &&
      !url.hash &&
      supplierSite(url.href) === site &&
      (isConnectorSignInPath(url.pathname) || connectorAuthorizationPath.test(url.pathname))
    ) {
      reached.add(url.origin)
      return true
    }
    return false
  }
  const requests = (details: Electron.OnBeforeRequestListenerDetails) => {
    const url = URL.parse(details.url)
    if (!url) {
      return false
    }
    const read = /^(?:GET|HEAD|OPTIONS)$/.test(details.method)
    if (details.resourceType === 'mainFrame') {
      if (!navigates(url.href)) {
        return false
      }
      hopped ||= identity(url)
      return (
        read || identity(url) || (url.origin === target.origin && callbackPath.test(url.pathname))
      )
    }
    if (!read) {
      // A public client's PKCE exchange posts its code to the identity provider only.
      return (
        ['xhr', 'fetch'].includes(details.resourceType) &&
        identity(url) &&
        tokenPath.test(url.pathname)
      )
    }
    return (
      admitted(url, handoff.origins) ||
      identity(url) ||
      (displayTypes.has(details.resourceType) && allowsSupplierLoginDisplayResource(details))
    )
  }
  const portal = electronSession.fromPartition(
    supplierPortalPartition(handoff.profileId, handoff.partition),
    { cache: false }
  )
  const window = createSupplierPortalWindow(
    `Connexion ${handoff.name} · ${target.hostname}`,
    portal,
    (navigation) =>
      navigation.isMainFrame
        ? navigates(navigation.url)
        : identity(new URL(navigation.url)) || admitted(new URL(navigation.url), handoff.origins)
  )
  const contents = window.webContents
  const unregister = registerSupplierHandoffRequest(portal, contents.id, requests)
  return new Promise<SupplierLinkedHandoffResult>((resolve) => {
    let settled = false
    // The owner's window waits for the owner on a page proof: it counts once they close it.
    let shown: SupplierLinkedProof | undefined
    const finish = (outcome: SupplierLinkedHandoffOutcome, proof?: SupplierLinkedProof) => {
      if (settled) {
        return
      }
      settled = true
      clearTimeout(timer)
      clearTimeout(settle)
      handoff.signal.removeEventListener('abort', cancel)
      unregister()
      if (!window.isDestroyed()) {
        window.destroy()
      }
      resolve({ outcome, reached: [...reached], ...(proof ? { proof } : {}) })
    }
    const cancel = () => finish('cancelled')
    const timer = setTimeout(
      () =>
        shown
          ? finish('authenticated', shown)
          : finish(handoff.visible ? 'cancelled' : 'interaction'),
      handoff.visible ? 5 * 60_000 : 30_000
    )
    const journey = createSupplierLinkedJourney(target, identity)
    contents.on('did-redirect-navigation', (details) => {
      if (details.isMainFrame) {
        journey.redirect(details.url)
      }
    })
    contents.on('did-navigate', (_event, value, code) => journey.commit(value, code))
    const check = async (loaded?: { href: string; commits: number }) => {
      const href = contents.isDestroyed() ? '' : contents.getURL()
      const location = URL.parse(href)
      if (settled || !location || contents.isLoading()) {
        return
      }
      const seen = journey.commits()
      try {
        const flags = supplierLinkedPageFlags.parse(
          await readSupplierPortalIsolatedScript(contents, supplierLinkedPageObservation)
        )
        if (
          settled ||
          contents.isDestroyed() ||
          contents.isLoading() ||
          contents.getURL() !== href ||
          journey.commits() !== seen
        ) {
          return
        }
        const proof = supplierLinkedProof({
          location,
          target,
          status: journey.status(),
          journey: journey.journey(),
          flags,
          identityHosts: [...handoff.identityOrigins, ...reached].map(
            (origin) => new URL(origin).hostname
          ),
          hopped: hopped || reached.size > 0,
          settled: loaded?.href === href && loaded.commits === seen
        })
        shown = proof && proof !== 'sign-out' ? proof : undefined
        if (proof === 'sign-out' || (proof && !handoff.ownerConfirms)) {
          finish('authenticated', proof)
        } else if (!handoff.visible && flags.challenge) {
          finish('interaction')
        }
      } catch {
        // A redirect can replace the document while it is read.
      }
    }
    // Single sign-on often redirects or renders the account menu from script after a load, so each load is checked once more.
    let settle: ReturnType<typeof setTimeout> | undefined
    const loaded = () => {
      void check()
      clearTimeout(settle)
      const snapshot = { href: contents.getURL(), commits: journey.commits() }
      settle = setTimeout(() => void check(snapshot), 1_500)
    }
    if (handoff.signal.aborted) {
      cancel()
      return
    }
    handoff.signal.addEventListener('abort', cancel, { once: true })
    window.once('closed', () =>
      shown ? finish('authenticated', shown) : finish(handoff.visible ? 'closed' : 'interaction')
    )
    contents.on('did-start-loading', () => {
      clearTimeout(settle)
      shown = undefined
    })
    contents.on('did-stop-loading', loaded)
    contents.on('did-navigate-in-page', () => {
      shown = undefined
      loaded()
    })
    if (handoff.visible) {
      window.once('ready-to-show', () => {
        if (!isBackgroundLaunch() && !window.isDestroyed()) {
          window.show()
        }
      })
    }
    void window.loadURL(target.href).catch(() => undefined)
  })
}
