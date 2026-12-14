import * as z from 'zod'
import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import {
  pegolottiBasketPreferencesUpdateSchema,
  type PegolottiBasketPreferenceChange,
  type PegolottiBasketPreferences,
  type PegolottiBasketPreferencesView
} from '../../shared/pegolotti-basket-preferences'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import { groupEquivalentSupplierOrderRequirements } from '../../shared/pegolotti-supplier-order-requirements'
import type { PegolottiService } from '../pegolotti'
import { hasDeliveryAndPickupPrices } from '../pegolotti/basket-price-fulfillment'
import { pegolottiBasketCalculation } from '../pegolotti/basket-calculation'
import { calendarDay } from '../pegolotti/local-calendar-day'
import type { PegolottiBasketHabitualNeeds } from '../../shared/pegolotti-basket-habitual-needs'
import { mainProcessState as state } from './main-process-state'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'

// A sample is enough: a supplier lists both prices on its whole catalogue or on none of it.
async function showsDualPrices(service: PegolottiService, supplierId: PegolottiLiveSupplierId) {
  const page = await service.commerce.list(supplierId, '', 0, 20).catch(() => null)
  return Boolean(page?.products.some((product) => hasDeliveryAndPickupPrices(product)))
}

async function preferencesView(
  service: PegolottiService,
  preferences: PegolottiBasketPreferences
): Promise<PegolottiBasketPreferencesView> {
  const categoryMinimums: PegolottiBasketPreferencesView['categoryMinimums'] = {}
  for (const supplierId of service.liveSupplierIds()) {
    // A category minimum equal to a whole-order one offers the owner no real choice.
    const categories = groupEquivalentSupplierOrderRequirements(
      service.commerce.portalOrderTerms(supplierId)?.requirements ?? []
    ).flatMap((group) =>
      group[0].scope.kind === 'cart'
        ? []
        : group.flatMap(({ scope }) =>
            scope.kind === 'category' && scope.category ? [scope.category] : []
          )
    )
    if (categories.length) {
      categoryMinimums[supplierId] = [...new Set(categories)]
    }
  }
  const suppliers = service.liveSupplierIds()
  const dual = await Promise.all(suppliers.map((id) => showsDualPrices(service, id)))
  const dualPriceSuppliers = suppliers.filter((_, index) => dual[index])
  return { ...preferences, categoryMinimums, dualPriceSuppliers }
}

export function registerPegolottiBasketPreferencesIpc(
  get: (event: IpcMainInvokeEvent) => PegolottiService
): void {
  ipcMain.handle('pegolotti:basketPreferences', async (event) => {
    const service = get(event)
    return preferencesView(service, await service.basketDraft.readPreferences())
  })
  ipcMain.handle(
    'pegolotti:basketHabitualNeeds',
    async (event, profileId: unknown): Promise<PegolottiBasketHabitualNeeds> => {
      const service = get(event)
      const assertAccess = await requirePegolottiCommercialAccess(
        'preparation',
        z.string().min(1).max(128).parse(profileId)
      )
      if (!(await service.basketDraft.readPreferences()).habitualNeeds) {
        return { enabled: false }
      }
      const needs = await service.restaurantStore.habitualNeeds(calendarDay(new Date()))
      assertAccess()
      if (get(event) !== service) {
        throw new Error('Le profil a changé pendant la lecture des besoins habituels.')
      }
      return { enabled: true, needs }
    }
  )
  ipcMain.handle('pegolotti:saveBasketPreferences', async (event, input: unknown) => {
    const request = pegolottiBasketPreferencesUpdateSchema.parse(input)
    const { profileId } = request
    const update: PegolottiBasketPreferenceChange =
      'offerPrices' in request
        ? { offerPrices: request.offerPrices }
        : 'habitualNeeds' in request
          ? { habitualNeeds: request.habitualNeeds }
          : 'fulfillment' in request
            ? { supplierId: request.supplierId, fulfillment: request.fulfillment }
            : { supplierId: request.supplierId, minimumScope: request.minimumScope }
    const service = get(event)
    const calculation = pegolottiBasketCalculation(service)
    if (state.activeOrcaProfile?.profile.id !== profileId) {
      throw new Error('Le profil a changé. Rouvrez la préparation de commande.')
    }
    // Proposing usual needs only shapes the editable list; it never changes a calculated plan.
    if (!('habitualNeeds' in update)) {
      if (calculation.isApplying()) {
        throw new Error('Vos paniers sont en cours de remplissage. Réessayez ensuite.')
      }
      calculation.invalidateCalculation()
    }
    const saved = await service.basketDraft.savePreferences(update)
    if (get(event) !== service) {
      throw new Error('Le profil a changé pendant l’enregistrement.')
    }
    return preferencesView(service, saved)
  })
}
