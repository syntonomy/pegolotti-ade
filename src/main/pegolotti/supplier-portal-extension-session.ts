import type { PegolottiSupplierCheckoutResult } from '../../shared/pegolotti-catalogue'
import {
  getSupplierBrowserCartProvider,
  getSupplierBrowserProvider,
  type SupplierBrowserProvider
} from './browser-extension/supplier-browser-provider'
import {
  openExtensionSupplierLogin,
  type SupplierPortalExternalLoginObserver,
  type SupplierPortalExtensionLoginHandle
} from './supplier-portal-extension-login'
import type { SupplierLoginDestinationController } from './supplier-login-destination-controller'
import type { SupplierPortalPolicy } from './supplier-portal-browser-policy'
import { sameSupplierOrigin } from './supplier-portal-origin'
import { SupplierPortalTransportError } from './supplier-failure-log'
import {
  requireSupplierCheckoutTarget,
  type SupplierCheckoutTarget
} from './supplier-checkout-browser'
import {
  SupplierPortalRedirectError,
  type SupplierPortalPost
} from './supplier-portal-http-request'

export class SupplierPortalExtensionSession {
  private login: SupplierPortalExtensionLoginHandle | undefined
  private opening: Promise<void> | undefined

  constructor(
    private readonly profileId: string,
    private readonly policy: SupplierPortalPolicy,
    private readonly lifetime: AbortSignal,
    private readonly destination: SupplierLoginDestinationController
  ) {}

  get provider(): SupplierBrowserProvider | undefined {
    return getSupplierBrowserProvider(this.profileId)
  }

  get cartProvider(): SupplierBrowserProvider | undefined {
    return getSupplierBrowserCartProvider(this.profileId)
  }

  isBusy(): boolean {
    return Boolean(this.opening || (this.login && !this.login.isDestroyed()))
  }

  async openLogin(
    provider: SupplierBrowserProvider,
    onReturn: () => void,
    observer?: SupplierPortalExternalLoginObserver
  ): Promise<void> {
    if (this.opening) {
      return this.opening
    }
    if (this.login && !this.login.isDestroyed()) {
      return
    }
    const opening = this.openNewLogin(provider, onReturn, observer)
    this.opening = opening
    try {
      await opening
    } finally {
      if (this.opening === opening) {
        this.opening = undefined
      }
    }
  }

  private async openNewLogin(
    provider: SupplierBrowserProvider,
    onReturn: () => void,
    observer?: SupplierPortalExternalLoginObserver
  ): Promise<void> {
    const destination = await this.destination.select()
    this.login = await openExtensionSupplierLogin({
      provider,
      destination,
      origin: this.policy.origin,
      lifetime: this.lifetime,
      isCurrent: () => Boolean(this.provider),
      onReturn,
      onObservation: ({ url, challenge }) => this.destination.observeLocation(url, challenge),
      observer
    })
  }

  async openCheckout(
    provider: SupplierBrowserProvider,
    target: SupplierCheckoutTarget,
    assertCurrent: () => void
  ): Promise<PegolottiSupplierCheckoutResult> {
    this.lifetime.throwIfAborted()
    assertCurrent()
    const cart = requireSupplierCheckoutTarget(target, (url) =>
      [this.policy.origin, ...(this.policy.navigationOrigins ?? [])].some(
        (origin) => sameSupplierOrigin(url, origin) !== null
      )
    )
    const destination = target.reviewUrl ?? cart.href
    const opened = await provider.open(destination, this.lifetime)
    this.lifetime.throwIfAborted()
    assertCurrent()
    if (opened.url !== destination) {
      throw new Error('Le panier fournisseur doit être vérifié dans Chrome.')
    }
    return target.reviewUrl ? 'checkout' : 'cart'
  }

  async request(
    provider: SupplierBrowserProvider,
    initial: URL | null,
    post?: SupplierPortalPost,
    accept?: string,
    deadline?: number
  ): Promise<Response> {
    if (!initial) {
      throw new Error(`Adresse ${this.policy.name} non autorisée.`)
    }
    this.lifetime.throwIfAborted()
    if (!post && this.policy.readUrl(initial.href)?.href !== initial.href) {
      throw new Error(`Adresse ${this.policy.name} non autorisée.`)
    }
    const remaining = deadline === undefined ? 30_000 : deadline - Date.now()
    if (remaining <= 0) {
      throw new SupplierPortalTransportError('La lecture du portail a dépassé son budget.', {
        reason: 'timeout'
      })
    }
    const timeout = AbortSignal.timeout(Math.max(1, Math.min(30_000, remaining)))
    const signal = AbortSignal.any([this.lifetime, timeout])
    signal.throwIfAborted()
    let response: Response
    try {
      response = await provider.request(initial.href, post, accept, signal)
      signal.throwIfAborted()
    } catch (error) {
      this.lifetime.throwIfAborted()
      if (timeout.aborted) {
        throw new SupplierPortalTransportError('Le portail ne répond pas.', { reason: 'timeout' })
      }
      throw error
    }
    if (
      response.redirected ||
      (response.url && response.url !== initial.href) ||
      (response.status >= 300 && response.status < 400)
    ) {
      throw new SupplierPortalRedirectError(this.policy.name, 'route')
    }
    return response
  }

  requireNativePage(): void {
    this.lifetime.throwIfAborted()
    if (this.provider) {
      throw new Error('Cette observation du portail est indisponible avec l’extension Chrome.')
    }
  }

  close(): void {
    this.login?.cancel()
  }
}
