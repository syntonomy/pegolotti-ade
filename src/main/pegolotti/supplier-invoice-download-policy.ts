import { isPegolottiConnectorId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'

// A wait up to this long happens inside the run; longer waits defer to the next slot.
export const supplierInvoiceInlineWaitMs = 4_000

const declarativeCadence = {
  intervalSeconds: 120,
  minimumIntervalSeconds: 60,
  maxPerHour: 4,
  maximumPerHour: 4
}

export function policyFor(id: PegolottiLiveSupplierId) {
  return isPegolottiConnectorId(id) ? declarativeCadence : null
}
