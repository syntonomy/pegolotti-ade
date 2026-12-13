import type { Session } from 'electron'
import {
  restoreSupplierPortalSessionCookies,
  type SessionCookieRestoreOutcome
} from '../browser/cookies/session-restore/browser-session-cookie-restore'
import { persistSupplierPortalSessionCookies } from '../browser/cookies/session-restore/browser-session-cookie-immediate-save'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import type { SupplierPortalPolicy } from './supplier-portal-browser-policy'
import type { SupplierPortalExtensionSession } from './supplier-portal-extension-session'
import { requestSupplierPortal, type SupplierPortalPost } from './supplier-portal-http-request'
import { retrySupplierPortalRead } from './supplier-portal-read-retry'
import type { SupplierPortalSessionOptions } from './supplier-portal-session-options'
import { createSupplierLoginCredentialCapture } from './supplier-login-credential-capture'
import { mayNavigateSupplierPortal } from './supplier-portal-origin'

export class SupplierPortalSessionAccess {
  private cookiesRestored: Promise<SessionCookieRestoreOutcome> | undefined
  private readonly readDeadline: number | undefined
  // The owner's sign-in from the visible login window, kept until the session is verified.
  readonly signInCapture = createSupplierLoginCredentialCapture({
    mayNavigate: (url) => mayNavigateSupplierPortal(this.policy, url)
  })

  constructor(
    private readonly profileId: string,
    private readonly partition: string,
    private readonly policy: SupplierPortalPolicy,
    private readonly portal: Session,
    private readonly extension: SupplierPortalExtensionSession,
    private readonly lifetime: AbortSignal,
    private readonly options?: Pick<
      SupplierPortalSessionOptions,
      'readDeadline' | 'onCookieRestoreFailure' | 'rememberSignIn'
    >
  ) {
    this.readDeadline = options?.readDeadline
    lifetime.addEventListener('abort', () => this.signInCapture.clear(), { once: true })
  }

  async restoreNativeSession(): Promise<void> {
    this.lifetime.throwIfAborted()
    this.cookiesRestored ??= restoreSupplierPortalSessionCookies(
      this.profileId,
      this.partition,
      getOrcaProfileDirectory(this.profileId)
    ).then((outcome) => {
      if (outcome === 'unreadable' || outcome === 'partial' || outcome === 'failed') {
        this.options?.onCookieRestoreFailure?.(outcome)
      }
      return outcome
    })
    await this.cookiesRestored
    this.lifetime.throwIfAborted()
  }

  async persistNativeSession(): Promise<void> {
    if (!this.extension.provider && this.cookiesRestored) {
      await persistSupplierPortalSessionCookies(
        this.profileId,
        this.partition,
        getOrcaProfileDirectory(this.profileId)
      )
    }
  }

  // Called once the account is verified, so only a proven password is offered for storage.
  async persistVerifiedSession(): Promise<void> {
    const signIn = this.signInCapture.take()
    try {
      await this.persistNativeSession()
    } finally {
      if (signIn) {
        await this.options?.rememberSignIn?.(signIn).catch(() => undefined)
      }
    }
  }

  async request(
    initial: URL | null,
    post?: SupplierPortalPost,
    accept?: string
  ): Promise<Response> {
    // Posts other than form reads write the cart, which must stay in the browser that holds it.
    const write = post && !(initial && this.policy.formReadPaths?.has(initial.pathname))
    const external = write ? this.extension.cartProvider : this.extension.provider
    if (external) {
      const read = () => this.extension.request(external, initial, post, accept, this.readDeadline)
      return initial && !post && this.policy.retryReadUrl?.(initial)
        ? retrySupplierPortalRead(read, this.lifetime, this.readDeadline)
        : read()
    }
    await this.restoreNativeSession()
    return requestSupplierPortal(
      {
        session: this.portal,
        name: this.policy.name,
        readUrl: (url) => this.policy.readUrl(url),
        retryReadUrl: this.policy.retryReadUrl,
        readDeadline: this.readDeadline,
        loginRedirectUrl: this.policy.loginRedirectUrl,
        lifetime: this.lifetime
      },
      initial,
      post,
      accept
    )
  }
}
