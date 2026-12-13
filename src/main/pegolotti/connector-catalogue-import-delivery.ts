import { isPegolottiConnectorId } from '../../shared/pegolotti'
import type { PegolottiLogSuccess } from '../../shared/pegolotti-logs'
import { connectorCatalogueVersion } from './connector-activation-record'
import { PegolottiConnectorActivationStore } from './connector-activation-store'

export type ConnectorCatalogueImportDelivery = { dispatchId: string; activatedAt: string }

/** The connector delivery a complete catalogue import ran on, only when certain: the active
 *  delivery's own reading, activated before the import began. */
export function connectorCatalogueImportDelivery(
  profileDirectory: string,
  { succeeded, supplierId, startedAt, catalogueSourceVersion }: PegolottiLogSuccess
): ConnectorCatalogueImportDelivery | undefined {
  if (
    !succeeded.includes('catalogue') ||
    catalogueSourceVersion === undefined ||
    !isPegolottiConnectorId(supplierId)
  ) {
    return undefined
  }
  try {
    const active = new PegolottiConnectorActivationStore(profileDirectory).activeDelivery(
      supplierId
    )
    return active?.activatedAt &&
      active.activatedAt <= startedAt &&
      active.catalogueRevision === undefined &&
      connectorCatalogueVersion(active.manifest, active.revision) === catalogueSourceVersion
      ? { dispatchId: active.dispatchId, activatedAt: active.activatedAt }
      : undefined
  } catch {
    return undefined
  }
}
