import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  pegolottiBasketPreferencesUpdateSchema,
  type PegolottiBasketPreferenceChange,
  type PegolottiBasketPreferences,
  type PegolottiBasketPreferencesView
} from '../../shared/pegolotti-basket-preferences'
import type { PegolottiService } from '../pegolotti'
import { pegolottiBasketCalculation } from '../pegolotti/basket-calculation'
import { mainProcessState as state } from './main-process-state'

function preferencesView(
  service: PegolottiService,
  preferences: PegolottiBasketPreferences
): PegolottiBasketPreferencesView {
  const categoryMinimums: PegolottiBasketPreferencesView['categoryMinimums'] = {}
  for (const supplierId of service.liveSupplierIds()) {
    const categories = (service.commerce.portalOrderTerms(supplierId)?.requirements ?? []).flatMap(
      ({ scope }) => (scope.kind === 'category' && scope.category ? [scope.category] : [])
    )
    if (categories.length) {
      categoryMinimums[supplierId] = [...new Set(categories)]
    }
  }
  return { ...preferences, categoryMinimums }
}

export function registerPegolottiBasketPreferencesIpc(
  get: (event: IpcMainInvokeEvent) => PegolottiService
): void {
  ipcMain.handle('pegolotti:basketPreferences', async (event) => {
    const service = get(event)
    return preferencesView(service, await service.basketDraft.readPreferences())
  })
  ipcMain.handle('pegolotti:saveBasketPreferences', async (event, input: unknown) => {
    const request = pegolottiBasketPreferencesUpdateSchema.parse(input)
    const { profileId } = request
    const update: PegolottiBasketPreferenceChange =
      'offerPrices' in request
        ? { offerPrices: request.offerPrices }
        : { supplierId: request.supplierId, minimumScope: request.minimumScope }
    const service = get(event)
    const calculation = pegolottiBasketCalculation(service)
    if (state.activeOrcaProfile?.profile.id !== profileId) {
      throw new Error('Le profil a changé. Rouvrez la préparation de commande.')
    }
    if (calculation.isApplying()) {
      throw new Error('Vos paniers sont en cours de remplissage. Réessayez ensuite.')
    }
    calculation.invalidateCalculation()
    const saved = await service.basketDraft.savePreferences(update)
    if (get(event) !== service) {
      throw new Error('Le profil a changé pendant l’enregistrement.')
    }
    return preferencesView(service, saved)
  })
}
