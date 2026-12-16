import type { Root } from 'hast'
import { pegolottiConnectorIdentity } from '../../shared/pegolotti-connector-identity'
import { isConnectorServiceHost } from '../../shared/pegolotti-connector-linked-site'
import type { ConnectorCapabilityEvidence } from './connector-observed-capabilities'
import { admitsConnectorCapabilityEvidence } from './connector-delivery-terms-evidence'
import {
  connectorObservedPath,
  isConnectorReadPath,
  isConnectorSignInPath
} from './connector-portal-route-policy'
import { attribute, elements, textContent } from './supplier-html'
import { sameSupplierOrigin, supplierSite } from './supplier-portal-origin'
import { observedLoginTarget } from './supplier-login-observed-navigation'
import {
  supplierCommercialCandidate,
  type SupplierCommercialCandidate
} from './supplier-login-commercial-destination'

export const maxConnectorLinkedOrigins = 4

/** A sibling shop origin of the same registrable domain, never the primary origin itself. */
export function connectorLinkedOrigin(value: string, primary: string): string | null {
  const url = URL.parse(value)
  const site = supplierSite(primary)
  return url &&
    url.protocol === 'https:' &&
    !url.username &&
    !url.password &&
    !url.port &&
    url.origin !== primary &&
    site !== null &&
    supplierSite(url.origin) === site &&
    pegolottiConnectorIdentity.origin.safeParse(url.origin).success
    ? url.origin
    : null
}

const staticFile =
  /\.(?:m?js|css|map|json|xml|txt|ico|png|jpe?g|gif|webp|avif|svg|bmp|woff2?|ttf|otf|eot|pdf|zip|gz|mp[34]|webm|ogg|wasm)$/i
export const connectorAuthorizationPath =
  /(?:^|\/)(?:authorize|authorization|oauth\d*|openid-connect|saml\d*)(?:[/.\-_]|$)/i

/** A same-site read page that can be a shop: never an asset, payment or identity host. */
export function connectorLinkedShopOrigin(url: URL, primary: string): string | null {
  const origin = connectorLinkedOrigin(url.href, primary)
  return origin &&
    !url.search &&
    !url.hash &&
    connectorObservedPath(url.href, origin) === url.pathname &&
    isConnectorReadPath(url.pathname) &&
    !staticFile.test(url.pathname) &&
    !observedLoginTarget(url, primary) &&
    !isConnectorServiceHost(url.hostname)
    ? origin
    : null
}

/** A same-site address whose path is an identity endpoint marks its host as an identity service. */
export function connectorIdentityEndpointOrigin(url: URL, primary: string): string | null {
  const origin = connectorLinkedOrigin(url.href, primary)
  const oidc = ['client_id', 'redirect_uri', 'response_type'].some((name) =>
    url.searchParams.has(name)
  )
  return origin &&
    (connectorAuthorizationPath.test(url.pathname) || (oidc && isConnectorSignInPath(url.pathname)))
    ? origin
    : null
}

export function connectorScopedUrl(value: string, origins: readonly string[]): URL | null {
  for (const origin of origins) {
    const url = sameSupplierOrigin(value, origin)
    if (url) {
      return url
    }
  }
  return null
}

/** Primary paths stay bare as before; a linked origin's paths carry that origin. */
export function connectorPathKey(primary: string, url: URL): string {
  return url.origin === primary ? url.pathname : url.origin + url.pathname
}

export function createConnectorOriginScope(primary: string) {
  const origins = new Set<string>()
  // Live list handed to the partition policy as its linked and navigation origins.
  const list: string[] = []
  // Admission record per linked origin: the only address a relay ever opens.
  const admitted = new Map<string, { url: string; sourceUrl: string }>()
  const siblings = new Map<string, SupplierCommercialCandidate>()
  const identityOrigins = new Set<string>()
  const authenticated = new Set<string>()
  // Relayed on a page proof rather than a sign-out control; a bounce then needs the owner.
  const unconfirmed = new Set<string>()
  const ownerStep = new Set<string>()
  const primarySite = supplierSite(primary)
  // Bound by the portal registry: pages read before verification never name shops or identity hosts.
  let hooks: { verified: () => boolean; identity: (origins: string[]) => void } = {
    verified: () => false,
    identity: () => undefined
  }
  const revoke = (origin: string) => {
    origins.delete(origin)
    list.splice(list.indexOf(origin), 1)
    admitted.delete(origin)
    authenticated.delete(origin)
    unconfirmed.delete(origin)
    ownerStep.delete(origin)
  }
  const scope = {
    primary,
    origins,
    admitted,
    siblings,
    identityOrigins,
    authenticated,
    unconfirmed,
    ownerStep,
    list,
    all: () => [primary, ...origins],
    bind(next: typeof hooks) {
      hooks = next
    },
    verified: () => hooks.verified(),
    reportIdentity: (found: string[]) => hooks.identity(found),
    /** A scoped read bounced: relay again, or ask the owner when only a page proved the last relay. */
    expire(origin: string) {
      authenticated.delete(origin)
      if (unconfirmed.delete(origin)) {
        ownerStep.add(origin)
      }
    },
    admit(origin: string) {
      origins.add(origin)
      list.push(origin)
    },
    observe(site: SupplierCommercialCandidate) {
      const url = URL.parse(site.url)
      if (siblings.size < 64 && url && connectorLinkedShopOrigin(url, primary)) {
        siblings.set(site.siteRef, site)
      }
    },
    /** Same-site only; a host seen signing in (strong) also stops being a linked shop. */
    observeIdentity(origin: string, strong = false) {
      if (origin === primary || primarySite === null || supplierSite(origin) !== primarySite) {
        return
      }
      if (origins.has(origin)) {
        if (!strong) {
          return
        }
        revoke(origin)
      }
      if (identityOrigins.size < 8) {
        identityOrigins.add(origin)
      }
    }
  }
  return scope
}

export type ConnectorOriginScope = ReturnType<typeof createConnectorOriginScope>

/** The page a link opens, without query or fragment; mailto:, tel: and other non-web links have none. */
export function connectorLinkPage(link: URL | null): URL | null {
  return link?.protocol === 'https:' && !link.hash ? new URL(link.origin + link.pathname) : null
}

export function describeConnectorSiblingSites(document: Root, location: URL) {
  const page = new URL(location.origin + location.pathname)
  const sites = new Map<string, SupplierCommercialCandidate>()
  const identityOrigins = new Set<string>()
  for (const node of elements(
    document,
    (node) => node.tagName === 'a' || node.tagName === 'form'
  )) {
    const route = attribute(node, node.tagName === 'form' ? 'action' : 'href') ?? ''
    const link = URL.parse(route, location.href)
    const identity = link && connectorIdentityEndpointOrigin(link, location.origin)
    if (identity) {
      identityOrigins.add(identity)
    }
    const target = connectorLinkPage(link)
    if (
      !target ||
      node.tagName !== 'a' ||
      !connectorLinkedShopOrigin(target, location.origin) ||
      sites.size >= 16
    ) {
      continue
    }
    const label = textContent(node).replace(/\s+/g, ' ').trim() || target.hostname
    sites.set(target.href, supplierCommercialCandidate(page, target, 'link', label))
  }
  return { sites: [...sites.values()], identityOrigins: [...identityOrigins].slice(0, 8) }
}

type ScopedSession = {
  origin: string
  linked: ConnectorOriginScope
  blockedPaths: Set<string>
  prestaBrowsePaths: Set<string>
  scriptPages: Map<string, string>
  capabilityEvidence: Map<string, ConnectorCapabilityEvidence>
}

export function recordConnectorObservedPage(
  session: ScopedSession,
  origin: string,
  observed: {
    evidence: { path: string; capabilities?: ConnectorCapabilityEvidence[]; scripts?: string[] }
    blockedPaths?: ReadonlySet<string>
    prestaBrowsePaths?: ReadonlySet<string>
    siblings?: ReturnType<typeof describeConnectorSiblingSites>
  }
): void {
  const primary = origin === session.origin
  const key = (path: string) => (primary ? path : origin + path)
  // Capability and PrestaShop evidence stay attributed to the primary origin's paths.
  for (const fact of primary ? (observed.evidence.capabilities ?? []) : []) {
    if (admitsConnectorCapabilityEvidence(session.capabilityEvidence, fact)) {
      session.capabilityEvidence.set(`${fact.capability}:${fact.source}`, fact)
    }
  }
  for (const blockedPath of observed.blockedPaths ?? []) {
    session.blockedPaths.add(key(blockedPath))
  }
  for (const path of primary ? (observed.prestaBrowsePaths ?? []) : []) {
    session.prestaBrowsePaths.add(path)
  }
  for (const script of observed.evidence.scripts ?? []) {
    if (session.scriptPages.size >= 128) {
      break
    }
    session.scriptPages.set(key(script), key(observed.evidence.path))
  }
  if (!session.linked.verified()) {
    return
  }
  session.linked.reportIdentity(observed.siblings?.identityOrigins ?? [])
  for (const site of observed.siblings?.sites ?? []) {
    session.linked.observe(site)
  }
}

export function connectorEvidenceTarget(scope: ConnectorOriginScope, target: string) {
  if (target.startsWith('/')) {
    return { origin: scope.primary, path: target, key: target }
  }
  const url = connectorScopedUrl(target, scope.all())
  return (
    url && { origin: url.origin, path: url.pathname, key: connectorPathKey(scope.primary, url) }
  )
}

/** Linked-origin pages answer with absolute addresses, plus the same-site shops they link to. */
export function connectorScopedEvidence<
  T extends {
    path: string
    links: { path: string; label: string }[]
    scripts?: string[]
    capabilities?: { source: string }[]
  }
>(scope: ConnectorOriginScope, origin: string, evidence: T) {
  const absolute = (path: string) => (origin === scope.primary ? path : origin + path)
  const page = URL.parse(origin + evidence.path)
  const linkedSites = [...scope.siblings.values()]
    .filter(({ sourceUrl }) => page && sourceUrl === page.origin + page.pathname)
    .map(({ siteRef, url, label }) => ({
      siteRef,
      url,
      label,
      attached: scope.origins.has(new URL(url).origin)
    }))
  return {
    ...evidence,
    path: absolute(evidence.path),
    links: evidence.links.map((link) => ({ ...link, path: absolute(link.path) })),
    ...(evidence.scripts && { scripts: evidence.scripts.map(absolute) }),
    ...(evidence.capabilities && {
      capabilities: evidence.capabilities.map((fact) => ({
        ...fact,
        source: absolute(fact.source)
      }))
    }),
    ...(linkedSites.length > 0 && { linkedSites })
  }
}
