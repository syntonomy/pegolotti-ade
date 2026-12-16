import {
  isConnectorOrderSubmission,
  isConnectorOrderSubmissionAction,
  isConnectorOrderSubmissionPath,
  isConnectorOrderSubmissionVerb
} from '../../shared/pegolotti-connector-order-submission'
import { isConnectorSideEffectGet } from './connector-portal-side-effect-address'
import {
  supplierPortalSignOutPath,
  supplierPortalSignOutQuery
} from './supplier-portal-login-observation'

export type SupplierObservationBlockedRequest = {
  reason: string
  method: string
  url: string
  type: string
}

/** The agent's observation window: the page runs and fetches like a signed-in browser. */
export type SupplierObservationWindow = {
  onBlocked?: (blocked: SupplierObservationBlockedRequest) => void
  onHost?: (origin: string) => void
}

type RequestDetails = Pick<
  Electron.OnBeforeRequestListenerDetails,
  'url' | 'method' | 'resourceType'
> & { uploadData?: Electron.UploadData[] }

const maximumBodyBytes = 256 * 1024
const graphQlRead = /^\s*(?:query\b|fragment\b|\{)/i

function submitsOrder(text: string): boolean {
  if (/\bmutation\b/i.test(text)) {
    return isConnectorOrderSubmission(text)
  }
  // A read may name payment terms or checkout settings: only a submitting name counts.
  return text.length > 80 || graphQlRead.test(text)
    ? isConnectorOrderSubmissionVerb(text)
    : isConnectorOrderSubmissionAction(text)
}

function bodySubmitsOrder(text: string): boolean | 'unreadable' {
  let root: unknown = text
  try {
    root = JSON.parse(text)
  } catch {
    if (/^[\w.%+~[\]-]+=/.test(text)) {
      root = [...new URLSearchParams(text)].map(([key, value]) => ({ [key]: value }))
    }
  }
  const pending: { value: unknown; depth: number }[] = [{ value: root, depth: 0 }]
  let visited = 0
  while (pending.length) {
    const { value, depth } = pending.pop()!
    if (++visited > 2000 || depth > 12) {
      return 'unreadable'
    }
    if (typeof value === 'string') {
      if (submitsOrder(value)) {
        return true
      }
    } else if (value && typeof value === 'object') {
      for (const [key, entry] of Object.entries(value)) {
        if (!Array.isArray(value) && isConnectorOrderSubmissionAction(key)) {
          return true
        }
        pending.push({ value: entry, depth: depth + 1 })
      }
    }
  }
  return false
}

function addressSubmitsOrder(url: URL, read: boolean): boolean {
  const named = read ? isConnectorOrderSubmissionVerb : isConnectorOrderSubmissionAction
  return (
    (read ? isConnectorOrderSubmissionVerb : isConnectorOrderSubmissionPath)(url.pathname) ||
    [...url.searchParams].some(([key, value]) => named(key + value.slice(0, 80)))
  )
}

/** A main-frame address that is neither a write, a sign-out nor a validation. */
export function supplierObservationNavigable(value: string): boolean {
  const url = URL.parse(value)
  return url?.protocol === 'https:' && !isConnectorSideEffectGet(url)
}

/**
 * Requests of the observation window. The page fetches whatever it needs, on any https host;
 * the single hard limit is a request that submits or validates an order or a payment.
 */
export function createSupplierObservationRequestGuard({
  onBlocked,
  onHost
}: SupplierObservationWindow): (request: RequestDetails) => boolean {
  return (request) => {
    const method = request.method.toUpperCase()
    const refuse = (reason: string): boolean => {
      onBlocked?.({ reason, method, url: request.url, type: request.resourceType })
      return false
    }
    const url = URL.parse(request.url)
    if (url?.protocol === 'data:' || url?.protocol === 'blob:') {
      return true
    }
    // A socket is the data channel of some shops; it passes the same address checks.
    if (url?.protocol !== 'https:' && url?.protocol !== 'wss:') {
      return refuse('scheme')
    }
    if (
      supplierPortalSignOutPath.test(url.pathname) ||
      url.searchParams.has(supplierPortalSignOutQuery)
    ) {
      return refuse('sign-out')
    }
    if (request.resourceType === 'mainFrame') {
      if (method !== 'GET') {
        return refuse('main-frame-write')
      }
      // The site's own sign-in round trip may cross other hosts; nothing is typed in this window.
      return isConnectorSideEffectGet(url) ? refuse('side-effect-path') : true
    }
    const read = method === 'GET' || method === 'HEAD' || method === 'OPTIONS'
    if (addressSubmitsOrder(url, read)) {
      return refuse('order-submission')
    }
    if (!read && request.uploadData?.length) {
      if (request.uploadData.some((part) => part.file || part.blobUUID || !part.bytes)) {
        return refuse('unreadable-body')
      }
      const body = Buffer.concat(request.uploadData.map((part) => part.bytes))
      const verdict =
        body.length > maximumBodyBytes ? 'unreadable' : bodySubmitsOrder(body.toString('utf8'))
      if (verdict) {
        return refuse(verdict === true ? 'order-submission' : 'unreadable-body')
      }
    }
    if (!read || /^(?:xhr|subFrame|script)$/.test(request.resourceType)) {
      onHost?.(url.origin)
    }
    return true
  }
}
