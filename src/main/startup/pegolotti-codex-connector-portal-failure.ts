import {
  ConnectorPortalObservationRedirectError,
  ConnectorPortalAgentActionError
} from '../pegolotti/connector-portal-observation'
import { ConnectorPortalReadRefusal } from '../pegolotti/connector-portal-observation-errors'
import { logConnectorPortalRefusal } from '../pegolotti/connector-portal-refusal-log'
import { SupplierLoginRequired } from '../pegolotti/supplier-adapter'
import {
  SupplierPortalContextError,
  SupplierPortalContractError,
  SupplierPortalHttpError,
  SupplierPortalTransportError
} from '../pegolotti/supplier-failure-log'
import { SupplierPortalRedirectError } from '../pegolotti/supplier-portal-http-request'
import { SupplierPreviewLoadError } from '../pegolotti/supplier-preview-load-error'
import {
  ConnectorLiveCartProbeFailure,
  connectorLiveCartProbeFailureReport
} from '../pegolotti/connector-live-cart-probe-failure'
import type { connectorPortalOwnership } from './pegolotti-codex-connector-portal-ownership'

export const CONNECTOR_PORTAL_TOOL = 'observer_portail_fournisseur'

function loadFailure({ code, target }: SupplierPreviewLoadError): string {
  const at = target ? `${target.host}${target.path}` : 'une autre adresse'
  return {
    'navigated-away': `La page rendue ne s’est pas ouverte : elle a quitté le site vers ${at}.`,
    closed:
      'La page rendue ne s’est pas ouverte : sa fenêtre s’est fermée avant la fin (délai de chargement dépassé ou lecture annulée).',
    'renderer-gone': 'La page rendue ne s’est pas ouverte : son moteur de rendu s’est arrêté.',
    'not-ready':
      'La page rendue ne s’est pas ouverte : son document n’était pas prêt à la fin du chargement.'
  }[code]
}

/** The real cause, for the agent and for the log: a code, never a quoted portal message. */
function diagnose(error: unknown): { text: string; code: string; status?: number } | undefined {
  if (error instanceof ConnectorPortalReadRefusal) {
    return { text: error.message, code: error.code, status: error.at?.status }
  }
  if (error instanceof SupplierPreviewLoadError) {
    return { text: loadFailure(error), code: `page-${error.code}` }
  }
  if (error instanceof SupplierPortalHttpError) {
    const status = /HTTP \d{3}/.test(error.message) ? '' : ` (HTTP ${error.status})`
    return { text: `${error.message}${status}`, code: 'http-status', status: error.status }
  }
  if (error instanceof SupplierPortalTransportError) {
    const { reason, networkCode } = error.transport ?? {}
    const detail = [reason, networkCode].filter(Boolean).join(', ')
    return {
      text: detail ? `${error.message} (${detail})` : error.message,
      code: `transport-${networkCode ?? reason ?? 'error'}`
    }
  }
  if (error instanceof SupplierPortalRedirectError) {
    return {
      text: `Le portail redirige cette lecture (${error.reason})${error.target ? ` vers ${error.target.host}${error.target.path}` : ''} : lis la page avec pageRendue.`,
      code: `redirect-${error.reason}`
    }
  }
  if (
    error instanceof ConnectorPortalAgentActionError ||
    error instanceof ConnectorPortalObservationRedirectError ||
    error instanceof SupplierLoginRequired ||
    error instanceof SupplierPortalContextError ||
    error instanceof SupplierPortalContractError
  ) {
    return { text: error.message, code: error.constructor.name }
  }
  if (error instanceof Error && (error.name === 'TimeoutError' || error.name === 'AbortError')) {
    return {
      text: 'Délai dépassé : la page ou la réponse n’est pas arrivée à temps. Relance la lecture une fois.',
      code: 'timeout'
    }
  }
  if (error instanceof Error) {
    return plainFailures.find(({ message }) => message.test(error.message)) ?? zodFailure(error)
  }
  return undefined
}

// Fixed sentences of ADE's own plain errors: none quotes the portal.
const plainFailures = [
  {
    message: /a changé pendant sa lecture/,
    code: 'document-changed',
    text: 'La page a changé pendant sa lecture (elle naviguait encore). Relance la lecture une fois.'
  },
  {
    message: /^Réponse .* non prise en charge\.$/,
    code: 'unreadable-response',
    text: 'La réponse du portail est illisible (encodage ou en-têtes non pris en charge). Lis cette adresse avec pageRendue.'
  },
  {
    message: /dépasse la taille prise en charge/,
    code: 'response-too-large',
    text: 'Cette réponse dépasse 32 Mo : ADE ne la lit pas en une fois. Cherche une adresse paginée ou filtrée du même contenu.'
  },
  {
    message: /^La session du portail a changé\.$|^La session .* est fermée\.$/,
    code: 'session-changed',
    text: 'La session du portail a changé pendant la lecture (connexion renouvelée ou tâche relancée). Relance la lecture une fois.'
  }
]

function zodFailure(error: Error) {
  return error.name === 'ZodError'
    ? {
        code: 'unreadable-page',
        text: 'ADE n’a pas su lire le contenu de cette page (format inattendu de son instantané). Relance une fois ; sinon lis ses données par leur adresse avec chemin ou dans les réponses réseau d’une autre page.'
      }
    : undefined
}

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
  const diagnosed = diagnose(error)
  const at = error instanceof ConnectorPortalReadRefusal ? error.at : undefined
  logConnectorPortalRefusal({
    tool: CONNECTOR_PORTAL_TOOL,
    code: diagnosed?.code ?? failureCause(error),
    method: at?.method,
    host: at?.host,
    path: at?.path,
    status: diagnosed?.status
  })
  return {
    success: false,
    text:
      diagnosed?.text ??
      `Ce parcours du portail n’a pas pu être observé (cause : ${failureCause(error)}). Relis la page avec pageRendue, qui montre son contenu chargé et ses échanges réseau. Si le site redemande la connexion, appelle connexion:{page:"…"} une fois ; ne répète pas la même lecture.`
  }
}

// Names the failure class, code and network error only; the raw message may quote portal or credential data.
function failureCause(error: unknown): string {
  const code =
    error && typeof error === 'object' && 'code' in error && typeof error.code === 'string'
      ? `/${error.code.slice(0, 60)}`
      : ''
  const network =
    error instanceof Error
      ? (error.message.match(/\b(?:net::)?(ERR_[A-Z0-9_]{1,64})\b/)?.[1] ?? '')
      : ''
  const name =
    error instanceof Error
      ? error.name && error.name !== 'Error'
        ? error.name
        : error.constructor.name
      : typeof error
  return `${name}${code}${network && !code.includes(network) ? `/${network}` : ''}`
}
