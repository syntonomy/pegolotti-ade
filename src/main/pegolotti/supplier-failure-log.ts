import type { PegolottiLogCode, PegolottiResponseShape } from '../../shared/pegolotti-logs'
import { parseRetryAfterHeaderMs } from '../../shared/network/retry-after-header'
import { SupplierLoginRequired } from './supplier-adapter'
import type { PegolottiSupplierTransportDiagnostic } from '../../shared/pegolotti-connector-recipe-diagnostic'

export class SupplierPortalHttpError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly retryAfter?: string | null
  ) {
    super(message)
  }
}

export class SupplierPortalContractError extends Error {
  constructor(
    message: string,
    readonly responseShape?: PegolottiResponseShape
  ) {
    super(message)
  }
}
export type SupplierPortalTransportDiagnostic = PegolottiSupplierTransportDiagnostic
export class SupplierPortalTransportError extends Error {
  constructor(
    message: string,
    readonly transport?: SupplierPortalTransportDiagnostic
  ) {
    super(message)
  }
}
// The portal asked for a longer wait than a pass holds inline: the pass resumes at `retryAt`.
export class SupplierPortalPacingPause extends Error {
  constructor(readonly retryAt: string) {
    super('Le portail demande une pause : la lecture reprendra plus tard.')
  }
}
export class SupplierPaginationError extends Error {}
export class SupplierPortalContextError extends Error {}

export type SupplierFailureDiagnostic = {
  code: PegolottiLogCode
  httpStatus?: number
  responseShape?: PegolottiResponseShape
  retryAt?: string
  catalogueReason?: 'portal-context-missing'
}

export function supplierFailureLog(error: unknown, now = Date.now()): SupplierFailureDiagnostic {
  if (error instanceof SupplierLoginRequired) {
    return { code: 'login-required' }
  }
  if (error instanceof SupplierPortalContractError) {
    return {
      code: 'incompatible-response',
      ...(error.responseShape && { responseShape: error.responseShape })
    }
  }
  if (error instanceof SupplierPortalPacingPause) {
    return { code: 'temporary-unavailable', retryAt: error.retryAt }
  }
  if (error instanceof SupplierPortalTransportError) {
    return { code: 'temporary-unavailable' }
  }
  if (error instanceof SupplierPaginationError) {
    return { code: 'pagination-inconsistent' }
  }
  if (error instanceof SupplierPortalContextError) {
    return { code: 'operation-failed', catalogueReason: 'portal-context-missing' }
  }
  if (error instanceof SupplierPortalHttpError) {
    const { status } = error
    if (status === 401 || status === 403) {
      return {
        code: status === 401 ? 'login-required' : 'portal-access-denied',
        httpStatus: status
      }
    }
    if (status === 408 || status === 425 || status === 429 || (status >= 500 && status < 600)) {
      const requested = parseRetryAfterHeaderMs(error.retryAfter, 8_640_000_000_000_000 - now, now)
      const wait = requested ?? (status === 429 ? 60 * 60_000 : null)
      return {
        code: 'temporary-unavailable',
        httpStatus: status,
        ...(wait !== null && { retryAt: new Date(now + wait).toISOString() })
      }
    }
    return { code: 'operation-failed', httpStatus: status }
  }
  return { code: 'operation-failed' }
}
