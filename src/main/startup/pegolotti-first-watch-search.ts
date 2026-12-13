import type { PegolottiDiscoveryProduct } from '../../shared/pegolotti-supplier-discovery'
import { publishPegolottiDiscoveryChange } from './pegolotti-discovery-change'

type FirstWatchSearch = NonNullable<PegolottiDiscoveryProduct['firstSearch']>
const dailyWatchPeriodMs = 24 * 60 * 60_000
// Shown until the watch changes or a later search starts; within a day the daily watch has run.
const firstWatchFailures = new Map<string, { state: FirstWatchSearch; at: number }>()

const failureKey = (profileId: string, productId: string) => `${profileId}:${productId}`

export function readPegolottiFirstWatchSearch(
  profileId: string,
  productId: string
): PegolottiDiscoveryProduct['firstSearch'] {
  const failure = firstWatchFailures.get(failureKey(profileId, productId))
  return failure && (failure.state === 'retrying' || Date.now() - failure.at < dailyWatchPeriodMs)
    ? failure.state
    : undefined
}

export function recordFirstWatchFailure(
  profileId: string,
  productId: string,
  state: FirstWatchSearch
): void {
  firstWatchFailures.set(failureKey(profileId, productId), { state, at: Date.now() })
  publishPegolottiDiscoveryChange(profileId)
}

export function clearFirstWatchFailure(profileId: string, productId: string): void {
  if (firstWatchFailures.delete(failureKey(profileId, productId))) {
    publishPegolottiDiscoveryChange(profileId)
  }
}
