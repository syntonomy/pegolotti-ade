import type { PegolottiLiveSupplierId } from '../../shared/pegolotti'
import type { PegolottiBasketIssue } from '../../shared/pegolotti-basket'
import type { PegolottiBasketConditionAgreement } from '../../shared/pegolotti-basket-conditions'
import type { DispatchOfferQuantityRule } from './dispatch-offer-quantity-rules'
import type { GptDispatchData, GptDispatchSettings } from './gpt-dispatch/engine'

export type DispatchCommercialResolver = (
  data: GptDispatchData,
  asOf: string,
  quantityRules?: ReadonlyMap<string, DispatchOfferQuantityRule>
) => {
  data: GptDispatchData
  settings: GptDispatchSettings
  blockers: readonly string[]
  conditionIssues?: readonly { supplierId: PegolottiLiveSupplierId; message: string }[]
  conditionAgreements?: ReadonlyMap<string, PegolottiBasketConditionAgreement>
}

export function commercialBasketIssues(
  evidence: Pick<ReturnType<DispatchCommercialResolver>, 'conditionIssues' | 'blockers'>
): PegolottiBasketIssue[] {
  const conditions = evidence.conditionIssues ?? []
  const messages = new Set(conditions.map(({ message }) => message))
  return [
    ...conditions.map((issue): PegolottiBasketIssue => ({ ...issue, kind: 'conditions' })),
    ...evidence.blockers
      .filter((message) => !messages.has(message))
      .map((message): PegolottiBasketIssue => ({ kind: 'constraints', message }))
  ]
}
