import type { PegolottiSupplierRun } from '../../shared/pegolotti'

const retryDelays = [10, 30, 60].map((minutes) => minutes * 60_000)
const failureEpisode = 6 * 60 * 60_000

// A failed scheduled collection is retried within the hour instead of waiting for the next day.
export function supplierCollectionRetryAt(
  runs: readonly Pick<PegolottiSupplierRun, 'trigger' | 'status' | 'startedAt' | 'finishedAt'>[],
  now = Date.now()
): string | null {
  const finishedAt = Date.parse(runs[0]?.finishedAt ?? '')
  if (!Number.isFinite(finishedAt) || finishedAt < now - failureEpisode) {
    return null
  }
  let failures = 0
  for (const run of runs) {
    if (
      run.trigger !== 'scheduled' ||
      (run.status !== 'failed' && run.status !== 'interrupted') ||
      Date.parse(run.startedAt) < finishedAt - failureEpisode
    ) {
      break
    }
    failures += 1
  }
  const delay = retryDelays[failures - 1]
  return delay === undefined ? null : new Date(finishedAt + delay).toISOString()
}
