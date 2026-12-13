import type { PegolottiLiveSupplierId } from './pegolotti'
import type { PegolottiCatalogueState, PegolottiPromotionDailyCheck } from './pegolotti-catalogue'

export type PegolottiSupplierWorkKind =
  | 'collection'
  | 'catalogue'
  | 'promotions'
  | 'invoices'
  | 'orders'
  | 'metro-backfill'

export type PegolottiSupplierPortalBusy = {
  kind: PegolottiSupplierWorkKind | 'cart' | 'connection'
  progress?: { count: number; total: number | null; unit?: 'variants' | 'products' }
}

export type PegolottiSupplierWork = Readonly<{
  key: string
  supplierId: PegolottiLiveSupplierId
  supplierName: string
  kind: PegolottiSupplierWorkKind
  phase: 'queued' | 'starting' | 'running' | 'waiting' | 'paused' | 'complete' | 'unavailable'
  observedAt?: number
  scheduledFor?: number
  automation?: { id: string; runId: string }
  promotionCheck?: PegolottiPromotionDailyCheck
  progress?: { count: number; total: number | null; unit: 'reference' | 'pdf' }
  nextRunAt?: string
}>

const workPhaseLabels: Record<PegolottiSupplierWork['phase'], string> = {
  queued: 'En attente',
  starting: 'Démarrage',
  running: 'En cours',
  waiting: 'Attend le prochain passage',
  paused: 'En pause',
  complete: 'Terminé',
  unavailable: 'Indisponible'
}

const workKindLabels: Record<PegolottiSupplierWorkKind, string> = {
  collection: 'Relevé fournisseur',
  catalogue: 'Collecte du catalogue',
  promotions: 'Relevé des promotions',
  invoices: 'Relevé des factures',
  orders: 'Relevé des commandes',
  'metro-backfill': 'Rattrapage des factures'
}

export const supplierWorkKindLabel = (kind: PegolottiSupplierWorkKind): string =>
  workKindLabels[kind]

export const supplierWorkPhase = ({ phase }: Pick<PegolottiSupplierWork, 'phase'>): string =>
  workPhaseLabels[phase]

export type PegolottiSupplierWorkDetail = Readonly<{
  supplierId: PegolottiLiveSupplierId
  work: readonly PegolottiSupplierWork[]
  catalogue: Pick<
    PegolottiCatalogueState,
    | 'status'
    | 'runId'
    | 'updatedAt'
    | 'count'
    | 'batches'
    | 'inspectedCount'
    | 'expectedCount'
    | 'progressUnit'
    | 'importedCount'
    | 'categoryCount'
    | 'missingCount'
    | 'partialReason'
    | 'failureReason'
    | 'retryAt'
    | 'error'
  >
  promotionCheck: PegolottiPromotionDailyCheck | null
  schedules: readonly Readonly<{
    automationId: string
    kind: 'collection' | 'promotions'
    enabled: boolean
    nextRunAt: number | null
  }>[]
}>

export type PegolottiSupplierWorkDetailUpdate = Readonly<{
  profileId: string
  activity: PegolottiSupplierWorkDetail | null
}>

export type PegolottiSupplierCollectionActivityUpdate = Readonly<{
  profileId: string
  activity: readonly PegolottiSupplierWork[] | null
}>
