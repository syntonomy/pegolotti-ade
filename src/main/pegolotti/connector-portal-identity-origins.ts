import { pegolottiConnectorIdentity } from '../../shared/pegolotti-connector-identity'
import type { ConnectorPortalEntry } from './connector-portal-registry'
import { supplierSite } from './supplier-portal-origin'

/** Same-site identity hosts are the only ones worth keeping: other sites are never admissible. */
export function sameSiteConnectorIdentityOrigins(
  primary: string,
  origins: Iterable<string>
): string[] {
  const site = supplierSite(primary)
  return [...origins]
    .filter(
      (origin) =>
        origin !== primary &&
        site !== null &&
        supplierSite(origin) === site &&
        pegolottiConnectorIdentity.origin.safeParse(origin).success
    )
    .slice(0, 8)
}

/** Identity hosts are refused as linked shops for this task, including after a restored session. */
export function rememberConnectorIdentityOrigins(
  entry: ConnectorPortalEntry,
  origins: readonly string[],
  // Seen signing in, not merely linked: such a host also stops being an attached shop.
  strong = false
): void {
  const before = entry.linked.identityOrigins.size
  for (const origin of origins) {
    entry.linked.observeIdentity(origin, strong)
  }
  if (entry.linked.identityOrigins.size === before) {
    return
  }
  try {
    entry.input.onIdentityOriginsObserved?.(
      sameSiteConnectorIdentityOrigins(entry.origin, entry.linked.identityOrigins)
    )
  } catch {
    console.warn('[pegolotti] Les services d’identité observés n’ont pas pu être mémorisés.')
  }
}

export function restoreConnectorIdentityOrigins(
  entry: ConnectorPortalEntry,
  origins: readonly string[]
): void {
  for (const origin of sameSiteConnectorIdentityOrigins(entry.origin, origins)) {
    entry.linked.observeIdentity(origin)
  }
}
