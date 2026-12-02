import type { PegolottiLiveSupplierId } from './pegolotti'
import type {
  PegolottiCommercialRecord,
  PegolottiTreasurySettings
} from './pegolotti-commercial-modules'

export type PegolottiTreasuryBudget = PegolottiCommercialRecord<PegolottiTreasurySettings> & {
  origin: 'declared' | 'gpt-archive'
  currency: 'EUR'
}

export type PegolottiTreasuryBudgetReading =
  | { status: 'recorded'; budget: PegolottiTreasuryBudget }
  | { status: 'unconfigured' | 'unavailable' }

export type PegolottiCashFlowHt = {
  supplierId: PegolottiLiveSupplierId
  kind: 'payment' | 'deferred_credit' | 'incremental_rebate'
  date: string | null
  amountEur: number
  certain: boolean
  includedInEconomic: boolean
}

export type PegolottiBasketTreasuryProjection =
  | { status: 'not-applied' }
  | { status: 'available-unknown'; budget: PegolottiTreasuryBudget }
  | { status: 'not-calculated'; budget: PegolottiTreasuryBudget | null }
  | {
      status: 'checked'
      budget: PegolottiTreasuryBudget
      directCashTtcEur: number
      remainingTtcEur: number
      cashFlowsHt: PegolottiCashFlowHt[] | null
    }

export type PegolottiTreasuryProjectionView =
  | { status: 'unavailable' }
  | {
      status: 'current' | 'historical'
      calculatedAt: string
      projection: PegolottiBasketTreasuryProjection
    }
