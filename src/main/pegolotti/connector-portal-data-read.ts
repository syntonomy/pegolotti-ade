import {
  ConnectorPortalReadRefusal,
  type ConnectorPortalDataReply
} from './connector-portal-observation-errors'
import { sliceConnectorText, type ConnectorTextRead } from './connector-portal-text-slice'
import {
  supplierObservationJson,
  supplierObservationText
} from './supplier-portal-observation-data'

const textual =
  /^(?:text\/|application\/(?:[\w.+-]*\+)?(?:json|xml|javascript|ecmascript|x-ndjson))/i

/** Absolute https addresses a reply names: the hosts the supplier itself points to. */
export function connectorReferencedAddresses(value: unknown, found: string[] = []): string[] {
  const pending = [value]
  let visited = 0
  while (pending.length && visited++ < 4000 && found.length < 64) {
    const entry = pending.pop()
    if (typeof entry === 'string') {
      if (entry.length <= 2048 && /^https:\/\/[^\s"'<>]+$/i.test(entry)) {
        found.push(entry)
      }
    } else if (entry && typeof entry === 'object') {
      pending.push(...Object.values(entry))
    }
  }
  return found
}

const maximumJsonBytes = 56 * 1024

/** A read that answered with JSON, text or a document: what the agent needs to identify the protocol. */
export function describeConnectorDataReply(
  { reply }: ConnectorPortalDataReply,
  path: string,
  read: ConnectorTextRead | undefined,
  reference: (address: string) => void
) {
  const contentType = reply.contentType.split(';')[0]!.trim().toLowerCase()
  const described = { path, status: reply.status, contentType, bytes: reply.bytes.byteLength }
  if (!textual.test(contentType)) {
    return { ...described, binary: true as const }
  }
  const text = new TextDecoder().decode(reply.bytes)
  const sliced = read?.offset !== undefined || read?.length !== undefined || Boolean(read?.search)
  if (/json/.test(contentType)) {
    try {
      const parsed: unknown = JSON.parse(text)
      connectorReferencedAddresses(parsed).forEach(reference)
      const json = sliced ? undefined : supplierObservationJson(parsed, { productKeys: true })
      // A large reply reads in slices like a script, so one call never floods the agent.
      if (json !== undefined && Buffer.byteLength(JSON.stringify(json)) <= maximumJsonBytes) {
        return { ...described, json }
      }
    } catch {
      // Not JSON after all: it reads as text.
    }
  }
  return { ...described, ...sliceConnectorText(text, read) }
}

/** A read the portal refused: its status, type and own message reach the agent. */
export async function connectorReadHttpRefusal(
  reply: Response
): Promise<ConnectorPortalReadRefusal> {
  const contentType = (reply.headers.get('content-type') ?? '').split(';')[0]!.trim().toLowerCase()
  const said = textual.test(contentType)
    ? supplierObservationText(
        new TextDecoder().decode(
          (await reply.arrayBuffer().catch(() => new ArrayBuffer(0))).slice(0, 4096)
        ),
        400
      ).trim()
    : ''
  const url = URL.parse(reply.url)
  const cause =
    reply.status === 401 || reply.status === 403
      ? ' Cette adresse attend sans doute l’en-tête Authorization que la page du site ajoute elle-même à ses appels, et que la lecture simple n’envoie pas : lis cette donnée dans les réponses réseau de pageRendue (avec reponses:"…" pour cibler l’appel), ou vérifie que la session est encore connectée.'
      : reply.status === 406
        ? ' Le serveur refuse le format demandé.'
        : ''
  return new ConnectorPortalReadRefusal(
    'http-status',
    `Le portail répond HTTP ${reply.status}${contentType ? ` (${contentType})` : ''} à cette lecture.${cause}${said && !/html/.test(contentType) ? ` Réponse du serveur : ${said}` : ''}`,
    { method: 'GET', host: url?.host, path: url?.pathname, status: reply.status }
  )
}
