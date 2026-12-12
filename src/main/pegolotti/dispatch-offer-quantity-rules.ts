import type { PegolottiCatalogueProduct } from '../../shared/pegolotti-catalogue'
import type { GptDispatchCommercialRule, GptDispatchData } from './gpt-dispatch/engine'

export type DispatchOfferQuantityRule = { minimum: number; step: number }

/**
 * Per-product order quantities as the dispatch can enforce them: whole supplier
 * units in multiples of the step, from a minimum on that same grid.
 */
export function catalogueOrderQuantityRule({
  minQuantity,
  quantityStep
}: Pick<PegolottiCatalogueProduct, 'minQuantity' | 'quantityStep'>):
  | DispatchOfferQuantityRule
  | 'unsupported'
  | null {
  const step = quantityStep || 1
  const minimum = minQuantity || 1
  if (!Number.isSafeInteger(step) || !Number.isSafeInteger(minimum) || minimum < 1) {
    return 'unsupported'
  }
  // The portal counts steps from the minimum; only a minimum on the step grid stays exact.
  if (minQuantity && step > 1 && minimum % step !== 0) {
    return 'unsupported'
  }
  return minimum > 1 || step > 1 ? { minimum: Math.max(minimum, step), step } : null
}

export function dispatchOfferQuantityConditionsText({
  minimum,
  step
}: DispatchOfferQuantityRule): string {
  return `Quantité commandée par multiples de ${step}, au moins ${minimum}, selon le catalogue du fournisseur.`
}

function quantityRule(
  id: string,
  kind: 'line_minimum' | 'line_multiple',
  quantity: number,
  offerId: string,
  citationId: string
): GptDispatchCommercialRule {
  return {
    id,
    kind,
    scope: 'offer_delivery',
    selector: { allTags: [], anyTags: [], excludeTags: [], offerIds: [offerId] },
    when: { anyOf: [] },
    basis: 'net',
    rate: 0,
    amount: 0,
    quantity,
    priority: 0,
    stacking: 'successive',
    exclusiveGroup: '',
    timing: { anchor: 'order', days: 0, certain: true },
    citationIds: [citationId]
  }
}

function hasRuleList(program: unknown): program is { rules: unknown[] } {
  return (
    typeof program === 'object' &&
    program !== null &&
    'rules' in program &&
    Array.isArray(program.rules)
  )
}

/** Adds the catalogue quantity rules of this supplier's offers, each citing its own offer conditions. */
export function withDispatchOfferQuantityRules(
  program: unknown,
  data: GptDispatchData,
  supplierId: string,
  rules: ReadonlyMap<string, DispatchOfferQuantityRule>
): unknown {
  if (!rules.size || !hasRuleList(program)) {
    return program
  }
  // Same order as the V7 source index, which numbers offer conditions per sorted offer id.
  const offerIds = data.scenario.offers
    .filter((offer) => offer.supplierId === supplierId)
    .map(({ id }) => id)
    .sort((left, right) => left.localeCompare(right))
  const added = offerIds.flatMap((offerId, index) => {
    const rule = rules.get(offerId)
    if (!rule) {
      return []
    }
    const citationId = `OFFER${String(index + 1).padStart(3, '0')}_001`
    return [
      ...(rule.step > 1
        ? [
            quantityRule(
              `catalogue-pas-${index + 1}`,
              'line_multiple',
              rule.step,
              offerId,
              citationId
            )
          ]
        : []),
      ...(rule.minimum > rule.step
        ? [
            quantityRule(
              `catalogue-minimum-${index + 1}`,
              'line_minimum',
              rule.minimum,
              offerId,
              citationId
            )
          ]
        : [])
    ]
  })
  return added.length ? { ...program, rules: [...program.rules, ...added] } : program
}
