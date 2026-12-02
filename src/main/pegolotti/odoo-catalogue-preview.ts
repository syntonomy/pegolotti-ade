import { parseOdooCatalogue } from './odoo-catalogue'
import type { OdooReadProfile } from './odoo-read-profile'
import { elements, parseHtml, textContent, type OdooWebsitePortal } from './odoo-html'
import { assertOdooAccount } from './odoo-portal-read'
import {
  createSupplierCataloguePreview,
  readSupplierPortalDom,
  type SupplierPortalCatalogue,
  type SupplierPortalPreview
} from './supplier-catalogue-preview'

export type { SupplierPortalPreview } from './supplier-catalogue-preview'

export function allowOdooCatalogueResource(url: URL, type: string): boolean {
  return (
    (type === 'stylesheet' || type === 'image' || type === 'font') &&
    /^\/(?:web\/(?:assets|image|static)|website(?:_sale)?\/static)\//.test(url.pathname)
  )
}

export function readOdooCataloguePreview(
  html: string,
  portal: OdooWebsitePortal,
  accountKey: string,
  profile?: OdooReadProfile
): SupplierPortalCatalogue {
  const document = parseHtml(html)
  assertOdooAccount(document, accountKey, portal)

  const catalogue = parseOdooCatalogue(document, 1, portal, profile)
  if (!catalogue.recognized) {
    throw new Error(`La liste des produits ${portal.name} n’a pas été reconnue.`)
  }
  const [title] = elements(document, (node) => node.tagName === 'title')
  return {
    title: (title && textContent(title).slice(0, 160)) || `Catalogue ${portal.name}`,
    products: catalogue.prices.slice(0, 8).map(({ name }) => name),
    url: new URL(portal.routes.catalogue, portal.origin).href
  }
}

export function createOdooCataloguePreview(
  page: Parameters<typeof createSupplierCataloguePreview>[0],
  portal: OdooWebsitePortal,
  accountKey: string,
  signal?: AbortSignal,
  profile?: OdooReadProfile
): Promise<SupplierPortalPreview> {
  return createSupplierCataloguePreview(
    page,
    {
      url: new URL(portal.routes.catalogue, portal.origin).href,
      supplierName: portal.name,
      readCatalogue: async (contents) =>
        readOdooCataloguePreview(await readSupplierPortalDom(contents), portal, accountKey, profile)
    },
    signal
  )
}
