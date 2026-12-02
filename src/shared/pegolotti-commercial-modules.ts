export type PegolottiStorageZone = {
  id: string
  name: string
  capacity: number | null
  occupied: number | null
  storageRegime: 'ambient' | 'chilled' | 'frozen' | null
  unit: 'm3' | 'pallet' | 'kg'
}

export type PegolottiStockSettings = {
  zones: PegolottiStorageZone[]
  offerFootprints: Record<string, unknown>[]
  productStorage: Record<string, unknown>[]
}

export type PegolottiTreasurySettings = {
  availableAmount: number | null
  reserveAmount: number
  taxBasis: 'TTC'
}

export type PegolottiCommercialRecord<T> = {
  revision: number
  updatedAt: string | null
  settings: T
}

export type PegolottiPhysicalStock = {
  productId: string
  name: string
  unit: string
  revision: number
  observedAt: string | null
  quantity: number | null
  status: 'known' | 'no_inventory' | 'invalid_balance'
  identityStatus?: 'linked' | 'unlinked'
  origin?: 'local-observation' | 'gpt-archive'
}

type CommercialModulesState = {
  status: 'ready' | 'unlinked' | 'unavailable'
  capturedAt: string | null
  stock: PegolottiCommercialRecord<PegolottiStockSettings> | null
  treasury: PegolottiCommercialRecord<PegolottiTreasurySettings> | null
}

export type PegolottiCommercialSettings = CommercialModulesState & {
  binding: string | null
  treasuryOrigin?: 'declared'
}

export type PegolottiCommercialModules = CommercialModulesState & {
  physicalStock: PegolottiPhysicalStock[] | null
  treasuryBudget?: PegolottiTreasuryBudgetView
  treasuryPreparation?:
    | { kind: 'receipt'; target: PegolottiBasketReceiptTarget }
    | { kind: 'saved-quote'; asOf: string | null; projection: PegolottiBasketTreasuryProjection }
}

type CommercialSave = { expectedRevision: number; commandId: string }

export type PegolottiSaveStorageZones = CommercialSave & { zones: PegolottiStorageZone[] }
export type PegolottiSaveTreasury = CommercialSave & Omit<PegolottiTreasurySettings, 'taxBasis'>
export type PegolottiSaveTreasuryRequest = PegolottiSaveTreasury & { expectedView: string }

export type PegolottiStockEventKind =
  | 'inventory'
  | 'receipt'
  | 'consumption'
  | 'loss'
  | 'correction'

export type PegolottiInventoryObservation = {
  commandId: string
  revision: number
  quantity: number
  occurredAt: string
  recordedAt: string
  kind: PegolottiStockEventKind
  correctsEventId: string | null
  attestation: string
}

export type PegolottiInventoryView = {
  productId: string
  name: string
  unit: PegolottiStoreUnit
  identity: string
  revision: number
  observation: PegolottiInventoryObservation | null
  balance: Pick<PegolottiPhysicalStock, 'status' | 'quantity'> & {
    consumed: number | null
    lost: number | null
  }
  events: PegolottiInventoryObservation[]
  nextBefore: number | null
}

export type PegolottiRecordInventory = CommercialSave & {
  productId: string
  identity: string
  unit: PegolottiStoreUnit | 'g' | 'ml'
  kind?: PegolottiStockEventKind
  correctsEventId?: string | null
  quantity: number
  occurredAt: string
  confirmedByUser: true
  attestation: string
}

export const PEGOLOTTI_COMMERCIAL_RECORD_MODULE_IDS = ['stocks', 'treasury'] as const
export type PegolottiCommercialRecordModuleId =
  (typeof PEGOLOTTI_COMMERCIAL_RECORD_MODULE_IDS)[number]

export type PegolottiCommercialModulesApi = {
  read(
    profileId: string,
    module: PegolottiCommercialRecordModuleId
  ): Promise<PegolottiCommercialModules>
  saveStorageZones(
    profileId: string,
    input: PegolottiSaveStorageZones
  ): Promise<PegolottiCommercialModules>
  saveTreasury(
    profileId: string,
    input: PegolottiSaveTreasuryRequest
  ): Promise<PegolottiCommercialModules>
  readInventory(
    profileId: string,
    productId: string,
    before?: number
  ): Promise<PegolottiInventoryView>
  recordInventory(
    profileId: string,
    input: PegolottiRecordInventory
  ): Promise<PegolottiInventoryObservation>
}
import type { PegolottiBasketReceiptTarget } from './pegolotti-basket-receipt'
import type { PegolottiStoreUnit } from './pegolotti-restaurant-store'
import type { PegolottiTreasuryBudgetView } from './pegolotti-treasury-budget'
import type { PegolottiBasketTreasuryProjection } from './pegolotti-treasury-projection'
