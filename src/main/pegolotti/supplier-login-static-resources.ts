import { isIP } from 'node:net'
import { getDomain } from 'tldts'
import { isPublicAddress } from '../bots/tool-oauth/oauth-endpoint-address'

const staticDirectives = new Set(['default-src', 'style-src', 'style-src-elem', 'font-src'])
const scriptDirectives = new Set(['script-src', 'script-src-elem'])
const explicitOrigin = /^https:\/\/((?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63})\/?$/i
const localSuffix = /\.(?:localhost|local|internal|lan|corp|home|test|invalid|example|onion)$/i

export function supplierLoginStaticOrigins(headers: Record<string, string[]>): ReadonlySet<string> {
  return supplierLoginDeclaredOrigins(headers, staticDirectives)
}

export function supplierLoginDeclaredOrigins(
  headers: Record<string, string[]>,
  directives: ReadonlySet<string>
): ReadonlySet<string> {
  const origins = new Set<string>()
  for (const source of supplierLoginCspSources(headers, directives)) {
    const host = supplierLoginExplicitHost(source)
    if (host) {
      origins.add(`https://${host}`)
    }
    if (origins.size === 24) {
      break
    }
  }
  return origins
}

function supplierLoginExplicitHost(source: string): string | undefined {
  const host = explicitOrigin.exec(source)?.[1]?.toLowerCase()
  return host && !localSuffix.test(host) ? host : undefined
}

function* supplierLoginCspSources(
  headers: Record<string, string[]>,
  directives: ReadonlySet<string>
): Iterable<string> {
  for (const [name, values] of Object.entries(headers)) {
    if (name.toLowerCase() !== 'content-security-policy') {
      continue
    }
    for (const value of values) {
      for (const directive of value.split(/[;,]/)) {
        const [name, ...sources] = directive.trim().split(/\s+/)
        if (!directives.has(name!.toLowerCase())) {
          continue
        }
        yield* sources
      }
    }
  }
}

export function supplierLoginSiblingDomains(
  headers: Record<string, string[]>,
  directives: ReadonlySet<string>,
  portalOrigin: string
): readonly string[] {
  const site = getDomain(portalOrigin, { allowPrivateDomains: true })
  if (!site) {
    return []
  }
  const hosts = new Set<string>()
  const wildcard = /^https:\/\/\*\./i
  for (const source of supplierLoginCspSources(headers, directives)) {
    const host = wildcard.test(source)
      ? supplierLoginExplicitHost(source.replace(wildcard, 'https://'))
      : undefined
    if (host && getDomain(host, { allowPrivateDomains: true }) === site) {
      hosts.add(host)
    }
  }
  return [...hosts]
}

export function supplierLoginScriptPolicy(
  headers: Record<string, string[]>,
  portalOrigin: string
): (request: Electron.OnBeforeRequestListenerDetails) => boolean {
  const site = getDomain(portalOrigin, { allowPrivateDomains: true })
  const origins = supplierLoginDeclaredOrigins(headers, scriptDirectives)
  const siblingDomains = supplierLoginSiblingDomains(headers, scriptDirectives, portalOrigin)
  return (request) => {
    const target = supplierLoginScriptTarget(request, portalOrigin)
    return Boolean(
      target &&
      site &&
      (origins.has(target.origin) ||
        (getDomain(target.hostname, { allowPrivateDomains: true }) === site &&
          siblingDomains.some((host) => target.hostname.endsWith(`.${host}`))))
    )
  }
}

function supplierLoginScriptTarget(
  { url, method, resourceType, initiatorOrigin, frame }: Electron.OnBeforeRequestListenerDetails,
  origin: string
): URL | null {
  if (
    method !== 'GET' ||
    resourceType !== 'script' ||
    initiatorOrigin !== origin ||
    !frame ||
    frame.parent ||
    URL.parse(frame.url)?.origin !== origin
  ) {
    return null
  }
  const target = URL.parse(url)
  return target?.protocol === 'https:' && !target.username && !target.password && !target.port
    ? target
    : null
}

export function supplierIdentityScriptPolicy(
  headers: Record<string, string[]>,
  document: URL
): (request: Electron.OnBeforeRequestListenerDetails) => boolean {
  const origins = supplierLoginDeclaredOrigins(headers, scriptDirectives)
  const documentUrl = document.href.split('#', 1)[0]
  return (request) => {
    const target = supplierLoginScriptTarget(request, document.origin)
    return Boolean(
      target && origins.has(target.origin) && request.frame?.url.split('#', 1)[0] === documentUrl
    )
  }
}

export function allowsSupplierLoginStaticResource(
  origins: ReadonlySet<string>,
  {
    url,
    method,
    resourceType,
    frame
  }: Pick<Electron.OnBeforeRequestListenerDetails, 'url' | 'method' | 'resourceType' | 'frame'>
): boolean {
  if (
    (method !== 'GET' && method !== 'HEAD') ||
    frame?.parent ||
    !/^https:\/\/[a-z0-9.-]+\//i.test(url) ||
    /[?#]/.test(url)
  ) {
    return false
  }
  const resource = URL.parse(url)
  return (
    resource !== null &&
    origins.has(resource.origin) &&
    ((resourceType === 'stylesheet' && /\.css$/i.test(resource.pathname)) ||
      (resourceType === 'font' && /\.woff2?$/i.test(resource.pathname)))
  )
}

const displayResources = new Set(['stylesheet', 'font', 'image', 'script', 'xhr'])
const privateHost = /(?:^|\.)(?:localhost|local|internal|lan|home\.arpa)$/i

// A supplier page must not reach the owner's loopback or LAN services through the login window.
function isPublicDisplayHost(hostname: string): boolean {
  const bare = hostname.replace(/^\[(.*)\]$/, '$1')
  return isIP(bare) ? isPublicAddress(bare) : !privateHost.test(bare)
}

export function allowsSupplierLoginDisplayResource({
  url,
  method,
  resourceType
}: Pick<Electron.OnBeforeRequestListenerDetails, 'url' | 'method' | 'resourceType'>): boolean {
  const resource = URL.parse(url)
  return (
    method === 'GET' &&
    displayResources.has(resourceType) &&
    resource?.protocol === 'https:' &&
    !resource.username &&
    !resource.password &&
    isPublicDisplayHost(resource.hostname)
  )
}
