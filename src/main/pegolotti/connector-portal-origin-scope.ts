import type { Root } from 'hast'
import type { ConnectorCapabilityEvidence } from './connector-observed-capabilities'
import { admitsConnectorCapabilityEvidence } from './connector-delivery-terms-evidence'
import { isConnectorReadPath } from './connector-portal-route-policy'
import { attribute, elements, textContent } from './supplier-html'
import { sameSupplierOrigin, sameSupplierSite } from './supplier-portal-origin'

export const connectorAuthorizationPath =
  /(?:^|\/)(?:authorize|authorization|oauth\d*|openid-connect|saml\d*)(?:[/.\-_]|$)/i

/** An address of the supplier's site: its primary origin or any https origin of the same domain. */
export function connectorSiteUrl(value: string, primary: string): URL | null {
  return sameSupplierOrigin(value, primary) ?? sameSupplierSite(value, primary)
}

/** Primary paths stay bare as before; another origin's paths carry that origin. */
export function connectorPathKey(primary: string, url: URL): string {
  return url.origin === primary ? url.pathname : url.origin + url.pathname
}

/** The page a link opens, without query or fragment; mailto:, tel: and other non-web links have none. */
export function connectorLinkPage(link: URL | null): URL | null {
  return link?.protocol === 'https:' && !link.hash ? new URL(link.origin + link.pathname) : null
}

export type ConnectorSiteLink = { url: string; label: string }

/** Links of a page to read pages on the supplier's other origins, without query or fragment. */
export function describeConnectorSiteLinks(document: Root, location: URL): ConnectorSiteLink[] {
  const links = new Map<string, ConnectorSiteLink>()
  for (const node of elements(document, (node) => node.tagName === 'a')) {
    const target = connectorLinkPage(URL.parse(attribute(node, 'href') ?? '', location.href))
    if (
      !target ||
      target.origin === location.origin ||
      !sameSupplierSite(target.href, location.origin) ||
      !isConnectorReadPath(target.pathname) ||
      links.has(target.href)
    ) {
      continue
    }
    if (links.size >= 32) {
      break
    }
    const label = textContent(node).replace(/\s+/g, ' ').trim().slice(0, 160) || target.hostname
    links.set(target.href, { url: target.href, label })
  }
  return [...links.values()]
}

type ScopedSession = {
  origin: string
  paths: Set<string>
  siteLinks: Map<string, ConnectorSiteLink[]>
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
    siteLinks?: ConnectorSiteLink[]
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
  const links = observed.siteLinks ?? []
  for (const { url } of links) {
    session.paths.add(connectorPathKey(session.origin, new URL(url)))
  }
  const page = key(observed.evidence.path)
  if (links.length && (session.siteLinks.has(page) || session.siteLinks.size < 128)) {
    session.siteLinks.set(page, links)
  }
}

/** Where a read target points: a path of the primary origin, or an absolute address of the site or of a host it references. */
export function connectorEvidenceTarget(
  primary: string,
  target: string,
  referenced?: (origin: string) => boolean
) {
  const foreign = target.startsWith('/') ? null : URL.parse(target)
  const url =
    connectorSiteUrl(target, primary) ??
    (foreign?.protocol === 'https:' &&
    !foreign.username &&
    !foreign.password &&
    referenced?.(foreign.origin)
      ? foreign
      : null)
  return (
    url && {
      origin: url.origin,
      path: url.pathname,
      search: url.search,
      key: connectorPathKey(primary, url)
    }
  )
}

/** Pages of another origin answer with absolute addresses; linkedSites lists the site's other origins a page links to. */
export function connectorScopedEvidence<
  T extends {
    path: string
    links: { path: string; label: string }[]
    scripts?: string[]
    capabilities?: { source: string }[]
  }
>(session: Pick<ScopedSession, 'origin' | 'siteLinks'>, origin: string, evidence: T) {
  const absolute = (path: string) => (origin === session.origin ? path : origin + path)
  const linkedSites = session.siteLinks.get(absolute(evidence.path)) ?? []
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
