import { app, ipcMain, type IpcMainInvokeEvent } from 'electron'
import { z } from 'zod'
import { PEGOLOTTI_COMMERCIAL_EXTENSION_IDS } from '../../shared/pegolotti-commercial-extensions'
import {
  installPegolottiCommercialExtension,
  readPegolottiCommercialExtensions
} from '../pegolotti/commercial-extensions'
import { bundledPluginRootForApp } from '../plugins/bootstrap/plugin-bundled-bootstrap'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiActiveProfile, requirePegolottiMainWindow } from './pegolotti-main-window'

function currentExtensionContext(event: IpcMainInvokeEvent) {
  requirePegolottiMainWindow(event)
  const profileId = requirePegolottiActiveProfile()
  const plugins = state.pluginService
  const store = state.store
  if (!plugins || !store) {
    throw new Error('Le gestionnaire d’extensions est indisponible.')
  }
  const isCurrent = () =>
    state.activeOrcaProfile?.profile.id === profileId &&
    state.pluginService === plugins &&
    state.store === store
  const assertProfile = () => {
    requirePegolottiMainWindow(event)
    if (!isCurrent()) {
      throw new Error('Le profil Pegolotti a changé.')
    }
  }
  return { plugins, assertProfile, launchRoot: bundledPluginRootForApp(app) }
}

export function registerPegolottiCommercialExtensionsIpc(): void {
  ipcMain.handle('pegolotti:commercialExtensions', async (event) => {
    const { plugins, launchRoot, assertProfile } = currentExtensionContext(event)
    const extensions = await readPegolottiCommercialExtensions(plugins, launchRoot)
    assertProfile()
    return extensions
  })
  ipcMain.handle('pegolotti:installCommercialExtension', (event, input: unknown) => {
    const id = z.enum(PEGOLOTTI_COMMERCIAL_EXTENSION_IDS).parse(input)
    const { plugins, launchRoot, assertProfile } = currentExtensionContext(event)
    return installPegolottiCommercialExtension(plugins, launchRoot, id, assertProfile)
  })
}
