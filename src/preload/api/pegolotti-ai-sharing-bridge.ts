import { ipcRenderer } from 'electron'
import type { PegolottiAiSharingApi } from '../../shared/pegolotti-ai-sharing'

export const pegolottiAiSharingApi: PegolottiAiSharingApi = {
  aiSharing: {
    prepareSetup: (profileId) => ipcRenderer.invoke('pegolotti:aiSharing:prepareSetup', profileId),
    completeSetup: (input) => ipcRenderer.invoke('pegolotti:aiSharing:completeSetup', input),
    prepareReport: (input) => ipcRenderer.invoke('pegolotti:aiSharing:prepareReport', input),
    read: (scope) => ipcRenderer.invoke('pegolotti:aiSharing:read', scope),
    set: (decision) => ipcRenderer.invoke('pegolotti:aiSharing:set', decision)
  }
}
