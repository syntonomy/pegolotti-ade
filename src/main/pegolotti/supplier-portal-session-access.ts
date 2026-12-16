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
import { SupplierPortalPacer } from './supplier-portal-pacer'
import type { SupplierPortalSessionOptions } from './supplier-portal-session-options'
import { createSupplierLoginCredentialCapture } from './supplier-login-credential-capture'
import { mayNavigateSupplierPortal } from './supplier-portal-origin'

export class SupplierPortalSessionAccess {
  private cookiesRestored: Promise<SessionCookieRestoreOutcome> | undefined
  private readonly readDeadline: number | undefined
  private readonly pacer: SupplierPortalPacer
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
    readonly lifetime: AbortSignal,
    private readonly options?: Pick<
      SupplierPortalSessionOptions,
      'readDeadline' | 'onCookieRestoreFailure' | 'rememberSignIn'
    >
  ) {
    this.readDeadline = options?.readDeadline
    this.pacer = new SupplierPortalPacer(lifetime, this.readDeadline)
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

  readonly paced = <T>(work: () => Promise<T>): Promise<T> => this.pacer.paced(work)

  async request(
    initial: URL | null,
    post?: SupplierPortalPost,
    accept?: string
  ): Promise<Response> {
    // Posts other than form reads write the cart, which must stay in the browser that holds it.
    const write = post && !(initial && this.policy.formReadPaths?.has(initial.pathname))
    const external = write ? this.extension.cartProvider : this.extension.provider
    // Only idempotent reads are retried; every request is paced.
    const retryable = Boolean(initial && !post && this.policy.retryReadUrl?.(initial))
    if (!external) {
      await this.restoreNativeSession()
    }
    return this.pacer.request(() => {
      if (retryable && initial && this.policy.readUrl(initial.href)?.href !== initial.href) {
        throw new Error(`Adresse ${this.policy.name} non autorisée.`)
      }
      return external
        ? this.extension.request(external, initial, post, accept, this.readDeadline)
        : requestSupplierPortal(
            {
              session: this.portal,
              name: this.policy.name,
              readUrl: (url) => this.policy.readUrl(url),
              followReadRedirect: this.policy.followReadRedirect,
              readDeadline: this.readDeadline,
              loginRedirectUrl: this.policy.loginRedirectUrl,
              lifetime: this.lifetime
            },
            initial,
            post,
            accept
          )
    }, retryable)
  }
}
