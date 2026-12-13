export type GptDispatchUnit = 'piece' | 'g' | 'kg' | 'ml' | 'l' | 'm' | 'sale_unit'
export type GptDispatchStockUnit = 'm3' | 'pallet' | 'kg'
export type GptDispatchStorageRegime = 'ambient' | 'chilled' | 'frozen'

export type GptDispatchOffer = {
  id: string
  supplierId: string
  productKey: string
  name: string
  sku?: string
  supplierReference?: string
  supplierProductId?: string
  description?: string
  packText?: string
  formatKey?: string
  packQuantity: number | null
  packUnit: GptDispatchUnit
  price: number | null
  priceBasis: 'pack' | 'piece' | 'kg' | 'l' | 'm'
  currency?: 'EUR'
  taxBasis: 'HT' | 'TTC' | 'unknown'
  vatRate?: number | null
  priceKind: 'current' | 'historical' | 'unknown'
  availability: 'available' | 'unavailable' | 'unknown' | 'not_sold'
  stock: number | null
  stockKey?: string
  availableDay: number | null
  deliveryDays: number | null
  deliveryGroup?: string
  validUntilDay: number | null
  sourceText?: string
  sourceDate?: string
  version?: number
  conditionsText?: string
}

export type GptDispatchNeed = {
  id: string
  productKey: string
  name: string
  demand: number
  unit: GptDispatchUnit
  deadline: number
  substitution?: 'allowed' | 'forbidden' | 'approval'
  formatPolicy?: 'flexible' | 'required'
  requiredFormat?: string
  family?: string
  requirementsText?: string
  maxSurplus?: number
  allowPartial?: boolean
  preferredSupplier?: string
  requiredSupplier?: string
  lockedOffer?: string
  excludedOffers?: string[]
}

export type GptDispatchCompatibility = {
  needId: string
  offerId: string
  kind: 'exact' | 'alternative'
  decision: 'accepted' | 'pending' | 'rejected'
  note?: string
}

export type GptDispatchScenario = {
  format: 'offers-v4'
  asOf: string
  title?: string
  items: GptDispatchNeed[]
  suppliers: { id: string; name: string; agreementText: string }[]
  offers: GptDispatchOffer[]
  compatibilities: GptDispatchCompatibility[]
  rules?: { maxSuppliers?: number; maxSuppliersPerItem?: number }
}

export type GptDispatchCommercialSelector = {
  allTags: string[]
  anyTags: string[]
  excludeTags: string[]
  offerIds: string[]
}

export type GptDispatchCommercialTiming = {
  anchor: 'order' | 'delivery' | 'payment' | 'period_end'
  days: number
  certain: boolean
}

export type GptDispatchCommercialRule = {
  id: string
  kind:
    | 'discount'
    | 'fee'
    | 'minimum'
    | 'deferred_credit'
    | 'line_multiple'
    | 'line_minimum'
    | 'max_references'
  scope: 'offer_delivery' | 'delivery' | 'supplier'
  selector: GptDispatchCommercialSelector
  when: {
    anyOf: {
      allOf: {
        metric: 'gross_eur' | 'net_eur' | 'packs' | 'references' | 'payment_days' | 'delivery_day'
        op: 'gte' | 'gt' | 'lte' | 'lt' | 'eq'
        value: number
        selector: GptDispatchCommercialSelector
      }[]
    }[]
  }
  basis: 'gross' | 'net'
  rate: number
  amount: number
  quantity: number
  priority: number
  stacking: 'successive' | 'exclusive'
  exclusiveGroup: string
  timing: GptDispatchCommercialTiming
  citationIds: string[]
}

export type GptDispatchCommercialProgram = {
  supplier: string
  status: 'supported' | 'ambiguous' | 'unsupported'
  rules: GptDispatchCommercialRule[]
  rebate: {
    basis: 'net'
    selector: GptDispatchCommercialSelector
    timing: GptDispatchCommercialTiming
    citationIds: string[]
  }
  generalCitationIds: string[]
  unsupported: string[]
  ambiguities: string[]
}

export type GptDispatchPreparedProgram = GptDispatchCommercialProgram & {
  format: 'commercial-program-v7'
  source: {
    supplier: { id: string; name: string; agreementText: string }
    offerConditions: { offerId: string; conditionsText: string }[]
    workspace: unknown
    invoiceReport: unknown
    calculationScope?: 'current_purchase'
    declaredPaymentDays?: number
  }
  sources: Record<string, unknown>
  semanticFidelityVerified: false
}

export type GptDispatchRegistry = {
  format: 'formula-registry-v9'
  commercialPrograms?: { supplierId: string; sourceKey: string; program: unknown }[]
  [key: string]: unknown
}

export type GptDispatchInvoiceReport = {
  supplier: string
  status: 'COMPLETE'
  totals: { eligibleTurnoverHt: number }
  rebate: {
    mode: 'none' | 'retroactive' | 'progressive'
    tiers: { thresholdHt: number; ratePercent: number }[]
  }
  period?: { start: string; end: string }
}

export type GptDispatchDeclaredPurchase = {
  annualRebate: 'none' | 'unknown' | 'declared'
  rebate?: {
    mode: 'retroactive' | 'progressive'
    tiers: GptDispatchInvoiceReport['rebate']['tiers']
    period: NonNullable<GptDispatchInvoiceReport['period']>
    eligibleTurnoverHt: number
  }
  revision: number
  updatedAt: string
  example: boolean
  observedOnPortal?: true
  summary?: string
  paymentDays?: number
}

export type GptDispatchData = {
  scenario: GptDispatchScenario
  registry: GptDispatchRegistry
  commercialWorkspace?: {
    format: 'commercial-v7'
    catalogueCategories?: Record<string, string[]>
    offerFacts: {
      offerId: string
      tags: string[]
      tagsKnown: boolean
      manualSourceKeyV37?: string
    }[]
    buyer: { paymentDays: number; horizonDays: number } | null
  }
  invoiceContext?:
    | {
        current?: boolean
        reports?: GptDispatchInvoiceReport[]
        period?: { start: string; end: string }
        undatedReceptionOfferIds?: string[]
        declaredPurchases?: Record<string, GptDispatchDeclaredPurchase>
      }
    | GptDispatchInvoiceReport
  catalog?: {
    needProducts?: { needId: string; productId: string }[]
    products?: { id: string; unit: GptDispatchUnit }[]
    references?: {
      id: string
      productId: string
      offerId: string
      decision: GptDispatchCompatibility['decision']
    }[]
  }
  fixtureId?: string
}

export type GptDispatchSettings = {
  version?: 25
  limits?: {
    maxExtraPercent?: number | null
    productOverrides?: { productId: string; maxExtraPercent: number | null }[]
  }
  stock?: {
    enabled: boolean
    zones?: {
      id: string
      name: string
      capacity: number | null
      occupied: number | null
      unit: GptDispatchStockUnit
      storageRegime?: GptDispatchStorageRegime | null
    }[]
    offerFootprints?: {
      offerId: string
      zoneId: string
      perPack?: number | null
      dimensionsCm?: { length: number; width: number; height: number } | null
      storageRegime?: GptDispatchStorageRegime | null
      productId?: string | null
      sourceText?: string
    }[]
    productStorage?: {
      productId: string
      allowedZoneIds?: string[]
      allowedRegimes?: GptDispatchStorageRegime[]
    }[]
  }
  treasury?: {
    enabled: boolean
    availableAmount: number | null
    reserveAmount: number
    taxBasis?: 'TTC'
  }
  logistics?: Record<string, unknown>
  decision?: Record<string, unknown>
}

export type GptDispatchSearch = {
  objective?: 'decision_cost' | 'cash' | 'time' | 'suppliers' | 'rfa'
  preserveMetrics?: ('decision_cost' | 'cash' | 'time' | 'suppliers' | 'surplus' | 'rfa')[]
  allowSupplierSplits?: boolean
  maxVisits?: number
  timeoutMs?: number
  maxFrontier?: number
  candidateCount?: number
  maxPlansPerNeed?: number
  maxPlanVisitsPerNeed?: number
  workBudget?: Record<string, number>
}

export type PegolottiDispatchSnapshot = {
  data: GptDispatchData
  settings: GptDispatchSettings
  search?: GptDispatchSearch
  id?: string
}
