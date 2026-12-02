import type { GptDispatchStockUnit, GptDispatchUnit } from './snapshot'

export type GptDispatchLine = {
  needId: string
  productId: string
  offerId: string
  supplierId: string
  packs: number
  quantity: number
  unitsPerPack: number
  pricePerPack: number
  unit: GptDispatchUnit
  deliveryDay: number
  gross_eur: number
  fulfillment: 'delivery' | 'pickup'
  name: string
  offerName: string
  packText: string
}

export type GptDispatchIssue = {
  kind: 'blocked' | 'unknown'
  code: string
  message: string
  needId?: string
  offerId?: string
  supplierId?: string
  zoneId?: string
}

type GptCommercialTotals = {
  cash_eur: number
  deferred_credit_eur: number
  incremental_rebate_eur: number
  economic_eur: number
}

type GptCommercialBreakdown = {
  gross_eur: number
  discount_eur: number
  shipping_eur: number
}

type Rational = { numerator: string; denominator: string }

type GptRuleTrace = {
  supplier?: string
  kind: string
  rule?: string
  message: string
  citationIds?: string[]
  amountEur?: number
  exactAmount?: Rational
  includedInEconomic?: boolean
}

type GptDispatchQuote = {
  supplierId: string | null
  mode: 'delivery' | 'pickup' | 'mixed' | null
  totals: GptCommercialTotals | null
  exactTotals: Record<keyof GptCommercialTotals, Rational> | null
  trace: GptRuleTrace[] | null
}

type GptStockUsage = { zoneId: string; unit: GptDispatchStockUnit; quantity: number }
type GptControlStatus = 'passed' | 'blocked' | 'incomplete' | 'not_applied'

export type GptDispatchCandidate = {
  id: string
  lines: GptDispatchLine[]
  totals: {
    supplierCashEur: number | null
    directCashEur: number | null
    economicEur: number | null
    timeValueEur: number | null
    decisionCostEur: number | null
  }
  nativeQuotes: GptDispatchQuote[]
  cashFlows?: unknown
  stockUsage: GptStockUsage[] | null
  stockAssignments: {
    offerId: string
    productId: string
    zoneId: string
    packs: number
    unit: GptDispatchStockUnit
    perPack: number | null
    quantity: number | null
  }[]
  controls: {
    status: 'feasible' | 'infeasible' | 'incomplete'
    checks: unknown[]
    stock: { status: GptControlStatus }
    treasury: { status: GptControlStatus }
    quantity: { status: GptControlStatus }
  }
  coverage: { complete: boolean; covered: number; total: number }
  status: 'admissible' | 'rejected' | 'incomplete'
  metrics: {
    certainRfaEur: number
    incrementalRfaEur: number
    rfaBySupplier: {
      supplierId: string
      currentIncrementHt: number
      includedInEconomicHt: number
      flow?: { includedInEconomic: boolean } | null
    }[]
  }
  issues: GptDispatchIssue[]
}

export type GptDispatchResult = {
  id: string
  kind: 'opportunity_v25'
  status: 'valid' | 'review'
  selected: GptDispatchCandidate | null
  candidates: GptDispatchCandidate[]
  summary: { stockApplied: boolean; treasuryApplied: boolean }
  solver: {
    method: string
    visited: number
    searchComplete: boolean
    provenOptimal: boolean
    allowSupplierSplits: boolean
    missingEligibleNeeds: string[]
    excludedOffers: { needId: string; offerId: string; reason: string }[]
  }
}

export type GptCommercialQuoteResult = {
  totals: { [Key in keyof (GptCommercialTotals & GptCommercialBreakdown)]: number | null }
  commercialComplete: boolean
  constraintFailures: string[]
  unresolved: string[]
  traces: GptRuleTrace[]
}
