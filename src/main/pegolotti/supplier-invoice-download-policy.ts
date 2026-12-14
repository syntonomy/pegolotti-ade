import { isPegolottiConnectorId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'

// The owner's delay between PDFs; the portal pacer slows it further when the portal pushes back.
const declarativeCadence = { intervalSeconds: 5, minimumIntervalSeconds: 1 }

export function policyFor(id: PegolottiLiveSupplierId) {
  return isPegolottiConnectorId(id) ? declarativeCadence : null
}
