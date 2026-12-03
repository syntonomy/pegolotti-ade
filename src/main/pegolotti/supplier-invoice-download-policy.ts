import { isPegolottiConnectorId, type PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { MetroBackfillInterval } from '../../shared/pegolotti-metro-invoice-backfill'

const declarativeCadence = {
  intervalSeconds: 120,
  minimumIntervalSeconds: 60,
  maxPerHour: 4,
  maximumPerHour: 4
}

const metroBackfillHourlyLimits: Record<MetroBackfillInterval, number> = {
  18: 200,
  12: 300,
  8: 450,
  6: 600
}

export function metroBackfillCadence(intervalSeconds: MetroBackfillInterval) {
  const maxPerHour = metroBackfillHourlyLimits[intervalSeconds]
  if (!maxPerHour) {
    throw new Error('Cadence de rattrapage METRO inconnue.')
  }
  return {
    intervalSeconds,
    minimumIntervalSeconds: intervalSeconds,
    maxPerHour,
    maximumPerHour: maxPerHour,
    temporaryBackfill: true
  } as const
}

export function policyFor(id: PegolottiLiveSupplierId) {
  return isPegolottiConnectorId(id) ? declarativeCadence : null
}
