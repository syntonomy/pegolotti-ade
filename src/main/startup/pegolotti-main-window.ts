import type { IpcMainInvokeEvent } from 'electron'
import { mainProcessState as state } from './main-process-state'

export function requirePegolottiActiveProfile(): string {
  const profileId = state.activeOrcaProfile?.profile.id
  if (!profileId) {
    throw new Error('Le profil local est en cours de démarrage.')
  }
  return profileId
}

export function requirePegolottiMainWindow(event: IpcMainInvokeEvent): void {
  if (
    state.mainWindow?.webContents !== event.sender ||
    event.senderFrame !== event.sender.mainFrame
  ) {
    throw new Error('Cette action doit provenir de la fenêtre principale.')
  }
}
