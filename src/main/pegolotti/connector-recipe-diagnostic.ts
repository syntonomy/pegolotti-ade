import { AssertionError } from 'node:assert'
import {
  supplierObservationJson,
  supplierObservationText
} from './supplier-portal-observation-data'
import { supplierFailureLog } from './supplier-failure-log'
import { connectorLiveDiagnosticMessage } from './connector-live-diagnostic'
import { isSupplierOrderConditionsNotRetrievedError } from './supplier-order-condition-failure'
import {
  ConnectorRecipeRequestFailure,
  connectorRecipeProgramRequest
} from './connector-recipe-request-diagnostic'

export type ConnectorRecipeStage =
  | 'protocol'
  | 'account'
  | 'documents'
  | 'orders'
  | 'invoices'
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

const liveReadStages = new WeakMap<object, ConnectorRecipeStage>()

export function connectorLiveReadFailure<T>(stage: ConnectorRecipeStage, error: T): T {
  if (error && typeof error === 'object' && !liveReadStages.has(error)) {
    liveReadStages.set(error, stage)
  }
  return error
}

export async function withConnectorLiveReadStage<T>(
  stage: ConnectorRecipeStage,
  read: () => Promise<T>
): Promise<T> {
  try {
    return await read()
  } catch (error) {
    throw connectorLiveReadFailure(stage, error)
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
  const failure = error instanceof ConnectorRecipeFailure ? error.failure : error
  const liveStage = failure && typeof failure === 'object' ? liveReadStages.get(failure) : undefined
  const stage = liveStage ?? (error instanceof ConnectorRecipeFailure ? error.stage : fallback)
  const live = fallback === 'portal' || liveStage !== undefined
  const assertion = !live && failure instanceof AssertionError
  const conditions = isSupplierOrderConditionsNotRetrievedError(failure) ? failure : undefined
  const request =
    failure instanceof ConnectorRecipeRequestFailure
      ? failure.request
      : connectorRecipeProgramRequest(failure)
  return {
    stage,
    code: conditions
      ? conditions.code
      : assertion
        ? 'fixture-mismatch'
        : failure instanceof ConnectorRecipeRequestFailure
          ? failure.code
          : supplierFailureLog(failure).code,
    message: conditions
      ? conditions.hint
      : live
        ? connectorLiveDiagnosticMessage(failure)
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
    ...(request && { request }),
    ...(conditions && { requirements: conditions.requirements })
  }
}
