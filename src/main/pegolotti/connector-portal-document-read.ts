import type { createConnectorObservationSession } from './connector-portal-observation'
import { isEasyCmdInvoiceReadUrl } from './easycmd-invoice-reader'

export async function readConnectorInvoiceResource(
  observation: ReturnType<typeof createConnectorObservationSession>,
  url: URL,
  isCurrent: () => boolean,
  accept?: string
) {
  if (
    !isCurrent() ||
    !isEasyCmdInvoiceReadUrl(url, observation.origin) ||
    observation.blockedPaths.has(url.pathname.toLowerCase())
  ) {
    throw new Error('Ce document ne fait pas partie des lectures autorisées.')
  }
  return withObservedDocumentRead(observation, url, () =>
    observation.session.read(url.href, accept)
  )
}

export async function withObservedDocumentRead<T>(
  observation: ReturnType<typeof createConnectorObservationSession>,
  url: URL,
  read: () => Promise<T>
): Promise<T> {
  const refs = observation.documentReads
  refs.set(url.href, (refs.get(url.href) ?? 0) + 1)
  try {
    return await read()
  } finally {
    const remaining = (refs.get(url.href) ?? 1) - 1
    if (remaining > 0) {
      refs.set(url.href, remaining)
    } else {
      refs.delete(url.href)
    }
  }
}
