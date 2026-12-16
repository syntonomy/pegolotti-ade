import type { BrowserWindow } from 'electron'
import { join } from 'node:path'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { safelyRevealWindow } from '../window/activation/focus-existing-window'
import { isAbortedNavigationError } from '../browser/agent-browser/commands/agent-browser-navigation-settle'
import { SupplierLoginIdentity } from './supplier-login-identity'
import type { SupplierPortalLogin, SupplierPortalPolicy } from './supplier-portal-browser-policy'
import { SupplierLoginDestinationStore } from './database-worker/supplier-login-destination-client'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import { readPublicSupplierPortalPage } from './connector-public-portal-discovery'
import { supplierLoginDestinationPath } from './supplier-login-destination-address'
import {
  resolveSupplierLoginDestination,
  type SupplierLoginDestinationResolution
} from './supplier-login-destination'
import { readSupplierRenderedDocument } from './supplier-portal-rendered-document'
import {
  supplierRenderedLoginDestination,
  activateSupplierRenderedLoginLink
} from './supplier-login-rendered-destination'
import { watchConnectorPortalLogin } from './connector-portal-login-watch'
import { closeSupplierLoginWhenSignedIn } from './supplier-login-completion'
import { createSupplierPortalDocumentReadiness } from './supplier-portal-document-readiness'
import { mayNavigateSupplierPortal } from './supplier-portal-origin'

export class SupplierLoginDestinationController {
  private readonly root: string
  private pendingPath: string | undefined
  private resolution: SupplierLoginDestinationResolution | undefined
  private opening: Promise<void> | undefined
  private confirmation: Promise<void> | undefined
  private renderedFollowed = false
  constructor(
    profileId: string,
    private readonly policy: SupplierPortalPolicy,
    private readonly lifetime: AbortSignal
  ) {
    this.root = join(getOrcaProfileDirectory(profileId), 'pegolotti-ade')
  }

  status(): SupplierLoginDestinationResolution['status'] | undefined {
    return this.resolution?.status
  }

  observeLocation(location: string, challenge: boolean): void {
    const path = supplierLoginDestinationPath(location, this.policy.origin)
    if (!this.lifetime.aborted && challenge && path) {
      this.pendingPath = path
      this.resolution = { status: 'discovered', path, url: location }
    }
  }

  private title(hostname = new URL(this.policy.origin).hostname): string {
    const known = this.resolution?.status === 'verified' || this.resolution?.status === 'discovered'
    return `${known ? 'Connexion' : 'Portail'} ${this.policy.name} · ${hostname}`
  }

  async open(ports: {
    current: () => SupplierPortalLogin | undefined
    assign: (login: SupplierPortalLogin | undefined) => void
    createWindow: (identity: SupplierLoginIdentity) => BrowserWindow
    onReturn: () => void
    observe?: (window: BrowserWindow) => void
    // A page of the supplier's site that asked for credentials; the resolved destination otherwise.
    startUrl?: string
  }): Promise<void> {
    const existing = ports.current()
    if (existing?.hidden) {
      ports.assign(undefined)
      if (!existing.window.isDestroyed()) {
        existing.window.destroy()
      }
    } else if (existing && !existing.window.isDestroyed()) {
      existing.onReturn = ports.onReturn
      safelyRevealWindow(existing.window)
      return
    }
    if (this.opening) {
      return this.opening
    }
    const opening = this.openWindow(ports)
    this.opening = opening
    try {
      await opening
    } finally {
      if (this.opening === opening) {
        this.opening = undefined
      }
    }
  }

  private async openWindow(
    ports: Parameters<SupplierLoginDestinationController['open']>[0]
  ): Promise<void> {
    this.lifetime.throwIfAborted()
    // It opens as is, under its own origin's identity rules.
    const start =
      ports.startUrl && mayNavigateSupplierPortal(this.policy, ports.startUrl)
        ? ports.startUrl
        : null
    const destination = start ?? (await this.select())
    this.lifetime.throwIfAborted()
    const scope = new AbortController()
    const identity = new SupplierLoginIdentity(
      start ? new URL(start).origin : this.policy.origin,
      AbortSignal.any([this.lifetime, scope.signal])
    )
    const window = ports.createWindow(identity)
    const contents = window.webContents
    window.setTitle(this.title())
    const login: SupplierPortalLogin = {
      window,
      onReturn: ports.onReturn,
      identity,
      ownerSolvesChallenges: true
    }
    ports.assign(login)
    let failedToOpen = false
    window.webContents.on('did-navigate', (_event, location) => {
      const hostname = URL.parse(location)?.hostname
      if (hostname && !window.isDestroyed()) {
        window.setTitle(this.title(hostname))
      }
    })
    window.once('closed', () => {
      scope.abort()
      if (ports.current() === login) {
        ports.assign(undefined)
        if (!failedToOpen && !this.lifetime.aborted) {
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
      this.observe(window)
      if (ports.observe) {
        ports.observe(window)
      } else {
        closeSupplierLoginWhenSignedIn(window, this.policy.origin)
      }
      await window.loadURL(destination)
    } catch (error) {
      if (!window.isDestroyed()) {
        if (
          isAbortedNavigationError(error) &&
          !this.lifetime.aborted &&
          !contents.isDestroyed() &&
          ports.current() === login
        ) {
          return
        }
        failedToOpen = true
        window.destroy()
        throw new Error(`Impossible d’ouvrir le portail ${this.policy.name}.`)
      }
    }
  }

  async select(): Promise<string> {
    const signal = AbortSignal.any([this.lifetime, AbortSignal.timeout(8_000)])
    const result = await resolveSupplierLoginDestination({
      origin: this.policy.origin,
      initialUrl: this.policy.loginUrl,
      store: new SupplierLoginDestinationStore(this.root),
      isCurrent: () => !this.lifetime.aborted,
      signal,
      readPage: async (url, onRejectedRedirect) => {
        const path = supplierLoginDestinationPath(url, this.policy.origin)
        if (!path) {
          throw new Error('La destination de connexion ne peut pas être consultée.')
        }
        return readPublicSupplierPortalPage(new URL(path, this.policy.origin).href, {
          signal,
          isCurrent: () => !this.lifetime.aborted,
          allowDestination: (value) => {
            if (supplierLoginDestinationPath(value, this.policy.origin)) {
              return true
            }
            onRejectedRedirect?.(value)
            return false
          }
        })
      }
    })
    this.lifetime.throwIfAborted()
    this.resolution = result
    if (
      result.status === 'unavailable' ||
      result.status === 'ambiguous' ||
      result.status === 'unsupported'
    ) {
      console.info('[pegolotti] Destination de connexion fournisseur', { status: result.status })
    }
    this.pendingPath = undefined
    this.renderedFollowed = false
    return result.url
  }

  observe(window: BrowserWindow): void {
    const contents = window.webContents
    const captureDocument = createSupplierPortalDocumentReadiness(window)
    const inspect = async () => {
      const isDocumentCurrent = captureDocument()
      if (this.lifetime.aborted || !isDocumentCurrent) {
        return
      }
      const location = contents.getURL()
      const path = supplierLoginDestinationPath(location, this.policy.origin)
      if (!path) {
        return
      }
      try {
        const document = await readSupplierRenderedDocument(contents)
        if (
          !this.lifetime.aborted &&
          isDocumentCurrent() &&
          contents.getURL() === location &&
          document.url === location
        ) {
          if (document.challenge) {
            this.observeLocation(location, true)
            if (!window.isDestroyed()) {
              window.setTitle(this.title())
            }
          } else if (!this.renderedFollowed) {
            const target = supplierRenderedLoginDestination(
              document.links,
              location,
              this.policy.origin
            )
            if (target) {
              this.renderedFollowed = true
              if (!(await activateSupplierRenderedLoginLink(contents, location, target))) {
                this.renderedFollowed = false
              }
            }
          }
        }
      } catch {
        // A navigation can replace the observed document.
      }
    }
    const listener = () => {
      void inspect()
    }
    contents.on('did-finish-load', listener)
    contents.on('did-navigate-in-page', listener)
    watchConnectorPortalLogin(
      window,
      inspect,
      () => this.pendingPath !== undefined || this.lifetime.aborted
    )
    window.once('closed', () => {
      contents.off('did-finish-load', listener)
      contents.off('did-navigate-in-page', listener)
    })
  }

  async confirm(assertCurrent: () => void = () => {}): Promise<void> {
    this.lifetime.throwIfAborted()
    assertCurrent()
    const path = this.pendingPath
    if (!path && !this.confirmation) {
      return
    }
    const pending = this.confirmation ?? (path ? this.persist(path, assertCurrent) : undefined)
    if (!pending) {
      return
    }
    this.confirmation = pending
    try {
      await pending
    } finally {
      if (this.confirmation === pending) {
        this.confirmation = undefined
      }
    }
    this.lifetime.throwIfAborted()
    assertCurrent()
  }

  private async persist(path: string, assertCurrent: () => void): Promise<void> {
    const guard = () => {
      this.lifetime.throwIfAborted()
      assertCurrent()
      if (this.pendingPath !== path) {
        throw new Error('La destination de connexion a changé.')
      }
    }
    guard()
    try {
      await withPegolottiDatabaseAuthority(guard, () =>
        new SupplierLoginDestinationStore(this.root).rememberLoginDestination({
          origin: this.policy.origin,
          path
        })
      )
    } catch {
      guard()
      console.warn('[pegolotti] Destination de connexion non mémorisée', {
        code: 'login_destination_cache_unavailable'
      })
    }
    guard()
    this.pendingPath = undefined
  }
}
