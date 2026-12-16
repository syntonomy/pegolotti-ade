import { withSupplierPortalPage } from './supplier-portal-page'
import {
  openSupplierReadOnlyPage,
  type SupplierPortalResourcePolicy
} from './supplier-portal-readonly-page'
import {
  configureSupplierPortalBrowser,
  supplierPortalBrowserConfigured,
  type SupplierPortalLogin,
  type SupplierPortalPolicy
} from './supplier-portal-browser-policy'
import { session, type BrowserWindow, type Session, type WebContents } from 'electron'
import type { SupplierPortalPost } from './supplier-portal-http-request'
import { mayNavigateSupplierPortal, supplierPortalPartition } from './supplier-portal-origin'
import {
  supplierPortalCartPost,
  supplierPortalFormRead,
  supplierPortalJsonPost
} from './supplier-portal-post-request'
import { createSupplierPortalWindow } from './supplier-portal-window'
import { supplierPortalWindowNavigation } from './supplier-login-challenge-providers'
import type { SupplierLoginIdentity } from './supplier-login-identity'
import {
  openSupplierCheckoutWindow,
  type SupplierCheckoutTarget
} from './supplier-checkout-browser'
import type {
  SupplierPreviewRequestPolicy,
  SupplierReadOnlyPreviewOptions
} from './supplier-portal-preview-requests'
import { SupplierLoginDestinationController } from './supplier-login-destination-controller'
import type {
  SupplierPortalObservationContext,
  SupplierPortalRenderedRequest
} from '../../shared/supplier-portal-rendered-observation'
import { createSupplierPortalRenderedObserver } from './supplier-portal-rendered-observer-factory'
import { signInSupplierPortalAutomatically } from './supplier-portal-automatic-login'
import { followSupplierSignIn, type HiddenSignInPorts } from './supplier-portal-sign-in-follow'
import { readSupplierPortalRenderedMarkup } from './supplier-portal-rendered-markup'
import type { SupplierPortalExternalLoginObserver } from './supplier-portal-extension-login'
import { SupplierPortalExtensionSession } from './supplier-portal-extension-session'
import type { SupplierPortalSessionOptions } from './supplier-portal-session-options'
import { SupplierPortalSessionAccess } from './supplier-portal-session-access'
import { captureSupplierOwnerSignIn } from './supplier-login-credential-form-watch'
export type { SupplierPortalPolicy } from './supplier-portal-browser-policy'

export { sameSupplierOrigin } from './supplier-portal-origin'

export class SupplierPortalSession {
  private readonly portal: Session
  protected readonly lifetime = new AbortController()
  private requests = 0
  private readonly rejectDownload = (event: Electron.Event): void => event.preventDefault()
  private login: SupplierPortalLogin | undefined
  private readonly extension: SupplierPortalExtensionSession
  private readonly pages = new Set<BrowserWindow>()
  private readonly readOnlyRequests = new Map<number, SupplierPreviewRequestPolicy>()
  private readonly checkoutRequests = new Map<number, ReadonlySet<string>>()
  private readonly loginDestination: SupplierLoginDestinationController
  private rendered: ReturnType<typeof createSupplierPortalRenderedObserver> | undefined
  // Linked-shop relays restore, persist and outlive calls through the session's own access.
  readonly access: SupplierPortalSessionAccess

  constructor(
    private readonly profileId: string,
    private readonly policy: SupplierPortalPolicy,
    private readonly options?: SupplierPortalSessionOptions
  ) {
    const partition = supplierPortalPartition(profileId, policy.partition)
    this.portal = session.fromPartition(partition, { cache: false })
    this.loginDestination = new SupplierLoginDestinationController(
      profileId,
      policy,
      this.lifetime.signal
    )
    this.extension = new SupplierPortalExtensionSession(
      profileId,
      policy,
      this.lifetime.signal,
      this.loginDestination
    )
    this.access = new SupplierPortalSessionAccess(
      profileId,
      partition,
      policy,
      this.portal,
      this.extension,
      this.lifetime.signal,
      options
    )
    if (!options?.passive || !supplierPortalBrowserConfigured(this.portal)) {
      this.restoreBrowserPolicy()
    }
  }

  readonly isBusy = (): boolean =>
    Boolean(this.login || this.extension.isBusy() || this.pages.size || this.requests)

  readonly restoreBrowserPolicy = (): void => this.configureBrowserSession(this.portal)

  private configureBrowserSession(browserSession: Session, temporary = false): void {
    configureSupplierPortalBrowser(
      browserSession,
      this.policy,
      {
        login: () => this.login,
        checkoutRequests: this.checkoutRequests,
        readOnlyRequests: this.readOnlyRequests,
        mayNavigate: (url) => this.mayNavigate(url),
        allowsLoginChallenges: () => this.options?.allowsLoginChallenges?.() !== false,
        rejectDownload: this.rejectDownload
      },
      temporary
    )
  }

  private readonly mayNavigate = (url: string) => mayNavigateSupplierPortal(this.policy, url)

  async openCheckout(target: SupplierCheckoutTarget, assertCurrent: () => void) {
    if (this.options?.checkoutProbe) {
      assertCurrent()
      return this.options.checkoutProbe(target, this.request.bind(this))
    }
    const external = this.extension.cartProvider
    if (external) {
      return this.extension.openCheckout(external, target, assertCurrent)
    }
    await this.access.restoreNativeSession()
    assertCurrent()
    return openSupplierCheckoutWindow(target, {
      name: this.policy.name,
      mayNavigate: (value) => this.mayNavigate(value),
      createWindow: () => this.createPortalWindow(),
      pages: this.pages,
      pending: this.checkoutRequests,
      assertCurrent: () => {
        this.lifetime.signal.throwIfAborted()
        assertCurrent()
      }
    })
  }

  private createPortalWindow(
    preview?: { enableScripts?: boolean; observation?: unknown },
    browserSession = this.portal,
    identity?: SupplierLoginIdentity,
    solvable?: boolean
  ) {
    return createSupplierPortalWindow(
      `Connexion ${this.policy.name} · ${new URL(this.policy.origin).hostname}`,
      browserSession,
      // An observed page embeds what it needs; its frames answer to the request guard.
      preview?.observation
        ? (navigation) => !navigation.isMainFrame || this.mayNavigate(navigation.url)
        : supplierPortalWindowNavigation(this.mayNavigate, identity, this.options, solvable),
      preview
    )
  }

  async openLogin(
    onReturn: () => void,
    observe?: (window: BrowserWindow) => void,
    externalObserver?: SupplierPortalExternalLoginObserver,
    startUrl?: string
  ): Promise<void> {
    const external = this.extension.provider
    if (external) {
      return this.extension.openLogin(external, onReturn, externalObserver)
    }
    await this.access.restoreNativeSession()
    this.extension.close()
    return this.loginDestination.open({
      current: () => this.login,
      assign: (login) => {
        this.login = captureSupplierOwnerSignIn(login, this.access.signInCapture)
      },
      createWindow: (identity) => this.createPortalWindow(undefined, this.portal, identity, true),
      onReturn,
      observe,
      startUrl
    })
  }

  private readonly hiddenSignIn = (): HiddenSignInPorts => ({
    origin: this.policy.origin,
    lifetime: this.lifetime.signal,
    unavailable: () =>
      this.extension.provider ? 'unsupported' : this.login || this.pages.size ? 'busy' : null,
    access: this.access,
    slot: { current: () => this.login, assign: (login) => void (this.login = login) },
    createWindow: (identity) => this.createPortalWindow(undefined, this.portal, identity)
  })

  readonly signInAutomatically = () =>
    signInSupplierPortalAutomatically({
      ...this.hiddenSignIn(),
      credential: this.options?.storedCredential,
      loginDestination: this.loginDestination,
      mayNavigate: this.mayNavigate
    })

  /** Hidden and never shown: loads a page of the site and lets its own sign-in redirects run. */
  readonly followSignIn = (url: string, control?: string) =>
    followSupplierSignIn(this.hiddenSignIn(), url, control)

  readonly persistSession = () => this.access.persistVerifiedSession()
  readonly takeCapturedSignIn = () => this.access.signInCapture.take()
  readonly usesNativeSession = () => !this.extension.provider

  confirmLoginDestination(assertCurrent?: () => void): Promise<void> {
    return this.loginDestination.confirm(assertCurrent)
  }

  observeRenderedPage(
    request: SupplierPortalRenderedRequest,
    context: SupplierPortalObservationContext
  ) {
    this.extension.requireNativePage()
    this.rendered ??= createSupplierPortalRenderedObserver(
      this.profileId,
      this.lifetime.signal,
      (value) => this.policy.readUrl(value),
      this.mayNavigate,
      this.openReadOnlyPage.bind(this),
      this.followSignIn
    )
    return this.rendered.observe(request, context)
  }

  async withPage<T>(url: string, work: (contents: WebContents) => Promise<T>): Promise<T> {
    this.extension.requireNativePage()
    await this.access.restoreNativeSession()
    return withSupplierPortalPage(url, work, {
      name: this.policy.name,
      mayNavigate: (value) => this.mayNavigate(value),
      createWindow: () => this.createPortalWindow(),
      pages: this.pages
    })
  }

  protected async openReadOnlyPage(
    url: string,
    allowResource: SupplierPortalResourcePolicy,
    signal?: AbortSignal,
    options: SupplierReadOnlyPreviewOptions = {},
    beforeOpen?: (contents: WebContents) => Promise<() => void>
  ): Promise<{ contents: WebContents; close: () => void }> {
    this.extension.requireNativePage()
    await this.access.restoreNativeSession()
    return openSupplierReadOnlyPage(
      {
        portal: this.portal,
        policy: this.policy,
        lifetime: this.lifetime.signal,
        pages: this.pages,
        pending: this.readOnlyRequests,
        rejectDownload: this.rejectDownload,
        mayNavigate: (value) => this.mayNavigate(value),
        configureBrowser: (browser, temporary) => this.configureBrowserSession(browser, temporary),
        createWindow: (preview, browser) => this.createPortalWindow(preview, browser),
        pace: this.access.paced
      },
      url,
      allowResource,
      signal,
      options,
      beforeOpen
    )
  }

  read(path: string, accept?: string): Promise<Response> {
    this.options?.onReadRequest?.(path, 'http')
    return this.request(this.policy.readUrl(path), undefined, accept)
  }

  readonly readJson = (path: string): Promise<Response> => this.read(path, 'application/json')

  readRenderedDocument(path: string): Promise<string> {
    this.options?.onReadRequest?.(path, 'rendered')
    return readSupplierPortalRenderedMarkup(
      path,
      this.policy,
      this.lifetime.signal,
      this.extension.provider,
      this.openReadOnlyPage.bind(this)
    )
  }

  postReadForm(path: string, form: URLSearchParams): Promise<Response> {
    return this.request(...supplierPortalFormRead(this.policy, path, form))
  }

  postCart(path: string, form: URLSearchParams): Promise<Response> {
    return this.request(...supplierPortalCartPost(this.policy, path, form))
  }

  async postJson(path: string, body: unknown): Promise<Response> {
    return this.request(...supplierPortalJsonPost(this.policy, path, body))
  }

  private async request(
    initial: URL | null,
    post?: SupplierPortalPost,
    accept?: string
  ): Promise<Response> {
    this.requests += 1
    try {
      return await this.access.request(initial, post, accept)
    } finally {
      this.requests -= 1
    }
  }

  close(): void {
    this.rendered?.close()
    this.lifetime.abort(new Error(`La session ${this.policy.name} est fermée.`))
    this.extension.close()
    this.portal.off('will-download', this.rejectDownload)
    for (const window of this.pages) {
      if (!window.isDestroyed()) {
        window.destroy()
      }
    }
    this.pages.clear()
    if (this.login && !this.login.window.isDestroyed()) {
      this.login.window.destroy()
    }
  }
}
