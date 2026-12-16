import { randomUUID } from 'node:crypto'
import type {
  SupplierPortalObservedValue,
  SupplierPortalRenderedObservation,
  SupplierPortalRenderedResponse
} from '../../shared/supplier-portal-rendered-observation'
import { supplierObservationAddress } from './supplier-portal-observation-data'
import { supplierSite } from './supplier-portal-origin'
import type { readSupplierRenderedDocument } from './supplier-portal-rendered-document'
import type { SupplierSignInFollow } from './supplier-portal-sign-in-follow'

export type SupplierRenderedReference = {
  url: string
  scope: string
  kind: 'link' | 'search' | 'resource' | 'sign-in'
  search?: string
  // Label of a sign-in control of the page at `url` that carries no address of its own.
  control?: string
}

type RenderedDocument = Awaited<ReturnType<typeof readSupplierRenderedDocument>>
type RenderedNetwork = {
  responses: SupplierPortalRenderedResponse[]
  addresses: Map<string, string>
  scripts?: string[]
  truncated: boolean
  unavailableResponses: boolean
}
type BlockedRequest = NonNullable<SupplierPortalRenderedObservation['blocked']>[number]
// Page description and network exchanges each keep room in one reply.
const pageBytes = 24 * 1024
const replyBytes = 56 * 1024
const shortenedBytes = 6 * 1024

type RenderedPage = {
  document: RenderedDocument
  network: RenderedNetwork
  actual: URL
  scope: string
  references: Map<string, SupplierRenderedReference>
  readable: (url: URL) => URL | null
  signIn: (url: URL) => boolean
  // Labels of the page's sign-in controls without an address.
  controls?: readonly string[]
  // Requests ADE cancelled while the page ran.
  blocked?: readonly BlockedRequest[]
  // Lower-case text of the exchanges the agent asked to read in full.
  wanted?: string
  settleTimedOut?: boolean
}

function shortened(value: SupplierPortalObservedValue): SupplierPortalObservedValue {
  if (typeof value === 'string') {
    return value.length > 300 ? `${value.slice(0, 300)}…` : value
  }
  if (Array.isArray(value)) {
    return value.slice(0, 3).map(shortened)
  }
  return value && typeof value === 'object'
    ? Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, shortened(entry)]))
    : value
}

function shortenedResponse(response: SupplierPortalRenderedResponse) {
  const { body } = response
  if (!body) {
    return response
  }
  const cut =
    body.kind === 'json'
      ? { kind: body.kind, value: shortened(body.value) }
      : body.kind === 'html'
        ? {
            kind: body.kind,
            text: body.text.slice(0, 1500),
            structure: body.structure.slice(0, 12)
          }
        : { kind: body.kind, text: body.text.slice(0, 1500) }
  const { body: _body, ...summary } = response
  return Buffer.byteLength(JSON.stringify(cut)) <= shortenedBytes
    ? { ...summary, shortened: true as const, body: cut }
    : summary
}

/** The exchanges the agent asked for, then data calls, then documents: bodies go to the first. */
function prioritised(responses: SupplierPortalRenderedResponse[], wanted?: string) {
  const rank = (response: SupplierPortalRenderedResponse) =>
    wanted && response.url.toLowerCase().includes(wanted)
      ? 0
      : response.type === 'document'
        ? 3
        : response.body?.kind === 'json' || response.requestBody !== undefined
          ? 1
          : 2
  return responses
    .map((response, index) => ({ response, index, rank: rank(response) }))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map(({ response }) => response)
}

/** What a rendered page shows, with fresh references for its read links and its sign-in links. */
export function describeSupplierRenderedPage(
  page: RenderedPage
): SupplierPortalRenderedObservation {
  const { document, network, actual, scope, references } = page
  const result: SupplierPortalRenderedObservation = {
    status: document.challenge ? 'needs-login' : 'observed',
    ...supplierObservationAddress(actual),
    title: document.title,
    text: document.text,
    ...(document.orderConditions?.length && { orderConditions: document.orderConditions }),
    ...(document.orderRequirements?.length && { orderRequirements: document.orderRequirements }),
    ...(document.checkoutPath && { checkoutPath: document.checkoutPath }),
    structure: [],
    links: [],
    searches: [],
    responses: [],
    limits: {
      truncated: document.truncated || network.truncated,
      unavailableResponses: network.unavailableResponses,
      nonReadRequestsBlocked: (page.blocked ?? []).some(({ method }) => method !== 'GET'),
      ...(page.settleTimedOut && { settleTimedOut: true })
    }
  }
  references.clear()
  const bounded = <T>(list: T[], entry: T, maximum = pageBytes) => {
    list.push(entry)
    if (Buffer.byteLength(JSON.stringify(result)) <= maximum) {
      return true
    }
    list.pop()
    result.limits.truncated = true
    return false
  }
  for (const entry of document.structure) {
    if (!bounded(result.structure, entry)) {
      break
    }
  }
  const remember = (value: string, search?: string) => {
    const target = URL.parse(value, actual)
    const safe = target && page.readable(target)
    if (!safe || references.size >= 100) {
      return null
    }
    const reference = randomUUID()
    references.set(reference, { url: safe.href, scope, kind: search ? 'search' : 'link', search })
    return { reference, ...supplierObservationAddress(safe) }
  }
  const signInLinks: NonNullable<SupplierPortalRenderedObservation['signInLinks']> = []
  const externalLinks: NonNullable<SupplierPortalRenderedObservation['externalLinks']> = []
  for (const link of document.links) {
    const remembered = remember(link.href)
    if (remembered && !bounded(result.links, { ...remembered, label: link.label })) {
      break
    }
    const target = remembered ? null : URL.parse(link.href, actual)
    if (target && signInLinks.length < 8 && references.size < 100 && page.signIn(target)) {
      const reference = randomUUID()
      // The query stays here: the agent only sees the address.
      references.set(reference, { url: target.href, scope, kind: 'sign-in' })
      signInLinks.push({
        reference,
        url: supplierObservationAddress(target).url,
        label: link.label
      })
    } else if (
      target?.protocol === 'https:' &&
      externalLinks.length < 24 &&
      supplierSite(target.origin) !== supplierSite(actual.origin)
    ) {
      const { url } = supplierObservationAddress(target)
      if (!externalLinks.some((entry) => entry.url === url)) {
        externalLinks.push({ url, label: link.label })
      }
    }
  }
  for (const control of page.controls ?? []) {
    if (signInLinks.length < 8 && references.size < 100) {
      const reference = randomUUID()
      references.set(reference, { url: actual.href, scope, kind: 'sign-in', control })
      signInLinks.push({ reference, url: supplierObservationAddress(actual).url, label: control })
    }
  }
  if (signInLinks.length) {
    result.signInLinks = signInLinks
  }
  if (externalLinks.length) {
    result.externalLinks = externalLinks
  }
  for (const field of document.searches) {
    const remembered = remember(field.action, field.name)
    if (
      remembered &&
      !bounded(result.searches, {
        reference: remembered.reference,
        name: field.name,
        label: field.label
      })
    ) {
      break
    }
  }
  if (page.blocked?.length) {
    result.blocked = [...page.blocked]
  }
  const scripts: string[] = []
  if (network.scripts?.length) {
    result.scripts = scripts
  }
  for (const script of network.scripts ?? []) {
    if (!bounded(scripts, script, pageBytes + 8 * 1024)) {
      break
    }
  }
  for (const response of prioritised(network.responses, page.wanted)) {
    // A reply too large for the room left is shortened, then reduced to method, address and status.
    const { body: _body, ...summary } = response
    if (
      !bounded(result.responses, response, replyBytes) &&
      !bounded(result.responses, shortenedResponse(response), replyBytes) &&
      !bounded(result.responses, summary, replyBytes)
    ) {
      break
    }
    const address = network.addresses.get(response.reference)
    if (address) {
      references.set(response.reference, { url: address, scope, kind: 'resource' })
    }
  }
  return result
}

/** Where the site's own sign-in redirects ended, as the page the agent judges. */
export function describeSupplierSignInFollow(
  landed: Exclude<SupplierSignInFollow, string>,
  page: Pick<RenderedPage, 'scope' | 'references' | 'readable' | 'signIn'>
): SupplierPortalRenderedObservation {
  return {
    ...describeSupplierRenderedPage({
      ...page,
      document: landed.document,
      network: {
        responses: [],
        addresses: new Map(),
        truncated: false,
        unavailableResponses: false
      },
      actual: new URL(landed.href)
    }),
    status: landed.challenge ? 'needs-login' : 'observed',
    followedSignIn: true
  }
}
