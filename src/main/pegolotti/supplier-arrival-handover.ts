import { createHash } from 'node:crypto'

export type SupplierArrivalStep = 'orders' | 'invoices'

export type SupplierArrivalPorts = {
  /** The verified account once the connector's first import is complete, otherwise null. */
  readArrival: () => Promise<{ accountKey: string } | null>
  handOver: (step: SupplierArrivalStep, requestId: string) => Promise<void>
}

// Orders before invoices: invoices rebuild orders the portal history misses.
const steps: readonly SupplierArrivalStep[] = ['orders', 'invoices']

/** Hands a newly arrived supplier account to its business agents once per process; the stable
 *  request ids make the native delegation idempotent across restarts. */
export async function handOverSupplierArrival(
  handled: Set<string>,
  scope: { profileId: string; supplierId: string },
  ports: SupplierArrivalPorts
): Promise<boolean> {
  const arrival = await ports.readArrival()
  if (!arrival) {
    return false
  }
  const key = createHash('sha256')
    .update(
      JSON.stringify([
        'pegolotti-supplier-arrival-v1',
        scope.profileId,
        scope.supplierId,
        arrival.accountKey
      ])
    )
    .digest('hex')
  if (handled.has(key)) {
    return false
  }
  handled.add(key)
  try {
    for (const step of steps) {
      await ports.handOver(step, `arrival-${step}-${key.slice(0, 48)}`)
    }
  } catch (error) {
    handled.delete(key)
    throw error
  }
  return true
}
