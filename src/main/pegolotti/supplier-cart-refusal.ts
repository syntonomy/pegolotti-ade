import { parseHtml, textContent } from './supplier-html'
import { supplierObservationText } from './supplier-portal-observation-data'

const messageKey = /^(?:errors?|messages?|msg|meta_message|[a-z_]*message)$/i

// Only strings under a message-like key count: other reply fields can name products or accounts.
function messages(value: unknown, inside: boolean, depth = 0): string[] {
  if (typeof value === 'string') {
    return inside ? [value] : []
  }
  if (depth > 3 || !value || typeof value !== 'object') {
    return []
  }
  if (Array.isArray(value)) {
    return value.slice(0, 10).flatMap((item) => messages(item, inside, depth + 1))
  }
  return Object.entries(value).flatMap(([key, item]) =>
    messages(item, inside || messageKey.test(key), depth + 1)
  )
}

/** The refusal wording a supplier portal returned for a cart write, as plain bounded text. */
export function supplierPortalRefusal(reply: unknown): string | undefined {
  const text = [
    ...new Set(
      messages(reply, false)
        .map((message) => supplierObservationText(textContent(parseHtml(message)), 300))
        .filter(Boolean)
    )
  ]
    .join(' · ')
    .slice(0, 300)
  return text || undefined
}

export class SupplierCartRefusedError extends Error {
  constructor(
    message: string,
    readonly portalMessage: string
  ) {
    super(`${message} Le portail indique : « ${portalMessage} »`)
  }
}

export function supplierCartRefusal(message: string, reply: unknown): Error {
  const portalMessage = supplierPortalRefusal(reply)
  return portalMessage ? new SupplierCartRefusedError(message, portalMessage) : new Error(message)
}
