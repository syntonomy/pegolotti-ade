import { ipcMain, type IpcMainInvokeEvent } from 'electron'
import * as z from 'zod'
import {
  PEGOLOTTI_COMMERCIAL_RECORD_MODULE_IDS,
  type PegolottiCommercialModules,
  type PegolottiCommercialRecordModuleId
} from '../../shared/pegolotti-commercial-modules'
import type { PegolottiService } from '../pegolotti'
import { storageZonesInput, treasuryBudgetInput } from '../pegolotti/commercial-module-input'
import { restaurantInventoryInput } from '../pegolotti/restaurant-stock-input'
import { readTreasuryPreparationEvidence } from '../pegolotti/treasury-preparation-evidence'
import { requirePegolottiCommercialAccess } from './pegolotti-commercial-extension-access'

function projectModule(
  { status, capturedAt, stock, treasury, physicalStock }: PegolottiCommercialModules,
  module: PegolottiCommercialRecordModuleId
): PegolottiCommercialModules {
  return {
    status,
    capturedAt,
    stock: module === 'stocks' ? stock : null,
    treasury: module === 'treasury' ? treasury : null,
    physicalStock: module === 'stocks' ? physicalStock : null
  }
}

export function registerPegolottiCommercialModulesIpc(
  get: (event: IpcMainInvokeEvent) => PegolottiService,
  allowEdit: (service: PegolottiService) => void
): void {
  const forModule = async (
    event: IpcMainInvokeEvent,
    module: PegolottiCommercialRecordModuleId,
    profileId: string
  ) => {
    const service = get(event)
    const assertAccess = await requirePegolottiCommercialAccess(module, profileId)
    const assertActive = () => {
      assertAccess()
      if (get(event) !== service) {
        throw new Error('Le profil a changé. Réouvre ce module.')
      }
    }
    const assertWritable = () => {
      assertActive()
      allowEdit(service)
    }
    assertActive()
    return { service, modules: service.commercialModules, assertActive, assertWritable }
  }
  ipcMain.handle(
    'pegolotti:commercialModules:read',
    async (event, profileId: unknown, input: unknown) => {
      const module = z.enum(PEGOLOTTI_COMMERCIAL_RECORD_MODULE_IDS).parse(input)
      const profile = z.string().parse(profileId)
      const { service, modules, assertActive } = await forModule(event, module, profile)
      const result =
        module === 'stocks'
          ? projectModule(await modules.read(), 'stocks')
          : await modules.readTreasury(profile)
      assertActive()
      return module === 'treasury'
        ? {
            ...result,
            treasuryPreparation: await readTreasuryPreparationEvidence(
              service,
              profile,
              assertActive
            )
          }
        : result
    }
  )
  ipcMain.handle(
    'pegolotti:commercialModules:saveStorageZones',
    async (event, profileId: unknown, input: unknown) => {
      const { modules, assertActive, assertWritable } = await forModule(
        event,
        'stocks',
        z.string().parse(profileId)
      )
      const result = await modules.saveStorageZones(storageZonesInput.parse(input), assertWritable)
      assertActive()
      return projectModule(result, 'stocks')
    }
  )
  ipcMain.handle(
    'pegolotti:commercialModules:saveTreasury',
    async (event, profileId: unknown, input: unknown) => {
      const profile = z.string().parse(profileId)
      const { service, modules, assertActive, assertWritable } = await forModule(
        event,
        'treasury',
        profile
      )
      const { expectedView, ...values } = treasuryBudgetInput.parse(input)
      const result = await modules.saveTreasury(values, assertWritable, {
        profileId: profile,
        expectedView
      })
      assertActive()
      return {
        ...result,
        treasuryPreparation: await readTreasuryPreparationEvidence(service, profile, assertActive)
      }
    }
  )
  ipcMain.handle(
    'pegolotti:commercialModules:readInventory',
    async (event, profileId, productId, before) => {
      const { modules, assertActive } = await forModule(
        event,
        'stocks',
        z.string().parse(profileId)
      )
      assertActive()
      return modules.readInventory(
        z.string().min(1).max(240).parse(productId),
        z.int().positive().optional().parse(before)
      )
    }
  )
  ipcMain.handle('pegolotti:commercialModules:recordInventory', async (event, profileId, input) => {
    const { modules, assertWritable } = await forModule(
      event,
      'stocks',
      z.string().parse(profileId)
    )
    return modules.recordInventory(restaurantInventoryInput.parse(input), assertWritable)
  })
}
