import type { PegolottiSupplierId } from '../../shared/pegolotti'
import { mainProcessState as state } from './main-process-state'
import { requestPegolottiProductReview } from './pegolotti-product-review'
import { publishPegolottiWebActivityChange } from './pegolotti-web-activity-change'
import { requestConnectorPostImportReview } from './pegolotti-connector-post-import-review'

export function publishPegolottiSupplierChange(profileId: string, id: PegolottiSupplierId): void {
  requestPegolottiProductReview(profileId)
  requestConnectorPostImportReview(profileId, id)
  publishPegolottiWebActivityChange(profileId)
  const window = state.mainWindow
  if (!window || window.isDestroyed() || state.activeOrcaProfile?.profile.id !== profileId) {
    return
  }
  try {
    window.webContents.send('pegolotti:supplierChanged', id)
  } catch (error) {
    // A renderer can close between scheduling a publish and resolving its frame.
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      console.warn('[pegolotti] État fournisseur non transmis.', error)
    }
  }
}
