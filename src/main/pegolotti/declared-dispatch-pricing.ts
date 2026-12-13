import { commercialAgreementCitationsV7 } from '../../../vendor/pegolotti-gpt/lab/commercial-program-v7.mjs'
import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import {
  declaredAnnualRebate,
  type PegolottiCommercialConditionDocument,
  type PegolottiCommercialContractSource,
  type PegolottiDeclaredAnnualRebate
} from '../../shared/pegolotti-declared-commercial-conditions'
import {
  prepareGptCommercialProgram,
  type GptDispatchData,
  type GptDispatchDeclaredPurchase,
  type GptDispatchRegistry
} from './gpt-dispatch/engine'

export type DeclaredDispatchCondition = {
  supplierId: PegolottiLiveSupplierId
  text: string
  program: unknown
  revision: number
  updatedAt: string
  effectiveFrom?: string
  effectiveUntil?: string
  versionId?: string
  source?: PegolottiCommercialContractSource
  documents?: PegolottiCommercialConditionDocument[]
  example: boolean
  observedOnPortal?: true
  summary?: string
  annualRebate?: PegolottiDeclaredAnnualRebate
  paymentDays?: number
}

export function declaredDispatchDocumentEvidence(declaration: DeclaredDispatchCondition) {
  if (!declaration.documents?.length) {
    return {}
  }
  const documents = declaration.documents.map(({ text, ...ref }) => ({ text, ref }))
  return {
    contractDocuments: documents.map(({ ref }) => ref),
    documentCitations: Object.fromEntries(
      Object.entries(commercialAgreementCitationsV7(declaration.text)).map(([id, clause]) => [
        id,
        documents.filter(({ text }) => text.includes(clause)).map(({ ref }) => ref)
      ])
    )
  }
}

export function declaredDispatchPurchase(
  declaration: DeclaredDispatchCondition,
  asOf: string
): GptDispatchDeclaredPurchase {
  const { revision, updatedAt, example, observedOnPortal, summary, paymentDays } = declaration
  const terms = {
    revision,
    updatedAt,
    example,
    ...(observedOnPortal && { observedOnPortal }),
    summary,
    paymentDays
  }
  const source = declaredAnnualRebate.safeParse(declaration.annualRebate).data
  if (!source || source.status === 'none') {
    return { ...terms, annualRebate: source ? 'none' : 'unknown' }
  }
  const { period, eligibleTurnoverHt, mode } = source
  const tiers = [...source.tiers].sort((left, right) => left.thresholdHt - right.thresholdHt)
  if (
    !period ||
    period.start > asOf ||
    period.end < asOf ||
    eligibleTurnoverHt === undefined ||
    tiers.some(
      ({ thresholdHt }, index) => index > 0 && thresholdHt === tiers[index - 1].thresholdHt
    )
  ) {
    return { ...terms, annualRebate: 'unknown' }
  }
  if (tiers[0].thresholdHt > 0) {
    tiers.unshift({ thresholdHt: 0, ratePercent: 0 })
  }
  return { ...terms, annualRebate: 'declared', rebate: { mode, period, eligibleTurnoverHt, tiers } }
}

export function prepareDeclaredDispatchPricing(
  data: GptDispatchData,
  declaration: DeclaredDispatchCondition
): NonNullable<GptDispatchRegistry['commercialPrograms']>[number] | null {
  const { supplierId, program } = declaration
  const checked = prepareGptCommercialProgram(data, supplierId, program)
  return checked.supported && checked.sourceKey && checked.program
    ? { supplierId, sourceKey: checked.sourceKey, program: checked.program }
    : null
}
