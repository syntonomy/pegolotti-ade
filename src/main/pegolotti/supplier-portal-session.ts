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
import { createHash } from 'node:crypto'
import {
  requestSupplierPortal,
  supplierPortalForm,
  type SupplierPortalPost
} from './supplier-portal-http-request'
import { sameSupplierOrigin } from './supplier-portal-origin'
import { createSupplierPortalWindow } from './supplier-portal-window'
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
import { SupplierPortalRenderedObserver } from './supplier-portal-rendered-observation'
import { supplierObservationResourceUrl } from './supplier-portal-observation-data'
export type { SupplierPortalPolicy } from './supplier-portal-browser-policy'

export { sameSupplierOrigin } from './supplier-portal-origin'

export class SupplierPortalSession {
  private readonly portal: Session
  protected readonly lifetime = new AbortController()
  private requests = 0
  private readonly rejectDownload = (event: Electron.Event): void => event.preventDefault()
  private login: SupplierPortalLogin | undefined
  private readonly pages = new Set<BrowserWindow>()
  private readonly readOnlyRequests = new Map<number, SupplierPreviewRequestPolicy>()
  private readonly checkoutRequests = new Map<number, ReadonlySet<string>>()
  private readonly loginDestination: SupplierLoginDestinationController
  private rendered: SupplierPortalRenderedObserver | undefined

  constructor(
    private readonly profileId: string,
    private readonly policy: SupplierPortalPolicy,
    options?: { passive?: true }
  ) {
    const profileKey = createHash('sha256').update(profileId).digest('hex')
    this.portal = session.fromPartition(`persist:pegolotti-${policy.partition}-${profileKey}`, {
      cache: false
    })
    this.loginDestination = new SupplierLoginDestinationController(
      profileId,
      policy,
      this.portal,
      this.lifetime.signal
    )
    if (!options?.passive || !supplierPortalBrowserConfigured(this.portal)) {
      this.restoreBrowserPolicy()
    }
  }

  isBusy(): boolean {
    return Boolean(this.login || this.pages.size || this.requests)
  }

  restoreBrowserPolicy(): void {
    this.configureBrowserSession(this.portal)
  }

  private configureBrowserSession(browserSession: Session, temporary = false): void {
    configureSupplierPortalBrowser(
      browserSession,
      this.policy,
      {
        login: () => this.login,
        checkoutRequests: this.checkoutRequests,
        readOnlyRequests: this.readOnlyRequests,
        mayNavigate: (url) => this.mayNavigate(url),
        rejectDownload: this.rejectDownload
      },
      temporary
    )
  }

  private mayNavigate(url: string): boolean {
    return [this.policy.origin, ...(this.policy.navigationOrigins ?? [])].some(
      (origin) => sameSupplierOrigin(url, origin) !== null
    )
  }

  openCheckout(target: SupplierCheckoutTarget, assertCurrent: () => void) {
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
    preview?: { enableScripts?: boolean },
    browserSession = this.portal,
    identity?: SupplierLoginIdentity
  ) {
    return createSupplierPortalWindow(
      `Connexion ${this.policy.name} · ${new URL(this.policy.origin).hostname}`,
      browserSession,
      (event, priorUrl, redirect) =>
        this.mayNavigate(event.url) ||
        identity?.allowsNavigation(event, priorUrl, redirect) === true,
      preview
    )
  }

  async openLogin(onReturn: () => void, observe?: (window: BrowserWindow) => void): Promise<void> {
    return this.loginDestination.open({
      current: () => this.login,
      assign: (login) => {
        this.login = login
      },
      createWindow: (identity) => this.createPortalWindow(undefined, this.portal, identity),
      onReturn,
      observe
    })
  }

  confirmLoginDestination(assertCurrent?: () => void): Promise<void> {
    return this.loginDestination.confirm(assertCurrent)
  }

  loginDestinationStatus() {
    return this.loginDestination.status()
  }

  observeRenderedPage(
    request: SupplierPortalRenderedRequest,
    context: SupplierPortalObservationContext
  ) {
    this.rendered ??= new SupplierPortalRenderedObserver(
      this.profileId,
      this.lifetime.signal,
      (value, observed) =>
        this.mayNavigate(value) &&
        Boolean(supplierObservationResourceUrl(value)) &&
        (observed || this.policy.readUrl(value) !== null),
      (url, signal, beforeOpen) =>
        this.openReadOnlyPage(
          url,
          (value) =>
            Boolean(supplierObservationResourceUrl(value.href)) ||
            /\.(?:m?js|css|woff2?|png|jpg|svg)$/i.test(value.pathname),
          signal,
          { enableScripts: true },
          beforeOpen
        )
    )
    return this.rendered.observe(request, context)
  }

  async withPage<T>(url: string, work: (contents: WebContents) => Promise<T>): Promise<T> {
    this.lifetime.signal.throwIfAborted()
    if (!this.mayNavigate(url)) {
      throw new Error(`Adresse ${this.policy.name} non autorisée.`)
    }
    const window = this.createPortalWindow()
    this.pages.add(window)
    const timeout = setTimeout(() => {
      if (!window.isDestroyed()) {
        window.destroy()
      }
    }, 90_000)
    try {
      await window.loadURL(url)
      return await work(window.webContents)
    } finally {
      clearTimeout(timeout)
      this.pages.delete(window)
      if (!window.isDestroyed()) {
        window.destroy()
      }
    }
  }

  protected async openReadOnlyPage(
    url: string,
    allowResource: SupplierPortalResourcePolicy,
    signal?: AbortSignal,
    options: SupplierReadOnlyPreviewOptions = {},
    beforeOpen?: (contents: WebContents) => Promise<() => void>
  ): Promise<{ contents: WebContents; close: () => void }> {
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
        createWindow: (preview, browser) => this.createPortalWindow(preview, browser)
      },
      url,
      allowResource,
      signal,
      options,
      beforeOpen
    )
  }

  read(path: string, accept?: string): Promise<Response> {
    return this.request(this.policy.readUrl(path), undefined, accept)
  }

  readJson(path: string): Promise<Response> {
    return this.request(this.policy.readUrl(path), undefined, 'application/json')
  }

  postReadForm(path: string, form: URLSearchParams): Promise<Response> {
    const url = sameSupplierOrigin(path, this.policy.origin)
    const allowed = url && !url.search && !url.hash && this.policy.formReadPaths?.has(url.pathname)
    return this.request(allowed ? url : null, supplierPortalForm(form, false))
  }

  postCart(path: string, form: URLSearchParams): Promise<Response> {
    const candidate = this.policy.cartUrl?.(path)
    const url =
      candidate && !candidate.hash ? sameSupplierOrigin(candidate.href, this.policy.origin) : null
    return this.request(url, supplierPortalForm(form, this.policy.cartFollowGetRedirects ?? true))
  }

  postJson(path: string, body: unknown): Promise<Response> {
    const url = sameSupplierOrigin(path, this.policy.origin)
    const allowed =
      url && !url.search && !url.hash && this.policy.jsonPostPaths?.includes(url.pathname)
    const payload = JSON.stringify(body)
    if (payload === undefined) {
      return Promise.reject(new Error('Le contenu de la demande est invalide.'))
    }
    return this.request(allowed ? url : null, {
      body: payload,
      contentType: 'application/json',
      accept: 'application/json',
      followGetRedirects: false
    })
  }

  private async request(
    initial: URL | null,
    post?: SupplierPortalPost,
    accept?: string
  ): Promise<Response> {
    this.requests += 1
    return requestSupplierPortal(
      {
        session: this.portal,
        name: this.policy.name,
        readUrl: (url) => this.policy.readUrl(url),
        loginRedirectUrl: this.policy.loginRedirectUrl,
        lifetime: this.lifetime.signal
      },
      initial,
      post,
      accept
    ).finally(() => {
      this.requests -= 1
    })
  }

  close(): void {
    this.rendered?.close()
    this.lifetime.abort(new Error(`La session ${this.policy.name} est fermée.`))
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
