import type { PegolottiSupplierCart } from '../../../../shared/pegolotti-catalogue'

// The cart last confirmed by each portal, so a screen shows it at once and refreshes it behind.
export const lastCarts = new Map<string, PegolottiSupplierCart>()
const portalAttempts = 3
const retryDelayMs = 1500

// A portal the network could not reach is asked again; what it refused is not.
export async function reachPortal<T>(
  request: () => Promise<T>,
  isCurrent: () => boolean
): Promise<T> {
  for (let attempt = 1; ; attempt += 1) {
    try {
      return await request()
    } catch (failure) {
      const unreachable = /Impossible de (lire|joindre) le portail/.test(portalReason(failure))
      if (!unreachable || attempt === portalAttempts || !isCurrent()) {
        throw failure
      }
      await new Promise((resolve) => setTimeout(resolve, retryDelayMs))
    }
  }
}

export function portalReason(failure: unknown): string {
  return failure instanceof Error
    ? failure.message
        .replace(/^Error invoking remote method '[^']+': (?:Error: )?/, '')
        .trim()
        .slice(0, 400)
    : ''
}
