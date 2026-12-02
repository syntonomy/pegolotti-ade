import { pegolottiRestaurantMenuSavedEvent } from '../../shared/pegolotti-restaurant-menu'
import { mainProcessState as state } from './main-process-state'

export function publishPegolottiRestaurantMenuSaved(profileId: string, id: string): void {
  const window = state.mainWindow
  if (!window || window.isDestroyed() || state.activeOrcaProfile?.profile.id !== profileId) {
    return
  }
  try {
    window.webContents.send(pegolottiRestaurantMenuSavedEvent, { profileId, id })
  } catch (error) {
    if (!window.isDestroyed() && !window.webContents.isDestroyed()) {
      console.warn('[pegolotti] Carte importée, notification indisponible.', error)
    }
  }
}
