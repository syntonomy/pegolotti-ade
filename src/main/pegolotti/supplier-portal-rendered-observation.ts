import { randomUUID } from 'node:crypto'
import type { WebContents } from 'electron'
import type {
  SupplierPortalObservationContext,
  SupplierPortalRenderedObservation,
  SupplierPortalRenderedRequest
} from '../../shared/supplier-portal-rendered-observation'
import {
  supplierObservationAddress,
  supplierObservationReadUrl,
  supplierObservationResourceUrl,
  supplierObservationText
} from './supplier-portal-observation-data'
import type { SupplierPortalResourcePolicy } from './supplier-portal-readonly-page'
import type { SupplierReadOnlyPreviewOptions } from './supplier-portal-preview-requests'
import { readSupplierRenderedDocument } from './supplier-portal-rendered-document'
import { observeSupplierPortalNetwork } from './supplier-portal-network-observation'

type Reference = {
  url: string
  scope: string
  kind: 'link' | 'search' | 'resource'
  search?: string
}
type OpenPage = (
  url: string,
  signal: AbortSignal,
  beforeOpen: (contents: WebContents) => Promise<() => void>
) => Promise<{ contents: WebContents; close: () => void }>

export class SupplierPortalRenderedObserver {
  private readonly references = new Map<string, Reference>()
  private busy = false
  private scope: string | undefined
  private scopeCurrent: (() => boolean) | undefined

  constructor(
    private readonly profileId: string,
    private readonly lifetime: AbortSignal,
    private readonly allowed: (url: string, observed: boolean) => boolean,
    private readonly open: OpenPage,
    private readonly readUrl: (value: string) => URL | null = supplierObservationResourceUrl
  ) {}

  close(): void {
    this.references.clear()
  }

  private destination(request: SupplierPortalRenderedRequest, scope: string): string {
    if (request.kind === 'open') {
      return request.url
    }
    const ref = this.references.get(request.reference)
    if (
      !ref ||
      ref.scope !== scope ||
      ref.kind === 'resource' ||
      (request.kind === 'search') !== Boolean(ref.search)
    ) {
      throw new Error('supplier_observation_reference_unavailable')
    }
    if (request.kind === 'follow') {
      return ref.url
    }
    if (
      !request.text.trim() ||
      request.text.length > 160 ||
      supplierObservationText(request.text, 161) !== request.text
    ) {
      throw new Error('supplier_observation_search_invalid')
    }
    const url = new URL(ref.url)
    url.searchParams.set(ref.search!, request.text)
    return url.href
  }

  async observe(
    request: SupplierPortalRenderedRequest,
    context: SupplierPortalObservationContext
  ): Promise<SupplierPortalRenderedObservation> {
    const signal = AbortSignal.any([this.lifetime, context.signal, AbortSignal.timeout(20_000)])
    const current = () => {
      signal.throwIfAborted()
      if (
        context.profileId !== this.profileId ||
        !context.isCurrent() ||
        !context.scope ||
        context.scope.length > 256 ||
        (this.scope && this.scope !== context.scope && this.scopeCurrent?.())
      ) {
        throw new Error('supplier_observation_scope_changed')
      }
    }
    current()
    if (this.busy) {
      throw new Error('supplier_observation_busy')
    }
    const url = this.readUrl(this.destination(request, context.scope))
    if (!url || !this.allowed(url.href, request.kind !== 'open')) {
      throw new Error('supplier_observation_address_refused')
    }
    this.scope = context.scope
    this.scopeCurrent = context.isCurrent
    this.busy = true
    let capture: Awaited<ReturnType<typeof observeSupplierPortalNetwork>> | undefined
    let page: Awaited<ReturnType<OpenPage>> | undefined
    try {
      page = await this.open(url.href, signal, async (contents) => {
        capture = await observeSupplierPortalNetwork(
          contents,
          (value) => this.allowed(value, true),
          current,
          this.readUrl
        )
        return () => capture?.close()
      })
      current()
      const network = await capture!.settle(signal)
      const document = await readSupplierRenderedDocument(page.contents)
      current()
      const actual = this.readUrl(page.contents.getURL())
      if (!actual || actual.href !== url.href) {
        throw new Error('supplier_observation_document_changed')
      }
      const result: SupplierPortalRenderedObservation = {
        status: document.challenge ? 'needs-login' : 'observed',
        ...supplierObservationAddress(actual),
        title: document.title,
        text: document.challenge ? '' : document.text,
        ...(document.orderConditions?.length && { orderConditions: document.orderConditions }),
        ...(document.orderRequirements?.length && {
          orderRequirements: document.orderRequirements
        }),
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
      if (document.challenge) {
        return result
      }
      this.references.clear()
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
        const safe = target && this.readUrl(target.href)
        if (!safe || !this.allowed(safe.href, true) || this.references.size >= 100) {
          return null
        }
        const reference = randomUUID()
        this.references.set(reference, {
          url: safe.href,
          scope: context.scope,
          kind: search ? 'search' : 'link',
          search
        })
        return { reference, ...supplierObservationAddress(safe) }
      }
      for (const link of document.links) {
        const remembered = remember(link.href)
        if (remembered && !bounded(result.links, { ...remembered, label: link.label })) {
          break
        }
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
          this.references.set(response.reference, {
            url: address,
            scope: context.scope,
            kind: 'resource'
          })
        }
      }
      current()
      return result
    } finally {
      page?.close()
      capture?.close()
      this.busy = false
    }
  }
}

export function createSupplierPortalRenderedObserver(
  profileId: string,
  lifetime: AbortSignal,
  policyReadUrl: (value: string) => URL | null,
  mayNavigate: (url: string) => boolean,
  openReadOnlyPage: (
    url: string,
    allowResource: SupplierPortalResourcePolicy,
    signal: AbortSignal,
    options: SupplierReadOnlyPreviewOptions,
    beforeOpen: (contents: WebContents) => Promise<() => void>
  ) => Promise<{ contents: WebContents; close: () => void }>,
  observedReadPath?: (url: URL) => boolean
): SupplierPortalRenderedObserver {
  const readUrl = supplierObservationReadUrl(policyReadUrl, observedReadPath)
  return new SupplierPortalRenderedObserver(
    profileId,
    lifetime,
    (value, observed) =>
      mayNavigate(value) && readUrl(value) !== null && (observed || policyReadUrl(value) !== null),
    (url, signal, beforeOpen) =>
      openReadOnlyPage(
        url,
        (value) =>
          readUrl(value.href) !== null ||
          /\.(?:m?js|css|woff2?|png|jpg|svg)$/i.test(value.pathname),
        signal,
        { enableScripts: true },
        beforeOpen
      ),
    readUrl
  )
}
