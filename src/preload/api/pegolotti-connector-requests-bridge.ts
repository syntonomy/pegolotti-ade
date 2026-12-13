import { ipcRenderer } from 'electron'
import type { PegolottiConnectorRequestsApi } from '../../shared/pegolotti-connector-requests'

export const pegolottiConnectorRequestsApi: PegolottiConnectorRequestsApi = {
  requestConnectorReview: (input) => ipcRenderer.invoke('pegolotti:requestConnectorReview', input),
  connectorRequests: () => ipcRenderer.invoke('pegolotti:connectorRequests'),
  cancelConnectorRequest: (target) =>
    ipcRenderer.invoke('pegolotti:cancelConnectorRequest', target),
  retryConnectorRequest: (target) => ipcRenderer.invoke('pegolotti:retryConnectorRequest', target),
  confirmConnectorCartChecked: (target) =>
    ipcRenderer.invoke('pegolotti:confirmConnectorCartChecked', target)
}
