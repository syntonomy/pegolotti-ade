import { randomUUID } from 'node:crypto'
import type { SupplierPortalRenderedObservation } from '../../shared/supplier-portal-rendered-observation'
import { supplierObservationAddress } from './supplier-portal-observation-data'
import type { readSupplierRenderedDocument } from './supplier-portal-rendered-document'
import type { observeSupplierPortalNetwork } from './supplier-portal-network-observation'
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
type RenderedNetwork = Awaited<
  ReturnType<Awaited<ReturnType<typeof observeSupplierPortalNetwork>>['settle']>
>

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
      nonReadRequestsBlocked: network.nonReadRequestsBlocked
    }
  }
  references.clear()
  const bounded = <T>(list: T[], entry: T) => {
    list.push(entry)
    if (Buffer.byteLength(JSON.stringify(result)) <= 32 * 1024) {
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
  for (const response of network.responses) {
    if (!bounded(result.responses, response)) {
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
        unavailableResponses: false,
        nonReadRequestsBlocked: false
      },
      actual: new URL(landed.href)
    }),
    status: landed.challenge ? 'needs-login' : 'observed',
    followedSignIn: true
  }
}
