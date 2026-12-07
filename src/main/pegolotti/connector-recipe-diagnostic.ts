import { AssertionError } from 'node:assert'
import {
  supplierObservationJson,
  supplierObservationText
} from './supplier-portal-observation-data'
import { supplierFailureLog } from './supplier-failure-log'
import {
  ConnectorRecipeRequestFailure,
  connectorRecipeProgramRequest
} from './connector-recipe-request-diagnostic'

export type ConnectorRecipeStage =
  | 'protocol'
  | 'account'
  | 'documents'
  | 'catalogue'
  | 'cart'
  | 'checkout'
  | 'promotions'
  | 'offer'
  | 'requests'
  | 'program'
  | 'portal'

export class ConnectorRecipeFailure extends Error {
  constructor(
    readonly stage: ConnectorRecipeStage,
    readonly failure: unknown
  ) {
    super(failure instanceof Error ? failure.message : 'La recette du connecteur a échoué.')
  }
}

function fixtureValue(value: unknown): unknown {
  if (value instanceof Uint8Array) {
    return { type: 'bytes', length: value.byteLength }
  }
  const cleaned = supplierObservationJson(
    JSON.parse(
      JSON.stringify(value ?? null, (key, entry: unknown) =>
        /customer|account|email|address|phone|firstname|lastname|contact|password|token|cookie|secret/i.test(
          key
        )
          ? '[donnée privée masquée]'
          : entry
      )
    )
  )
  return JSON.stringify(cleaned).length <= 4000 ? cleaned : '[résultat trop volumineux]'
}

export function connectorRecipeDiagnostic(error: unknown, fallback: ConnectorRecipeStage) {
  const stage = error instanceof ConnectorRecipeFailure ? error.stage : fallback
  const failure = error instanceof ConnectorRecipeFailure ? error.failure : error
  const assertion = failure instanceof AssertionError
  const request =
    failure instanceof ConnectorRecipeRequestFailure
      ? failure.request
      : connectorRecipeProgramRequest(failure)
  return {
    stage,
    code: assertion
      ? 'fixture-mismatch'
      : failure instanceof ConnectorRecipeRequestFailure
        ? failure.code
        : supplierFailureLog(failure).code,
    message:
      stage === 'portal'
        ? 'La lecture réelle du portail n’a pas confirmé le contrat. Reprends les observations de cette capacité.'
        : assertion
          ? 'Les champs du résultat ne correspondent pas aux valeurs fictives attendues.'
          : supplierObservationText(
              failure instanceof Error ? failure.message : 'La recette du connecteur a échoué.',
              600
            ),
    ...(assertion && {
      operator: failure.operator,
      expected: fixtureValue(failure.expected),
      actual: fixtureValue(failure.actual)
    }),
    ...(request && { request })
  }
}
