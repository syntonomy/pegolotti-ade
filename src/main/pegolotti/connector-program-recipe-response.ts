import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { ConnectorProgramRole } from '../../shared/pegolotti-connector-program'

export function serializeConnectorRecipeResponse(
  manifest: PegolottiDeclarativeSupplierManifest,
  role: ConnectorProgramRole,
  path: string,
  payload: unknown,
  acceptsJson: boolean,
  refuse: () => never
): Response {
  const programmed = manifest.programs?.[role]
  if (programmed && payload !== undefined) {
    const result =
      typeof payload === 'string'
        ? new Response(payload, { headers: { 'content-type': 'text/html' } })
        : Response.json(payload)
    Object.defineProperty(result, 'url', { value: new URL(path, manifest.origin).href })
    return result
  }
  if (
    role !== 'cartChange' &&
    role !== 'orderConditions' &&
    (manifest.htmlJson?.[role] || manifest.htmlDom?.[role])
  ) {
    if (acceptsJson || typeof payload !== 'string') {
      return refuse()
    }
    const result = new Response(payload, { headers: { 'content-type': 'text/html' } })
    if (manifest.prestashopCatalogue && role === 'catalogue') {
      Object.defineProperty(result, 'url', { value: new URL(path, manifest.origin).href })
    }
    return result
  }
  return acceptsJson && payload !== undefined ? Response.json(payload) : refuse()
}

export function readConnectorProgramFixtureResponse(
  manifest: PegolottiDeclarativeSupplierManifest,
  path: string,
  parsePath: (path: string) => string
): Response | undefined {
  const sample = manifest.recipe?.programReads?.find((entry) => parsePath(entry.path) === path)
  if (!sample) {
    return undefined
  }
  const result = new Response(sample.body, {
    status: sample.status,
    headers: { 'content-type': sample.contentType }
  })
  Object.defineProperty(result, 'url', { value: new URL(path, manifest.origin).href })
  return result
}
