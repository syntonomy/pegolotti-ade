import type { PegolottiConnectorManifest } from '../../shared/pegolotti-connector-manifest'
import { connectorProgramRoles } from '../../shared/pegolotti-connector-program'
import { connectorProgramIdentity } from './connector-program'
import { connectorRecipeDiagnostic } from './connector-recipe-diagnostic'
import type { ConnectorLiveCartProbe } from './connector-live-cart-probe'

export type ConnectorLiveCartProbePhase =
  | 'account'
  | 'baseline-read'
  | 'baseline-recovery-read'
  | 'catalogue-read'
  | 'quantity-change'
  | 'minimum-quantity-planning'
  | 'minimum-quantity-change'
  | 'minimum-quantity-verification'
  | 'restore-read'
  | 'restore-write'
  | 'restore-verification'
  | 'restored-candidate-read'

export function connectorLiveCartProbeDiagnostic(
  error: unknown,
  phase: ConnectorLiveCartProbePhase,
  manifest: PegolottiConnectorManifest
) {
  const diagnostic = connectorRecipeDiagnostic(error, 'portal')
  const role = connectorProgramRoles.find((role) => role === diagnostic.request?.role)
  const program = manifest.version === 1 && role ? manifest.programs?.[role] : undefined
  return {
    phase,
    ...diagnostic,
    ...(program && { program: { role, fingerprint: connectorProgramIdentity(program) } })
  }
}

type ProbeDiagnostic = ReturnType<typeof connectorLiveCartProbeDiagnostic>

export class ConnectorLiveCartProbeFailure extends Error {
  constructor(
    readonly proof: ConnectorLiveCartProbe,
    readonly diagnostic: ProbeDiagnostic,
    readonly restorationDiagnostic?: ProbeDiagnostic
  ) {
    super(
      proof.restored
        ? 'Le test réel du panier a échoué ; le panier initial a été conservé ou rétabli.'
        : 'Le test réel du panier a échoué et sa restauration n’a pas été confirmée. Ne relance pas une écriture avant vérification.'
    )
  }
}
