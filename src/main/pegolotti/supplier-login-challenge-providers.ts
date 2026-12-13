import type { SupplierLoginIdentity } from './supplier-login-identity'
import type { SupplierPortalSessionOptions } from './supplier-portal-session-options'
import type { SupplierPortalNavigation } from './supplier-portal-window'

// Anti-bot challenges the owner solves in the supplier login window. Google sign-in stays out:
// only reCAPTCHA paths are open on Google hosts, never accounts.google.com.
const challengeHosts: readonly { host: RegExp; path?: string }[] = [
  { host: /^www\.google\.com$/, path: '/recaptcha/' },
  { host: /^www\.recaptcha\.net$/, path: '/recaptcha/' },
  { host: /^www\.gstatic\.com$/, path: '/recaptcha/' },
  { host: /^(?:[a-z0-9-]+\.)*hcaptcha\.com$/ },
  { host: /^challenges\.cloudflare\.com$/ }
]
const challengeMethods = new Set(['GET', 'HEAD', 'POST', 'OPTIONS'])

function isSupplierLoginChallengeUrl(value: string): boolean {
  const url = URL.parse(value)
  return Boolean(
    url &&
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.port &&
    challengeHosts.some(
      ({ host, path }) => host.test(url.hostname) && (!path || url.pathname.startsWith(path))
    )
  )
}

/** A challenge never replaces the portal page: it only runs inside frames and their requests. */
export function allowsSupplierLoginChallengeRequest({
  url,
  method,
  resourceType
}: Pick<Electron.OnBeforeRequestListenerDetails, 'url' | 'method' | 'resourceType'>): boolean {
  return (
    resourceType !== 'mainFrame' && challengeMethods.has(method) && isSupplierLoginChallengeUrl(url)
  )
}

/** Portal pages, the login identity flow, and challenge frames in the owner's login window only. */
export function supplierPortalWindowNavigation(
  mayNavigate: (url: string) => boolean,
  identity: SupplierLoginIdentity | undefined,
  options: Pick<SupplierPortalSessionOptions, 'allowsLoginChallenges'> | undefined,
  ownerSolvesChallenges = false
) {
  return (navigation: SupplierPortalNavigation, priorUrl: string, redirect?: true): boolean =>
    mayNavigate(navigation.url) ||
    identity?.allowsNavigation(navigation, priorUrl, redirect) === true ||
    (identity !== undefined &&
      ownerSolvesChallenges &&
      !navigation.isMainFrame &&
      options?.allowsLoginChallenges?.() !== false &&
      isSupplierLoginChallengeUrl(navigation.url))
}
