import { connectorObservedPath } from './connector-portal-route-policy'
import { parsePegolottiConnectorPortal } from './connector-request-input'

const rejectedEntry =
  /(?:^|[/._-])(?:logout|logoff|signout|sign-out|deconnexion|checkout|payment|payments|pay|payer|paiement|purchase|submit|delete|remove|cancel|oauth\d*|authorize|authorization|callback|token|reset|forgot|register|signup)(?:$|[/._-])/i

export function supplierLoginDestinationPath(value: string, origin: string): string | null {
  if (parsePegolottiConnectorPortal(origin)?.origin !== origin) {
    return null
  }
  const path = connectorObservedPath(value, origin)
  return path && !rejectedEntry.test(path) ? path : null
}

export function supplierLoginInitialUrl(value: string, origin: string): string {
  const url = URL.parse(value, origin)
  if (!url || url.origin !== origin || url.username || url.password || url.hash) {
    return new URL('/', origin).href
  }
  const plain = new URL(url.href)
  plain.search = ''
  if (!supplierLoginDestinationPath(plain.href, origin)) {
    return new URL('/', origin).href
  }
  if (!url.search) {
    return url.href
  }
  // Odoo constructs this functional return path; authorization URLs are never stored or replayed.
  const redirect = url.searchParams.get('redirect')
  return url.searchParams.size === 1 && redirect && supplierLoginDestinationPath(redirect, origin)
    ? url.href
    : new URL('/', origin).href
}
