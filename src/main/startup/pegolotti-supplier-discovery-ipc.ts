import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  PEGOLOTTI_SUPPLIER_DISCOVERY_CHANNEL,
  pegolottiDiscoveryDecisionSchema,
  pegolottiDiscoveryOfferTargetSchema,
  pegolottiDiscoveryPreferenceSchema,
  pegolottiDiscoveryProfileSchema,
  pegolottiDiscoveryTargetSchema
} from '../../shared/pegolotti-supplier-discovery'
import type { PegolottiService } from '../pegolotti'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'
import {
  launchPegolottiDiscoverySearch,
  savePegolottiDiscoveryPreference
} from './pegolotti-discovery-watch'
import { requirePegolottiMainWindow } from './pegolotti-main-window'

export function publishPegolottiDiscoveryChange(profileId: string): void {
  const contents = state.mainWindow?.webContents
  if (state.activeOrcaProfile?.profile.id === profileId && contents && !contents.isDestroyed()) {
    contents.send(PEGOLOTTI_SUPPLIER_DISCOVERY_CHANNEL, profileId)
  }
}

export function registerPegolottiSupplierDiscoveryIpc(
  fromMainWindow: (event: IpcMainInvokeEvent, start?: boolean) => PegolottiService
): void {
  async function scope(event: IpcMainInvokeEvent, profileId: string) {
    requirePegolottiMainWindow(event)
    const assertAccess = await requirePegolottiCommercialAccess('supplier-discovery', profileId)
    const assertCurrent = () => {
      requirePegolottiMainWindow(event)
      assertAccess()
    }
    assertCurrent()
    return { service: fromMainWindow(event, false), assertCurrent }
  }

  ipcMain.handle('pegolotti:supplierDiscovery:inbox', async (event, input: unknown) => {
    const { service } = await scope(event, pegolottiDiscoveryProfileSchema.parse(input))
    return service.supplierDiscovery.inbox()
  })
  ipcMain.handle('pegolotti:supplierDiscovery:product', async (event, input: unknown) => {
    const { profileId, productId } = pegolottiDiscoveryTargetSchema.parse(input)
    const { service } = await scope(event, profileId)
    return service.supplierDiscovery.product(productId)
  })
  ipcMain.handle('pegolotti:supplierDiscovery:offers', async (event, input: unknown) => {
    const { profileId, productId } = pegolottiDiscoveryTargetSchema.parse(input)
    const { service } = await scope(event, profileId)
    return service.supplierDiscovery.offers(productId)
  })
  ipcMain.handle('pegolotti:supplierDiscovery:markRead', async (event, input: unknown) => {
    const { profileId, productId, offerId } = pegolottiDiscoveryOfferTargetSchema.parse(input)
    const { service } = await scope(event, profileId)
    return service.supplierDiscovery.markRead(productId, offerId)
  })
  ipcMain.handle('pegolotti:supplierDiscovery:decide', async (event, input: unknown) => {
    const { profileId, productId, offerId, decision } =
      pegolottiDiscoveryDecisionSchema.parse(input)
    const { service } = await scope(event, profileId)
    return service.supplierDiscovery.decide(productId, offerId, decision)
  })
  ipcMain.handle('pegolotti:supplierDiscovery:savePreference', async (event, input: unknown) => {
    const preference = pegolottiDiscoveryPreferenceSchema.parse(input)
    const { service, assertCurrent } = await scope(event, preference.profileId)
    return savePegolottiDiscoveryPreference(preference, service, assertCurrent)
  })
  ipcMain.handle('pegolotti:supplierDiscovery:search', async (event, input: unknown) => {
    const { profileId, productId } = pegolottiDiscoveryTargetSchema.parse(input)
    const { service, assertCurrent } = await scope(event, profileId)
    return launchPegolottiDiscoverySearch(profileId, productId, service, assertCurrent)
  })
}
