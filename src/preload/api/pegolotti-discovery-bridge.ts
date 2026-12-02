import { ipcRenderer } from 'electron'
import {
  PEGOLOTTI_SUPPLIER_DISCOVERY_CHANNEL,
  type PegolottiSupplierDiscoveryApi
} from '../../shared/pegolotti-supplier-discovery'

export const pegolottiDiscoveryApi: PegolottiSupplierDiscoveryApi = {
  inbox: (profileId) => ipcRenderer.invoke('pegolotti:supplierDiscovery:inbox', profileId),
  product: (input) => ipcRenderer.invoke('pegolotti:supplierDiscovery:product', input),
  offers: (input) => ipcRenderer.invoke('pegolotti:supplierDiscovery:offers', input),
  markRead: (input) => ipcRenderer.invoke('pegolotti:supplierDiscovery:markRead', input),
  decide: (input) => ipcRenderer.invoke('pegolotti:supplierDiscovery:decide', input),
  savePreference: (input) =>
    ipcRenderer.invoke('pegolotti:supplierDiscovery:savePreference', input),
  search: (input) => ipcRenderer.invoke('pegolotti:supplierDiscovery:search', input),
  prepareAssistant: () => ipcRenderer.invoke('pegolotti:prepareDiscoveryAssistant'),
  onChanged: (callback) => {
    const listener = (_event: unknown, profileId: string) => callback(profileId)
    ipcRenderer.on(PEGOLOTTI_SUPPLIER_DISCOVERY_CHANNEL, listener)
    return () => ipcRenderer.removeListener(PEGOLOTTI_SUPPLIER_DISCOVERY_CHANNEL, listener)
  }
}
