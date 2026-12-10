import type { ConnectorDeliveryManifest } from './connector-delivery-manifest'
import type { PegolottiConnectorLiveReadProof } from '../../shared/pegolotti-connector-recipe-proof'
import {
  connectorProgramRoles,
  type ConnectorProgramRole
} from '../../shared/pegolotti-connector-program'
import { connectorProgramIdentity } from './connector-program'
import { ConnectorRecipeFailure, connectorRecipeDiagnostic } from './connector-recipe-diagnostic'
import { connectorLiveCartProbeNativeDiagnostic } from './connector-live-cart-probe-error'
import { SupplierPortalContextError } from './supplier-failure-log'
import type { PegolottiConnectorCheckoutProof } from '../../shared/pegolotti-connector-checkout-proof'
import type {
  ConnectorLiveCartProbePhase,
  ConnectorLiveCartCatalogueSummary
} from '../../shared/pegolotti-connector-cart-diagnostic'
import type { PegolottiConnectorRecipeDiagnostic } from '../../shared/pegolotti-connector-recipe-diagnostic'
export type { ConnectorLiveCartProbePhase } from '../../shared/pegolotti-connector-cart-diagnostic'

export type ConnectorLiveCartProbeDiagnostic = Omit<
  PegolottiConnectorRecipeDiagnostic,
  'expected' | 'actual'
> & {
  expected?: unknown
  actual?: unknown
  phase: ConnectorLiveCartProbePhase
  catalogueRead?: ConnectorLiveCartCatalogueSummary
  program?: { role: ConnectorProgramRole; fingerprint: string }
  checkout?: PegolottiConnectorCheckoutProof
}

export function connectorLiveCartProbeDiagnostic(
  error: unknown,
  phase: ConnectorLiveCartProbePhase,
  manifest: ConnectorDeliveryManifest
): ConnectorLiveCartProbeDiagnostic {
  const diagnostic = connectorRecipeDiagnostic(error, 'portal')
  const failure = error instanceof ConnectorRecipeFailure ? error.failure : error
  const native = connectorLiveCartProbeNativeDiagnostic(failure)
  const context =
    failure instanceof SupplierPortalContextError
      ? {
          code: 'portal-context-missing',
          message: 'Le contexte authentifié du portail est indisponible pour le test du panier.'
        }
      : undefined
  const role = connectorProgramRoles.find((role) => role === diagnostic.request?.role)
  const program = manifest.version === 1 && role ? manifest.programs?.[role] : undefined
  return {
    phase,
    ...diagnostic,
    ...native,
    ...context,
    ...(program && role && { program: { role, fingerprint: connectorProgramIdentity(program) } })
  }
}

type ConnectorLiveCartProbe = {
  operations: string[]
  restored: boolean
  recoveryPending?: true
  accountKey?: string
  checkout?: PegolottiConnectorCheckoutProof
}

export class ConnectorLiveCartProbeFailure extends Error {
  constructor(
    readonly proof: ConnectorLiveCartProbe,
    readonly diagnostic: ConnectorLiveCartProbeDiagnostic,
    readonly restorationDiagnostic?: ConnectorLiveCartProbeDiagnostic
  ) {
    super(
      proof.restored
        ? 'Le test réel du panier a échoué ; le panier initial a été conservé ou rétabli.'
        : proof.recoveryPending
          ? 'Le test du panier a été interrompu. ADE conserve sa preuve initiale et vérifiera automatiquement sa restauration ; termine ce tour sans nouvelle écriture.'
          : 'Le test réel du panier a échoué et sa restauration n’a pas été confirmée. Ne relance pas une écriture avant vérification.'
    )
  }
}

export function connectorLiveCartProbeFailureReport(
  error: unknown,
  catalogueRead?: PegolottiConnectorLiveReadProof['catalogueRead']
) {
  return {
    code: 'live-cart-test-failed' as const,
    ...(catalogueRead && {
      catalogueRead: {
        complete: catalogueRead.complete,
        pages: catalogueRead.pages,
        products: catalogueRead.products,
        pricedProducts: catalogueRead.pricedProducts,
        imageUrls: catalogueRead.imageUrls,
        minimums: catalogueRead.minimums,
        quantitySteps: catalogueRead.quantitySteps,
        stockEvidence: catalogueRead.stockEvidence
      }
    }),
    ...(error instanceof ConnectorLiveCartProbeFailure && {
      cart: {
        operations: error.proof.operations,
        restored: error.proof.restored,
        ...(error.proof.checkout && { checkout: error.proof.checkout })
      },
      message: error.message,
      ...(error.proof.recoveryPending && {
        nativeRecoveryPending: true,
        next: 'Attends la vérification native automatique sans redemander une intervention ni relancer la sonde. ADE reprendra ensuite la recette existante.'
      }),
      ...(error.restorationDiagnostic && {
        restorationDiagnostic: error.restorationDiagnostic
      })
    }),
    diagnostic:
      error instanceof ConnectorLiveCartProbeFailure
        ? error.diagnostic
        : connectorRecipeDiagnostic(error, 'portal')
  }
}
