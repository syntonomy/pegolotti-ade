import { ipcRenderer } from 'electron'
import type { PegolottiApi } from './pegolotti-api'

export const pegolottiCartApi: Pick<
  PegolottiApi,
  | 'readSupplierCart'
  | 'openSupplierCheckout'
  | 'setCatalogueCartQuantity'
  | 'prepareSupplierCartChange'
  | 'confirmCartChange'
> = {
  readSupplierCart: (supplierId) => ipcRenderer.invoke('pegolotti:readSupplierCart', supplierId),
  openSupplierCheckout: (input) => ipcRenderer.invoke('pegolotti:openSupplierCheckout', input),
  setCatalogueCartQuantity: (supplierId, target) =>
    ipcRenderer.invoke('pegolotti:setCatalogueCartQuantity', supplierId, target),
  prepareSupplierCartChange: (supplierId, change, scopeFingerprint) =>
    ipcRenderer.invoke('pegolotti:prepareSupplierCartChange', supplierId, change, scopeFingerprint),
  confirmCartChange: (intentId) => ipcRenderer.invoke('pegolotti:confirmCartChange', intentId)
}
