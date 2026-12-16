import type { WebContents } from 'electron'
import type {
  SupplierPortalObservationContext,
  SupplierPortalRenderedObservation,
  SupplierPortalRenderedRequest
} from '../../shared/supplier-portal-rendered-observation'
import { logConnectorPortalRefusal } from './connector-portal-refusal-log'
import { SupplierPreviewLoadError } from './supplier-preview-load-error'
import { supplierObservationText } from './supplier-portal-observation-data'
import type { SupplierObservationWindow } from './supplier-portal-observation-requests'
import {
  readSupplierShadowContent,
  settleSupplierRenderedContent
} from './supplier-portal-rendered-settle'
import { readSupplierRenderedDocument } from './supplier-portal-rendered-document'
import { observeSupplierPortalNetwork } from './supplier-portal-network-observation'
import {
  describeSupplierRenderedPage,
  describeSupplierSignInFollow,
  type SupplierRenderedReference
} from './supplier-portal-rendered-references'
import type { SupplierSignInFollow } from './supplier-portal-sign-in-follow'
import { readSupplierSignInControls } from './supplier-portal-sign-in-control'

export type SupplierObservedPageOpener = (
  url: string,
  signal: AbortSignal,
  beforeOpen: (contents: WebContents) => Promise<() => void>,
  observed: Pick<SupplierObservationWindow, 'onBlocked' | 'onHost'>
) => Promise<{ contents: WebContents; close: () => void }>
type OpenPage = SupplierObservedPageOpener
type Blocked = NonNullable<SupplierPortalRenderedObservation['blocked']>

const pageOf = (url: URL) => url.origin + url.pathname

export class SupplierPortalRenderedObserver {
  private readonly references = new Map<string, SupplierRenderedReference>()
  private busy = false
  private scope: string | undefined
  private scopeCurrent: (() => boolean) | undefined

  constructor(
    private readonly profileId: string,
    private readonly lifetime: AbortSignal,
    // An address of the supplier's site that is neither a write, a sign-out nor a validation.
    private readonly allowed: (url: string) => boolean,
    private readonly open: OpenPage,
    private readonly readUrl: (value: string) => URL | null,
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
    const signal = AbortSignal.any([this.lifetime, context.signal, AbortSignal.timeout(100_000)])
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
    if (!url || (!signInLink && !this.allowed(url.href))) {
      throw new Error('supplier_observation_address_refused')
    }
    this.scope = context.scope
    this.scopeCurrent = context.isCurrent
    this.busy = true
    try {
      const wanted = request.responses?.toLowerCase()
      const first = signInLink ? undefined : await this.render(url, context, current, wanted)
      if (
        first &&
        (!first.left || first.result.status === 'needs-login' || first.result.text.length >= 200)
      ) {
        return this.reported(first.result, url, context)
      }
      const landed = await this.followSignIn(
        url.origin + url.pathname + url.search,
        signIn?.control
      )
      current()
      if (typeof landed !== 'object') {
        // The page as it rendered is still what the site shows.
        if (first) {
          return first.result
        }
        throw new Error(`supplier_observation_sign_in_${landed}`)
      }
      const again =
        signInLink || landed.challenge
          ? undefined
          : await this.render(url, context, current, wanted)
      // A page that left again without showing content: the agent reads where the site ended.
      const result =
        again &&
        (!again.left || again.result.status === 'needs-login' || again.result.text.length >= 200)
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
        return safe && this.allowed(safe.href) ? safe : null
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

  /** Renders the page as a signed-in browser shows it; `left` when it tried to leave the site, undefined when it shows nothing readable. */
  private async render(
    url: URL,
    context: SupplierPortalObservationContext,
    current: () => void,
    wanted?: string
  ): Promise<{ result: SupplierPortalRenderedObservation; left: boolean } | undefined> {
    const signal = AbortSignal.any([this.lifetime, context.signal, AbortSignal.timeout(30_000)])
    let capture: Awaited<ReturnType<typeof observeSupplierPortalNetwork>> | undefined
    let page: Awaited<ReturnType<OpenPage>> | undefined
    let left = false
    const blocked: Blocked = []
    const onBlocked: SupplierObservationWindow['onBlocked'] = ({ reason, method, url, type }) => {
      left ||= type === 'mainFrame'
      logConnectorPortalRefusal({ tool: 'pageRendue', code: reason, method, url })
      const target = URL.parse(url)
      const address = target ? target.origin + supplierObservationText(target.pathname, 300) : ''
      if (
        blocked.length < 20 &&
        !blocked.some((entry) => entry.url === address && entry.method === method)
      ) {
        blocked.push({ method, url: address, reason })
      }
    }
    try {
      page = await this.open(
        url.href,
        signal,
        async (contents) => {
          capture = await observeSupplierPortalNetwork(contents, current, wanted)
          return () => capture?.close()
        },
        { onBlocked, onHost: context.onRequestHost }
      )
      current()
      const { timedOut } = await settleSupplierRenderedContent(page.contents, capture!, signal)
      const network = await capture!.settle(signal)
      let document = await readSupplierRenderedDocument(page.contents)
      if (!document.challenge && document.text.length < 200) {
        const shadow = await readSupplierShadowContent(page.contents)
        document = {
          ...document,
          text: supplierObservationText(`${document.text} ${shadow.text}`.trim(), 6000),
          links: [...document.links, ...shadow.links].slice(0, 128)
        }
      }
      const controls = document.challenge ? [] : await readSupplierSignInControls(page.contents)
      current()
      // A page that moved itself inside the site is reported where it is.
      const actual = this.readUrl(page.contents.getURL())
      if (!actual || !this.allowed(actual.href)) {
        logConnectorPortalRefusal({
          tool: 'pageRendue',
          code: 'page-left-site',
          url: page.contents.getURL()
        })
        return undefined
      }
      const result = describeSupplierRenderedPage({
        ...this.described(context.scope),
        document,
        network,
        actual,
        controls,
        blocked,
        wanted,
        settleTimedOut: timedOut
      })
      current()
      if (timedOut || (result.status === 'observed' && result.text.length < 200)) {
        const failed = result.responses.filter((entry) => entry.failed || entry.status >= 400)
        logConnectorPortalRefusal({
          tool: 'pageRendue',
          code: timedOut ? 'settle-timeout' : 'page-blank',
          url: actual.href,
          detail: `responses=${result.responses.length} failed=${failed.length} blocked=${blocked.length}`
        })
      }
      return { result, left }
    } catch (error) {
      current()
      // The page ended on another host (the site's sign-in): the sign-in follow judges it.
      const away = error instanceof SupplierPreviewLoadError && error.code === 'navigated-away'
      if ((left || away) && !page) {
        if (away) {
          logConnectorPortalRefusal({ tool: 'pageRendue', code: 'page-left-site', ...error.target })
        }
        return undefined
      }
      throw error
    } finally {
      page?.close()
      capture?.close()
    }
  }
}
