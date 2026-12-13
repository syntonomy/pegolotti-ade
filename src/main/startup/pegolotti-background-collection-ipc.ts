import { ipcMain, shell } from 'electron'
import { readOpenAtLogin, writeOpenAtLogin } from '../pegolotti/open-at-login'
import { requirePegolottiMainWindow } from './pegolotti-main-window'

const MAC_LOGIN_ITEMS_SETTINGS = 'x-apple.systempreferences:com.apple.LoginItems-Settings.extension'

export function registerPegolottiBackgroundCollectionIpc(): void {
  ipcMain.handle('pegolotti:openAtLogin', (event) => {
    requirePegolottiMainWindow(event)
    return readOpenAtLogin()
  })
  ipcMain.handle('pegolotti:setOpenAtLogin', (event, enabled: unknown) => {
    requirePegolottiMainWindow(event)
    if (typeof enabled !== 'boolean') {
      throw new Error('Choix d’ouverture à la connexion invalide.')
    }
    return writeOpenAtLogin(enabled)
  })
  ipcMain.handle('pegolotti:openLoginItemsSettings', async (event) => {
    requirePegolottiMainWindow(event)
    if (process.platform === 'darwin') {
      await shell.openExternal(MAC_LOGIN_ITEMS_SETTINGS)
    }
  })
}
