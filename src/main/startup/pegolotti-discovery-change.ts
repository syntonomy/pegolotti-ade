import { PEGOLOTTI_SUPPLIER_DISCOVERY_CHANNEL } from '../../shared/pegolotti-supplier-discovery'
import { mainProcessState as state } from './main-process-state'

export function publishPegolottiDiscoveryChange(profileId: string): void {
  const contents = state.mainWindow?.webContents
  if (state.activeOrcaProfile?.profile.id === profileId && contents && !contents.isDestroyed()) {
    contents.send(PEGOLOTTI_SUPPLIER_DISCOVERY_CHANNEL, profileId)
  }
}
