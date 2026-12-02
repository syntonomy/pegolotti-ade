import { normalizeV4 } from '../../../../vendor/pegolotti-gpt/lab/offers-v4.mjs'
import { runOpportunityV25 } from '../../../../vendor/pegolotti-gpt/lab/opportunity-engine-v25.mjs'
import {
  quoteCommercialBasketV11,
  validateConditionReadV11
} from '../../../../vendor/pegolotti-gpt/lab/panier-pricing-v11.mjs'
import {
  createRegistryV9,
  registrySourceFingerprintV9
} from '../../../../vendor/pegolotti-gpt/lab/workflow-formulas-v9.mjs'
import type { GptDispatchLine } from './result'
import type { GptDispatchData, GptDispatchScenario, PegolottiDispatchSnapshot } from './snapshot'

export type * from './result'
export type * from './snapshot'

// The Lab keeps the original search and arithmetic for archived and current purchases.
export function runGptDispatch(snapshot: PegolottiDispatchSnapshot) {
  return runOpportunityV25({
    ...snapshot,
    search: { timeoutMs: 350, maxVisits: 3500, ...snapshot.search }
  })
}

export function createGptDispatchRegistry(scenario: GptDispatchScenario) {
  return createRegistryV9(normalizeV4(scenario))
}

export function prepareGptCommercialProgram(
  data: GptDispatchData,
  supplierId: string,
  payload: unknown
) {
  return validateConditionReadV11(payload, data, supplierId)
}

export function quoteGptCommercialBasket(lines: GptDispatchLine[], data: GptDispatchData) {
  return quoteCommercialBasketV11(lines, { ...data, scenario: normalizeV4(data.scenario) })
}

export { registrySourceFingerprintV9 as gptDispatchSourceFingerprint }
