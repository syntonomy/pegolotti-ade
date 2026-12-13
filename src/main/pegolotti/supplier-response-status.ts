import { SupplierLoginRequired } from './supplier-adapter'
import { SupplierPortalHttpError } from './supplier-failure-log'

export function requireSupplierResponse(response: Response, login?: URL): void {
  const target = login && response.ok ? URL.parse(response.url) : null
  if (
    response.status === 401 ||
    (login && target?.origin === login.origin && target.pathname === login.pathname)
  ) {
    throw new SupplierLoginRequired('Reconnecte le compte sur le portail fournisseur.')
  }
  if (!response.ok) {
    throw new SupplierPortalHttpError(
      `Le portail fournisseur a répondu HTTP ${response.status}.`,
      response.status,
      response.headers.get('retry-after')
    )
  }
}
