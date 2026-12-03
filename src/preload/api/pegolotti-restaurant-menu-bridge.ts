import { ipcRenderer } from 'electron'
import {
  pegolottiRestaurantMenuSavedEvent,
  type PegolottiRestaurantMenuApi
} from '../../shared/pegolotti-restaurant-menu'

export const pegolottiRestaurantMenuApi: PegolottiRestaurantMenuApi = {
  list: (profileId) => ipcRenderer.invoke('pegolotti:restaurantMenu:list', profileId),
  openSource: (input) => ipcRenderer.invoke('pegolotti:restaurantMenu:openSource', input),
  startImport: (input) => ipcRenderer.invoke('pegolotti:restaurantMenu:startImport', input),
  save: (input) => ipcRenderer.invoke('pegolotti:restaurantMenu:save', input),
  onSaved: (callback) => {
    const listener = (
      _event: Electron.IpcRendererEvent,
      receipt: { profileId: string; id: string }
    ) => callback(receipt)
    ipcRenderer.on(pegolottiRestaurantMenuSavedEvent, listener)
    return () => ipcRenderer.removeListener(pegolottiRestaurantMenuSavedEvent, listener)
  }
}
