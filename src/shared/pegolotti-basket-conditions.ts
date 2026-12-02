import type {
  PegolottiCommercialConditionDocument,
  PegolottiCommercialContractSource
} from './pegolotti-declared-commercial-conditions'

export type PegolottiCommercialAmountRatio = { numerator: string; denominator: string }
export type PegolottiCommercialDocumentReference = Omit<
  PegolottiCommercialConditionDocument,
  'text'
>

export type PegolottiCommercialCitation =
  | {
      id: string
      kind: 'agreement'
      excerpt: string
      documents?: PegolottiCommercialDocumentReference[]
    }
  | { id: string; kind: 'offer_conditions'; excerpt: string; offerId: string }
  | { id: string; kind: 'invoice_report'; period?: { start: string; end: string; asOf?: string } }

export type PegolottiAppliedCommercialRule = {
  ruleId: string
  kind: 'fee' | 'discount' | 'minimum' | 'deferred_credit' | 'incremental_rebate'
  amountHtEur: number
  minimumHtEur?: number
  exactAmount?: PegolottiCommercialAmountRatio
  basis: 'gross' | 'net'
  basisHtEur?: number
  exactBasis?: PegolottiCommercialAmountRatio
  ratePercent?: number
  stacking?: 'successive' | 'exclusive'
  includedInEconomic?: boolean
  product?: { productId: string; offerId: string }
  citations: PegolottiCommercialCitation[]
}

export type PegolottiBasketConditionAgreement = {
  agreementVersion: number
  effectiveFrom: string | null
  effectiveUntil: string | null
  sourceKey: string
  declaredVersionId?: string
  contractSource?: PegolottiCommercialContractSource
  contractDocuments?: PegolottiCommercialDocumentReference[]
  documentCitations?: Record<string, PegolottiCommercialDocumentReference[]>
}

export type PegolottiBasketConditionProof = PegolottiBasketConditionAgreement & {
  rules: PegolottiAppliedCommercialRule[]
}
