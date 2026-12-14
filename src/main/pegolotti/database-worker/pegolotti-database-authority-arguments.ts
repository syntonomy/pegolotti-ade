import type { PegolottiDatabaseTarget } from './pegolotti-database-operations'

export const PEGOLOTTI_DATABASE_AUTHORITY_ARGUMENTS: Partial<
  Record<PegolottiDatabaseTarget, Record<string, readonly number[]>>
> = {
  restaurantMenu: { save: [1], saveImport: [1], beginAgentImport: [2], completeAgentImport: [2] },
  commercialModules: { recordInventory: [1], saveTreasury: [1], saveStorageZones: [1] },
  recipeEdits: { stageImport: [1], create: [1], save: [3] },
  recipeNeedBindings: { bind: [4] }
}
