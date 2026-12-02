import type { Element, Root } from 'hast'
import { sameSupplierOrigin } from './supplier-portal-http-request'
import { attribute, elements, hasClass } from './supplier-html'

export function prestaShopReadAnchor(anchor: Element, source: URL): URL | null {
  const href = attribute(anchor, 'href')
  const method = attribute(anchor, 'data-method') ?? attribute(anchor, 'data-turbo-method')
  const url = href && URL.parse(href, source)
  return url && !attribute(anchor, 'onclick') && (!method || method.toLowerCase() === 'get')
    ? sameSupplierOrigin(url.href, source.origin)
    : null
}

export function readPrestaShopCataloguePagination(document: Root, source: URL) {
  const current = Number(source.searchParams.get('page') ?? '1')
  const nextNumber = current + 1
  const enabled = (node: Element) =>
    node.tagName === 'a' &&
    attribute(node, 'aria-disabled') !== 'true' &&
    !hasClass(node, 'disabled')
  const nextLinks = elements(
    document,
    (node) => enabled(node) && (attribute(node, 'rel') === 'next' || hasClass(node, 'next'))
  )
  const target = (anchor: Element) => {
    const url = prestaShopReadAnchor(anchor, source)
    const page = url?.searchParams.get('page')
    return url &&
      page &&
      url.pathname === source.pathname &&
      !url.hash &&
      url.searchParams.size === 1 &&
      /^[1-9]\d{0,3}$/.test(page)
      ? { anchor, url, page: Number(page) }
      : null
  }
  if (nextLinks.length > 0) {
    const links = nextLinks.map(target)
    const first = links[0]
    const accepted = first && links.every((link) => link?.page === nextNumber) ? first : null
    return { next: accepted, incomplete: !accepted }
  }
  const numbered = elements(document, (node) => hasClass(node, 'pagination'))
    .flatMap((pagination) => elements(pagination, enabled))
    .map(target)
  const next = numbered.find((link) => link?.page === nextNumber) ?? null
  return {
    next,
    incomplete: !next && numbered.some((link) => link && link.page > current)
  }
}
