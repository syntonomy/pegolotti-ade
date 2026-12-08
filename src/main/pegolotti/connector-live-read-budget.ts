import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import { SupplierPortalContractError } from './supplier-failure-log'

export class ConnectorLiveReadBudgetExceeded extends SupplierPortalContractError {
  readonly code = 'live-read-budget-exceeded'
  constructor() {
    super('La recette réelle du fournisseur a dépassé son budget.')
  }
}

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
