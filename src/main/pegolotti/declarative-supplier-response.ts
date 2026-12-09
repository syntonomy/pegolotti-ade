import { runSupplierConnectorProgram } from './connector-program'
import type { Root } from 'hast'
import type * as z from 'zod'
import type { PegolottiDeclarativeSupplierManifest } from '../../shared/pegolotti-connector-manifest'
import type { ConnectorResponseRole } from '../../shared/pegolotti-connector-projection'
import { projectConnectorResponse } from './declarative-supplier-projection'
import { ConnectorResponseContractError } from './connector-response-contract-error'
import { readPrestaShopCataloguePagination } from './prestashop-catalogue-pagination'
import { readPrestaShopPageData } from './prestashop-page-data'
import { SupplierLoginRequired } from './supplier-adapter'
import { SupplierPortalHttpError } from './supplier-failure-log'
import { attribute, elements, parseHtml, rawText } from './supplier-html'
import type { SupplierPortalSession } from './supplier-portal-session'

type Transport = Pick<SupplierPortalSession, 'read' | 'readJson'> & {
  onProgramFailure?: (role: ConnectorResponseRole, error: unknown) => void
  readRenderedNetwork?: <T>(
    pagePath: string,
    responsePath: string,
    project: (value: unknown) => T
  ) => Promise<T>
}

export function requireSupplierResponse(response: Response, login?: URL): void {
  const target = login && response.ok ? URL.parse(response.url) : null
  if (
    response.status === 401 ||
    (login && target?.origin === login.origin && target.pathname === login.pathname)
  ) {
    throw new SupplierLoginRequired('Reconnecte le compte sur le portail fournisseur.')
  }
  if (!response.ok) {
    throw new SupplierPortalHttpError(
      `Le portail fournisseur a répondu HTTP ${response.status}.`,
      response.status,
      response.headers.get('retry-after')
    )
  }
}

export function parseConnectorHtml(html: string): Root {
  if (html.length > 8 * 1024 * 1024) {
    throw new Error('La page du portail est trop volumineuse.')
  }
  return parseHtml(html)
}

export function readConnectorJsonScript(document: Root, scriptId: string): unknown {
  const scripts = elements(
    document,
    (node) =>
      node.tagName === 'script' &&
      attribute(node, 'id') === scriptId &&
      attribute(node, 'type')?.toLowerCase() === 'application/json'
  )
  if (scripts.length !== 1) {
    throw new Error('La page ne contient pas les données JSON attendues.')
  }
  return JSON.parse(rawText(scripts[0]!))
}

export async function readConnectorResponse<T>(
  transport: Transport,
  manifest: PegolottiDeclarativeSupplierManifest,
  role: ConnectorResponseRole,
  path: string,
  schema: z.ZodType<T>
): Promise<T> {
  if (manifest.programs?.[role]) {
    try {
      const output = await runSupplierConnectorProgram(manifest, role, { path, role }, transport)
      const parsed = schema.safeParse(output)
      if (!parsed.success) {
        throw new ConnectorResponseContractError(role, path, manifest.origin, parsed.error)
      }
      return parsed.data
    } catch (error) {
      transport.onProgramFailure?.(role, error)
      throw error
    }
  }
  const project = (value: unknown) => {
    const projection = manifest.responses?.[role]
    const projected = projection ? projectConnectorResponse(value, projection) : value
    if (
      role === 'account' &&
      projected !== null &&
      typeof projected === 'object' &&
      !Array.isArray(projected) &&
      'authenticated' in projected &&
      projected.authenticated === false
    ) {
      throw new SupplierLoginRequired('Reconnecte le compte sur le portail fournisseur.')
    }
    return projected
  }
  const network =
    role === 'account' || role === 'catalogue' ? manifest.renderedNetwork?.[role] : undefined
  if (network) {
    if (!transport.readRenderedNetwork || path !== network.pagePath) {
      throw new ConnectorResponseContractError(role, path, manifest.origin)
    }
    return transport.readRenderedNetwork(network.pagePath, network.responsePath, (value) => {
      try {
        return schema.parse(project(value))
      } catch (error) {
        if (error instanceof SupplierLoginRequired) {
          throw error
        }
        throw new ConnectorResponseContractError(role, network.responsePath, manifest.origin, error)
      }
    })
  }
  const scriptId = manifest.htmlJson?.[role]
  const html = Boolean(scriptId ?? manifest.htmlDom?.[role])
  const response = await (html ? transport.read(path) : transport.readJson(path))
  requireSupplierResponse(response, new URL(manifest.loginPath, manifest.origin))
  const body = await response.text()
  try {
    const document = html ? parseConnectorHtml(body) : null
    const value: unknown = document
      ? scriptId === undefined
        ? document
        : readConnectorJsonScript(document, scriptId)
      : JSON.parse(body)
    const projected = project(value)
    if (
      role === 'catalogue' &&
      (manifest.prestashopCatalogue || manifest.prestashopDocuments || manifest.prestashopCart) &&
      manifest.queryParameters?.catalogueCursor === 'page' &&
      document &&
      projected &&
      typeof projected === 'object' &&
      !Array.isArray(projected)
    ) {
      const requested = new URL(path, manifest.origin)
      if (response.redirected || (response.url && response.url !== requested.href)) {
        throw new Error('Le catalogue a changé de page pendant la lecture.')
      }
      if (
        manifest.prestashopCatalogue &&
        (!readPrestaShopPageData(document) ||
          !elements(
            document,
            (node) => node.tagName === 'body' && attribute(node, 'id') === 'category'
          ).length)
      ) {
        throw new Error('La page attendue ne présente pas une catégorie PrestaShop.')
      }
      const pagination = readPrestaShopCataloguePagination(document, requested)
      return schema.parse({
        ...projected,
        nextCursor: pagination.next ? String(pagination.next.page) : null,
        ...(pagination.incomplete && { incomplete: true })
      })
    }
    return schema.parse(projected)
  } catch (error) {
    if (error instanceof SupplierLoginRequired) {
      throw error
    }
    throw new ConnectorResponseContractError(role, path, manifest.origin, error)
  }
}
