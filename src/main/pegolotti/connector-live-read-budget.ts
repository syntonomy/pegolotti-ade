import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import { SupplierPortalContractError } from './supplier-failure-log'

const LIVE_READ_CEILING_MS = 900_000
const LIVE_READ_PAGE_EXTENSION_MS = 20_000

export class ConnectorLiveReadBudgetExceeded extends SupplierPortalContractError {
  readonly code = 'live-read-budget-exceeded'
  constructor() {
    super('La recette réelle du fournisseur a dépassé son budget.')
  }
}

export function connectorLiveReadDeadline(
  manifest: ConnectorDeliveryManifest,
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
  return startedAt + Math.min(budget, LIVE_READ_CEILING_MS)
}

export type ConnectorLiveReadBudget = {
  readonly ceiling: number
  deadline: () => number
  pageRead: () => void
}

/** A slow portal keeps its budget while pages keep arriving, never past the global ceiling. */
export function createConnectorLiveReadBudget(
  manifest: ConnectorDeliveryManifest,
  startedAt: number
): ConnectorLiveReadBudget {
  const ceiling = startedAt + LIVE_READ_CEILING_MS
  let deadline = connectorLiveReadDeadline(manifest, startedAt)
  return {
    ceiling,
    deadline: () => deadline,
    pageRead: () => {
      deadline = Math.min(ceiling, deadline + LIVE_READ_PAGE_EXTENSION_MS)
    }
  }
}
