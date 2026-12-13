import { setTimeout as delay } from 'node:timers/promises'
import { parseRetryAfterHeaderMs } from '../../shared/network/retry-after-header'
import { SupplierPortalTransportError } from './supplier-failure-log'
import { authorizeSupplierPortalReadAttempt } from './supplier-portal-read-attempt'

export async function retrySupplierPortalRead(
  read: () => Promise<Response>,
  lifetime: AbortSignal,
  deadline?: number
): Promise<Response> {
  const startedAt = Date.now()
  for (let attempt = 1; ; attempt++) {
    lifetime.throwIfAborted()
    authorizeSupplierPortalReadAttempt(attempt > 1)
    let response: Response | undefined
    let failure: SupplierPortalTransportError | undefined
    try {
      response = await read()
      if (
        response.redirected ||
        (![408, 425, 429].includes(response.status) && response.status < 500)
      ) {
        return response
      }
    } catch (error) {
      if (
        !(error instanceof SupplierPortalTransportError) ||
        error.transport?.retryable === false
      ) {
        throw error
      }
      failure = new SupplierPortalTransportError(
        error.message,
        error.transport && {
          ...error.transport,
          attempts: attempt,
          elapsedMs: Date.now() - startedAt
        }
      )
    }
    const requested = parseRetryAfterHeaderMs(
      response?.headers.get('retry-after'),
      Number.MAX_SAFE_INTEGER
    )
    const wait = requested ?? 250 * attempt
    if (attempt >= 3 || wait > 5_000 || (deadline !== undefined && Date.now() + wait >= deadline)) {
      if (response) {
        return response
      }
      throw failure
    }
    await delay(wait, undefined, { signal: lifetime })
  }
}
