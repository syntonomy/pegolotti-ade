import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import { SupplierPortalContractError } from './supplier-failure-log'

export function requireDeclarativeSupplierRoute(
  manifest: PegolottiDeclarativeSupplierManifest,
  role: 'orders' | 'cart' | 'cartMutation'
): string {
  const path = manifest.routes[role]
  if (manifest.mode === 'catalogue-read-only' || !path) {
    throw new SupplierPortalContractError('Cette opération du portail est indisponible.')
  }
  return path
}
