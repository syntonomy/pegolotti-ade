import { createHash } from 'node:crypto'
import { getDomain } from 'tldts'
import { attribute, parseHtml, textContent } from './supplier-html'
import { supplierLoginDestinationPath } from './supplier-login-destination-address'
import { supplierLoginElements } from './supplier-login-destination'

const commercialLabel =
  /\b(?:boutique|shop|store|marketplace|catalogue|catalog|espace[ -](?:client|pro)|mon[ -]compte|my[ -]account|se[ -]connecter|connexion|log[ -]?in|sign[ -]?in)\b/i

export type SupplierCommercialCandidate = {
  siteRef: string
  url: string
  origin: string
  sourceUrl: string
  proof: 'link' | 'redirect' | 'public-page'
  sameSite: boolean
  label: string
}

export type SupplierCommercialResolution = {
  // certified: a probed address proven public, not yet chosen as destination nor attached.
  status: 'selected' | 'certified' | 'ambiguous' | 'unavailable'
  entryUrl: string
  origin: string
  candidates: readonly SupplierCommercialCandidate[]
  reason?:
    | 'no-observed-destination'
    | 'read-unavailable'
    | 'cancelled'
    | 'public-http-refused'
    | 'public-document-unsupported'
    | 'target-not-same-site'
    | 'unproven-public-page'
  httpStatus?: number
  observedDestination?: { url: string; origin: string; proof: 'redirect' }
}

export class SupplierCommercialReadError extends Error {
  constructor(
    readonly reason: NonNullable<SupplierCommercialResolution['reason']>,
    readonly httpStatus?: number
  ) {
    super(reason)
  }
}

export type SupplierCommercialPage = {
  url: string
  html: string
  redirects?: readonly string[]
  status?: number
}

function stableEntry(value: string, base?: string): URL | null {
  const url = URL.parse(value, base)
  return url && supplierLoginDestinationPath(url.href, url.origin) ? url : null
}

export function supplierCommercialCandidate(
  source: URL,
  target: URL,
  proof: SupplierCommercialCandidate['proof'],
  label: string
) {
  const siteRef = createHash('sha256')
    .update(JSON.stringify([source.href, target.href, proof]))
    .digest('hex')
    .slice(0, 24)
  const domain = getDomain(source.hostname, { allowPrivateDomains: true })
  return {
    siteRef,
    url: target.href,
    origin: target.origin,
    sourceUrl: source.href,
    proof,
    sameSite: Boolean(
      domain && getDomain(target.hostname, { allowPrivateDomains: true }) === domain
    ),
    label: label.replace(/\s+/g, ' ').trim().slice(0, 100)
  } satisfies SupplierCommercialCandidate
}

export function certifyPublicSupplierDestination(
  seedUrl: string,
  targetUrl: string,
  page: SupplierCommercialPage
): SupplierCommercialCandidate | null {
  const seed = stableEntry(seedUrl)
  const target = stableEntry(targetUrl)
  const location = stableEntry(page.url)
  const site = seed && getDomain(seed.hostname, { allowPrivateDomains: true })
  if (
    !seed ||
    !target ||
    !location ||
    !site ||
    page.status !== 200 ||
    getDomain(target.hostname, { allowPrivateDomains: true }) !== site ||
    getDomain(location.hostname, { allowPrivateDomains: true }) !== site ||
    Buffer.byteLength(page.html) > 1024 * 1024 ||
    location.href !== target.href
  ) {
    return null
  }
  const title = supplierLoginElements(parseHtml(page.html)).find((node) => node.tagName === 'title')
  return supplierCommercialCandidate(
    seed,
    location,
    'public-page',
    title ? textContent(title) : location.hostname
  )
}

export function observedSupplierCommercialCandidates(
  requestedUrl: string,
  page: SupplierCommercialPage
): SupplierCommercialCandidate[] {
  const initial = stableEntry(requestedUrl)
  if (!initial || Buffer.byteLength(page.html) > 1024 * 1024) {
    return []
  }
  let source = initial
  const candidates: SupplierCommercialCandidate[] = []
  for (const address of page.redirects ?? []) {
    const target = stableEntry(address, source.href)
    if (!target || candidates.length >= 5) {
      return candidates
    }
    candidates.push(supplierCommercialCandidate(source, target, 'redirect', target.hostname))
    source = target
  }
  const location = stableEntry(page.url)
  if (!location || location.href !== source.href) {
    return candidates
  }
  for (const node of supplierLoginElements(parseHtml(page.html))) {
    if (node.tagName !== 'a') {
      continue
    }
    const href = attribute(node, 'href')
    const target = href && stableEntry(href, location.href)
    const label =
      textContent(node) || attribute(node, 'aria-label') || attribute(node, 'title') || ''
    if (
      target &&
      target.href !== location.href &&
      commercialLabel.test(`${label} ${target.hostname} ${target.pathname}`)
    ) {
      candidates.push(
        supplierCommercialCandidate(location, target, 'link', label || target.hostname)
      )
    }
    if (candidates.length >= 16) {
      break
    }
  }
  return [...new Map(candidates.map((entry) => [entry.url, entry])).values()]
}

export function certifyObservedSupplierDestination(
  resolution: SupplierCommercialResolution,
  siteRef: string
): SupplierCommercialCandidate | null {
  return resolution.candidates.find((entry) => entry.siteRef === siteRef) ?? null
}

export async function resolveSupplierCommercialDestination({
  initialUrl,
  readPage,
  signal,
  isCurrent
}: {
  initialUrl: string
  readPage: (url: string, signal?: AbortSignal) => Promise<SupplierCommercialPage>
  signal?: AbortSignal
  isCurrent: () => boolean
}): Promise<SupplierCommercialResolution> {
  const initial = stableEntry(initialUrl)
  if (!initial) {
    throw new Error('L’adresse publique du fournisseur est invalide.')
  }
  const fallback: SupplierCommercialResolution = {
    status: 'unavailable',
    entryUrl: initial.href,
    origin: initial.origin,
    candidates: [],
    reason: 'no-observed-destination'
  }
  const current = () => isCurrent() && !signal?.aborted
  if (!current()) {
    return { ...fallback, reason: 'cancelled' }
  }
  try {
    const page = await readPage(initial.href, signal)
    if (!current()) {
      return { ...fallback, reason: 'cancelled' }
    }
    const candidates = observedSupplierCommercialCandidates(initial.href, page)
    const entries = [...new Map(candidates.map((entry) => [entry.origin, entry])).values()]
    const selected = entries.length === 1 && entries[0]?.sameSite ? entries[0] : undefined
    return selected
      ? { status: 'selected', entryUrl: selected.url, origin: selected.origin, candidates }
      : { ...fallback, status: entries.length ? 'ambiguous' : 'unavailable', candidates }
  } catch (error) {
    return {
      ...fallback,
      reason: !current()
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
