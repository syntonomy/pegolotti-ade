import { ipcMain } from 'electron'
import { getActiveSupplierBrowserBridge } from './pegolotti-browser-extension-service'
import { requirePegolottiMainWindow } from './pegolotti-main-window'

export function registerPegolottiBrowserExtensionIpc(): void {
  ipcMain.handle('pegolotti:browserExtension:status', async (event) => {
    requirePegolottiMainWindow(event)
    return (await getActiveSupplierBrowserBridge()).status()
  })
  ipcMain.handle('pegolotti:browserExtension:createPairing', async (event) => {
    requirePegolottiMainWindow(event)
    return (await getActiveSupplierBrowserBridge()).createPairing()
  })
  ipcMain.handle('pegolotti:browserExtension:setMode', async (event, mode: unknown) => {
    requirePegolottiMainWindow(event)
    if (mode !== 'pegolotti' && mode !== 'extension') {
      throw new Error('Choix du navigateur invalide.')
    }
    return (await getActiveSupplierBrowserBridge()).setMode(mode)
  })
  ipcMain.handle('pegolotti:browserExtension:revoke', async (event) => {
    requirePegolottiMainWindow(event)
    return (await getActiveSupplierBrowserBridge()).revoke()
  })
}
