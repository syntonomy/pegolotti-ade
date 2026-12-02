import { session, type BrowserWindow, type Session, type WebContents } from 'electron'
import { createHash } from 'node:crypto'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import {
  requestSupplierPortal,
  sameSupplierOrigin,
  supplierPortalForm,
  type SupplierPortalPost
} from './supplier-portal-http-request'
import { createSupplierPortalWindow } from './supplier-portal-window'
import { SupplierLoginIdentity } from './supplier-login-identity'
import {
  allowsSupplierLoginStaticResource,
  supplierIdentityScriptPolicy,
  supplierLoginScriptPolicy,
  supplierLoginStaticOrigins
} from './supplier-login-static-resources'
import {
  openSupplierCheckoutWindow,
  type SupplierCheckoutTarget
} from './supplier-checkout-browser'
import { openTemporarySupplierBrowser } from './supplier-preview-browser-state'
import { prepareSupplierPreviewPage } from './supplier-portal-preview-page'
import {
  restrictSupplierPreviewDocument,
  type SupplierPreviewRequestPolicy,
  type SupplierReadOnlyPreviewOptions
} from './supplier-portal-preview-requests'
export type SupplierPortalPolicy = {
  partition: string
  name: string
  origin: string
  loginUrl: string
  readUrl: (value: string) => URL | null
  navigationOrigins?: readonly string[]
  resourceOrigins?: readonly string[]
  formReadPaths?: ReadonlySet<string>
  cartUrl?: (value: string) => URL | null
  cartFollowGetRedirects?: boolean
  jsonPostPaths?: readonly string[]
}

type PortalRequestDetails = Electron.OnBeforeRequestListenerDetails
type PortalResourcePolicy = (url: URL, type: PortalRequestDetails['resourceType']) => boolean

export { sameSupplierOrigin } from './supplier-portal-http-request'

export class SupplierPortalSession {
  private readonly portal: Session
  private readonly lifetime = new AbortController()
  private requests = 0
  private readonly rejectDownload = (event: Electron.Event): void => event.preventDefault()
  private login:
    | {
        window: BrowserWindow
        onReturn: () => void
        identity: SupplierLoginIdentity
        staticOrigins?: ReadonlySet<string>
        scripts?: ReturnType<typeof supplierLoginScriptPolicy>
      }
    | undefined
  private readonly pages = new Set<BrowserWindow>()
  private readonly readOnlyRequests = new Map<number, SupplierPreviewRequestPolicy>()
  private readonly checkoutRequests = new Map<number, ReadonlySet<string>>()

  constructor(
    profileId: string,
    private readonly policy: SupplierPortalPolicy,
    options?: { passive?: true }
  ) {
    const profileKey = createHash('sha256').update(profileId).digest('hex')
    this.portal = session.fromPartition(`persist:pegolotti-${policy.partition}-${profileKey}`, {
      cache: false
    })
    if (!options?.passive) {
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
    browserSession.setPermissionCheckHandler(() => false)
    browserSession.setPermissionRequestHandler((_contents, _permission, answer) => answer(false))
    browserSession.webRequest.onBeforeRequest((details, answer) => {
      const login =
        !temporary &&
        details.webContentsId !== undefined &&
        this.login?.window.webContents.id === details.webContentsId
          ? this.login
          : undefined
      if (login && details.resourceType === 'mainFrame') {
        login.staticOrigins = undefined
        login.scripts = undefined
      }
      const checkout = this.checkoutRequests.get(details.webContentsId ?? -1)
      if (
        checkout &&
        (!/^(GET|HEAD|OPTIONS)$/.test(details.method) ||
          (details.resourceType === 'mainFrame' && !checkout.has(details.url)))
      ) {
        answer({ cancel: true })
        return
      }
      const readOnly = details.webContentsId && this.readOnlyRequests.get(details.webContentsId)
      if (readOnly) {
        answer({ cancel: !readOnly.allows(details) })
        return
      }
      const identityDecision = login?.identity.decideRequest(details)
      if (identityDecision !== undefined) {
        if (typeof identityDecision === 'boolean') {
          answer({ cancel: !identityDecision })
        } else {
          void identityDecision.then(
            (allowed) => answer({ cancel: this.login !== login || !allowed }),
            () => answer({ cancel: true })
          )
        }
        return
      }
      const allowed =
        !temporary &&
        (details.resourceType === 'mainFrame'
          ? this.mayNavigate(details.url)
          : this.mayNavigate(details.url) ||
            (this.policy.resourceOrigins ?? []).some((origin) =>
              Boolean(sameSupplierOrigin(details.url, origin))
            ) ||
            login?.scripts?.(details) === true ||
            Boolean(
              login?.staticOrigins &&
              allowsSupplierLoginStaticResource(login.staticOrigins, details)
            ))
      answer({ cancel: !allowed })
    })
    restrictSupplierPreviewDocument(
      browserSession.webRequest,
      (id) => this.readOnlyRequests.get(id),
      (details) => {
        const login = this.login
        if (
          !temporary &&
          login &&
          details.webContentsId !== undefined &&
          login.window.webContents.id === details.webContentsId &&
          details.resourceType === 'mainFrame' &&
          details.statusCode >= 200 &&
          details.statusCode < 300 &&
          details.responseHeaders
        ) {
          if (sameSupplierOrigin(details.url, this.policy.origin)) {
            login.staticOrigins = supplierLoginStaticOrigins(details.responseHeaders)
            login.scripts = supplierLoginScriptPolicy(details.responseHeaders, this.policy.origin)
            login.identity.observePortal(details.responseHeaders)
          } else {
            const identity = login.identity.activeIdentityOrigin()
            const document = identity && sameSupplierOrigin(details.url, identity)
            if (document) {
              login.staticOrigins = supplierLoginStaticOrigins(details.responseHeaders)
              const scripts = supplierIdentityScriptPolicy(details.responseHeaders, document)
              login.scripts = (request) =>
                login.identity.activeIdentityOrigin() === identity && scripts(request)
            }
          }
        }
      }
    )
    browserSession.off('will-download', this.rejectDownload)
    browserSession.on('will-download', this.rejectDownload)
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
    this.lifetime.signal.throwIfAborted()
    if (this.login && !this.login.window.isDestroyed()) {
      this.login.onReturn = onReturn
      if (!isBackgroundLaunch()) {
        this.login.window.show()
      }
      return
    }
    const scope = new AbortController()
    const identity = new SupplierLoginIdentity(
      this.policy.origin,
      AbortSignal.any([this.lifetime.signal, scope.signal])
    )
    const window = this.createPortalWindow(undefined, this.portal, identity)
    const login = { window, onReturn, identity }
    this.login = login
    let failedToOpen = false
    window.webContents.on('did-navigate', (_event, location) => {
      const origin = URL.parse(location)?.hostname
      if (origin && !window.isDestroyed()) {
        window.setTitle(`Connexion ${this.policy.name} · ${origin}`)
      }
    })
    window.once('closed', () => {
      scope.abort()
      if (this.login === login) {
        this.login = undefined
        if (!failedToOpen && !this.lifetime.signal.aborted) {
          login.onReturn()
        }
      }
    })
    window.once('ready-to-show', () => {
      if (!isBackgroundLaunch() && !window.isDestroyed()) {
        window.show()
      }
    })
    try {
      observe?.(window)
      await window.loadURL(this.policy.loginUrl)
    } catch {
      if (!window.isDestroyed()) {
        failedToOpen = true
        window.destroy()
        throw new Error(`Impossible d’ouvrir la page de connexion ${this.policy.name}.`)
      }
    }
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
    allowResource: PortalResourcePolicy,
    signal?: AbortSignal,
    options: SupplierReadOnlyPreviewOptions = {}
  ): Promise<{ contents: WebContents; close: () => void }> {
    this.lifetime.signal.throwIfAborted()
    signal?.throwIfAborted()
    if (!this.mayNavigate(url)) {
      throw new Error(`Adresse ${this.policy.name} non autorisée.`)
    }

    const origin = new URL(url).origin
    const origins = [origin, ...(this.policy.resourceOrigins ?? [])]
    const cookieOrigins = options.identity
      ? [origin, new URL(options.identity.authorizeUrl).origin]
      : [origin]
    const browserSession = options.enableScripts
      ? await openTemporarySupplierBrowser(this.portal, cookieOrigins)
      : this.portal
    if (browserSession !== this.portal) {
      this.configureBrowserSession(browserSession, true)
    }
    const window = this.createPortalWindow(options, browserSession)
    const contentsId = window.webContents.id
    const page = prepareSupplierPreviewPage({
      window,
      url,
      supplierName: this.policy.name,
      options,
      signal,
      allowResource: (value, type) =>
        origins.some((candidate) => {
          const resource = sameSupplierOrigin(value, candidate)
          return resource !== null && allowResource(resource, type)
        }),
      onClosed: () => {
        this.pages.delete(window)
        this.readOnlyRequests.delete(contentsId)
        if (browserSession !== this.portal) {
          browserSession.off('will-download', this.rejectDownload)
          void browserSession.clearStorageData().catch(() => undefined)
        }
      }
    })
    this.pages.add(window)
    this.readOnlyRequests.set(contentsId, page.policy)
    return page.open()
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

  private request(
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
