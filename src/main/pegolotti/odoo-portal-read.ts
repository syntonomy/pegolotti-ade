import { createHash } from 'node:crypto'
import type { Root } from 'hast'
import { odooProductUrl } from './odoo-catalogue'
import type { OdooSupplierSession } from './odoo-supplier-session'
import { odooUrl, frontendAccount, parseHtml, type OdooWebsitePortal } from './odoo-html'
import type { SupplierPortalSession } from './supplier-portal-session'
import { SupplierLoginRequired } from './supplier-adapter'
import { readVerifiedCatalogueSourceAbsence } from './supplier-catalogue-source-evidence'
import { SupplierPortalHttpError } from './supplier-failure-log'

export type OdooTransport = Pick<SupplierPortalSession, 'openLogin' | 'read'> &
  Partial<
    Pick<
      SupplierPortalSession,
      | 'confirmLoginDestination'
      | 'readRenderedDocument'
      | 'signInAutomatically'
      | 'persistSession'
      | 'usesNativeSession'
    >
  > &
  Partial<
    Pick<SupplierPortalSession, 'postJson' | 'openCheckout'> &
      Pick<OdooSupplierSession, 'openCataloguePreview'>
  > & {
    odooPortal: OdooWebsitePortal
  }

export function odooTransportPortal(transport: OdooTransport): OdooWebsitePortal {
  return transport.odooPortal
}

function observedAccount(root: Root, portal: OdooWebsitePortal): string | null {
  const uid = frontendAccount(root)
  return uid === null
    ? null
    : createHash('sha256')
        .update(`${new URL(portal.origin).hostname}\0${uid}`)
        .digest('hex')
}

export function validateOdooResponse(response: Response, portal: OdooWebsitePortal): Response {
  const url = odooUrl(response.url, portal.origin)
  if (!url) {
    throw new Error(`${portal.name} a renvoyé une adresse inattendue.`)
  }
  if (
    url.pathname === portal.routes.login ||
    url.pathname.startsWith(`${portal.routes.login}/`) ||
    response.status === 401
  ) {
    throw new SupplierLoginRequired(`Reconnecte-toi au portail ${portal.name}.`)
  }
  if (!response.ok) {
    throw new SupplierPortalHttpError(
      `Le portail ${portal.name} a refusé cette requête.`,
      response.status,
      response.headers.get('retry-after')
    )
  }
  return response
}

function readOdooHtmlResponse(response: Response, portal: OdooWebsitePortal): Promise<string> {
  validateOdooResponse(response, portal)
  if (!response.headers.get('content-type')?.toLowerCase().startsWith('text/html')) {
    throw new Error(`${portal.name} a renvoyé une page inattendue.`)
  }
  return response.text()
}

export async function readOdooHtml(transport: OdooTransport, path: string): Promise<string> {
  return readOdooHtmlResponse(await transport.read(path), odooTransportPortal(transport))
}

export async function verifyOdooAccount(transport: OdooTransport): Promise<string> {
  const portal = odooTransportPortal(transport)
  const key = observedAccount(
    parseHtml(await readOdooHtml(transport, portal.routes.account)),
    portal
  )
  if (!key) {
    throw new SupplierLoginRequired(`Le compte connecté n’a pas été confirmé par ${portal.name}.`)
  }
  return key
}

export function assertOdooAccount(root: Root, expected: string, portal: OdooWebsitePortal): void {
  if (observedAccount(root, portal) !== expected) {
    throw new SupplierLoginRequired(`La session ${portal.name} a expiré ou le compte a changé.`)
  }
}

export async function readOdooPage(
  transport: OdooTransport,
  path: string,
  accountKey: string
): Promise<Root> {
  const page = parseHtml(await readOdooHtml(transport, path))
  assertOdooAccount(page, accountKey, odooTransportPortal(transport))
  return page
}

export async function readOdooCatalogueProductPage(
  transport: OdooTransport,
  source: URL,
  accountKey: string
) {
  const portal = odooTransportPortal(transport)
  if (odooProductUrl(source.href, portal)?.href !== source.href) {
    throw new Error(`${portal.name} a renvoyé une adresse de produit inattendue.`)
  }
  const response = await transport.read(source.pathname)
  const proof = await readVerifiedCatalogueSourceAbsence(response, source, accountKey, (html) => {
    const actual = observedAccount(parseHtml(html), portal)
    if (actual && actual !== accountKey) {
      throw new SupplierLoginRequired(`La session ${portal.name} a expiré ou le compte a changé.`)
    }
    return actual
  })
  if (proof) {
    return { kind: 'unavailable', proof } as const
  }
  const root = parseHtml(await readOdooHtmlResponse(response, portal))
  assertOdooAccount(root, accountKey, portal)
  return {
    kind: 'page',
    root,
    exactSource: !response.redirected && response.url === source.href
  } as const
}

export async function sendOdooRpc(
  transport: OdooTransport,
  role: 'cartAdd' | 'cartUpdate' | 'variant',
  params: Record<string, unknown>
): Promise<unknown> {
  const portal = odooTransportPortal(transport)
  if (!transport.postJson) {
    throw new Error(`Cette opération requiert une session ${portal.name} active.`)
  }
  const response = validateOdooResponse(
    await transport.postJson(portal.routes[role], {
      jsonrpc: '2.0',
      method: 'call',
      params,
      id: 1
    }),
    portal
  )
  const body: unknown = await response.json()
  if (!body || typeof body !== 'object' || 'error' in body || !('result' in body)) {
    throw new Error(`${portal.name} a refusé cette opération.`)
  }
  return body.result
}
