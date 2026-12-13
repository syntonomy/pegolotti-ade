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
      : 'Ce parcours du portail n’a pas pu être observé. Essaie un autre lien de lecture ou le catalogue public officiel. Demande la réouverture du portail si la session a expiré.'
  }
}
