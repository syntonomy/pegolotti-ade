import { secureOAuthFetch } from '../bots/tool-oauth/secure-oauth-fetch'
import { isPublicAddress, systemAddressLookup } from '../bots/tool-oauth/oauth-endpoint-address'
import { getMainHttpClient } from '../network/http-client'
import { readFetchResponseTextWithinLimit } from '../../shared/network/fetch-response-body'
import { parsePegolottiConnectorPortal } from './connector-request-input'
import { supplierLoginDestinationPath } from './supplier-login-destination-address'
import { isConnectorSignInPath } from './connector-portal-route-policy'
import { getDomain } from 'tldts'
import {
  resolveSupplierCommercialDestination,
  certifyPublicSupplierDestination,
  observedSupplierCommercialCandidates,
  SupplierCommercialReadError,
  type SupplierCommercialPage,
  type SupplierCommercialResolution
} from './supplier-login-commercial-destination'

type PublicDiscoveryScope = {
  signal?: AbortSignal
  isCurrent: () => boolean
  allowDestination?: (address: string) => boolean
}

function observedCanonicalDestination(
  page: SupplierCommercialPage,
  target: URL,
  site: string
): SupplierCommercialResolution['observedDestination'] {
  const actual = parsePegolottiConnectorPortal(page.url)
  if (
    page.status !== 200 ||
    !actual ||
    actual.href === target.href ||
    page.redirects?.at(-1) !== actual.href ||
    !supplierLoginDestinationPath(actual.href, actual.origin) ||
    isConnectorSignInPath(actual.pathname) ||
    !page.redirects.every((address) => {
      const step = parsePegolottiConnectorPortal(address)
      return step && getDomain(step.hostname, { allowPrivateDomains: true }) === site
    })
  ) {
    return undefined
  }
  return { url: actual.href, origin: actual.origin, proof: 'redirect' }
}

export async function readPublicSupplierPortalPage(
  initialUrl: string,
  scope: PublicDiscoveryScope,
  redirectSite?: string
): Promise<SupplierCommercialPage> {
  const initial = parsePegolottiConnectorPortal(initialUrl)
  if (!initial) {
    throw new Error('L’adresse publique du fournisseur est invalide.')
  }
  const signal = AbortSignal.any(
    [scope.signal, AbortSignal.timeout(8_000)].filter((value): value is AbortSignal => !!value)
  )
  const assertCurrent = () => {
    signal.throwIfAborted()
    if (!scope.isCurrent()) {
      throw new Error('La demande de découverte a changé.')
    }
  }
  const redirects: string[] = []
  let location = initial.href
  let status = 0
  const fetch = secureOAuthFetch({
    resource: initial.origin,
    signal,
    deadlineMs: 8_000,
    lookup: async (hostname) => {
      const addresses = await systemAddressLookup(hostname)
      assertCurrent()
      if (!addresses.length || !addresses.every(isPublicAddress)) {
        throw new Error('La destination du fournisseur n’est pas publique.')
      }
      return addresses
    },
    fetch: async (destination, init) => {
      assertCurrent()
      const target = URL.parse(String(destination))
      if (
        !target ||
        target.protocol !== 'https:' ||
        target.username ||
        target.password ||
        target.port
      ) {
        throw new Error('La redirection publique du fournisseur est invalide.')
      }
      if (scope.allowDestination && !scope.allowDestination(target.href)) {
        throw new SupplierCommercialReadError('read-unavailable')
      }
      if (
        redirectSite &&
        getDomain(target.hostname, { allowPrivateDomains: true }) !== redirectSite
      ) {
        throw new SupplierCommercialReadError('target-not-same-site')
      }
      if (target.href !== initial.href || redirects.length) {
        redirects.push(target.href)
      }
      location = target.href
      if (target.search || target.hash) {
        // Authentication parameters are observed, never replayed by public discovery.
        return new Response('', { headers: { 'content-type': 'text/html' } })
      }
      const client = getMainHttpClient()
      const fetchPublicGet = client.fetchPublicGet?.bind(client) ?? client.fetch.bind(client)
      const response = await fetchPublicGet(target.href, {
        method: 'GET',
        credentials: 'omit',
        redirect: 'manual',
        signal: init?.signal,
        headers: { accept: 'text/html, application/xhtml+xml' }
      })
      status = response.status
      assertCurrent()
      return response
    }
  })
  assertCurrent()
  const response = await fetch(initial.href, { credentials: 'omit' })
  if (!response.ok) {
    throw new SupplierCommercialReadError('public-http-refused', response.status)
  }
  if (
    !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get('content-type') ?? '')
  ) {
    throw new SupplierCommercialReadError('public-document-unsupported')
  }
  const html = await readFetchResponseTextWithinLimit(response, 1024 * 1024)
  assertCurrent()
  return { url: location, html, redirects, status }
}

export async function probePublicSupplierDestination(
  input: PublicDiscoveryScope & { seedUrl: string; targetUrl: string }
): Promise<SupplierCommercialResolution> {
  const seed = parsePegolottiConnectorPortal(input.seedUrl)
  const target = parsePegolottiConnectorPortal(input.targetUrl)
  const fallback: SupplierCommercialResolution = {
    status: 'unavailable',
    entryUrl: seed?.href ?? '',
    origin: seed?.origin ?? '',
    candidates: []
  }
  const site = seed && getDomain(seed.hostname, { allowPrivateDomains: true })
  if (
    !seed ||
    !target ||
    !supplierLoginDestinationPath(target.href, target.origin) ||
    !site ||
    getDomain(target.hostname, { allowPrivateDomains: true }) !== site
  ) {
    return { ...fallback, reason: 'target-not-same-site' }
  }
  try {
    const page = await readPublicSupplierPortalPage(target.href, input, site)
    if (!input.isCurrent() || input.signal?.aborted) {
      return { ...fallback, reason: 'cancelled' }
    }
    const certified = certifyPublicSupplierDestination(seed.href, target.href, page)
    if (!certified) {
      const observedDestination = observedCanonicalDestination(page, target, site)
      return {
        ...fallback,
        reason: 'unproven-public-page',
        ...(observedDestination ? { observedDestination } : {})
      }
    }
    const observed = observedSupplierCommercialCandidates(target.href, page)
    const entries = new Map(observed.map((entry) => [entry.url, entry]))
    entries.set(certified.url, certified)
    return {
      status: 'certified',
      entryUrl: certified.url,
      origin: certified.origin,
      candidates: [...entries.values()]
    }
  } catch (error) {
    return {
      ...fallback,
      reason:
        !input.isCurrent() || input.signal?.aborted
          ? 'cancelled'
          : error instanceof SupplierCommercialReadError
            ? error.reason
            : 'read-unavailable',
      ...(error instanceof SupplierCommercialReadError && error.httpStatus !== undefined
        ? { httpStatus: error.httpStatus }
        : {})
    }
  }
}

export function discoverPublicSupplierPortal(input: PublicDiscoveryScope & { initialUrl: string }) {
  return resolveSupplierCommercialDestination({
    ...input,
    readPage: (url) => readPublicSupplierPortalPage(url, input)
  })
}
