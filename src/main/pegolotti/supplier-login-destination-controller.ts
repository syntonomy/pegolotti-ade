import type { BrowserWindow, Session } from 'electron'
import { join } from 'node:path'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import { isBackgroundLaunch } from '../window/activation/foreground-activation-policy'
import { SupplierLoginIdentity } from './supplier-login-identity'
import type { SupplierPortalLogin, SupplierPortalPolicy } from './supplier-portal-browser-policy'
import { SupplierLoginDestinationStore } from './database-worker/supplier-login-destination-client'
import { withPegolottiDatabaseAuthority } from './database-worker/pegolotti-database-authority'
import { requestSupplierPortal } from './supplier-portal-http-request'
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
    private readonly portal: Session,
    private readonly lifetime: AbortSignal
  ) {
    this.root = join(getOrcaProfileDirectory(profileId), 'pegolotti-ade')
  }

  status(): SupplierLoginDestinationResolution['status'] | undefined {
    return this.resolution?.status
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
  }): Promise<void> {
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
    const existing = ports.current()
    if (existing && !existing.window.isDestroyed()) {
      existing.onReturn = ports.onReturn
      if (!isBackgroundLaunch()) {
        existing.window.show()
      }
      return
    }
    const destination = await this.select()
    this.lifetime.throwIfAborted()
    const scope = new AbortController()
    const identity = new SupplierLoginIdentity(
      this.policy.origin,
      AbortSignal.any([this.lifetime, scope.signal])
    )
    const window = ports.createWindow(identity)
    window.setTitle(this.title())
    const login = { window, onReturn: ports.onReturn, identity }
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
      ports.observe?.(window)
      await window.loadURL(destination)
    } catch {
      if (!window.isDestroyed()) {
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
        const response = await requestSupplierPortal(
          {
            session: this.portal,
            name: this.policy.name,
            readUrl: (value) => {
              if (supplierLoginDestinationPath(value, this.policy.origin)) {
                return new URL(value, this.policy.origin)
              }
              onRejectedRedirect?.(value)
              return null
            },
            lifetime: signal
          },
          new URL(path, this.policy.origin)
        )
        if (
          !response.ok ||
          !/^(?:text\/html|application\/xhtml\+xml)\b/i.test(
            response.headers.get('content-type') ?? ''
          )
        ) {
          throw new Error('La page de connexion ne fournit pas de document HTML.')
        }
        const bytes = await response.arrayBuffer()
        if (bytes.byteLength > 1024 * 1024) {
          throw new Error('La page de connexion dépasse la taille autorisée.')
        }
        return { url: response.url, html: new TextDecoder().decode(bytes) }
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
    const inspect = async () => {
      if (this.lifetime.aborted || contents.isDestroyed() || contents.isLoadingMainFrame()) {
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
          !contents.isDestroyed() &&
          contents.getURL() === location &&
          document.url === location
        ) {
          if (document.challenge) {
            this.pendingPath = path
            this.resolution = { status: 'discovered', path, url: location }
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
