import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'

export function connectorLiveReadDeadline(
  manifest: PegolottiConnectorManifest,
  startedAt: number
): number {
  let budget = 180_000
  if (
    manifest.version === 1 &&
    !(manifest.mode === 'catalogue-read-only' && manifest.catalogueCoverage === 'partial')
  ) {
    const categories = new Set(manifest.prestashopCatalogue?.categoryPaths ?? []).size
    budget += Math.max(0, categories - 1) * 10_000
    if (manifest.programs?.catalogue?.reads?.length) {
      budget += 120_000
    }
  }
  return startedAt + Math.min(budget, 900_000)
}
