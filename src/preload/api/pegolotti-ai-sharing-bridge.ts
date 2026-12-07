import { ipcRenderer } from 'electron'
import type { PegolottiAiSharingApi } from '../../shared/pegolotti-ai-sharing'

export const pegolottiAiSharingApi: PegolottiAiSharingApi = {
  aiSharing: {
    prepareSetup: (profileId) => ipcRenderer.invoke('pegolotti:aiSharing:prepareSetup', profileId),
    completeSetup: (input) => ipcRenderer.invoke('pegolotti:aiSharing:completeSetup', input),
    readSystemAccessReview: (profileId) =>
      ipcRenderer.invoke('pegolotti:aiSharing:readSystemAccessReview', profileId),
    recordSystemAccessReview: (input) =>
      ipcRenderer.invoke('pegolotti:aiSharing:recordSystemAccessReview', input),
    prepareReport: (input) => ipcRenderer.invoke('pegolotti:aiSharing:prepareReport', input),
    read: (scope) => ipcRenderer.invoke('pegolotti:aiSharing:read', scope),
    set: (decision) => ipcRenderer.invoke('pegolotti:aiSharing:set', decision)
  }
}
