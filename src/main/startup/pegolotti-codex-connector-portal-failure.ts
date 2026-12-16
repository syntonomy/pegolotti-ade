import {
  ConnectorPortalObservationRedirectError,
  ConnectorPortalAgentActionError
} from '../pegolotti/connector-portal-observation'
import { SupplierLoginRequired } from '../pegolotti/supplier-adapter'
import {
  SupplierPortalContextError,
  SupplierPortalContractError,
  SupplierPortalHttpError,
  SupplierPortalTransportError
} from '../pegolotti/supplier-failure-log'
import {
  ConnectorLiveCartProbeFailure,
  connectorLiveCartProbeFailureReport
} from '../pegolotti/connector-live-cart-probe-failure'
import type { connectorPortalOwnership } from './pegolotti-codex-connector-portal-ownership'

export function connectorPortalFailureResponse(
  error: unknown,
  ownership: Pick<ReturnType<typeof connectorPortalOwnership>, 'ownsCall' | 'refusal'>
) {
  // The worker still needs its own cart probe's restoration state after an unrelated edit.
  if (error instanceof ConnectorLiveCartProbeFailure && ownership.ownsCall()) {
    return { success: false, text: JSON.stringify(connectorLiveCartProbeFailureReport(error)) }
  }
  const refused = ownership.refusal()
  if (refused) {
    return refused
  }
  const diagnosed =
    error instanceof ConnectorPortalAgentActionError ||
    error instanceof ConnectorPortalObservationRedirectError ||
    error instanceof SupplierLoginRequired ||
    error instanceof SupplierPortalContextError ||
    error instanceof SupplierPortalContractError ||
    error instanceof SupplierPortalHttpError ||
    error instanceof SupplierPortalTransportError
  return {
    success: false,
    text: diagnosed
      ? `${error.message} Essaie un autre parcours de lecture ou le catalogue public officiel.`
      : `Ce parcours du portail n’a pas pu être observé (cause : ${failureCause(error)}). Pour une page d’information, la lecture structurelle avec chemin renvoie le texte de livraison observé (deliveryText). Sinon, essaie un autre lien de lecture ou le catalogue public officiel. Si le site redemande la connexion, juge la page avec pageRendue puis appelle connexion:{page:"…"} une fois ; ne répète pas la même lecture.`
  }
}

// Names the failure class and code only; the raw message may quote portal or credential data.
function failureCause(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? `/${error.code.slice(0, 60)}`
      : ''
  return `${error instanceof Error ? error.name || error.constructor.name : typeof error}${code}`
}
