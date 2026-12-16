import type { createConnectorObservationSession } from './connector-portal-observation'
import { ConnectorPortalReadRefusal } from './connector-portal-observation-errors'
import {
  describeConnectorPortalScriptRoutes,
  maxConnectorPortalScriptBytes
} from './connector-portal-script-evidence'
import { sliceConnectorText, type ConnectorTextRead } from './connector-portal-text-slice'
import { SupplierPortalContractError, SupplierPortalHttpError } from './supplier-failure-log'

type ObservationSession = ReturnType<typeof createConnectorObservationSession>

const sources = new WeakMap<ObservationSession, Map<string, string>>()

async function readSource(session: ObservationSession, url: URL, isCurrent: () => boolean) {
  const cached = sources.get(session) ?? new Map<string, string>()
  sources.set(session, cached)
  const known = cached.get(url.href)
  if (known !== undefined) {
    return known
  }
  const response = await session.session.read(url.href, '*/*')
  if (!response.ok) {
    throw new SupplierPortalHttpError(
      `Le portail refuse la lecture du script (HTTP ${response.status}).`,
      response.status
    )
  }
  if (
    /^(?:text\/html|application\/xhtml\+xml)\b/i.test(response.headers.get('content-type') ?? '')
  ) {
    throw new SupplierPortalContractError(
      `Cette adresse renvoie une page HTML (HTTP ${response.status}), pas un script : lis-la avec chemin ou pageRendue.`
    )
  }
  const source = new TextDecoder().decode(await response.arrayBuffer())
  if (!isCurrent()) {
    throw new Error('La session du portail a changé.')
  }
  // Slices of one large bundle are read back to back: keep the last few sources.
  if (cached.size >= 4) {
    cached.delete(cached.keys().next().value!)
  }
  cached.set(url.href, source)
  return source
}

/** Any script, module or text resource of the site, by address, in slices or by search. */
export async function readConnectorScript(
  session: ObservationSession,
  origin: string,
  path: string,
  isCurrent: () => boolean,
  read: ConnectorTextRead = {}
) {
  if (!isCurrent()) {
    throw new Error('La session du portail a changé.')
  }
  const url = URL.parse(path, origin)
  if (!url || !session.readable(url.href)) {
    throw new ConnectorPortalReadRefusal(
      url ? 'side-effect-or-off-site' : 'invalid-address',
      'ADE ne lit pas cette adresse : elle est hors du site du fournisseur et de ses hôtes référencés, ou c’est une adresse de déconnexion, d’écriture ou de validation de commande.',
      url ? { method: 'GET', host: url.host, path: url.pathname } : undefined
    )
  }
  const source = await readSource(session, url, isCurrent)
  const slice = sliceConnectorText(source, read)
  const page = session.scriptPages.get(path) ?? path
  return {
    path,
    ...slice,
    ...('source' in slice &&
      slice.offset === 0 &&
      Buffer.byteLength(source) <= maxConnectorPortalScriptBytes && {
        routes: describeConnectorPortalScriptRoutes(source, new URL(page, origin))
      })
  }
}
