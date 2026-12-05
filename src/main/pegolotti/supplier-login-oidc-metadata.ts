import { secureOAuthFetch } from '../bots/tool-oauth/secure-oauth-fetch'
import { isPublicAddress, systemAddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { getMainHttpClient } from '../network/http-client'

const discoverySuffix = '/.well-known/openid-configuration'

export type SupplierLoginOidcMetadata = {
  issuer: URL
  authorization: URL
  token: URL
  jwks: URL | null
  userinfo: URL | null
  sessionFrames: readonly string[]
  responseTypes: ReadonlySet<string>
}

export function supplierLoginDiscoveryUrl(target: URL): URL {
  return new URL(discoverySuffix, target.origin)
}

export function supplierLoginDiscoveryCandidates(target: URL): readonly URL[] {
  const paths = target.pathname.split('/').filter(Boolean).slice(0, -1)
  const candidates: URL[] = []
  for (let count = paths.length; count > 0 && candidates.length < 3; count--) {
    candidates.push(new URL(`/${paths.slice(0, count).join('/')}${discoverySuffix}`, target.origin))
  }
  candidates.push(supplierLoginDiscoveryUrl(target))
  return candidates
}

export function supplierLoginIssuerFromDiscovery(url: URL): string | null {
  return !url.search && !url.hash && url.pathname.endsWith(discoverySuffix)
    ? url.origin + url.pathname.slice(0, -discoverySuffix.length)
    : null
}

export function readSupplierLoginOidcMetadata(
  request: URL,
  contents: unknown
): SupplierLoginOidcMetadata | null {
  if (!isOidcMetadataObject(contents)) {
    return null
  }
  const field = (name: string) => contents[name]
  const declaredIssuer = field('issuer')
  const issuer = typeof declaredIssuer === 'string' ? URL.parse(declaredIssuer) : null
  const expectedIssuer = supplierLoginIssuerFromDiscovery(request)
  if (
    !issuer ||
    request.protocol !== 'https:' ||
    request.username ||
    request.password ||
    (declaredIssuer !== expectedIssuer && declaredIssuer !== `${expectedIssuer}/`)
  ) {
    return null
  }
  const endpoint = (name: string): URL | null => {
    const value = field(name)
    const url = typeof value === 'string' ? URL.parse(value) : null
    return url?.origin === issuer.origin &&
      !url.username &&
      !url.password &&
      !url.search &&
      !url.hash
      ? url
      : null
  }
  const authorization = endpoint('authorization_endpoint')
  const token = endpoint('token_endpoint')
  if (!authorization || !token || authorization.href === token.href) {
    return null
  }
  const sessionFrame = endpoint('check_session_iframe')
  const sessionFrames: string[] = []
  const supported = field('response_types_supported')
  const responseTypes = new Set(
    Array.isArray(supported)
      ? supported
          .filter((value): value is string => typeof value === 'string' && value.length <= 32)
          .map((value) => value.split(' ').sort().join(' '))
      : []
  )
  if (
    sessionFrame &&
    !/[?#]/.test(sessionFrame.href) &&
    sessionFrame.href !== authorization.href &&
    sessionFrame.href !== token.href
  ) {
    sessionFrames.push(sessionFrame.href)
    const sameDirectory = new URL('.', sessionFrame).href === new URL('.', authorization).href
    const convention = /\/check_session_iframe(\.html)?$/.exec(sessionFrame.pathname)
    if (sameDirectory && convention) {
      sessionFrames.push(new URL(`check_cookie_iframe${convention[1] ?? ''}`, sessionFrame).href)
    }
  }
  return {
    issuer,
    authorization,
    token,
    jwks: endpoint('jwks_uri'),
    userinfo: endpoint('userinfo_endpoint'),
    sessionFrames,
    responseTypes
  }
}

function isOidcMetadataObject(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

export async function fetchSupplierLoginOidcMetadata(
  portalOrigin: string,
  url: URL,
  signal: AbortSignal
): Promise<SupplierLoginOidcMetadata | null> {
  const response = await secureOAuthFetch({
    resource: portalOrigin,
    deadlineMs: 6_000,
    signal,
    lookup: async (hostname) => {
      const addresses = await systemAddressLookup(hostname)
      if (addresses.length === 0 || !addresses.every(isPublicAddress)) {
        throw new Error('Fournisseur d’identité non public.')
      }
      return addresses
    },
    fetch: async (destination, init) => {
      if (String(destination) !== url.href) {
        throw new Error('Redirection du fournisseur d’identité refusée.')
      }
      return getMainHttpClient().fetch(String(destination), { ...init, redirect: 'error' })
    }
  })(url, { credentials: 'omit', headers: { accept: 'application/json' } })
  if (
    !response.ok ||
    !/^application\/json(?:;|$)/i.test(response.headers.get('content-type') ?? '')
  ) {
    return null
  }
  return readSupplierLoginOidcMetadata(url, await response.json())
}
