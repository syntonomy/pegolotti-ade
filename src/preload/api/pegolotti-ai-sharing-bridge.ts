import { ipcRenderer } from 'electron'
import type { PegolottiAiSharingApi } from '../../shared/pegolotti-ai-sharing'

export const pegolottiAiSharingApi: PegolottiAiSharingApi = {
  aiSharing: {
    prepareReport: (input) => ipcRenderer.invoke('pegolotti:aiSharing:prepareReport', input),
    read: (scope) => ipcRenderer.invoke('pegolotti:aiSharing:read', scope),
    set: (decision) => ipcRenderer.invoke('pegolotti:aiSharing:set', decision)
  }
}
