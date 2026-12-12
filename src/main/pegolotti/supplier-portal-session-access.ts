import type { Session } from 'electron'
import { restoreSupplierPortalSessionCookies } from '../browser/cookies/session-restore/browser-session-cookie-restore'
import { persistSupplierPortalSessionCookies } from '../browser/cookies/session-restore/browser-session-cookie-immediate-save'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import type { SupplierPortalPolicy } from './supplier-portal-browser-policy'
import type { SupplierPortalExtensionSession } from './supplier-portal-extension-session'
import { requestSupplierPortal, type SupplierPortalPost } from './supplier-portal-http-request'
import { retrySupplierPortalRead } from './supplier-portal-read-retry'

export class SupplierPortalSessionAccess {
  private cookiesRestored: Promise<void> | undefined
  private readonly lifetime: AbortSignal
  private readonly readDeadline: number | undefined

  constructor(
    private readonly profileId: string,
    private readonly partition: string,
    private readonly policy: SupplierPortalPolicy,
    private readonly portal: Session,
    private readonly extension: SupplierPortalExtensionSession,
    [lifetime, readDeadline]: readonly [lifetime: AbortSignal, readDeadline?: number]
  ) {
    this.lifetime = lifetime
    this.readDeadline = readDeadline
  }

  async restoreNativeSession(): Promise<void> {
    this.lifetime.throwIfAborted()
    this.cookiesRestored ??= restoreSupplierPortalSessionCookies(
      this.profileId,
      this.partition,
      getOrcaProfileDirectory(this.profileId)
    )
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

  async request(
    initial: URL | null,
    post?: SupplierPortalPost,
    accept?: string
  ): Promise<Response> {
    const external = this.extension.provider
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
