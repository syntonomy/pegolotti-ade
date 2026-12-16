import { connectorAuthorizationPath, connectorSiteUrl } from './connector-portal-origin-scope'
import { isConnectorSignInPath } from './connector-portal-route-policy'
import { isConnectorSideEffectGet } from './connector-portal-side-effect-address'

const maximumOrigins = 256

/** Hosts the supplier's own signed-in pages and replies call or name: readable by GET, nothing else. */
export function createConnectorReferencedHosts(origin: string) {
  const origins = new Set<string>()
  // Hosts the pages fetch from while they run (APIs, CDNs): their replies may name further hosts.
  const called = new Set<string>()
  const foreign = (value: string) => {
    const target = URL.parse(value)
    return target?.protocol === 'https:' &&
      !target.port &&
      !target.username &&
      !target.password &&
      !connectorSiteUrl(target.origin, origin)
      ? target
      : null
  }
  const reference = (value: string) => {
    const target = foreign(value)
    if (!target) {
      return
    }
    // The newest reference wins a full list: a host named late is never refused for lack of room.
    origins.delete(target.origin)
    if (origins.size >= maximumOrigins) {
      const oldest = origins.values().next().value!
      origins.delete(oldest)
      called.delete(oldest)
    }
    origins.add(target.origin)
  }
  return {
    origins,
    has: (candidate: string) => origins.has(candidate),
    reference,
    called(value: string) {
      reference(value)
      const target = foreign(value)
      if (target && origins.has(target.origin)) {
        called.add(target.origin)
      }
    },
    url(value: string): URL | null {
      const target = foreign(value)
      return target && origins.has(target.origin) ? target : null
    },
    /** A reply of the site or of a host its pages call may name hosts; a merely linked site may not. */
    names(replyUrl: string): boolean {
      const reply = URL.parse(replyUrl)
      return Boolean(reply && (connectorSiteUrl(reply.href, origin) || called.has(reply.origin)))
    },
    /** Where a GET read may be redirected: a document moved to storage, never a sign-in or a write. */
    redirect(value: string): URL | null {
      const target = foreign(value)
      if (
        !target ||
        target.hash ||
        isConnectorSignInPath(target.pathname) ||
        connectorAuthorizationPath.test(target.pathname) ||
        isConnectorSideEffectGet(target)
      ) {
        return null
      }
      reference(target.href)
      return target
    }
  }
}
