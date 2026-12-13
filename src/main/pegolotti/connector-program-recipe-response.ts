import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { ConnectorProgramRole } from '../../shared/pegolotti-connector-program'
import { prestaShopCartReadUrl } from './prestashop-cart-routes'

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
  parsePath: (path: string) => string,
  transport: 'http' | 'rendered' = 'http'
): Response | undefined {
  const normalize = (value: string) =>
    parsePath(
      transport === 'rendered' && manifest.prestashopCart && manifest.routes.cart
        ? (prestaShopCartReadUrl(value, manifest.origin, manifest.routes.cart)?.pathname ?? value)
        : value
    )
  const sample = manifest.recipe?.programReads?.find(
    (entry) =>
      (entry.transport ?? 'http') === transport && normalize(entry.path) === normalize(path)
  )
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

export function connectorProgramRenderedFixtureReader(
  manifest: PegolottiDeclarativeSupplierManifest,
  parsePath: (path: string) => string,
  onRead: (path: string) => void,
  refuse: () => never
) {
  if (!manifest.recipe?.programReads?.some((sample) => sample.transport === 'rendered')) {
    return undefined
  }
  return async (raw: string) => {
    const path = parsePath(raw)
    onRead(path)
    const response =
      readConnectorProgramFixtureResponse(manifest, path, parsePath, 'rendered') ?? refuse()
    return response.text()
  }
}
