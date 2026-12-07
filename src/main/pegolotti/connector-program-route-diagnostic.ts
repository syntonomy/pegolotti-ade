import type { ConnectorProgramRole } from '../../shared/pegolotti-connector-program'
import { supplierObservationText } from './supplier-portal-observation-data'

export function connectorProgramRouteDiagnostic(
  role: ConnectorProgramRole,
  value: string,
  origin: string
) {
  const url = URL.parse(value, origin)
  if (!url) {
    return undefined
  }
  const path = supplierObservationText(url.pathname.replace(/[^/]*%[^/]*/g, ':encoded'), 600)
    .replace(/\/(?:\d+|[a-f\d-]{20,}|[A-Za-z0-9_-]{40,})(?=\/|$)/gi, '/:id')
    .replace(/(\/(?:account|customer|client|user|compte|profile?)s?\/)[^/]+/gi, '$1:id')
  return {
    role,
    path,
    queryKeys: [...new Set(url.searchParams.keys())]
      .filter(
        (key) => /^[A-Za-z][A-Za-z0-9_.-]{0,59}$/.test(key) && supplierObservationText(key) === key
      )
      .slice(0, 24)
  }
}
