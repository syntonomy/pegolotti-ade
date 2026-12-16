import type { WebContents } from 'electron'
import type {
  SupplierPortalObservationContext,
  SupplierPortalRenderedObservation,
  SupplierPortalRenderedRequest
} from '../../shared/supplier-portal-rendered-observation'
import { connectorAuthorizationPath } from './connector-portal-origin-scope'
import { isConnectorSignInPath, isConnectorWritePath } from './connector-portal-route-policy'
import {
  supplierPortalSignOutPath,
  supplierPortalSignOutQuery
} from './supplier-portal-login-observation'
import {
  supplierObservationReadUrl,
  supplierObservationResourceUrl,
  supplierObservationText
} from './supplier-portal-observation-data'
import type { SupplierPortalResourcePolicy } from './supplier-portal-readonly-page'
import type { SupplierReadOnlyPreviewOptions } from './supplier-portal-preview-requests'
import { readSupplierRenderedDocument } from './supplier-portal-rendered-document'
import { observeSupplierPortalNetwork } from './supplier-portal-network-observation'
import {
  describeSupplierRenderedPage,
  describeSupplierSignInFollow,
  type SupplierRenderedReference
} from './supplier-portal-rendered-references'
import type { SupplierSignInFollow } from './supplier-portal-sign-in-follow'
import { readSupplierSignInControls } from './supplier-portal-sign-in-control'

type OpenPage = (
  url: string,
  signal: AbortSignal,
  beforeOpen: (contents: WebContents) => Promise<() => void>
) => Promise<{ contents: WebContents; close: () => void }>

const pageOf = (url: URL) => url.origin + url.pathname

export class SupplierPortalRenderedObserver {
  private readonly references = new Map<string, SupplierRenderedReference>()
  private busy = false
  private scope: string | undefined
  private scopeCurrent: (() => boolean) | undefined

  constructor(
    private readonly profileId: string,
    private readonly lifetime: AbortSignal,
    private readonly allowed: (url: string, observed: boolean) => boolean,
    private readonly open: OpenPage,
    private readonly readUrl: (value: string) => URL | null = supplierObservationResourceUrl,
    // Follows the site's own sign-in redirects in a hidden window; never fills anything.
    private readonly followSignIn: (
      url: string,
      control?: string
    ) => Promise<SupplierSignInFollow> = async () => 'failed',
    private readonly signIn: (url: URL) => boolean = () => false
  ) {}

  close(): void {
    this.references.clear()
  }

  private reference(request: SupplierPortalRenderedRequest, scope: string) {
    const ref = request.kind === 'open' ? undefined : this.references.get(request.reference)
    if (request.kind !== 'open' && (!ref || ref.scope !== scope || ref.kind === 'resource')) {
      throw new Error('supplier_observation_reference_unavailable')
    }
    return ref
  }

  private destination(request: SupplierPortalRenderedRequest, scope: string): string {
    if (request.kind === 'open') {
      return request.url
    }
    const ref = this.reference(request, scope)
    if (!ref || ref.kind === 'sign-in' || (request.kind === 'search') !== Boolean(ref.search)) {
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
    const signal = AbortSignal.any([this.lifetime, context.signal, AbortSignal.timeout(80_000)])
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
    const followed = request.kind === 'follow' ? this.reference(request, context.scope) : undefined
    const signIn = followed?.kind === 'sign-in' ? followed : undefined
    const signInLink = signIn ? URL.parse(signIn.url) : null
    const url = signInLink ?? this.readUrl(this.destination(request, context.scope))
    if (!url || (!signInLink && !this.allowed(url.href, request.kind !== 'open'))) {
      throw new Error('supplier_observation_address_refused')
    }
    this.scope = context.scope
    this.scopeCurrent = context.isCurrent
    this.busy = true
    try {
      const first = signInLink ? undefined : await this.render(url, context, current)
      if (first && (!first.left || first.result.status === 'needs-login')) {
        return this.reported(first.result, url, context)
      }
      const landed = await this.followSignIn(url.href, signIn?.control)
      current()
      if (typeof landed !== 'object') {
        // The page as it rendered is still what the site shows.
        if (first) {
          return first.result
        }
        throw new Error(`supplier_observation_sign_in_${landed}`)
      }
      const again =
        signInLink || landed.challenge ? undefined : await this.render(url, context, current)
      // A page that moves itself again shows nothing here: the agent reads where the site ended.
      const result =
        again && (!again.left || again.result.status === 'needs-login')
          ? again.result
          : describeSupplierSignInFollow(landed, this.described(context.scope))
      return this.reported(result, url, context)
    } finally {
      this.busy = false
    }
  }

  private described(scope: string) {
    return {
      scope,
      references: this.references,
      readable: (target: URL) => {
        const safe = this.readUrl(target.href)
        return safe && this.allowed(safe.href, true) ? safe : null
      },
      signIn: this.signIn
    }
  }

  /** A page that still asks to sign in names the address the owner's window opens on. */
  private reported(
    result: SupplierPortalRenderedObservation,
    requested: URL,
    context: SupplierPortalObservationContext
  ): SupplierPortalRenderedObservation {
    if (result.status !== 'needs-login') {
      return result
    }
    const page = pageOf(requested)
    context.onSignInPage?.({ page, url: requested.href })
    return { ...result, loginPage: page }
  }

  /** Read-only render; `left` when the page tried to move elsewhere, undefined when it shows nothing readable. */
  private async render(
    url: URL,
    context: SupplierPortalObservationContext,
    current: () => void
  ): Promise<{ result: SupplierPortalRenderedObservation; left: boolean } | undefined> {
    const signal = AbortSignal.any([this.lifetime, context.signal, AbortSignal.timeout(20_000)])
    let capture: Awaited<ReturnType<typeof observeSupplierPortalNetwork>> | undefined
    let page: Awaited<ReturnType<OpenPage>> | undefined
    let left = false
    try {
      page = await this.open(url.href, signal, async (contents) => {
        const leaving = (event: { isMainFrame: boolean; url: string }) => {
          const target = URL.parse(event.url)
          left ||= event.isMainFrame && (!target || pageOf(target) !== pageOf(url))
        }
        contents.on('will-redirect', leaving)
        contents.on('will-frame-navigate', leaving)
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
      const controls = document.challenge ? [] : await readSupplierSignInControls(page.contents)
      current()
      // A page whose own script moved it inside the site's read pages is reported where it is.
      const actual = this.readUrl(page.contents.getURL())
      if (!actual || (actual.href !== url.href && !this.allowed(actual.href, true))) {
        return undefined
      }
      const result = describeSupplierRenderedPage({
        ...this.described(context.scope),
        document,
        network,
        actual,
        controls
      })
      current()
      return { result, left }
    } catch (error) {
      current()
      if (left && !page) {
        return undefined
      }
      throw error
    } finally {
      page?.close()
      capture?.close()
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
  followSignIn: (url: string, control?: string) => Promise<SupplierSignInFollow>,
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
    readUrl,
    followSignIn,
    // A link to the site's own sign-in or authorization page: followed by navigation only.
    (url) =>
      mayNavigate(url.href) &&
      !url.hash &&
      (isConnectorSignInPath(url.pathname) || connectorAuthorizationPath.test(url.pathname)) &&
      !isConnectorWritePath(url.pathname) &&
      !supplierPortalSignOutPath.test(url.pathname) &&
      !url.searchParams.has(supplierPortalSignOutQuery)
  )
}
