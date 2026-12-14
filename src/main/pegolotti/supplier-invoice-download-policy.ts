import { isPegolottiConnectorId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'

const declarativeCadence = {
  intervalSeconds: 120,
  minimumIntervalSeconds: 60,
  maxPerHour: 4,
  maximumPerHour: 4
}

export function policyFor(id: PegolottiLiveSupplierId) {
  return isPegolottiConnectorId(id) ? declarativeCadence : null
}
