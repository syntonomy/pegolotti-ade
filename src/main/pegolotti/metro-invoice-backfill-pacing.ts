import type { MetroBackfillInterval } from '../../shared/pegolotti-metro-invoice-backfill'

export const firstBackfillAcceleration = 8

export function backfillPacing(consecutiveSuccesses: number): {
  consecutiveSuccesses: number
  intervalSeconds: MetroBackfillInterval
} {
  let intervalSeconds: MetroBackfillInterval = 18
  if (consecutiveSuccesses >= 40) {
    intervalSeconds = 6
  } else if (consecutiveSuccesses >= 20) {
    intervalSeconds = 8
  } else if (consecutiveSuccesses >= firstBackfillAcceleration) {
    intervalSeconds = 12
  }
  return { consecutiveSuccesses, intervalSeconds }
}
