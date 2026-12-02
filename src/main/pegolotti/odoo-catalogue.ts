import type { Element, Root } from 'hast'
import { defaultOdooReadProfile, type OdooReadProfile } from './odoo-read-profile'
import type { SupplierCatalogueProduct, SupplierPrice } from './supplier-adapter'
import {
  attribute,
  odooUrl,
  elements,
  hasClass,
  parseEuroCents,
  textContent,
  type OdooWebsitePortal
} from './odoo-html'

function isStruckPrice(node: Element): boolean {
  return (
    node.tagName === 'del' ||
    node.tagName === 's' ||
    hasClass(node, 'oe_default_price') ||
    hasClass(node, 'text-decoration-line-through')
  )
}

function currentPriceNodes(node: Element): Element[] {
  if (isStruckPrice(node) || hasClass(node, 'd-none')) {
    return []
  }
  if (hasClass(node, 'oe_currency_value')) {
    return [node]
  }
  return node.children.flatMap((child) =>
    child.type === 'element' ? currentPriceNodes(child) : []
  )
}

function previousStruckPrice(holder: Element, amountCents: number): number | null {
  const formerPrices = new Set(
    elements(holder, (node) => !hasClass(node, 'd-none') && isStruckPrice(node))
      .flatMap((node) => elements(node, (child) => hasClass(child, 'oe_currency_value')))
      .map((node) => parseEuroCents(textContent(node)))
  )
  const [previous] = formerPrices
  return formerPrices.size === 1 && typeof previous === 'number' && previous > amountCents
    ? previous
    : null
}

export function readOdooMoney(
  holder: Element
):
  | (Pick<SupplierPrice, 'amountCents' | 'promotion' | 'taxBasis'> &
      Pick<SupplierCatalogueProduct, 'promotionEvidence'>)
  | null {
  const display = textContent(holder)
  const candidates = currentPriceNodes(holder)
  if (candidates.length !== 1 || !/€|\bEUR\b/i.test(display)) {
    return null
  }
  const amountCents = parseEuroCents(textContent(candidates[0]!))
  if (amountCents === null || amountCents < 0) {
    return null
  }
  const previousAmountCents = previousStruckPrice(holder, amountCents)
  return {
    amountCents,
    promotion: previousAmountCents !== null ? 'active' : null,
    ...(previousAmountCents !== null && {
      promotionEvidence: { kind: 'struck-price', previousAmountCents }
    }),
    taxBasis: /\bTTC\b|toutes taxes comprises/i.test(display)
      ? 'TTC'
      : /\bHT\b|hors taxes/i.test(display)
        ? 'HT'
        : null
  }
}

export function odooProductUrl(href: string, portal: OdooWebsitePortal): URL | null {
  const url = odooUrl(href, portal.origin)
  const shop = portal.routes.catalogue
  if (
    !url ||
    !url.pathname.startsWith(`${shop}/`) ||
    !/^\/[a-z0-9]+(?:-[a-z0-9]+)*-[1-9]\d*$/.test(url.pathname.slice(shop.length))
  ) {
    return null
  }
  return new URL(url.pathname, url.origin)
}

function cardTitle(card: Element, profile: OdooReadProfile): Element | undefined {
  return elements(card, (node) => hasClass(node, profile.productTitleClass))[0]
}

function cardProductUrl(title: Element, portal: OdooWebsitePortal): URL | null {
  const link = elements(title, (node) => node.tagName === 'a')[0]
  return link ? odooProductUrl(attribute(link, 'href') ?? '', portal) : null
}

type OdooCardPrice = SupplierPrice & Pick<SupplierCatalogueProduct, 'promotionEvidence'>

function readCard(
  card: Element,
  portal: OdooWebsitePortal,
  profile: OdooReadProfile
): OdooCardPrice | null {
  const title = cardTitle(card, profile)
  const url = title && cardProductUrl(title, portal)
  const name = title && textContent(title)
  const holder = elements(card, (node) => hasClass(node, profile.priceClass))[0]
  if (!name || !url || !holder) {
    return null
  }
  const money = readOdooMoney(holder)
  if (!money) {
    return null
  }
  return {
    reference: `Odoo ${url.pathname.split('-').at(-1)}`,
    name: name.slice(0, 240),
    unit: 'Unité de prix non précisée',
    ...money,
    sourceUrl: url.href
  }
}

export function parseOdooCatalogue(
  root: Root,
  page: number,
  portal: OdooWebsitePortal,
  profile: OdooReadProfile = defaultOdooReadProfile
): {
  prices: OdooCardPrice[]
  regularPriceReferences: string[]
  nextPath: string | null
  skipped: number
  products: URL[]
  unrecognizedProducts: number
  recognized: boolean
} {
  const cards = elements(root, (node) => hasClass(node, profile.productCardClass))
  const priced = cards.flatMap((card) => {
    const price = readCard(card, portal, profile)
    return price ? [{ card, price }] : []
  })
  const regularPriceReferences = priced.flatMap(({ card, price }) => {
    const [holder, duplicate] = elements(card, (node) => hasClass(node, profile.priceClass))
    const ambiguousOffer =
      holder &&
      elements(holder, isStruckPrice).some(
        (node) => !hasClass(node, 'd-none') && textContent(node).trim()
      )
    const promotedRibbon = elements(
      card,
      (node) =>
        hasClass(node, 'o_ribbon') || hasClass(node, 'o_wsale_ribbon') || hasClass(node, 'badge')
    ).some((node) => /promo|offre|remise|réduc/i.test(textContent(node)))
    return price.promotion === null && holder && !duplicate && !ambiguousOffer && !promotedRibbon
      ? [price.reference]
      : []
  })
  const urls = cards.flatMap((card) => {
    const title = cardTitle(card, profile)
    const url = title && cardProductUrl(title, portal)
    return url ? [url] : []
  })
  const proposed = `${portal.routes.catalogue}/page/${page + 1}`
  const nextPath = elements(
    root,
    (node) => node.tagName === 'a' && hasClass(node, 'page-link')
  ).some((node) => odooUrl(attribute(node, 'href') ?? '', portal.origin)?.pathname === proposed)
    ? proposed
    : null
  const [grid] = elements(root, (node) => attribute(node, 'id') === 'products_grid')
  const unmappedProducts =
    grid &&
    urls.length === 0 &&
    elements(
      grid,
      (node) =>
        node.tagName === 'a' && odooProductUrl(attribute(node, 'href') ?? '', portal) !== null
    ).length > 0
  return {
    prices: priced.map(({ price }) => price),
    regularPriceReferences,
    nextPath,
    skipped: cards.length - priced.length,
    products: [...new Map(urls.map((url) => [url.pathname, url])).values()],
    unrecognizedProducts: cards.length - urls.length,
    recognized:
      !unmappedProducts &&
      !(priced.length === 0 && cards.some((card) => currentPriceNodes(card).length > 0)) &&
      (cards.length > 0 || Boolean(grid))
  }
}
