import { ipcRenderer } from 'electron'
import type { PegolottiAiSharingApi } from '../../shared/pegolotti-ai-sharing'
import type { PegolottiSupplierCredentialsApi } from '../../shared/pegolotti-supplier-credentials'

export const pegolottiAiSharingApi: PegolottiAiSharingApi = {
  aiSharing: {
    prepareSetup: (profileId) => ipcRenderer.invoke('pegolotti:aiSharing:prepareSetup', profileId),
    completeSetup: (input) => ipcRenderer.invoke('pegolotti:aiSharing:completeSetup', input),
    setBackupAccount: (input) => ipcRenderer.invoke('pegolotti:aiSharing:setBackupAccount', input),
    readSystemAccessReview: (profileId) =>
      ipcRenderer.invoke('pegolotti:aiSharing:readSystemAccessReview', profileId),
    recordSystemAccessReview: (input) =>
      ipcRenderer.invoke('pegolotti:aiSharing:recordSystemAccessReview', input),
    prepareReport: (input) => ipcRenderer.invoke('pegolotti:aiSharing:prepareReport', input),
    read: (scope) => ipcRenderer.invoke('pegolotti:aiSharing:read', scope),
    set: (decision) => ipcRenderer.invoke('pegolotti:aiSharing:set', decision)
  }
}

// Supplier credentials share the profile's access consent; the password only travels renderer -> main.
export const supplierCredentialsApi: PegolottiSupplierCredentialsApi = {
  status: (supplierId) => ipcRenderer.invoke('pegolotti:supplierCredentials:status', supplierId),
  save: (input) => ipcRenderer.invoke('pegolotti:supplierCredentials:save', input),
  forget: (supplierId) => ipcRenderer.invoke('pegolotti:supplierCredentials:forget', supplierId),
  withdrawConsent: () => ipcRenderer.invoke('pegolotti:supplierCredentials:withdrawConsent'),
  consent: () => ipcRenderer.invoke('pegolotti:supplierCredentials:consent'),
  setConsent: (granted) => ipcRenderer.invoke('pegolotti:supplierCredentials:setConsent', granted),
  offer: () => ipcRenderer.invoke('pegolotti:supplierCredentials:offer'),
  answerOffer: (input) => ipcRenderer.invoke('pegolotti:supplierCredentials:answerOffer', input),
  onChange: (callback) => {
    const listener = (): void => callback()
    ipcRenderer.on('pegolotti:supplierCredentials:changed', listener)
    return () => ipcRenderer.removeListener('pegolotti:supplierCredentials:changed', listener)
  }
}
