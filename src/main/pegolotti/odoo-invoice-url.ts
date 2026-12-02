import { odooUrl, type OdooWebsitePortal } from './odoo-html'

function odooInvoiceSuffix(pathname: string, listing: string): string | null {
  return pathname === listing || pathname.startsWith(`${listing}/`)
    ? pathname.slice(listing.length)
    : null
}

export function odooInvoiceDetailId(pathname: string, listing: string): string | undefined {
  const suffix = odooInvoiceSuffix(pathname, listing)
  return suffix === null ? undefined : /^\/([1-9]\d{0,14})\/?$/.exec(suffix)?.[1]
}

export function observedOdooInvoiceUrl(
  href: string | null | undefined,
  portal: OdooWebsitePortal,
  base = portal.routes.invoices
): URL | null {
  if (!href || href.length > 4096 || /[\s\p{Cc}\\]/u.test(href) || href.startsWith('//')) {
    return null
  }
  return odooUrl(href.startsWith('?') ? `${base}${href}` : href, portal.origin)
}

export function odooInvoicePageLink(
  href: string | null,
  portal: OdooWebsitePortal
): { page: number; path: string } | null {
  const { invoices: listing } = portal.routes
  const url = observedOdooInvoiceUrl(href, portal)
  const suffix = url && odooInvoiceSuffix(url.pathname, listing)
  const route = suffix !== null && /^(?:\/page\/([1-9]\d{0,3}))?\/?$/.exec(suffix)
  if (!url || !route) {
    return null
  }
  const queryPage = url.searchParams.getAll('page')
  const page = route[1] ?? (queryPage.length === 1 ? queryPage[0] : undefined)
  if (!page || !/^[1-9]\d{0,3}$/.test(page)) {
    return null
  }
  return {
    page: Number(page),
    path: route[1] ? `${listing}/page/${page}` : `${listing}?page=${page}`
  }
}

export function odooInvoiceReadUrl(url: URL, listing: string): URL | null {
  const suffix = odooInvoiceSuffix(url.pathname, listing)
  if (suffix === '' || suffix === '/') {
    const page = url.searchParams.get('page')
    return !url.search || (url.searchParams.size === 1 && page && /^[1-9]\d{0,3}$/.test(page))
      ? url
      : null
  }
  if (suffix && /^\/page\/[1-9]\d{0,3}\/?$/.test(suffix)) {
    return url.search ? null : url
  }
  if (!odooInvoiceDetailId(url.pathname, listing)) {
    return null
  }
  const params = url.searchParams
  return !url.search ||
    (params.size === 2 && params.get('report_type') === 'pdf' && params.get('download') === 'true')
    ? url
    : null
}
