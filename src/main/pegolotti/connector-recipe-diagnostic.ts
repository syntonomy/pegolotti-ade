import { AssertionError } from 'node:assert'
import {
  supplierObservationJson,
  supplierObservationText
} from './supplier-portal-observation-data'
import { supplierFailureLog, SupplierPortalTransportError } from './supplier-failure-log'
import { connectorLiveDiagnosticMessage } from './connector-live-diagnostic'
import { isSupplierOrderConditionsNotRetrievedError } from './supplier-order-condition-failure'
import { ConnectorLiveReadBudgetExceeded } from './connector-live-read-budget'
import { ConnectorObservedManifestOmissions } from './connector-observed-capabilities'
import { ConnectorResponseContractError } from './connector-response-contract-error'
import { ConnectorPromotionCoverageFailure } from './connector-promotion-coverage'
import {
  ConnectorRecipeRequestFailure,
  connectorRecipeProgramRequest,
  connectorRecipeRequest,
  type ConnectorRecipeRequest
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

type LiveReadPhase = {
  stage: ConnectorRecipeStage
  startedAt: number
  request?: ConnectorRecipeRequest
  substep?: 'http-read' | 'rendered-read'
}
type LiveReadDiagnostic = {
  stage: ConnectorRecipeStage
  request?: ConnectorRecipeRequest
  substep?: LiveReadPhase['substep']
  elapsedMs?: number
}
const liveReadStages = new WeakMap<object, LiveReadDiagnostic>()

export function connectorLiveReadFailure<T>(
  stage: ConnectorRecipeStage,
  error: T,
  phase?: LiveReadPhase
): T {
  if (error && typeof error === 'object' && !liveReadStages.has(error)) {
    liveReadStages.set(error, {
      stage,
      ...(phase && {
        request: phase.request,
        substep: phase.substep,
        elapsedMs: Math.max(0, Math.round(performance.now() - phase.startedAt))
      })
    })
  }
  return error
}

export async function withConnectorLiveReadStage<T>(
  stage: ConnectorRecipeStage,
  read: () => Promise<T>,
  phase?: LiveReadPhase
): Promise<T> {
  try {
    return await read()
  } catch (error) {
    throw connectorLiveReadFailure(stage, error, phase)
  }
}

export function createConnectorLiveReadProgress(origin: string) {
  let active: LiveReadPhase | undefined
  return {
    async read<T>(stage: ConnectorRecipeStage, read: () => Promise<T>) {
      const phase: LiveReadPhase = { stage, startedAt: performance.now() }
      active = phase
      try {
        return await withConnectorLiveReadStage(stage, read, phase)
      } finally {
        if (active === phase) {
          active = undefined
        }
      }
    },
    request(path: string, operation: 'http' | 'rendered') {
      if (active) {
        active.request = connectorRecipeRequest(path, origin)
        active.substep = operation === 'rendered' ? 'rendered-read' : 'http-read'
      }
    },
    failure<T>(error: T): T {
      return active ? connectorLiveReadFailure(active.stage, error, active) : error
    }
  }
}
export type ConnectorLiveReadProgress = ReturnType<typeof createConnectorLiveReadProgress>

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
  const liveRead = failure && typeof failure === 'object' ? liveReadStages.get(failure) : undefined
  const stage =
    liveRead?.stage ?? (error instanceof ConnectorRecipeFailure ? error.stage : fallback)
  const live = fallback === 'portal' || liveRead !== undefined
  const assertion = !live && failure instanceof AssertionError
  const conditions = isSupplierOrderConditionsNotRetrievedError(failure) ? failure : undefined
  const omissions = failure instanceof ConnectorObservedManifestOmissions ? failure : undefined
  const request =
    failure instanceof ConnectorRecipeRequestFailure
      ? failure.request
      : connectorRecipeProgramRequest(failure)
  return {
    stage,
    code: omissions
      ? 'observed-capability-omitted'
      : failure instanceof ConnectorLiveReadBudgetExceeded
        ? failure.code
        : conditions
          ? conditions.code
          : assertion
            ? 'fixture-mismatch'
            : failure instanceof ConnectorRecipeRequestFailure
              ? failure.code
              : failure instanceof ConnectorResponseContractError
                ? failure.code
                : failure instanceof ConnectorPromotionCoverageFailure
                  ? failure.code
                  : supplierFailureLog(failure).code,
    message: omissions
      ? 'Des capacités observées ne sont pas couvertes par le connecteur.'
      : conditions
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
    ...(failure instanceof ConnectorPromotionCoverageFailure && {
      expected: failure.expected,
      actual: failure.actual
    }),
    ...(failure instanceof ConnectorRecipeRequestFailure &&
      failure.coverage &&
      !live && {
        expected: {
          missingReads: [],
          unexpectedReads: [],
          rejected: false,
          actions: failure.coverage.expectedActions
        },
        actual: failure.coverage.actual
      }),
    ...(liveRead?.request && { lastRequest: liveRead.request }),
    ...(liveRead?.elapsedMs !== undefined && {
      elapsedMs: liveRead.elapsedMs,
      substep: liveRead.substep
    }),
    ...(failure instanceof SupplierPortalTransportError &&
      failure.transport && {
        transport: failure.transport
      }),
    ...(conditions && { requirements: conditions.requirements }),
    ...(failure instanceof ConnectorResponseContractError &&
      failure.issues.length && { issues: failure.issues }),
    ...(omissions && {
      issues: omissions.issues.slice(0, 64).map((issue) => ({
        path: issue.path
          .slice(0, 24)
          .map((part) => (typeof part === 'string' ? supplierObservationText(part, 160) : part)),
        code: supplierObservationText(issue.code, 96),
        message: supplierObservationText(issue.message, 600)
      }))
    })
  }
}
