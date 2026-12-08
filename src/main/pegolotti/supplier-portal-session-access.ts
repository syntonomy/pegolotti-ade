import type { Session } from 'electron'
import { restoreSupplierPortalSessionCookies } from '../browser/cookies/session-restore/browser-session-cookie-restore'
import { getOrcaProfileDirectory } from '../orca-profiles/profile-storage-paths'
import type { SupplierPortalPolicy } from './supplier-portal-browser-policy'
import type { SupplierPortalExtensionSession } from './supplier-portal-extension-session'
import { requestSupplierPortal, type SupplierPortalPost } from './supplier-portal-http-request'

export class SupplierPortalSessionAccess {
  private cookiesRestored: Promise<void> | undefined

  constructor(
    private readonly profileId: string,
    private readonly partition: string,
    private readonly policy: SupplierPortalPolicy,
    private readonly portal: Session,
    private readonly extension: SupplierPortalExtensionSession,
    private readonly lifetime: AbortSignal
  ) {}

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

  async request(
    initial: URL | null,
    post?: SupplierPortalPost,
    accept?: string
  ): Promise<Response> {
    const external = this.extension.provider
    if (external) {
      return this.extension.request(external, initial, post, accept)
    }
    await this.restoreNativeSession()
    return requestSupplierPortal(
      {
        session: this.portal,
        name: this.policy.name,
        readUrl: (url) => this.policy.readUrl(url),
        loginRedirectUrl: this.policy.loginRedirectUrl,
        lifetime: this.lifetime
      },
      initial,
      post,
      accept
    )
  }
}
