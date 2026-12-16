import {
  ConnectorPortalAgentActionError,
  ConnectorPortalObservationRedirectError,
  observeConnectorPortalPage,
  type createConnectorObservationSession
} from './connector-portal-observation'
import { connectorPathKey, connectorSiteUrl } from './connector-portal-origin-scope'
import { isConnectorSideEffectPath, isConnectorSignInPath } from './connector-portal-route-policy'

export type ConnectorSignInPage = { page: string; url: string }

export function connectorSignInPageRefusal(page: string): ConnectorPortalAgentActionError {
  return new ConnectorPortalAgentActionError(
    `Cette page demande une connexion avec identifiants. Appelle connexion:{page:"${page}"} une fois : ADE ouvre cette page au propriétaire. Ne saisis jamais d’identifiants.`
  )
}

/** Reads a page of the site; a read that bounces follows the site's own redirect once, hidden. */
export async function observeConnectorSitePage(
  session: ReturnType<typeof createConnectorObservationSession> & {
    signInPage?: ConnectorSignInPage
  },
  target: { origin: string; path: string },
  isCurrent: () => boolean
) {
  let bounced = ''
  const read = async (at: { origin: string; path: string }) => {
    try {
      const observed = await observeConnectorPortalPage(session, at.origin, at.path, isCurrent)
      return 'evidence' in observed ? observed : null
    } catch (error) {
      if (error instanceof ConnectorPortalObservationRedirectError && error.bounce) {
        bounced = error.target ? ` vers ${error.target.host}${error.target.path}` : ''
        return null
      }
      throw error
    }
  }
  const first = await read(target)
  if (first) {
    return first
  }
  const page = target.origin + target.path
  const followed = await session.session.followSignIn(page)
  if (typeof followed !== 'object') {
    throw new ConnectorPortalAgentActionError(
      followed === 'busy'
        ? 'ADE n’a pas pu suivre la redirection de cette page : la fenêtre de connexion du propriétaire est ouverte, ou une autre page du portail est en cours de lecture. Ce n’est pas une demande d’identifiants ; relis la page ensuite.'
        : `Cette page redirige${bounced} et ADE n’a pas pu suivre cette redirection (délai dépassé, erreur réseau, ou adresse de connexion, d’écriture ou de validation). Ce n’est pas une demande d’identifiants : lis-la avec pageRendue, qui suit les redirections du site et montre ses échanges réseau.`
    )
  }
  if (followed.challenge) {
    session.signInPage = { page, url: page }
    throw connectorSignInPageRefusal(page)
  }
  // The site moved the page elsewhere on the site: that address reads like a link the agent observed.
  const landed = connectorSiteUrl(followed.url, session.origin)
  const moved =
    landed &&
    followed.url !== page &&
    !isConnectorSignInPath(landed.pathname) &&
    !isConnectorSideEffectPath(landed.pathname)
  if (landed && moved) {
    session.paths.add(connectorPathKey(session.origin, landed))
  }
  const second =
    isCurrent() &&
    (await read(landed && moved ? { origin: landed.origin, path: landed.pathname } : target))
  if (second) {
    return second
  }
  throw new ConnectorPortalAgentActionError(
    `Le site ne demande pas d’identifiants ici : la page aboutit à ${followed.url}, que la lecture simple ne restitue pas. Lis cette adresse avec pageRendue={action:"ouvrir",chemin:"${followed.url}"}.`
  )
}
